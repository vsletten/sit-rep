import fs from 'node:fs';
import zlib from 'node:zlib';
import type { FixedSensorFeature, FixedSensorKind, FixedSensorStats } from '@sit-rep/shared';

export const PLATE_READERS_URL = 'https://data.dontgetflocked.com/cameras.geojson.gz';

interface RawGeoJsonFeature {
  id?: string | number;
  geometry?: {
    type?: string;
    coordinates?: [number, number];
  };
  properties?: Record<string, unknown>;
}

const CARDINALS: Record<string, number> = {
  N: 0,
  NNE: 22,
  NE: 45,
  ENE: 67,
  E: 90,
  ESE: 112,
  SE: 135,
  SSE: 157,
  S: 180,
  SSW: 202,
  SW: 225,
  WSW: 247,
  W: 270,
  WNW: 292,
  NW: 315,
  NNW: 337,
};

export function parseFacings(raw: unknown): number[] {
  if (Array.isArray(raw)) {
    return raw
      .map((n) => Number(n))
      .filter((n) => Number.isFinite(n) && n >= 0 && n <= 360)
      .map((n) => Math.round(n) % 360);
  }
  if (raw === undefined || raw === null) return [];
  const text = String(raw).trim();
  if (!text || text === '-1' || text === '0-360' || text.toLowerCase() === 'all') return [];

  const out: number[] = [];
  for (const part of text.split(/[;,/]+/)) {
    const token = part.trim().toUpperCase();
    if (!token || token.includes('-')) continue;
    if (token in CARDINALS) {
      out.push(CARDINALS[token]);
      continue;
    }
    const num = Number(token);
    if (Number.isFinite(num) && num >= 0 && num <= 360) {
      out.push(Math.round(num) % 360);
    }
  }
  return Array.from(new Set(out));
}

function normalizeKind(raw: unknown, fallback: FixedSensorKind): FixedSensorKind {
  const s = String(raw ?? '').toLowerCase().trim();
  if (s === 'plate' || s === 'alpr' || s === 'lpr' || s.includes('plate')) return 'plate';
  if (s === 'speed' || s === 'speed_camera' || s === 'maxspeed') return 'speed';
  if (s === 'red' || s === 'traffic_signals' || s.includes('red_light')) return 'red';
  if (s === 'gunshot' || s === 'shotspotter' || s.includes('acoustic')) return 'gunshot';
  if (s === 'camera' || s === 'cctv') return 'camera';
  return fallback;
}

function parseGeoJsonBuffer(
  buf: Buffer,
  defaultKind: FixedSensorKind,
  idPrefix: string,
): FixedSensorFeature[] {
  const isGzip = buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b;
  const jsonText = (isGzip ? zlib.gunzipSync(buf) : buf).toString('utf8');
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
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) continue;

    const props = (f.properties ?? {}) as Record<string, unknown>;
    const tags = (props.tags && typeof props.tags === 'object'
      ? (props.tags as Record<string, unknown>)
      : {}) as Record<string, unknown>;

    const kind = normalizeKind(
      props.kind ?? props['surveillance:type'] ?? tags['surveillance:type'] ?? tags.enforcement,
      defaultKind,
    );

    const rawDir =
      props.directions ??
      props['camera:direction'] ??
      props.direction ??
      tags['camera:direction'] ??
      tags.direction;
    const facings = kind === 'gunshot' ? [] : parseFacings(rawDir);

    const brand = (props.brand ?? tags.brand) ? String(props.brand ?? tags.brand) : undefined;
    const manufacturer =
      props.manufacturer ?? tags.manufacturer
        ? String(props.manufacturer ?? tags.manufacturer)
        : undefined;
    const operator =
      props.operator ?? tags.operator ? String(props.operator ?? tags.operator) : undefined;

    items.push({
      id: `${idPrefix}-${String(f.id ?? props.osmId ?? props.id ?? i)}`,
      lat,
      lon,
      kind,
      brand,
      manufacturer,
      operator,
      facings,
      direction: facings.length > 0 ? facings.join('° / ') + '°' : undefined,
    });
  }
  return items;
}

