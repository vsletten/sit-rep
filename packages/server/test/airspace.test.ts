import { describe, expect, it } from 'vitest';
import type { OverheadAircraft } from '@sit-rep/shared';
import {
  AirspaceService,
  classifyAircraftFlags,
  evaluateOrbitingPattern,
  parsePlaneAlertCsv,
  shortestAngleDelta,
} from '../src/airspace/airspaceService.ts';

describe('AirspaceService & orbiting aircraft detector', () => {
  it('computes shortest angle deltas across north wraparound', () => {
    expect(shortestAngleDelta(350, 10)).toBe(20);
    expect(shortestAngleDelta(10, 350)).toBe(-20);
  });

  it('detects circling / loitering aircraft over a tight neighborhood radius', () => {
    const svc = new AirspaceService();
    const baseAt = 1_700_000_000_000;
    const headings = [0, 60, 120, 180, 240, 300, 10];
    let latest: OverheadAircraft[] = [];
    for (let i = 0; i < headings.length; i++) {
      const rad = (headings[i] * Math.PI) / 180;
      latest = svc.ingestRawAircraft(
        [
          {
            hex: 'A12345',
            flight: 'GUARD1 ',
            category: 'A7',
            dbFlags: 2,
            alt_baro: 1400,
            gs: 75,
            track: headings[i],
            lat: 47.61 + Math.sin(rad) * 0.008,
            lon: -122.2 + Math.cos(rad) * 0.008,
          },
          {
            // High-altitude commercial liner — should be filtered out by default
            hex: 'A99999',
            flight: 'DAL123',
            category: 'A3',
            alt_baro: 36000,
            gs: 460,
            track: 90,
            lat: 47.62,
            lon: -122.15 + i * 0.02,
          },
        ],
        47.61,
        -122.2,
        baseAt + i * 10_000,
      );
    }

    expect(latest).toHaveLength(1);
    expect(latest[0].hex).toBe('A12345');
    expect(latest[0].isCircling).toBe(true);
    expect(latest[0].cumulativeTurnDeg).toBeGreaterThanOrEqual(300);
    expect(latest[0].flagTags).toContain('Circling');
    expect(latest[0].flagTags).toContain('Gov / Law Enforcement');
  });

  it('does not flag straight-line flights as circling', () => {
    const res = evaluateOrbitingPattern([
      { at: 1000, lat: 47.6, lon: -122.3, altFt: 4500, trackDeg: 90 },
      { at: 2000, lat: 47.6, lon: -122.25, altFt: 4500, trackDeg: 91 },
      { at: 3000, lat: 47.6, lon: -122.2, altFt: 4500, trackDeg: 89 },
      { at: 4000, lat: 47.6, lon: -122.15, altFt: 4500, trackDeg: 90 },
    ]);
    expect(res.isCircling).toBe(false);
  });

  it('parses plane-alert-db CSV and classifies military/PIA/LADD flags', () => {
    const csv = [
      'ICAO,Registration,Operator,Type,ICAO Type,Tag1,Tag2,Tag3,Category',
      'AE1234,01-0041,"US Air Force",Boeing C-32A,B752,Mil,Gov,,Military',
      'A8B9C0,N911KC,"King County Sheriff",Bell 407,B407,Police,,,Law Enforcement',
    ].join('\n');
    const db = parsePlaneAlertCsv(csv);
    expect(db.get('A8B9C0')?.operator).toBe('King County Sheriff');
    const flags = classifyAircraftFlags(
      { hex: 'A8B9C0', dbFlags: 4 | 8, category: 'A7', alt_baro: 1200 },
      db.get('A8B9C0'),
    );
    expect(flags.isInteresting).toBe(true);
    expect(flags.flagTags).toContain('PIA Privacy');
    expect(flags.flagTags).toContain('LADD Blocked');
    expect(flags.flagTags).toContain('Gov / Law Enforcement');
  });
});
