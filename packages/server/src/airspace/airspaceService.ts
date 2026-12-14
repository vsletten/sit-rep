import fs from 'node:fs';
import path from 'node:path';
import type { AirspaceResponse, OverheadAircraft } from '@sit-rep/shared';
import { haversineMeters } from '../watchers/trustedNetworks.ts';

const USER_AGENT = 'sit-rep/0.1 (local-macos-situational-awareness)';
const PLANE_ALERT_DB_URL =
  'https://raw.githubusercontent.com/sdr-enthusiasts/plane-alert-db/main/plane-alert-db.csv';

export interface PlaneAlertRecord {
  hex: string;
  registration?: string;
  operator?: string;
  aircraftType?: string;
  category?: string;
  tag1?: string;
}

export interface RawAdsbAircraft {
  hex?: string;
  flight?: string;
  r?: string;
  t?: string;
  desc?: string;
  ownOp?: string;
  category?: string;
  dbFlags?: number;
  alt_baro?: number | 'ground';
  alt_geom?: number;
  gs?: number;
  track?: number;
  baro_rate?: number;
  geom_rate?: number;
  squawk?: string;
  lat?: number;
  lon?: number;
  seen_pos?: number;
}

interface TrackPoint {
  at: number;
  lat: number;
  lon: number;
  altFt: number | null;
  trackDeg: number | null;
}

function distKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  return Number((haversineMeters(lat1, lon1, lat2, lon2) / 1000).toFixed(1));
}

export function shortestAngleDelta(fromDeg: number, toDeg: number): number {
  let diff = ((toDeg - fromDeg + 540) % 360) - 180;
  if (diff < -180) diff += 360;
  return diff;
}

export function evaluateOrbitingPattern(points: TrackPoint[]): {
  isCircling: boolean;
  cumulativeTurnDeg: number;
} {
  if (points.length < 4) return { isCircling: false, cumulativeTurnDeg: 0 };

  let signedTurn = 0;
  let absTurn = 0;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;

  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    if (pt.lat < minLat) minLat = pt.lat;
    if (pt.lat > maxLat) maxLat = pt.lat;
    if (pt.lon < minLon) minLon = pt.lon;
    if (pt.lon > maxLon) maxLon = pt.lon;

    if (i > 0) {
      const prev = points[i - 1];
      if (prev.trackDeg !== null && pt.trackDeg !== null) {
        const d = shortestAngleDelta(prev.trackDeg, pt.trackDeg);
        // Ignore noisy tiny jitter < 4 deg or impossible single-step flips > 140 deg
        if (Math.abs(d) >= 4 && Math.abs(d) <= 140) {
          signedTurn += d;
          absTurn += Math.abs(d);
        }
      }
    }
  }

  const diameterM = haversineMeters(minLat, minLon, maxLat, maxLon);
  const netTurn = Math.abs(signedTurn);
  // Either a consistent loop (>= 300 deg net turn) or sustained racetrack orbiting (>= 380 deg abs) inside a <= 14 km box
  const isCircling = diameterM <= 14_000 && (netTurn >= 300 || absTurn >= 380);
  return {
    isCircling,
    cumulativeTurnDeg: Math.round(Math.max(netTurn, absTurn)),
  };
}

export function parsePlaneAlertCsv(csvText: string): Map<string, PlaneAlertRecord> {
  const map = new Map<string, PlaneAlertRecord>();
  const lines = csvText.split(/\r?\n/);
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    // Basic CSV split handling quoted commas
    const cols: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let j = 0; j < line.length; j++) {
      const ch = line[j];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        cols.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    cols.push(cur.trim());
    const hex = (cols[0] ?? '').toUpperCase();
    if (!hex || hex.length < 6) continue;
    map.set(hex, {
      hex,
      registration: cols[1] || undefined,
      operator: cols[2] || undefined,
      aircraftType: cols[4] || cols[3] || undefined,
      category: cols[11] || cols[5] || undefined,
      tag1: cols[5] || undefined,
    });
  }
  return map;
}