export class SensorsGeoIndex {
  private baseItems: FixedSensorFeature[] = [];
  private plateItems: FixedSensorFeature[] = [];
  private sortedItems: FixedSensorFeature[] = [];
  private platesUpdatedAt: number | null = null;
  private stats: FixedSensorStats = {
    total: 0,
    plate: 0,
    camera: 0,
    speed: 0,
    red: 0,
    gunshot: 0,
    platesLoaded: false,
    platesUpdatedAt: null,
  };

  private constructor(baseItems: FixedSensorFeature[], plateItems: FixedSensorFeature[] = [], platesUpdatedAt: number | null = null) {
    this.baseItems = baseItems;
    this.plateItems = plateItems;
    this.platesUpdatedAt = platesUpdatedAt;
    this.rebuildIndex();
  }

  static fromGzipFile(otherPath: string, plateReadersPath?: string): SensorsGeoIndex {
    const baseItems = fs.existsSync(otherPath)
      ? parseGeoJsonBuffer(fs.readFileSync(otherPath), 'camera', 'osm')
      : [];
    let plateItems: FixedSensorFeature[] = [];
    let platesUpdatedAt: number | null = null;
    if (plateReadersPath && fs.existsSync(plateReadersPath)) {
      try {
        plateItems = parseGeoJsonBuffer(fs.readFileSync(plateReadersPath), 'plate', 'alpr');
        platesUpdatedAt = fs.statSync(plateReadersPath).mtimeMs;
      } catch {
        plateItems = [];
      }
    }
    return new SensorsGeoIndex(baseItems, plateItems, platesUpdatedAt);
  }

  loadPlateReadersBuffer(buf: Buffer, updatedAt = Date.now()): FixedSensorStats {
    this.plateItems = parseGeoJsonBuffer(buf, 'plate', 'alpr');
    this.platesUpdatedAt = updatedAt;
    this.rebuildIndex();
    return this.getStats();
  }

  async downloadPlateReaders(destPath: string): Promise<FixedSensorStats> {
    const resp = await fetch(PLATE_READERS_URL, {
      headers: { 'User-Agent': 'sit-rep/0.1 (passive-rf-map)' },
      signal: AbortSignal.timeout(90_000),
    });
    if (!resp.ok) {
      throw new Error(`Plate readers download failed: HTTP ${resp.status}`);
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    const parsed = parseGeoJsonBuffer(buf, 'plate', 'alpr');
    if (parsed.length === 0) {
      throw new Error('Downloaded plate readers file contained 0 features');
    }
    fs.writeFileSync(destPath, buf);
    this.plateItems = parsed;
    this.platesUpdatedAt = Date.now();
    this.rebuildIndex();
    return this.getStats();
  }

  private rebuildIndex(): void {
    const merged = [...this.baseItems, ...this.plateItems];
    merged.sort((a, b) => a.lat - b.lat);
    this.sortedItems = merged;

    const counts: FixedSensorStats = {
      total: merged.length,
      plate: 0,
      camera: 0,
      speed: 0,
      red: 0,
      gunshot: 0,
      platesLoaded: this.plateItems.length > 0,
      platesUpdatedAt: this.platesUpdatedAt,
    };
    for (const it of merged) {
      counts[it.kind] += 1;
    }
    this.stats = counts;
  }

  get count(): number {
    return this.sortedItems.length;
  }

  getStats(): FixedSensorStats {
    return { ...this.stats };
  }

  private lowerBoundLat(targetLat: number): number {
    let lo = 0;
    let hi = this.sortedItems.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.sortedItems[mid].lat < targetLat) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  inBounds(
    minLat: number,
    minLon: number,
    maxLat: number,
    maxLon: number,
    limit = 650,
    kinds?: FixedSensorKind[],
  ): FixedSensorFeature[] {
    const kindSet = kinds && kinds.length > 0 ? new Set(kinds) : null;
    const out: FixedSensorFeature[] = [];
    const startIdx = this.lowerBoundLat(minLat);

    for (let i = startIdx; i < this.sortedItems.length; i++) {
      const pt = this.sortedItems[i];
      if (pt.lat > maxLat) break;
      if (pt.lon < minLon || pt.lon > maxLon) continue;
      if (kindSet && !kindSet.has(pt.kind)) continue;
      out.push(pt);
      if (out.length >= limit) break;
    }
    return out;
  }
}
