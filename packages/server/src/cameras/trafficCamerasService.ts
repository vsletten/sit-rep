import type {
  IncidentFeedStatus,
  LiveTrafficCamera,
  TrafficCamerasResponse,
} from '@sit-rep/shared';
import { haversineMeters } from '../watchers/trustedNetworks.ts';
import { pickCaltransDistrict } from '../incidents/incidentsService.ts';

const USER_AGENT = 'sit-rep/0.1 (local-macos-situational-awareness)';

const ALLOWED_IMAGE_HOST_SUFFIXES = [
  '.wsdot.wa.gov',
  'wsdot.wa.gov',
  '.seattle.gov',
  'seattle.gov',
  '.kingcounty.gov',
  'kingcounty.gov',
  '.dot.ca.gov',
  'dot.ca.gov',
  '.511.org',
  '.streamlock.net',
  '.arcgis.com',
];

export function isAllowedCameraMediaUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_IMAGE_HOST_SUFFIXES.some((suffix) =>
      suffix.startsWith('.') ? host.endsWith(suffix) : host === suffix,
    );
  } catch {
    return false;
  }
}

function distKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  return Number((haversineMeters(lat1, lon1, lat2, lon2) / 1000).toFixed(2));
}

function normalizeImageUrl(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (s.startsWith('http://') || s.startsWith('https://')) return s;
  return '';
}

