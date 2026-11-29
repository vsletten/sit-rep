import type { DecodedField, MfgRecord, ServiceDataRecord } from '@sit-rep/shared';
import { cleanHex } from '../lookup/radioDb.ts';

const AIRPODS_MODELS: Record<number, string> = {
  0x0220: 'AirPods (1st gen)',
  0x0f20: 'AirPods (2nd gen)',
  0x1320: 'AirPods (3rd gen)',
  0x1920: 'AirPods (4th gen)',
  0x0e20: 'AirPods Pro',
  0x1420: 'AirPods Pro (2nd gen)',
  0x2420: 'AirPods Pro (USB-C)',
  0x0a20: 'AirPods Max',
  0x0b20: 'Powerbeats Pro',
  0x1220: 'Beats Fit Pro',
  0x1720: 'Beats Studio Buds +',
};

const FAST_PAIR_MODELS: Record<number, string> = {
  0xcd8256: 'Pixel Buds Pro',
  0x92bbbd: 'Pixel Buds A-Series',
  0x060000: 'Google Fast Pair Accessory',
  0x2b677d: 'Sony WF-1000XM5',
  0xd82c78: 'Sony WH-1000XM5',
  0xf52494: 'JBL Tour Pro 2',
  0x718fa4: 'Moto Tag (Find My Device)',
  0x4a436b: 'Chipolo ONE Point',
  0x821f66: 'Pebblebee Clip',
};

const HOMEKIT_CATEGORIES: Record<number, string> = {
  1: 'Other',
  2: 'Bridge',
  3: 'Fan',
  4: 'Garage Door',
  5: 'Lightbulb',
  6: 'Door Lock',
  7: 'Outlet',
  8: 'Switch',
  9: 'Thermostat',
  10: 'Sensor',
  11: 'Security System',
  12: 'Door',
  13: 'Window',
  17: 'IP Camera',
  18: 'Video Doorbell',
  28: 'Sprinkler',
  32: 'Target Remote',
};

export interface BleDecodeResult {
  fields: DecodedField[];
  protocols: string[];
  separatedTracker: boolean;
  pairingFamily: string | null;
  roleTitleHint?: string;
}

function hexToBuffer(hex: string): Buffer | null {
  const clean = cleanHex(hex);
  if (!clean || clean.length % 2 !== 0) return null;
  return Buffer.from(clean, 'hex');
}

function shortUuid16(uuid: string): number | null {
  const hex = cleanHex(uuid);
  if (hex.length === 4) return parseInt(hex, 16);
  if (hex.length >= 8 && hex.startsWith('0000')) return parseInt(hex.slice(4, 8), 16);
  return null;
}

