import { describe, expect, it } from 'vitest';
import type { Sighting } from '@sit-rep/shared';
import { SqliteStore } from '../src/storage/sqliteStore.ts';
import { CoTravelerWatcher } from '../src/watchers/coTravelerWatcher.ts';

function makeSighting(overrides: Partial<Sighting> = {}): Sighting {
  return {
    key: 'BLE:AA:BB:CC:DD:EE:FF',
    kind: 'BLE',
    address: 'AA:BB:CC:DD:EE:FF',
    randomized: false,
    title: 'Unknown Car Hotspot',
    subtitle: 'Bluetooth LE',
    rssi: -64,
    minRssi: -70,
    maxRssi: -60,
    firstSeen: 1000,
    lastSeen: 10_000,
    hitCount: 5,
    gone: false,
    fleetIds: [],
    fleetNames: [],
    classes: [],
    extraAttention: false,
    attentionNotes: [],
    decodedFields: [],
    protocols: [],
    rssiHistory: [],
    mine: false,
    bookmarked: false,
    ...overrides,
  };
}

describe('Chasing Your Tail — CoTravelerWatcher', () => {
  it('flags an unfamiliar device observed across multiple distinct GPS locations > 500m apart', () => {
    const store = new SqliteStore(':memory:');
    const watcher = new CoTravelerWatcher();
    const now = Date.now();

    // Location A: Bellevue downtown
    store.recordPlaceVisit('BLE:AA:BB:CC:DD:EE:FF', 47.6101, -122.2015, 'Downtown Bellevue', now - 60_000);
    // Location B: Redmond (several km away)
    store.recordPlaceVisit('BLE:AA:BB:CC:DD:EE:FF', 47.6739, -122.1215, 'Redmond Town Center', now);

    // Device with tiny GPS jitter at only one spot (should NOT flag)
    store.recordPlaceVisit('BLE:11:22:33:44:55:66', 47.6101, -122.2015, 'Home', now - 30_000);
    store.recordPlaceVisit('BLE:11:22:33:44:55:66', 47.6106, -122.2018, 'Home', now);

    // User's own device (marked mine -> should NOT flag)
    store.recordPlaceVisit('WIFI:22:33:44:55:66:77', 47.6101, -122.2015, 'Bellevue', now - 60_000);
    store.recordPlaceVisit('WIFI:22:33:44:55:66:77', 47.6739, -122.1215, 'Redmond', now);

    const multi = store.getMultiPlaceDevices(2, 86_400_000, now);
    const { findings, alerts } = watcher.evaluate(
      [
        makeSighting({ key: 'BLE:AA:BB:CC:DD:EE:FF', lastSeen: now }),
        makeSighting({ key: 'BLE:11:22:33:44:55:66', title: 'Neighbor TV', lastSeen: now }),
        makeSighting({ key: 'WIFI:22:33:44:55:66:77', kind: 'WIFI', title: 'My iPhone Hotspot', mine: true, lastSeen: now }),
      ],
      multi,
      { now },
    );

    expect(findings).toHaveLength(1);
    expect(findings[0].deviceKey).toBe('BLE:AA:BB:CC:DD:EE:FF');
    expect(findings[0].distinctPlaces).toBe(2);
    expect(findings[0].maxSpreadMeters).toBeGreaterThan(5000);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].kind).toBe('co_traveler');
    expect(alerts[0].severity).toBe('critical');
  });
});