export function parseWsdotCamerasGeoJson(
  raw: {
    features?: Array<{
      id?: string | number;
      geometry?: { type?: string; coordinates?: [number, number] };
      properties?: Record<string, unknown>;
    }>;
  },
  centerLat: number,
  centerLon: number,
): LiveTrafficCamera[] {
  const out: LiveTrafficCamera[] = [];
  for (let i = 0; i < (raw.features ?? []).length; i++) {
    const f = raw.features![i];
    const p = f.properties ?? {};
    const c = f.geometry?.coordinates;
    const lon = Number(c?.[0] ?? p.DisplayLongitude ?? p.Longitude);
    const lat = Number(c?.[1] ?? p.DisplayLatitude ?? p.Latitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

    const imageUrl = normalizeImageUrl(p.ImageURL ?? p.ImageUrl ?? p.imageUrl ?? p.CameraURL);
    if (!imageUrl) continue;

    const name = String(
      p.CameraTitle ?? p.Title ?? p.Description ?? p.Location ?? `WSDOT Camera ${p.CameraID ?? i}`,
    ).trim();
    const dir = p.CompassDirection ? String(p.CompassDirection).trim() : undefined;
    const road = p.RoadName ?? p.Route ? String(p.RoadName ?? p.Route).trim() : undefined;
    const camId = String(p.CameraID ?? p.OBJECTID ?? f.id ?? i);

    out.push({
      id: `wsdot-cam:${camId}`,
      name,
      source: 'WSDOT Traffic Cam',
      lat,
      lon,
      direction: dir || undefined,
      road: road || undefined,
      imageUrl,
      distanceKm: distKm(centerLat, centerLon, lat, lon),
      updatedAt: Date.now(),
    });
  }
  return out;
}

export function parseSdotCamerasJson(
  rows: Array<Record<string, unknown>>,
  centerLat: number,
  centerLon: number,
): LiveTrafficCamera[] {
  const out: LiveTrafficCamera[] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const lat = Number(r.ypos ?? r.latitude ?? r.lat);
    const lon = Number(r.xpos ?? r.longitude ?? r.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

    const imgField = r.imageurl;
    const rawImg =
      typeof imgField === 'object' && imgField !== null && 'url' in imgField
        ? (imgField as { url?: unknown }).url
        : imgField ?? r.ImageURL;
    const imageUrl = normalizeImageUrl(rawImg);
    if (!imageUrl) continue;

    const owner = String(r.ownershipcd ?? 'SDOT').toUpperCase();
    const label = String(r.cameralabel ?? r.description ?? `Seattle Cam ${i}`).trim();
    const camCode = String(r.camcode ?? r.objectid ?? i);
    const streamUrl =
      owner === 'SDOT' && r.videourl
        ? normalizeImageUrl(r.videourl) || undefined
        : undefined;

    out.push({
      id: `sdot-cam:${camCode}`,
      name: label,
      source: owner === 'WSDOT' ? 'WSDOT (via Seattle)' : 'SDOT Street Cam',
      lat,
      lon,
      imageUrl,
      streamUrl,
      distanceKm: distKm(centerLat, centerLon, lat, lon),
      updatedAt: Date.now(),
    });
  }
  return out;
}

export function parseCaltransCctvJson(
  raw: {
    data?: Array<{
      cctv?: {
        index?: string;
        inService?: string;
        location?: {
          locationName?: string;
          latitude?: string | number;
          longitude?: string | number;
          route?: string;
          direction?: string;
          nearbyPlace?: string;
        };
        imageData?: {
          streamingVideoURL?: string;
          static?: {
            currentImageURL?: string;
          };
        };
      };
    }>;
  },
  centerLat: number,
  centerLon: number,
  maxRadiusKm = 45,
): LiveTrafficCamera[] {
  const out: LiveTrafficCamera[] = [];
  for (const row of raw.data ?? []) {
    const c = row.cctv;
    if (!c || c.inService === 'false') continue;
    const lat = Number(c.location?.latitude);
    const lon = Number(c.location?.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

    const d = distKm(centerLat, centerLon, lat, lon);
    if (d > maxRadiusKm) continue;

    const imageUrl = normalizeImageUrl(c.imageData?.static?.currentImageURL);
    const streamUrl = normalizeImageUrl(c.imageData?.streamingVideoURL) || undefined;
    if (!imageUrl && !streamUrl) continue;

    const road = [c.location?.route, c.location?.direction].filter(Boolean).join(' ') || undefined;
    const name =
      c.location?.locationName?.trim() ||
      [road, c.location?.nearbyPlace].filter(Boolean).join(' · ') ||
      `Caltrans CCTV ${c.index ?? out.length}`;

    out.push({
      id: `caltrans-cam:${c.index ?? `${lat.toFixed(4)}-${lon.toFixed(4)}`}`,
      name,
      source: 'Caltrans CCTV',
      lat,
      lon,
      direction: c.location?.direction || undefined,
      road,
      imageUrl: imageUrl || streamUrl || '',
      streamUrl,
      distanceKm: d,
      updatedAt: Date.now(),
    });
  }
  return out;
}

export class TrafficCamerasService {
  private cache = new Map<string, { expiresAt: number; data: TrafficCamerasResponse }>();
  private allKnown = new Map<string, LiveTrafficCamera>();

  getCachedCameras(): LiveTrafficCamera[] {
    return Array.from(this.allKnown.values());
  }

  findNearest(lat: number, lon: number, maxKm = 3.5): LiveTrafficCamera | null {
    let best: LiveTrafficCamera | null = null;
    let bestDist = maxKm;
    for (const cam of this.allKnown.values()) {
      const d = distKm(lat, lon, cam.lat, cam.lon);
      if (d <= bestDist) {
        bestDist = d;
        best = { ...cam, distanceKm: d };
      }
    }
    return best;
  }

  async fetchForArea(params: {
    lat: number;
    lon: number;
    minLat?: number;
    minLon?: number;
    maxLat?: number;
    maxLon?: number;
    force?: boolean;
  }): Promise<TrafficCamerasResponse> {
    const gridKey = `${params.lat.toFixed(2)},${params.lon.toFixed(2)}`;
    const now = Date.now();
    const cached = this.cache.get(gridKey);
    if (!params.force && cached && cached.expiresAt > now) {
      return cached.data;
    }

    const feeds: IncidentFeedStatus[] = [];
    const combined: LiveTrafficCamera[] = [];
    const seen = new Set<string>();

    const runFeed = async (
      id: string,
      label: string,
      fn: () => Promise<LiveTrafficCamera[]>,
    ) => {
      try {
        const items = await fn();
        let added = 0;
        for (const item of items) {
          const coordKey = `${item.lat.toFixed(4)},${item.lon.toFixed(4)}`;
          if (seen.has(item.id) || seen.has(coordKey)) continue;
          seen.add(item.id);
          seen.add(coordKey);
          combined.push(item);
          this.allKnown.set(item.id, item);
          added++;
        }
        feeds.push({ id, label, active: true, count: added });
      } catch (err) {
        feeds.push({
          id,
          label,
          active: false,
          count: 0,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    };

    const tasks: Promise<void>[] = [];

    // 1. Washington State WSDOT Traffic Cameras (I-5, I-90, I-405, SR-520, statewide)
    if (params.lat >= 45.4 && params.lat <= 49.1 && params.lon >= -124.8 && params.lon <= -116.8) {
      tasks.push(
        runFeed('wsdot-cams', 'WSDOT Live Traffic Cameras', async () => {
          const minLon = params.minLon !== undefined ? Math.min(params.minLon, params.lon - 0.35) : params.lon - 0.35;
          const minLat = params.minLat !== undefined ? Math.min(params.minLat, params.lat - 0.25) : params.lat - 0.25;
          const maxLon = params.maxLon !== undefined ? Math.max(params.maxLon, params.lon + 0.35) : params.lon + 0.35;
          const maxLat = params.maxLat !== undefined ? Math.max(params.maxLat, params.lat + 0.25) : params.lat + 0.25;
          const geom = `${minLon.toFixed(3)},${minLat.toFixed(3)},${maxLon.toFixed(3)},${maxLat.toFixed(3)}`;
          const url = `https://data.wsdot.wa.gov/arcgis/rest/services/TravelInformation/TravelInfoCamerasWeather/FeatureServer/0/query?where=1%3D1&geometry=${encodeURIComponent(geom)}&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=*&resultRecordCount=150&f=geojson`;
          const r = await fetch(url, {
            headers: { 'User-Agent': USER_AGENT },
            signal: AbortSignal.timeout(9_000),
          });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return parseWsdotCamerasGeoJson(await r.json(), params.lat, params.lon);
        }),
      );
    }

    // 2. Seattle SDOT Arterial Traffic Cameras
    if (params.lat >= 47.4 && params.lat <= 47.82 && params.lon >= -122.5 && params.lon <= -122.18) {
      tasks.push(
        runFeed('sdot-cams', 'Seattle SDOT Street Cameras', async () => {
          const url = 'https://data.seattle.gov/resource/65fc-btcc.json?$limit=200';
          const r = await fetch(url, {
            headers: { 'User-Agent': USER_AGENT },
            signal: AbortSignal.timeout(9_000),
          });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const rows = (await r.json()) as Array<Record<string, unknown>>;
          return parseSdotCamerasJson(rows, params.lat, params.lon).filter(
            (c) => (c.distanceKm ?? 99) <= 25,
          );
        }),
      );
    }

    // 3. California Caltrans CCTV (auto-selects district D01..D12)
    const caDistrict = pickCaltransDistrict(params.lat, params.lon);
    if (caDistrict !== null) {
      const dStr = String(caDistrict).padStart(2, '0');
      tasks.push(
        runFeed(`caltrans-cams-d${dStr}`, `Caltrans D${dStr} Live CCTV`, async () => {
          const r = await fetch(
            `https://cwwp2.dot.ca.gov/data/d${caDistrict}/cctv/cctvStatusD${dStr}.json`,
            { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(10_000) },
          );
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return parseCaltransCctvJson(await r.json(), params.lat, params.lon);
        }),
      );
    }

    await Promise.allSettled(tasks);

    combined.sort((a, b) => (a.distanceKm ?? 999) - (b.distanceKm ?? 999));

    const result: TrafficCamerasResponse = {
      updatedAt: now,
      feeds,
      cameras: combined.slice(0, 180),
    };
    this.cache.set(gridKey, { expiresAt: now + 180_000, data: result });
    return result;
  }
}