function decodeAppleContinuity(bytes: Buffer, out: BleDecodeResult): void {
  let i = 0;
  let sawContinuityHost = false;
  let sawSeparatedFindMy = false;

  while (i + 2 <= bytes.length) {
    const type = bytes[i];
    const len = bytes[i + 1];
    if (i + 2 + len > bytes.length) break;
    const data = bytes.subarray(i + 2, i + 2 + len);
    i += 2 + len;

    switch (type) {
      case 0x02: {
        // iBeacon (len 0x15 = 21)
        if (data.length >= 20) {
          const uuidHex = data.subarray(0, 16).toString('hex').toUpperCase();
          const fmtUuid = `${uuidHex.slice(0, 8)}-${uuidHex.slice(8, 12)}-${uuidHex.slice(12, 16)}-${uuidHex.slice(16, 20)}-${uuidHex.slice(20, 32)}`;
          const major = data.readUInt16BE(16);
          const minor = data.readUInt16BE(18);
          out.protocols.push('iBeacon');
          out.fields.push({ label: 'iBeacon UUID', value: fmtUuid });
          out.fields.push({ label: 'Major / Minor', value: `${major} / ${minor}` });
          if (uuidHex.startsWith('74278BDA')) {
            out.roleTitleHint ??= 'Tesla Phone Key / Vehicle';
          }
        }
        break;
      }
      case 0x05:
        out.protocols.push('AirDrop');
        sawContinuityHost = true;
        break;
      case 0x06: {
        // HomeKit BLE
        if (data.length >= 13) {
          const statusFlags = data[0];
          const unpaired = (statusFlags & 0x01) !== 0;
          const catId = data.readUInt16LE(7);
          const catName = HOMEKIT_CATEGORIES[catId] ?? `Category ${catId}`;
          out.protocols.push('HomeKit');
          out.fields.push({
            label: 'HomeKit',
            value: `${catName} (${unpaired ? 'Unpaired' : 'Paired'})`,
            emphasis: unpaired,
          });
          if (unpaired) out.roleTitleHint ??= `HomeKit ${catName}`;
        }
        break;
      }
      case 0x07: {
        out.protocols.push('Apple Proximity Pairing');
        out.pairingFamily ??= 'Apple Proximity';
        if (data.length >= 3) {
          const modelId = data.readUInt16BE(1);
          const modelName = AIRPODS_MODELS[modelId] ?? `Apple Audio (0x${modelId.toString(16).padStart(4, '0')})`;
          out.fields.push({ label: 'Audio Model', value: modelName });
          out.roleTitleHint ??= modelName;
        }
        break;
      }
      case 0x09:
        out.protocols.push('AirPlay Target');
        out.roleTitleHint ??= 'AirPlay Receiver';
        break;
      case 0x0a:
        out.protocols.push('AirPlay Source');
        sawContinuityHost = true;
        break;
      case 0x0c:
        out.protocols.push('Handoff');
        sawContinuityHost = true;
        break;
      case 0x0d:
      case 0x0e:
        out.protocols.push('Instant Hotspot');
        sawContinuityHost = true;
        break;
      case 0x0f:
        out.protocols.push('Apple Nearby Action');
        out.pairingFamily ??= 'Apple Nearby Action';
        sawContinuityHost = true;
        break;
      case 0x10:
        out.protocols.push('Apple Nearby Info');
        sawContinuityHost = true;
        break;
      case 0x12: {
        out.protocols.push('Apple Find My');
        // Near-owner payloads are 2 bytes; separated Offline Finding payloads are 25 bytes (0x19)
        if (data.length >= 22) {
          const status = data[0];
          const batteryState = (status >> 6) & 0x03;
          const batLabel = ['Full', 'Medium', 'Low', 'Critical'][batteryState] ?? 'Unknown';
          sawSeparatedFindMy = true;
          out.fields.push({
            label: 'Find My State',
            value: `Separated / Offline Finding (Battery: ${batLabel})`,
            emphasis: true,
          });
        } else {
          out.fields.push({ label: 'Find My State', value: 'Nearby Owner (Connected)' });
        }
        break;
      }
      default:
        break;
    }
  }

  if (sawSeparatedFindMy && !sawContinuityHost) {
    out.separatedTracker = true;
    out.roleTitleHint ??= 'Separated Find My Tag';
  }
}

function decodeBthomeV2(bytes: Buffer, out: BleDecodeResult): void {
  if (bytes.length < 1) return;
  const info = bytes[0];
  const encrypted = (info & 0x01) !== 0;
  const trigger = (info & 0x04) !== 0;
  const version = (info >> 5) & 0x07;
  if (version !== 2) return;

  out.protocols.push('BTHome v2');
  if (encrypted) {
    out.fields.push({ label: 'BTHome', value: 'v2 Encrypted Payload' });
    return;
  }
  if (trigger) {
    out.fields.push({ label: 'BTHome Mode', value: 'Trigger-based' });
  }

  let i = 1;
  while (i < bytes.length) {
    const objId = bytes[i++];
    switch (objId) {
      case 0x00: // Packet ID (uint8)
        if (i + 1 > bytes.length) return;
        i += 1;
        break;
      case 0x01: // Battery % (uint8)
        if (i + 1 > bytes.length) return;
        out.fields.push({ label: 'Battery', value: `${bytes[i]}%` });
        i += 1;
        break;
      case 0x02: // Temperature (sint16 * 0.01 °C)
        if (i + 2 > bytes.length) return;
        out.fields.push({
          label: 'Temperature',
          value: `${(bytes.readInt16LE(i) * 0.01).toFixed(2)} °C`,
        });
        i += 2;
        break;
      case 0x03: // Humidity (uint16 * 0.01 %)
        if (i + 2 > bytes.length) return;
        out.fields.push({
          label: 'Humidity',
          value: `${(bytes.readUInt16LE(i) * 0.01).toFixed(2)}%`,
        });
        i += 2;
        break;
      case 0x11: // Opening
      case 0x1a: // Door
      case 0x2d: { // Window
        if (i + 1 > bytes.length) return;
        const open = bytes[i] === 1;
        const label = objId === 0x1a ? 'Door' : objId === 0x2d ? 'Window' : 'Opening';
        out.fields.push({ label, value: open ? 'Open' : 'Closed', emphasis: open });
        i += 1;
        break;
      }
      case 0x21: // Motion
        if (i + 1 > bytes.length) return;
        out.fields.push({
          label: 'Motion',
          value: bytes[i] === 1 ? 'Detected' : 'Clear',
          emphasis: bytes[i] === 1,
        });
        i += 1;
        break;
      default:
        return; // Unknown BTHome object ID terminates walk safely
    }
  }
}

