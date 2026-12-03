import { describe, expect, it } from 'vitest';
import { SensorsGeoIndex } from '../src/lookup/sensorsGeo.ts';
import {
  computePointExposure,
  isPointInSensorSightline,
  scoreRouteGeometry,
} from '../src/lookup/exposureService.ts';

function makeIndexFromFeatures(features: unknown[]): SensorsGeoIndex {
  const idx = SensorsGeoIndex.fromGzipFile('/nonexistent-base-file');
  const fc = Buffer.from(JSON.stringify({ type: 'FeatureCollection', features }), 'utf8');
  idx.loadPlateReadersBuffer(fc);
  return idx;
}

describe('ExposureService — sightline & clean route audit', () => {
  it('checks camera FOV sightline containment and radius counts', () => {
    const idx = makeIndexFromFeatures([
      {
        id: 'alpr-1',
        geometry: { type: 'Point', coordinates: [-122.2, 47.61] },
        properties: { kind: 'plate', brand: 'Flock Safety', direction: '0' }, // Facing North
      },
      {
        id: 'cam-2',
        geometry: { type: 'Point', coordinates: [-122.2, 47.614] },
        properties: { kind: 'camera' },
      },
    ]);

    // 30m directly north of alpr-1 -> inside North FOV cone!
    const north = computePointExposure(idx, 47.61027, -122.2);
    expect(north.inSightlineCount).toBe(1);
    expect(north.within500m.plate).toBe(1);
    expect(north.within500m.camera).toBe(1);

    // 35m directly south of alpr-1 -> behind North-facing cone
    expect(
      isPointInSensorSightline(
        { id: 'a', lat: 47.61, lon: -122.2, kind: 'plate', facings: [0] },
        47.60968,
        -122.2,
      ),
    ).toBe(false);
  });

  it('scores ALPR hits along a route corridor and prefers the cleaner path', () => {
    const idx = makeIndexFromFeatures([
      {
        id: 'alpr-north-1',
        geometry: { type: 'Point', coordinates: [-122.2, 47.615] },
        properties: { kind: 'plate', brand: 'Flock Safety' },
      },
      {
        id: 'alpr-north-2',
        geometry: { type: 'Point', coordinates: [-122.195, 47.615] },
        properties: { kind: 'plate', brand: 'Flock Safety' },
      },
    ]);

    const dirtyRoute: Array<[number, number]> = [
      [-122.205, 47.615],
      [-122.19, 47.615],
    ];
    const cleanRoute: Array<[number, number]> = [
      [-122.205, 47.615],
      [-122.205, 47.61],
      [-122.19, 47.61],
      [-122.19, 47.615],
    ];

    const dirty = scoreRouteGeometry(idx, dirtyRoute);
    const clean = scoreRouteGeometry(idx, cleanRoute);
    expect(dirty.counts.plate).toBe(2);
    expect(dirty.exposureScore).toBe(10);
    expect(clean.counts.plate).toBe(0);
    expect(clean.exposureScore).toBe(0);
  });
});
