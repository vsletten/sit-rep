import { describe, expect, it } from 'vitest';
import { decodeBlePayloads } from '../src/decoders/bleDecoders.ts';
import { decodeWifiIes } from '../src/decoders/wifiDecoders.ts';
import { decodeRemoteId } from '../src/decoders/remoteId.ts';

describe('BLE Passive Payload Decoders', () => {
  it('decodes Apple Continuity Find My separated state (0x12) and AirPods (0x07)', () => {
    // 0x12 length 0x19 (25), status byte bit 0x20/type separated (status byte at [0]: 0x10.. or status bits)
    // In Apple Offline Finding (0x12, len 0x19 = 25 bytes): data[0] status (bits 6..7 / separated state whenlen=25 vs 2 near-owner)
    const separatedFindMy = decodeBlePayloads({
      mfgRecords: [
        {
          companyId: 0x004c,
          dataHex: '1219200102030405060708090A0B0C0D0E0F101112131415161718',
        },
      ],
      serviceData: [],
      serviceUuids: ['FD44'],
    });
    expect(separatedFindMy.separatedTracker).toBe(true);
    expect(separatedFindMy.protocols).toContain('Apple Find My');

    // Near-owner Find My is short (0x12, len 0x02)
    const nearOwner = decodeBlePayloads({
      mfgRecords: [{ companyId: 0x004c, dataHex: '12020001' }],
      serviceData: [],
      serviceUuids: [],
    });
    expect(nearOwner.separatedTracker).toBe(false);

    // AirPods Pro proximity pairing (0x07, len 0x19, byte[1..2] model 0x0E20 or 0x1420)
    const airpods = decodeBlePayloads({
      mfgRecords: [
        {
          companyId: 0x004c,
          dataHex: '0719010E2075AA3001000045121212000000000000000000000000',
        },
      ],
      serviceData: [],
      serviceUuids: [],
    });
    expect(airpods.protocols).toContain('Apple Proximity Pairing');
    expect(airpods.fields.some((f) => f.value.includes('AirPods'))).toBe(true);
  });

  it('decodes BTHome v2 temperature and open-door binary sensor on 0xFCD2', () => {
    // 0x40 = BTHome v2 unencrypted; 0x02 (temperature, sint16 * 0.01) = 23.45C (0x29, 0x09); 0x1A (door) = 0x01 (Open)
    const bthome = decodeBlePayloads({
      mfgRecords: [],
      serviceData: [{ uuid: 'FCD2', dataHex: '400229091A01' }],
      serviceUuids: ['FCD2'],
    });
    expect(bthome.protocols).toContain('BTHome v2');
    expect(bthome.fields.some((f) => f.label === 'Temperature' && f.value.includes('23.45'))).toBe(true);
    expect(bthome.fields.some((f) => f.label === 'Door' && f.value === 'Open')).toBe(true);
  });

  it('decodes Google Fast Pair 3-byte model ID on 0xFE2C and Matter commissionable on 0xFFF6', () => {
    const fp = decodeBlePayloads({
      mfgRecords: [],
      serviceData: [
        { uuid: 'FE2C', dataHex: 'CD8256' },
        { uuid: 'FFF6', dataHex: '00F00F41110280' },
      ],
      serviceUuids: ['FE2C', 'FFF6'],
    });
    expect(fp.protocols).toContain('Google Fast Pair');
    expect(fp.protocols).toContain('Matter');
  });
});

describe('Wi-Fi IE & Remote ID Decoders', () => {
  it('decodes RSN WPA2/WPA3 IE and Vendor IEs', () => {
    // Element 48 (0x30) RSN: version 1, group CCMP (00:0F:AC:04), 1 pairwise CCMP, 1 AKM SAE (00:0F:AC:08 -> WPA3)
    // + Element 221 (0xDD) Vendor IE 00:18:0A (Meraki) type 0x01 payload AABB
    const rsnBody = '0100000FAC040100000FAC040100000FAC080000';
    const rsnHex = `30${(rsnBody.length / 2).toString(16).padStart(2, '0')}${rsnBody}`;
    const vendorBody = '00180A01AABB';
    const vendorHex = `DD${(vendorBody.length / 2).toString(16).padStart(2, '0')}${vendorBody}`;

    const parsed = decodeWifiIes(rsnHex + vendorHex);
    expect(parsed.security).toContain('WPA3');
    expect(parsed.vendorIes).toHaveLength(1);
    expect(parsed.vendorIes[0].oui).toBe('00:18:0A');
    expect(parsed.vendorIes[0].type).toBe(1);
  });

  it('decodes ASTM F3411 OpenDroneID Basic ID + Location + Operator over BLE 0xFFFA', () => {
    // Build a 2-message pack (0xF2, size=25 (0x19), count=3): BasicID (type 0), Location (type 1), System (type 4)
    const basic = Buffer.alloc(25, 0);
    basic[0] = 0x02; // type 0, proto 2
    basic[1] = 0x12; // id_type=1 (Serial), ua_type=2 (Multirotor)
    Buffer.from('1581F5BKD2301001', 'ascii').copy(basic, 2);

    const loc = Buffer.alloc(25, 0);
    loc[0] = 0x12; // type 1 (Location)
    loc[1] = 0x20; // status=2 (Airborne), ew=0, speedMult=0
    loc[2] = 90; // heading 90 deg
    loc[3] = 40; // speed 40 * 0.25 = 10 m/s
    loc[4] = 4; // vspeed 2 m/s
    loc.writeInt32LE(Math.round(37.7749 * 1e7), 5);
    loc.writeInt32LE(Math.round(-122.4194 * 1e7), 9);
    loc.writeUInt16LE(Math.round((120 + 1000) / 0.5), 15); // 120m alt

    const sys = Buffer.alloc(25, 0);
    sys[0] = 0x42; // type 4 (System / Operator)
    sys[1] = 0x01;
    sys.writeInt32LE(Math.round(37.772 * 1e7), 2);
    sys.writeInt32LE(Math.round(-122.418 * 1e7), 6);

    const packHeader = Buffer.from([0x0d, 0x01, 0xf2, 25, 3]);
    const fullHex = Buffer.concat([packHeader, basic, loc, sys]).toString('hex').toUpperCase();

    const drone = decodeRemoteId({
      serviceData: [{ uuid: 'FFFA', dataHex: fullHex }],
      vendorIes: [],
      now: 1_700_000_000_000,
    });
    expect(drone).not.toBeNull();
    expect(drone!.uasId).toBe('1581F5BKD2301001');
    expect(drone!.lat).toBeCloseTo(37.7749, 4);
    expect(drone!.lon).toBeCloseTo(-122.4194, 4);
    expect(drone!.altM).toBeCloseTo(120, 1);
    expect(drone!.speedMps).toBeCloseTo(10, 1);
    expect(drone!.headingDeg).toBe(90);
    expect(drone!.operatorLat).toBeCloseTo(37.772, 3);
    expect(drone!.operatorLon).toBeCloseTo(-122.418, 3);
  });
});
