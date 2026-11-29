import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { SqliteStore, computeSitDiff, formatCotXml } from '../src/storage/sqliteStore.ts';
import { SitRepEngine } from '../src/engine/liveEngine.ts';
import { AnalystService, parseHeuristicFilter } from '../src/llm/analyst.ts';

const ASSETS_DIR = path.resolve(__dirname, '../../../assets');

describe('SqliteStore, SitDiff, Fieldwatch Import & ATAK CoT', () => {
  it('persists Sits, pins Baselines, diffs two Sits, exports CoT/Markdown, and imports Fieldwatch JSON', () => {
    const store = new SqliteStore(':memory:');
    const baseSit = store.createSit('Home Baseline', 1_700_000_000_000, 'Office');
    store.setBaseline(baseSit.id);

    store.saveSitSighting(baseSit.id, {
      key: 'WIFI:AA:BB:CC:11:22:33',
      kind: 'WIFI',
      address: 'AA:BB:CC:11:22:33',
      randomized: false,
      title: 'HomeNet',
      subtitle: 'Ubiquiti Inc',
      rssi: -52,
      minRssi: -55,
      maxRssi: -50,
      firstSeen: 1_700_000_000_000,
      lastSeen: 1_700_000_060_000,
      hitCount: 12,
      gone: false,
      fleetIds: ['fleet-ubiquiti'],
      fleetNames: ['Ubiquiti'],
      classes: ['ISP'],
      extraAttention: false,
      attentionNotes: [],
      decodedFields: [],
      protocols: ['WPA3'],
      rssiHistory: [],
      mine: true,
      bookmarked: false,
    });
    store.closeSit(baseSit.id, 1_700_000_060_000);

    const sit2 = store.createSit('Evening Check', 1_700_003_600_000, 'Office');
    // Same HomeNet + new Flock camera
    store.saveSitSighting(sit2.id, store.getSitSightings(baseSit.id)[0]);
    store.saveSitSighting(sit2.id, {
      key: 'WIFI:EC:71:DB:44:5A:91',
      kind: 'WIFI',
      address: 'EC:71:DB:44:5A:91',
      randomized: false,
      title: 'Flock-5A91',
      subtitle: 'Flock Safety',
      rssi: -63,
      minRssi: -65,
      maxRssi: -61,
      firstSeen: 1_700_003_610_000,
      lastSeen: 1_700_003_650_000,
      hitCount: 5,
      gone: false,
      fleetIds: ['fleet-flock'],
      fleetNames: ['Flock Safety Cameras'],
      classes: ['SURVEILLANCE'],
      extraAttention: true,
      attentionNotes: [{ fleetName: 'Flock Safety Cameras', note: 'ALPR camera.' }],
      decodedFields: [],
      protocols: ['WPA2'],
      rssiHistory: [],
      mine: false,
      bookmarked: false,
    });

    const diff = computeSitDiff(
      'Home Baseline',
      store.getSitSightings(baseSit.id),
      'Evening Check',
      store.getSitSightings(sit2.id),
    );
    expect(diff.inBoth).toHaveLength(1);
    expect(diff.onlyRight).toHaveLength(1);
    expect(diff.overlapPct).toBe(50);
    expect(diff.exclusiveAttention).toHaveLength(1);

    const md = store.exportSitMarkdown(sit2.id);
    expect(md).toContain('Evening Check');
    expect(md).toContain('Flock-5A91');

    // Import Fieldwatch Android JSON sit export
    const imported = store.importFieldwatchJson({
      sitName: 'Android Walk',
      startedAt: 1_700_010_000_000,
      devices: [
        { kind: 'WIFI', mac: 'AC:CC:8E:01:02:03', name: 'Axis-Lobby', rssi: -67 },
        { kind: 'BLE', mac: 'DF:AA:BB:CC:DD:EE', name: 'Tile Mate', rssi: -72, randomized: true },
      ],
    });
    expect(store.getSitSightings(imported.id)).toHaveLength(2);

    const cot = formatCotXml({
      uid: 'UAS-TEST-1',
      lat: 37.7749,
      lon: -122.4194,
      altM: 95,
      callsign: 'UAS-TEST-1',
    });
    expect(cot).toContain('<event');
    expect(cot).toContain('lat="37.7749"');
  });
});