export function decodeBlePayloads(input: {
  mfgRecords: MfgRecord[];
  serviceData: ServiceDataRecord[];
  serviceUuids: string[];
}): BleDecodeResult {
  const out: BleDecodeResult = {
    fields: [],
    protocols: [],
    separatedTracker: false,
    pairingFamily: null,
  };

  for (const mfg of input.mfgRecords) {
    const bytes = hexToBuffer(mfg.dataHex);
    if (!bytes) continue;

    if (mfg.companyId === 0x004c) {
      decodeAppleContinuity(bytes, out);
    } else if (mfg.companyId === 0x0006 && bytes.length >= 1) {
      // Microsoft CDP (0x01) vs Swift Pair (0x03)
      if (bytes[0] === 0x03) {
        out.protocols.push('Microsoft Swift Pair');
        out.pairingFamily ??= 'Swift Pair';
      } else if (bytes[0] === 0x01) {
        out.protocols.push('Microsoft CDP');
      }
    } else if (mfg.companyId === 0x0075) {
      out.protocols.push('Samsung Continuity');
    } else if (mfg.companyId === 0x0171) {
      out.protocols.push('Amazon Sidewalk');
    }
  }

  for (const sd of input.serviceData) {
    const short = shortUuid16(sd.uuid);
    const bytes = hexToBuffer(sd.dataHex);
    if (!bytes) continue;

    if (short === 0xfe2c) {
      out.protocols.push('Google Fast Pair');
      if (bytes.length === 3) {
        const modelId = (bytes[0] << 16) | (bytes[1] << 8) | bytes[2];
        const modelName =
          FAST_PAIR_MODELS[modelId] ?? `Fast Pair Model 0x${modelId.toString(16).padStart(6, '0').toUpperCase()}`;
        out.fields.push({ label: 'Fast Pair', value: modelName });
        out.pairingFamily ??= 'Google Fast Pair';
        out.roleTitleHint ??= modelName;
      } else if (bytes.length >= 8 && (bytes[0] & 0x60) !== 0) {
        // Find My Device Network (FMDN) frame
        out.protocols.push('Google Find My Device');
        out.fields.push({ label: 'FMDN Tracker', value: 'Ephemeral EID Beacon', emphasis: true });
      }
    } else if (short === 0xfeaa && bytes.length >= 1) {
      out.protocols.push('Eddystone');
      const frameType = bytes[0] & 0xf0;
      const frameLabel =
        frameType === 0x00
          ? 'Eddystone-UID'
          : frameType === 0x10
            ? 'Eddystone-URL'
            : frameType === 0x20
              ? 'Eddystone-TLM'
              : 'Eddystone-EID';
      out.fields.push({ label: 'Beacon Type', value: frameLabel });
    } else if (short === 0xfd6f) {
      out.protocols.push('Exposure Notification');
    } else if (short === 0xfcd2) {
      decodeBthomeV2(bytes, out);
    } else if (short === 0xfff6 && bytes.length >= 3) {
      out.protocols.push('Matter');
      const discriminator = bytes.readUInt16LE(1) & 0x0fff;
      const vid = bytes.length >= 5 ? bytes.readUInt16LE(3) : null;
      out.fields.push({
        label: 'Matter Setup',
        value: `Commissionable (Disc ${discriminator}${vid ? `, VID 0x${vid.toString(16).toUpperCase()}` : ''})`,
        emphasis: true,
      });
    } else if (short === 0xfd5a) {
      out.protocols.push('Samsung SmartTag');
      if (bytes.length >= 1 && (bytes[0] & 0x06) !== 0) {
        out.separatedTracker = true;
        out.fields.push({ label: 'SmartTag State', value: 'Separated / Offline', emphasis: true });
      }
    } else if (short === 0xfeed) {
      out.protocols.push('Tile Tracker');
    }
  }

  for (const u of input.serviceUuids) {
    const short = shortUuid16(u);
    if (short === 0xfd44) {
      out.protocols.push('Find My Accessory');
    } else if (short === 0xfebe) {
      out.protocols.push('Amazon Sidewalk');
    }
  }

  out.protocols = Array.from(new Set(out.protocols));
  return out;
}
