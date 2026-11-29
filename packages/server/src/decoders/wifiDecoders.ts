import type { DecodedField, VendorIeRecord } from '@sit-rep/shared';
import { cleanHex } from '../lookup/radioDb.ts';

export interface WifiIeDecodeResult {
  security?: string;
  dsChannel?: number;
  vendorIes: VendorIeRecord[];
  fields: DecodedField[];
  protocols: string[];
}

function parseRsn(bytes: Buffer): string | null {
  if (bytes.length < 8) return 'WPA2';
  // version (2) + group cipher (4) + pairwise count (2)
  let pos = 6;
  if (pos + 2 > bytes.length) return 'WPA2';
  const pairwiseCount = bytes.readUInt16LE(pos);
  pos += 2 + pairwiseCount * 4;
  if (pos + 2 > bytes.length) return 'WPA2';
  const akmCount = bytes.readUInt16LE(pos);
  pos += 2;
  const labels = new Set<string>();
  for (let i = 0; i < akmCount && pos + 4 <= bytes.length; i++) {
    const oui = `${bytes[pos].toString(16).padStart(2, '0')}:${bytes[pos + 1].toString(16).padStart(2, '0')}:${bytes[pos + 2].toString(16).padStart(2, '0')}`.toUpperCase();
    const suite = bytes[pos + 3];
    pos += 4;
    if (oui === '00:0F:AC') {
      if (suite === 8 || suite === 9) labels.add('WPA3-SAE');
      else if (suite === 18) labels.add('WPA3-OWE');
      else if (suite === 1 || suite === 5) labels.add('WPA2-802.1X');
      else if (suite === 2 || suite === 6) labels.add('WPA2-PSK');
      else if (suite === 12) labels.add('WPA3-Suite-B');
      else labels.add('WPA2');
    } else {
      labels.add('WPA2');
    }
  }
  return labels.size > 0 ? Array.from(labels).join(' · ') : 'WPA2';
}

export function decodeWifiIes(ieHex?: string | null): WifiIeDecodeResult {
  const vendorIes: VendorIeRecord[] = [];
  const fields: DecodedField[] = [];
  const protocols: string[] = [];
  const secParts: string[] = [];
  let dsChannel: number | undefined;

  if (!ieHex) {
    return { vendorIes, fields, protocols };
  }
  const clean = cleanHex(ieHex);
  if (!clean || clean.length < 4 || clean.length % 2 !== 0) {
    return { vendorIes, fields, protocols };
  }

  const buf = Buffer.from(clean, 'hex');
  let i = 0;
  while (i + 2 <= buf.length) {
    const id = buf[i];
    const len = buf[i + 1];
    if (i + 2 + len > buf.length) break;
    const body = buf.subarray(i + 2, i + 2 + len);
    i += 2 + len;

    if (id === 3 && body.length >= 1) {
      dsChannel = body[0];
    } else if (id === 48) {
      const rsn = parseRsn(body);
      if (rsn) {
        secParts.push(rsn);
        protocols.push(rsn.includes('WPA3') ? 'WPA3' : 'WPA2');
      }
    } else if (id === 107 && body.length >= 1) {
      protocols.push('Hotspot 2.0 / 802.11u');
      fields.push({ label: 'Interworking', value: '802.11u Hotspot 2.0' });
    } else if (id === 221 && body.length >= 3) {
      const oui = `${body[0].toString(16).padStart(2, '0')}:${body[1].toString(16).padStart(2, '0')}:${body[2].toString(16).padStart(2, '0')}`.toUpperCase();
      const vsType = body.length > 3 ? body[3] : 0;
      const payloadHex = body.length > 4 ? body.subarray(4, Math.min(body.length, 204)).toString('hex').toUpperCase() : '';
      if (oui === '00:50:F2' && vsType === 1) {
        secParts.push('WPA');
        protocols.push('WPA');
      } else if (oui === '00:50:F2' && vsType === 4) {
        protocols.push('WPS');
      } else {
        // Collapse duplicate OUI+type except French RID (6A:5C:35:01) where latest wins
        const existingIdx = vendorIes.findIndex((v) => v.oui === oui && v.type === vsType);
        if (oui === '6A:5C:35' && vsType === 1 && existingIdx >= 0) {
          vendorIes[existingIdx] = { oui, type: vsType, dataHex: payloadHex };
        } else if (existingIdx < 0 && vendorIes.length < 16) {
          vendorIes.push({ oui, type: vsType, dataHex: payloadHex });
        }
      }
    }
  }

  return {
    security: secParts.length > 0 ? Array.from(new Set(secParts)).join(' · ') : undefined,
    dsChannel,
    vendorIes,
    fields,
    protocols: Array.from(new Set(protocols)),
  };
}