describe('SitRepEngine & AnalystService', () => {
  it('ingests Wi-Fi, BLE, LAN, and pcap Probe/Station events and builds redacted cloud prompts', () => {
    const store = new SqliteStore(':memory:');
    const engine = new SitRepEngine({
      store,
      assetsDir: ASSETS_DIR,
      enableHostProbes: false,
      enableSimulation: false,
    });

    const t0 = 1_700_000_000_000;
    engine.ingest({
      type: 'location_fix',
      at: t0,
      source: 'corelocation',
      lat: 37.774929,
      lon: -122.419416,
      label: 'San Francisco HQ',
    });

    engine.ingest({
      type: 'wifi_scan',
      at: t0 + 100,
      source: 'corewlan',
      connectedSsid: 'Studio-5G',
      connectedBssid: '78:45:58:10:20:30',
      networks: [
        {
          bssid: '78:45:58:10:20:30',
          ssid: 'Studio-5G',
          rssi: -49,
          noise: -93,
          channel: 36,
          band: '5GHz',
          security: 'WPA3-SAE',
        },
        {
          bssid: 'AC:CC:8E:99:88:77',
          ssid: 'Axis-Cam-Alley',
          rssi: -64,
          noise: -90,
          channel: 6,
          band: '2.4GHz',
          security: 'WPA2-PSK',
        },
      ],
    });

    engine.ingest({
      type: 'lan_snapshot',
      at: t0 + 200,
      source: 'lan_probe',
      gatewayIp: '192.168.1.1',
      gatewayMac: '78:45:58:10:20:30',
      neighbors: [{ ip: '192.168.1.48', mac: 'AC:CC:8E:12:34:56', hostname: 'axis-cam.local' }],
      mdnsServices: [
        {
          ip: '192.168.1.48',
          mac: 'AC:CC:8E:12:34:56',
          serviceType: '_rtsp._tcp',
          instanceName: 'Axis Front Door',
          port: 554,
        },
      ],
    });

    engine.ingest({
      type: 'pcap_frame',
      at: t0 + 300,
      source: 'pcap_80211',
      frameKind: 'probe_request',
      sourceMac: 'DA:A1:19:55:66:77',
      ssid: 'Secret-Lab-WiFi',
      rssi: -66,
      channel: 6,
    });

    const snap = engine.getSnapshot(t0 + 400);
    expect(snap.sightings.length).toBe(4);
    expect(snap.channels.length).toBe(2);
    const axisWifi = snap.sightings.find((s) => s.key === 'WIFI:AC:CC:8E:99:88:77');
    expect(axisWifi?.snr).toBe(26);
    expect(axisWifi?.vendor?.toLowerCase()).toContain('axis');
    expect(axisWifi?.fleetIds).toContain('fleet-axis');

    const probe = snap.sightings.find((s) => s.kind === 'PROBE');
    expect(probe?.probe?.directedSsids).toContain('Secret-Lab-WiFi');

    // Test Analyst prompt redaction in cloud mode vs unredacted in local Ollama mode
    const analyst = new AnalystService(engine, store);
    engine.updateSettings({ llmProvider: 'gemini', redactCloudPayloads: true });
    const cloudPrompt = analyst.buildDevicePrompt('WIFI:AC:CC:8E:99:88:77');
    expect(cloudPrompt).toContain('AC:CC:8E:**:**:**');
    expect(cloudPrompt).not.toContain('99:88:77');
    expect(cloudPrompt).not.toContain('37.774929');

    engine.updateSettings({ llmProvider: 'ollama', redactCloudPayloads: true });
    const localPrompt = analyst.buildDevicePrompt('WIFI:AC:CC:8E:99:88:77');
    expect(localPrompt).toContain('AC:CC:8E:99:88:77');

    // Test deterministic natural-language filter parser
    const parsedFilter = parseHeuristicFilter(
      'non-mine camera or surveillance louder than -70 dBm in last 5 minutes',
    );
    expect(parsedFilter.hideMine).toBe(true);
    expect(parsedFilter.minRssi).toBe(-70);
    expect(parsedFilter.classes).toContain('CAMERA');
    expect(parsedFilter.classes).toContain('SURVEILLANCE');
    expect(parsedFilter.newWithinSec).toBe(300);
  });
});