export function classifyAircraftFlags(
  raw: RawAdsbAircraft,
  dbRec?: PlaneAlertRecord,
): { flagTags: string[]; isInteresting: boolean } {
  const tags = new Set<string>();
  const hex = (raw.hex ?? '').toUpperCase();
  const dbFlags = Number(raw.dbFlags ?? 0);

  if (dbFlags & 1) tags.add('Military');
  if (dbFlags & 2) tags.add('Interesting');
  if (dbFlags & 4) tags.add('PIA Privacy');
  if (dbFlags & 8) tags.add('LADD Blocked');

  // US Military ICAO block (AE0000 - AFFFFF)
  if (hex.startsWith('AE') || hex.startsWith('AF')) {
    tags.add('Military');
  }

  if (raw.category === 'A7') {
    tags.add('Helicopter');
  }

  const squawk = String(raw.squawk ?? '').trim();
  if (squawk === '7700') tags.add('Emergency 7700');
  else if (squawk === '7600') tags.add('Comms Loss 7600');
  else if (squawk === '7500') tags.add('Hijack 7500');

  const callsign = String(raw.flight ?? '').trim().toUpperCase();
  const opText = `${raw.ownOp ?? ''} ${dbRec?.operator ?? ''} ${dbRec?.category ?? ''} ${dbRec?.tag1 ?? ''}`.toUpperCase();

  if (
    /POLICE|SHERIFF|PATROL|TROOPER|FBI|DEA|DHS|HOMELAND|CUSTOMS|BORDER|CBP|JUSTICE|MARSHAL|STATE DEPT|GOVERNMENT/.test(
      opText,
    ) ||
    /^(OMAHA|TROY|GUARD|COP|AIR1|POL|SHER)/.test(callsign)
  ) {
    tags.add('Gov / Law Enforcement');
  }

  if (dbRec) {
    if (dbRec.category && dbRec.category.length <= 28) {
      tags.add(dbRec.category);
    } else if (dbRec.tag1 && dbRec.tag1.length <= 28) {
      tags.add(dbRec.tag1);
    } else {
      tags.add('Plane-Alert DB');
    }
  }

  const flagTags = Array.from(tags);
  const isInteresting =
    flagTags.some(
      (t) =>
        t !== 'Helicopter' ||
        (typeof raw.alt_baro === 'number' && raw.alt_baro <= 5000),
    ) || Boolean(dbRec);

  return { flagTags, isInteresting };
}

export class AirspaceService {
  private trackHistory = new Map<string, TrackPoint[]>();
  private cache = new Map<string, { expiresAt: number; data: AirspaceResponse }>();
  private alertDb = new Map<string, PlaneAlertRecord>();
  private alertDbLoaded = false;
  private alertDbLoading = false;
  private alertDbPath: string | null;
  private alertDbWritePath: string | null;

  constructor(assetsDir?: string, dataDir?: string) {
    const bundledPath = assetsDir ? path.join(assetsDir, 'plane-alert-db.csv') : null;
    const userPath = dataDir ? path.join(dataDir, 'plane-alert-db.csv') : null;
    this.alertDbPath =
      userPath && fs.existsSync(userPath) ? userPath : bundledPath;
    this.alertDbWritePath = userPath ?? bundledPath;
    if (this.alertDbPath && fs.existsSync(this.alertDbPath)) {
      try {
        this.alertDb = parsePlaneAlertCsv(fs.readFileSync(this.alertDbPath, 'utf8'));
        this.alertDbLoaded = true;
      } catch {
        // Ignore corrupt cache
      }
    }
  }

