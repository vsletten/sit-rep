import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { RadioDb, isRandomizedMac } from '../src/lookup/radioDb.ts';
import { SensorsGeoIndex } from '../src/lookup/sensorsGeo.ts';
import { SignatureEngine } from '../src/signatures/signatureEngine.ts';

const ASSETS_DIR = path.resolve(__dirname, '../../../assets');

describe('RadioDb (SPLK v1 binary lookup)', () => {
  const db = RadioDb.fromFile(path.join(ASSETS_DIR, 'radiodb.bin'));

  it('loads radiodb.bin and resolves Bluetooth SIG company IDs and 16-bit UUIDs', () => {
    expect(db.builtYmd).toBeGreaterThan(20240000);
    expect(db.company(0x004c)?.toLowerCase()).toContain('apple');
    expect(db.company(0x0006)?.toLowerCase()).toContain('microsoft');
    expect(db.company(0x00e0)?.toLowerCase()).toContain('google');
    expect(db.serviceUuid('180F')?.toLowerCase()).toContain('battery');
    expect(db.serviceUuid('FE2C')?.toLowerCase()).toContain('google');
    expect(db.serviceUuid('0000FCD2-0000-1000-8000-00805F9B34FB')).toContain('BTHome');
  });

  it('resolves IEEE OUIs and suppresses phone-house vendors on randomized MACs', () => {
    expect(isRandomizedMac('DA:A1:19:01:02:03')).toBe(true);
    expect(isRandomizedMac('AC:CC:8E:11:22:33')).toBe(false);
    // AC:CC:8E is Axis Communications AB
    expect(db.vendorForMac('AC:CC:8E:11:22:33')?.toLowerCase()).toContain('axis');
  });
});

describe('SensorsGeoIndex (fieldwatch-sensors.geojson.gz)', () => {
  it('loads gzipped sensor GeoJSON and queries bounding boxes', () => {
    const geo = SensorsGeoIndex.fromGzipFile(path.join(ASSETS_DIR, 'fieldwatch-sensors.geojson.gz'));
    expect(geo.count).toBeGreaterThan(100);
    // Query a huge US bbox to verify features come back with valid lat/lon
    const hits = geo.inBounds(25, -125, 49, -66, 50);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.length).toBeLessThanOrEqual(50);
    expect(hits[0].lat).toBeGreaterThanOrEqual(25);
  });
});

describe('SignatureEngine (RSI-1 364 catalog)', () => {
  const engine = SignatureEngine.fromRsiFile(path.join(ASSETS_DIR, 'fieldwatch-signatures.rsi'));

  it('loads 364 stock signatures and matches Wi-Fi, BLE, and LAN sightings', () => {
    expect(engine.getFleets().length).toBeGreaterThanOrEqual(360);

    // Flipper Zero BLE name / UUID match
    const flipperHits = engine.match({
      kind: 'BLE',
      address: '80:E1:26:AA:BB:CC',
      name: 'Flipper Dev',
      serviceUuids: ['308A'],
      mfgRecords: [],
      serviceData: [],
      vendorIes: [],
    });
    expect(flipperHits.map((f) => f.id)).toContain('fleet-flipper');
    expect(flipperHits.some((f) => f.attentionNote.length > 0)).toBe(true);

    // Axis camera via LAN OUI match
    const axisHits = engine.match({
      kind: 'LAN',
      address: 'AC:CC:8E:40:50:60',
      name: 'axis-m1065',
      serviceUuids: [],
      mfgRecords: [],
      serviceData: [],
      vendorIes: [],
    });
    expect(axisHits.map((f) => f.id)).toContain('fleet-axis');

    // Drops AirTag hit when Apple Continuity Nearby Info (0x10) is also present without FD44
    const iphoneHits = engine.match({
      kind: 'BLE',
      address: '5A:11:22:33:44:55',
      name: '',
      serviceUuids: [],
      mfgRecords: [
        { companyId: 0x004c, dataHex: '12191000112233445566778899AABBCCDDEEFF00112233445566771005011C112233' },
      ],
      serviceData: [],
      vendorIes: [],
    });
    expect(iphoneHits.map((f) => f.id)).not.toContain('fleet-airtag');

    // Keeps AirTag when FD44 Find My accessory UUID is advertised
    const airtagHits = engine.match({
      kind: 'BLE',
      address: 'DF:11:22:33:44:55',
      name: '',
      serviceUuids: ['FD44'],
      mfgRecords: [{ companyId: 0x004c, dataHex: '12191000112233445566778899AABBCCDDEEFF001122334455' }],
      serviceData: [],
      vendorIes: [],
    });
    expect(airtagHits.map((f) => f.id)).toContain('fleet-airtag');
  });
});
