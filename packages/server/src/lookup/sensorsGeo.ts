import fs from 'node:fs';
import zlib from 'node:zlib';
import type { FixedSensorFeature } from '@sit-rep/shared';

interface RawGeoJsonFeature {
  id?: string | number;
  geometry?: {
    type?: string;
    coordinates?: [number, number];
  };
  properties?: Record<string, unknown>;
}

export class SensorsGeoIndex {
  private readonly items: FixedSensorFeature[];

  private constructor(items: FixedSensorFeature[]) {
    this.items = items;
  }

  static fromGzipFile(filePath: string): SensorsGeoIndex {
    const gz = fs.readFileSync(filePath);
    const jsonText = zlib.gunzipSync(gz).toString('utf8');
    const parsed = JSON.parse(jsonText) as { features?: RawGeoJsonFeature[] };
    const features = parsed.features ?? [];
    const items: FixedSensorFeature[] = [];
    for (let i = 0; i < features.length; i++) {
      const f = features[i];
      const coords = f.geometry?.coordinates;
      if (!coords || coords.length < 2) continue;
      const lon = Number(coords[0]);
      const lat = Number(coords[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const props = f.properties ?? {};
      items.push({
        id: String(f.id ?? props.id ?? `sensor-${i}`),
        lat,
        lon,
        kind: String(props['surveillance:type'] ?? props.man_made ?? props.kind ?? 'camera'),
        operator: props.operator ? String(props.operator) : undefined,
        manufacturer: props.manufacturer ? String(props.manufacturer) : undefined,
        direction: props['camera:direction']
          ? String(props['camera:direction'])
          : props.direction
            ? String(props.direction)
            : undefined,
      });
    }
    return new SensorsGeoIndex(items);
  }

  get count(): number {
    return this.items.length;
  }

  inBounds(
    minLat: number,
    minLon: number,
    maxLat: number,
    maxLon: number,
    limit = 600,
  ): FixedSensorFeature[] {
    const out: FixedSensorFeature[] = [];
    for (let i = 0; i < this.items.length; i++) {
      const pt = this.items[i];
      if (pt.lat >= minLat && pt.lat <= maxLat && pt.lon >= minLon && pt.lon <= maxLon) {
        out.push(pt);
        if (out.length >= limit) break;
      }
    }
    return out;
  }
}
