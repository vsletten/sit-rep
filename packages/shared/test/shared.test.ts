import { describe, expect, it } from 'vitest';
import {
  redactIdentifier,
  redactPromptText,
  matchesFilter,
  type Sighting,
  type FilterQuery,
} from '../src/index.ts';

describe('Privacy Redactor', () => {
  it('masks lower 3 octets of MACs and BSSIDs while preserving OUI prefix', () => {
    expect(redactIdentifier('EC:71:DB:44:5A:91', true)).toBe('EC:71:DB:**:**:**');
    expect(redactIdentifier('ec:71:db:44:5a:91', false)).toBe('ec:71:db:44:5a:91');
  });

  it('redacts MACs, UAS serials, and exact GPS coordinates in prompt text', () => {
    const raw =
      'AP EC:71:DB:44:5A:91 heard near 37.774929, -122.419416 with UAS 1581F5BKD23010012345';
    const masked = redactPromptText(raw, {
      enabled: true,
      macs: ['EC:71:DB:44:5A:91'],
      uasIds: ['1581F5BKD23010012345'],
    });
    expect(masked).toContain('EC:71:DB:**:**:**');
    expect(masked).not.toContain('44:5A:91');
    expect(masked).not.toContain('1581F5BKD23010012345');
    expect(masked).toContain('UAS-[REDACTED-1]');
    expect(masked).not.toContain('37.774929');
    expect(masked).toContain('37.77**, -122.42**');
  });
});

describe('FilterEngine', () => {
  const now = 1_700_000_600_000;
  const sampleWifi: Sighting = {
    key: 'WIFI:EC:71:DB:44:5A:91',
    kind: 'WIFI',
    address: 'EC:71:DB:44:5A:91',
    randomized: false,
    title: 'Flock-5A91',
    subtitle: 'Flock Safety',
    vendor: 'Flock Safety',
    rssi: -61,
    minRssi: -68,
    maxRssi: -59,
    noise: -92,
    snr: 31,
    channel: 6,
    band: '2.4GHz',
    security: 'WPA2-PSK',
    firstSeen: now - 120_000,
    lastSeen: now - 2_000,
    hitCount: 18,
    gone: false,
    fleetIds: ['fleet-flock-safety'],
    fleetNames: ['Flock Safety Cameras'],
    classes: ['SURVEILLANCE'],
    extraAttention: true,
    attentionNotes: [{ fleetName: 'Flock Safety Cameras', note: 'ALPR camera family.' }],
    decodedFields: [],
    protocols: ['WPA2'],
    rssiHistory: [{ at: now - 2_000, rssi: -61 }],
    mine: false,
    bookmarked: false,
  };

  it('filters by radio kind, minRssi, extraAttention, and text query', () => {
    const q1: FilterQuery = { kinds: ['WIFI'], minRssi: -65, extraAttentionOnly: true };
    expect(matchesFilter(sampleWifi, q1, now)).toBe(true);

    const q2: FilterQuery = { kinds: ['BLE'] };
    expect(matchesFilter(sampleWifi, q2, now)).toBe(false);

    const q3: FilterQuery = { minRssi: -55 };
    expect(matchesFilter(sampleWifi, q3, now)).toBe(false);

    const q4: FilterQuery = { search: 'alpr' };
    expect(matchesFilter(sampleWifi, q4, now)).toBe(true);
  });

  it('excludes mine when hideMine is enabled and filters newWithinSec', () => {
    const mineSighting = { ...sampleWifi, mine: true };
    expect(matchesFilter(mineSighting, { hideMine: true }, now)).toBe(false);
    expect(matchesFilter(sampleWifi, { newWithinSec: 300 }, now)).toBe(true);
    expect(matchesFilter(sampleWifi, { newWithinSec: 30 }, now)).toBe(false);
  });
});