  private async ensureAlertDb(): Promise<void> {
    if (this.alertDbLoaded || this.alertDbLoading) return;
    this.alertDbLoading = true;
    try {
      const r = await fetch(PLANE_ALERT_DB_URL, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(12_000),
      });
      if (r.ok) {
        const text = await r.text();
        const parsed = parsePlaneAlertCsv(text);
        if (parsed.size > 0) {
          this.alertDb = parsed;
          this.alertDbLoaded = true;
          if (this.alertDbWritePath) {
            try {
              fs.mkdirSync(path.dirname(this.alertDbWritePath), { recursive: true });
              fs.writeFileSync(this.alertDbWritePath, text, 'utf8');
            } catch {
              // Non-fatal if target dir is read-only
            }
          }
        }
      }
    } catch {
      // Offline or GitHub unreachable — dbFlags heuristics still work
    } finally {
      this.alertDbLoading = false;
    }
  }

  ingestRawAircraft(
    list: RawAdsbAircraft[],
    centerLat: number,
    centerLon: number,
    now = Date.now(),
    includeHighAltitude = false,
  ): OverheadAircraft[] {
    const maxTrailAgeMs = 6 * 60_000;
    const out: OverheadAircraft[] = [];

    for (const raw of list) {
      const lat = Number(raw.lat);
      const lon = Number(raw.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const hex = String(raw.hex ?? '').trim().toUpperCase();
      if (!hex) continue;

      const altFt =
        raw.alt_baro === 'ground'
          ? 0
          : typeof raw.alt_baro === 'number'
            ? raw.alt_baro
            : typeof raw.alt_geom === 'number'
              ? raw.alt_geom
              : null;
      const trackDeg = typeof raw.track === 'number' ? raw.track : null;

      // Update rolling trail
      const prev = (this.trackHistory.get(hex) ?? []).filter((p) => now - p.at <= maxTrailAgeMs);
      const last = prev[prev.length - 1];
      if (!last || now - last.at >= 4_000 || Math.abs(last.lat - lat) > 0.0002 || Math.abs(last.lon - lon) > 0.0002) {
        prev.push({ at: now, lat, lon, altFt, trackDeg });
      }
      const trimmed = prev.slice(-45);
      this.trackHistory.set(hex, trimmed);

      const dbRec = this.alertDb.get(hex);
      const { flagTags, isInteresting } = classifyAircraftFlags(raw, dbRec);
      const orbit = evaluateOrbitingPattern(trimmed);
      const isLow = altFt !== null && altFt <= 11_000;

      if (!includeHighAltitude && !isLow && !isInteresting && !orbit.isCircling) {
        continue;
      }

      const callsign =
        String(raw.flight ?? '').trim() ||
        raw.r ||
        dbRec?.registration ||
        hex;

      out.push({
        hex,
        callsign,
        registration: raw.r || dbRec?.registration,
        aircraftType: raw.desc || raw.t || dbRec?.aircraftType,
        category: raw.category,
        operator: raw.ownOp || dbRec?.operator,
        flagTags: orbit.isCircling ? Array.from(new Set(['Circling', ...flagTags])) : flagTags,
        isInteresting: isInteresting || orbit.isCircling,
        isCircling: orbit.isCircling,
        cumulativeTurnDeg: orbit.cumulativeTurnDeg,
        lat,
        lon,
        altFt,
        groundSpeedKt: typeof raw.gs === 'number' ? Math.round(raw.gs) : null,
        trackDeg,
        verticalRateFpm:
          typeof raw.baro_rate === 'number'
            ? raw.baro_rate
            : typeof raw.geom_rate === 'number'
              ? raw.geom_rate
              : null,
        squawk: raw.squawk,
        distanceKm: distKm(centerLat, centerLon, lat, lon),
        trail: trimmed.map((p) => ({ at: p.at, lat: p.lat, lon: p.lon, altFt: p.altFt })),
        lastSeen: now,
      });
    }

    // Prune stale tracks
    for (const [k, pts] of this.trackHistory.entries()) {
      const latest = pts[pts.length - 1];
      if (!latest || now - latest.at > maxTrailAgeMs) {
        this.trackHistory.delete(k);
      }
    }

    out.sort((a, b) => {
      if (a.isCircling !== b.isCircling) return a.isCircling ? -1 : 1;
      if (a.isInteresting !== b.isInteresting) return a.isInteresting ? -1 : 1;
      return a.distanceKm - b.distanceKm;
    });

    return out;
  }

  async fetchForArea(params: {
    lat: number;
    lon: number;
    radiusNm?: number;
    includeHighAltitude?: boolean;
    force?: boolean;
  }): Promise<AirspaceResponse> {
    const radiusNm = Math.min(Math.max(params.radiusNm ?? 20, 5), 60);
    const cacheKey = `${params.lat.toFixed(2)},${params.lon.toFixed(2)},${radiusNm},${params.includeHighAltitude ? 1 : 0}`;
    const now = Date.now();
    const cached = this.cache.get(cacheKey);
    if (!params.force && cached && cached.expiresAt > now) {
      return cached.data;
    }

    // Kick off non-blocking plane-alert-db load on first call
    void this.ensureAlertDb();

    const endpoints: Array<{ name: string; url: string }> = [
      {
        name: 'adsb.lol (unfiltered)',
        url: `https://api.adsb.lol/v2/point/${params.lat.toFixed(4)}/${params.lon.toFixed(4)}/${radiusNm}`,
      },
      {
        name: 'adsb.one (unfiltered)',
        url: `https://api.adsb.one/v2/point/${params.lat.toFixed(4)}/${params.lon.toFixed(4)}/${radiusNm}`,
      },
    ];

    let lastErr = '';
    for (const ep of endpoints) {
      try {
        const r = await fetch(ep.url, {
          headers: { 'User-Agent': USER_AGENT },
          signal: AbortSignal.timeout(8_000),
        });
        if (!r.ok) {
          lastErr = `${ep.name}: HTTP ${r.status}`;
          continue;
        }
        const json = (await r.json()) as { ac?: RawAdsbAircraft[] };
        const aircraft = this.ingestRawAircraft(
          json.ac ?? [],
          params.lat,
          params.lon,
          now,
          Boolean(params.includeHighAltitude),
        );
        const res: AirspaceResponse = {
          updatedAt: now,
          source: ep.name,
          aircraft,
          circlingCount: aircraft.filter((a) => a.isCircling).length,
          flaggedCount: aircraft.filter((a) => a.isInteresting).length,
        };
        this.cache.set(cacheKey, { expiresAt: now + 12_000, data: res });
        return res;
      } catch (err) {
        lastErr = `${ep.name}: ${err instanceof Error ? err.message : String(err)}`;
      }
    }

    return {
      updatedAt: now,
      source: 'offline',
      aircraft: [],
      circlingCount: 0,
      flaggedCount: 0,
      error: lastErr || 'ADS-B feed unreachable',
    };
  }
}
