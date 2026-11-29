import { describe, expect, it } from 'vitest';
import { TrustedNetworksWatcher } from '../src/watchers/trustedNetworks.ts';
import { FloodMonitor } from '../src/watchers/floodMonitor.ts';
import { TrackerAndDroneWatcher } from '../src/watchers/trackerAndDroneWatch.ts';

describe('TrustedNetworksWatcher', () => {
  it('learns trusted BSSIDs, detects Open Evil Twin downgrades, rogue BSSIDs when frozen, and gateway MAC changes', () => {
    const watcher = new TrustedNetworksWatcher();
    const t0 = 1_700_000_000_000;
    watcher.trustSsid('HomeFiber', { label: 'Home', freezeAfterInitial: false, now: t0 });

    // Initial legitimate WPA3 sighting learns BSSID + OUI
    const a1 = watcher.observeWifi({
      ssid: 'HomeFiber',
      bssid: 'AA:BB:CC:11:22:33',
      security: 'WPA3-SAE',
      rssi: -52,
      now: t0 + 1000,
    });
    expect(a1).toHaveLength(0);

    // Evil Twin broadcasting same SSID as OPEN immediately triggers critical alert
    const a2 = watcher.observeWifi({
      ssid: 'HomeFiber',
      bssid: 'DE:AD:BE:EF:00:01',
      security: 'OPEN',
      rssi: -48,
      now: t0 + 2000,
    });
    expect(a2.length).toBeGreaterThan(0);
    expect(a2[0].kind).toBe('trusted_network');
    expect(a2[0].severity).toBe('critical');

    // Freeze learning, then introduce an unlearned WPA3 BSSID -> triggers rogue BSSID warning
    watcher.setLearningFrozen('HomeFiber', true);
    const a3 = watcher.observeWifi({
      ssid: 'HomeFiber',
      bssid: '99:88:77:66:55:44',
      security: 'WPA3-SAE',
      rssi: -60,
      now: t0 + 3000,
    });
    expect(a3.some((al) => al.title.toLowerCase().includes('unlearned'))).toBe(true);

    // Gateway MAC sentinel: first learn gateway MAC, then swap it
    expect(
      watcher.observeGateway({
        connectedSsid: 'HomeFiber',
        gatewayIp: '192.168.1.1',
        gatewayMac: 'AA:BB:CC:00:00:01',
        now: t0 + 4000,
      }),
    ).toBeNull();

    const gwAlert = watcher.observeGateway({
      connectedSsid: 'HomeFiber',
      gatewayIp: '192.168.1.1',
      gatewayMac: 'EE:FF:00:11:22:99',
      now: t0 + 5000,
    });
    expect(gwAlert).not.toBeNull();
    expect(gwAlert!.kind).toBe('gateway_arp');
  });
});

describe('FloodMonitor', () => {
  it('detects BLE pairing floods at tight median RSSI, quarantines burst keys, and detects beacon/deauth floods', () => {
    const monitor = new FloodMonitor();
    const t0 = 1_700_000_000_000;

    let floodAlert = null;
    for (let i = 0; i < 8; i++) {
      const key = `BLE:RAND-${i}`;
      const res = monitor.observeBleArrival({
        key,
        isNew: true,
        randomized: true,
        pairingFamily: 'Apple Proximity',
        hasLocalName: false,
        rssi: -52 + (i % 3),
        now: t0 + i * 400,
      });
      if (res) floodAlert = res;
    }

    expect(floodAlert).not.toBeNull();
    expect(floodAlert!.kind).toBe('pairing_flood');
    expect(monitor.isQuarantined('BLE:RAND-0')).toBe(true);

    // Wi-Fi Beacon flood: 10 brand-new SSIDs in one scan at ~ -55 dBm
    const beaconScan = Array.from({ length: 10 }, (_, idx) => ({
      key: `WIFI:FA:KE:00:00:00:0${idx}`,
      ssid: `RickRoll-Line-${idx}`,
      isNew: true,
      rssi: -55 + (idx % 2),
    }));
    const wifiFlood = monitor.observeWifiBatch(beaconScan, t0 + 5000);
    expect(wifiFlood).not.toBeNull();
    expect(wifiFlood!.kind).toBe('wifi_beacon_flood');

    // 802.11 Deauth burst
    const deauth = monitor.observeDeauthBurst({
      bssid: 'AA:BB:CC:11:22:33',
      count: 12,
      channel: 6,
      now: t0 + 6000,
    });
    expect(deauth).not.toBeNull();
    expect(deauth!.kind).toBe('deauth_flood');
  });
});

describe('TrackerAndDroneWatcher', () => {
  it('alerts on separated trackers persisting past threshold (ignoring mine) and detects drone perimeter + swarms', () => {
    const watcher = new TrackerAndDroneWatcher();
    const t0 = 1_700_000_000_000;

    // Mine separated tag should NOT alert
    expect(
      watcher.evaluateTrackers(
        [
          {
            key: 'BLE:MY-AIRTAG',
            title: 'My Keys',
            separatedTracker: true,
            mine: true,
            firstSeen: t0,
            lastSeen: t0 + 35 * 60_000,
            hitCount: 50,
            rssi: -58,
          },
        ],
        { trackerPersistMin: 30, now: t0 + 35 * 60_000 },
      ),
    ).toHaveLength(0);

    // Unknown separated tag persisting 35 min -> alerts!
    const trackerAlerts = watcher.evaluateTrackers(
      [
        {
          key: 'BLE:UNK-AIRTAG',
          title: 'Separated Find My Tag',
          separatedTracker: true,
          mine: false,
          firstSeen: t0,
          lastSeen: t0 + 35 * 60_000,
          hitCount: 44,
          rssi: -55,
        },
      ],
      { trackerPersistMin: 30, now: t0 + 35 * 60_000 },
    );
    expect(trackerAlerts).toHaveLength(1);
    expect(trackerAlerts[0].kind).toBe('separated_tracker');

    // Drone perimeter (operator at 37.7749, -122.4194; 3 drones within ~150m)
    const op = { lat: 37.7749, lon: -122.4194 };
    const droneAlerts = watcher.evaluateDrones(
      [
        { key: 'BLE:D1', uasId: 'UAS-1', lat: 37.7755, lon: -122.4194, emergency: false },
        { key: 'BLE:D2', uasId: 'UAS-2', lat: 37.7752, lon: -122.4191, emergency: false },
        { key: 'BLE:D3', uasId: 'UAS-3', lat: 37.7750, lon: -122.4190, emergency: true },
      ],
      {
        operator: op,
        perimeterM: 250,
        swarmCount: 3,
        swarmWindowSec: 120,
        now: t0 + 10_000,
      },
    );
    expect(droneAlerts.some((a) => a.kind === 'drone_perimeter')).toBe(true);
    expect(droneAlerts.some((a) => a.kind === 'drone_swarm')).toBe(true);
  });
});
