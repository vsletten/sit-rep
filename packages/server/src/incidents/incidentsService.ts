import type {
  EnvironmentStatus,
  IncidentFeedStatus,
  IncidentSeverity,
  IncidentsResponse,
  LiveIncident,
} from '@sit-rep/shared';
import { haversineMeters } from '../watchers/trustedNetworks.ts';
import { scannerLinksForCoords } from './scannerLinks.ts';

const USER_AGENT = 'sit-rep/0.1 (local-macos-situational-awareness)';

function distKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  return Number((haversineMeters(lat1, lon1, lat2, lon2) / 1000).toFixed(1));
}

export function classifyUsAqi(aqi: number): string {
  if (aqi <= 50) return 'Good';
  if (aqi <= 100) return 'Moderate';
  if (aqi <= 150) return 'Unhealthy for Sensitive Groups';
  if (aqi <= 200) return 'Unhealthy';
  if (aqi <= 300) return 'Very Unhealthy';
  return 'Hazardous';
}

export function parseOpenMeteoAqiJson(
  raw: {
    current?: {
      us_aqi?: number;
      pm2_5?: number;
    };
  },
  now = Date.now(),
): EnvironmentStatus | undefined {
  const aqi = raw.current?.us_aqi;
  if (typeof aqi !== 'number' || !Number.isFinite(aqi)) return undefined;
  const pm25 = typeof raw.current?.pm2_5 === 'number' ? Number(raw.current.pm2_5.toFixed(1)) : undefined;
  return {
    updatedAt: now,
    aqi: {
      value: Math.round(aqi),
      category: classifyUsAqi(aqi),
      pm25,
      source: 'Open-Meteo Air Quality',
    },
  };
}

export function parseFaaTfrsGeoJson(
  raw: {
    features?: Array<{
      id?: string | number;
      geometry?: { type?: string; coordinates?: unknown };
      properties?: Record<string, unknown>;
    }>;
  },
  centerLat: number,
  centerLon: number,
  maxRadiusKm = 180,
): LiveIncident[] {
  const out: LiveIncident[] = [];
  for (let i = 0; i < (raw.features ?? []).length; i++) {
    const f = raw.features![i];
    const p = f.properties ?? {};
    let lat = NaN;
    let lon = NaN;
    let polygon: number[][][] | undefined;

    if (f.geometry?.type === 'Polygon' && Array.isArray(f.geometry.coordinates)) {
      polygon = f.geometry.coordinates as number[][][];
      const ring = polygon[0] ?? [];
      if (ring.length > 0) {
        lon = ring.reduce((acc, pt) => acc + Number(pt[0]), 0) / ring.length;
        lat = ring.reduce((acc, pt) => acc + Number(pt[1]), 0) / ring.length;
      }
    } else if (f.geometry?.type === 'MultiPolygon' && Array.isArray(f.geometry.coordinates)) {
      const firstPoly = (f.geometry.coordinates as number[][][][])[0];
      if (firstPoly) {
        polygon = firstPoly;
        const ring = firstPoly[0] ?? [];
        if (ring.length > 0) {
          lon = ring.reduce((acc, pt) => acc + Number(pt[0]), 0) / ring.length;
          lat = ring.reduce((acc, pt) => acc + Number(pt[1]), 0) / ring.length;
        }
      }
    } else if (f.geometry?.type === 'Point' && Array.isArray(f.geometry.coordinates)) {
      const c = f.geometry.coordinates as number[];
      lon = Number(c[0]);
      lat = Number(c[1]);
    }

    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const d = distKm(centerLat, centerLon, lat, lon);
    if (d > maxRadiusKm) continue;

    const notamKey = String(p.NOTAM_KEY ?? p.notam_id ?? p.NOTAM ?? f.id ?? i).trim();
    const titleRaw = String(p.TITLE ?? p.title ?? p.LEGAL ?? p.TYPE_CODE ?? 'FAA Airspace Restriction').trim();
    const typeCode = String(p.TYPE_CODE ?? p.type ?? '').toUpperCase();
    const lowerAll = `${titleRaw} ${typeCode} ${String(p.STATE ?? '')}`.toLowerCase();

    const severity: IncidentSeverity =
      lowerAll.includes('vip') ||
      lowerAll.includes('security') ||
      lowerAll.includes('hazard') ||
      lowerAll.includes('fire') ||
      lowerAll.includes('national defense')
        ? 'severe'
        : 'moderate';

    const state = p.STATE ? String(p.STATE) : undefined;
    out.push({
      id: `faa-tfr:${notamKey}`,
      category: 'tfr',
      severity,
      title: `FAA TFR: ${titleRaw.slice(0, 72)}`,
      summary: [
        notamKey ? `NOTAM ${notamKey}` : '',
        typeCode ? `Type: ${typeCode}` : '',
        p.CNS_LOCATION_DESCRIPTION ? String(p.CNS_LOCATION_DESCRIPTION) : '',
        p.LAST_MOD_DATETIME ? `Updated ${String(p.LAST_MOD_DATETIME)}` : '',
      ]
        .filter(Boolean)
        .join(' · ')
        .slice(0, 300) || 'Active FAA Temporary Flight Restriction airspace.',
      source: 'FAA TFR Airspace',
      lat,
      lon,
      polygon,
      address: state ? `${state} Airspace` : undefined,
      reportedAt: Date.now(),
      distanceKm: d,
      url: 'https://tfr.faa.gov/',
    });
  }
  return out;
}

export function pickCaltransDistrict(lat: number, lon: number): number | null {
  // Coarse California bounds
  if (lat < 32.4 || lat > 42.1 || lon < -124.5 || lon > -114.0) return null;
  const centers: Array<[number, number, number]> = [
    [1, 40.8, -124.1], // Eureka / North Coast
    [2, 40.6, -122.4], // Redding
    [3, 38.6, -121.5], // Sacramento
    [4, 37.8, -122.3], // SF Bay Area
    [5, 35.3, -120.7], // Central Coast / SLO / Monterey
    [6, 36.7, -119.8], // Fresno / Central Valley
    [7, 34.05, -118.25], // Los Angeles / Ventura
    [8, 34.1, -117.3], // San Bernardino / Riverside
    [9, 37.3, -118.4], // Eastern Sierra
    [10, 37.95, -121.3], // Stockton / Modesto
    [11, 32.75, -117.15], // San Diego
    [12, 33.75, -117.85], // Orange County
  ];
  let best = 4;
  let bestD = Infinity;
  for (const [d, clat, clon] of centers) {
    const dd = (lat - clat) ** 2 + (lon - clon) ** 2;
    if (dd < bestD) {
      bestD = dd;
      best = d;
    }
  }
  return best;
}

export function parseNwsAlertsGeoJson(
  raw: { features?: Array<{ id?: string; geometry?: { type?: string; coordinates?: unknown }; properties?: Record<string, unknown> }> },
  centerLat: number,
  centerLon: number,
): LiveIncident[] {
  const out: LiveIncident[] = [];
  for (const f of raw.features ?? []) {
    const p = f.properties ?? {};
    const event = String(p.event ?? 'Weather / Civil Alert');
    const sevRaw = String(p.severity ?? '').toLowerCase();
    const severity: IncidentSeverity =
      sevRaw === 'extreme' || sevRaw === 'severe'
        ? 'severe'
        : sevRaw === 'moderate'
          ? 'moderate'
          : 'info';

    let lat = centerLat;
    let lon = centerLon;
    let polygon: number[][][] | undefined;

    if (f.geometry?.type === 'Polygon' && Array.isArray(f.geometry.coordinates)) {
      polygon = f.geometry.coordinates as number[][][];
      const ring = polygon[0] ?? [];
      if (ring.length > 0) {
        lon = ring.reduce((acc, pt) => acc + Number(pt[0]), 0) / ring.length;
        lat = ring.reduce((acc, pt) => acc + Number(pt[1]), 0) / ring.length;
      }
    } else if (f.geometry?.type === 'MultiPolygon' && Array.isArray(f.geometry.coordinates)) {
      const firstPoly = (f.geometry.coordinates as number[][][][])[0];
      if (firstPoly) {
        polygon = firstPoly;
        const ring = firstPoly[0] ?? [];
        if (ring.length > 0) {
          lon = ring.reduce((acc, pt) => acc + Number(pt[0]), 0) / ring.length;
          lat = ring.reduce((acc, pt) => acc + Number(pt[1]), 0) / ring.length;
        }
      }
    }

    const sentMs = p.sent ? Date.parse(String(p.sent)) : Date.now();
    out.push({
      id: `nws:${String(f.id ?? p.id ?? event)}`,
      category: 'weather',
      severity,
      title: event,
      summary: String(p.headline ?? p.description ?? p.areaDesc ?? event).slice(0, 320),
      source: 'NWS Active Alerts',
      lat,
      lon,
      polygon,
      address: p.areaDesc ? String(p.areaDesc) : undefined,
      reportedAt: Number.isFinite(sentMs) ? sentMs : Date.now(),
      distanceKm: distKm(centerLat, centerLon, lat, lon),
      url: p['@id'] ? String(p['@id']) : undefined,
    });
  }
  return out;
}

export function parseNifcWildfiresGeoJson(
  raw: { features?: Array<{ id?: string | number; geometry?: { type?: string; coordinates?: [number, number] }; properties?: Record<string, unknown> }> },
  centerLat: number,
  centerLon: number,
  maxRadiusKm = 150,
): LiveIncident[] {
  const out: LiveIncident[] = [];
  for (const f of raw.features ?? []) {
    const c = f.geometry?.coordinates;
    if (!c || c.length < 2) continue;
    const lon = Number(c[0]);
    const lat = Number(c[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const d = distKm(centerLat, centerLon, lat, lon);
    if (d > maxRadiusKm) continue;

    const p = f.properties ?? {};
    const name = String(p.IncidentName ?? 'Active Fire Incident');
    const acres = p.IncidentSize ? `${Number(p.IncidentSize).toLocaleString()} acres` : 'size pending';
    const pct = p.PercentContained !== null && p.PercentContained !== undefined ? `${p.PercentContained}% contained` : 'active';
    const cat = String(p.IncidentTypeCategory ?? 'WF');
    out.push({
      id: `nifc:${String(f.id ?? name)}`,
      category: 'wildfire',
      severity: cat === 'WF' ? 'severe' : 'moderate',
      title: `${name} (${cat === 'RX' ? 'Prescribed Burn' : 'Wildfire'})`,
      summary: `${acres} · ${pct}${p.POOCounty ? ` · ${p.POOCounty} County` : ''}`,
      source: 'NIFC WFIGS Fire Feed',
      lat,
      lon,
      address: [p.POOCounty, p.POOState].filter(Boolean).join(', ') || undefined,
      reportedAt: typeof p.ModifiedOnDateTime_dt === 'number' ? p.ModifiedOnDateTime_dt : Date.now(),
      distanceKm: d,
    });
  }
  return out;
}

export function parseUsgsQuakesGeoJson(
  raw: { features?: Array<{ id?: string; geometry?: { type?: string; coordinates?: number[] }; properties?: Record<string, unknown> }> },
  centerLat: number,
  centerLon: number,
  maxRadiusKm = 220,
): LiveIncident[] {
  const out: LiveIncident[] = [];
  for (const f of raw.features ?? []) {
    const c = f.geometry?.coordinates;
    if (!c || c.length < 2) continue;
    const lon = Number(c[0]);
    const lat = Number(c[1]);
    const mag = Number(f.properties?.mag ?? 0);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || mag < 1.5) continue;
    const d = distKm(centerLat, centerLon, lat, lon);
    if (d > maxRadiusKm) continue;

    const place = String(f.properties?.place ?? 'Nearby region');
    out.push({
      id: `usgs:${String(f.id ?? `${lat}-${lon}`)}`,
      category: 'quake',
      severity: mag >= 4.0 ? 'severe' : mag >= 2.5 ? 'moderate' : 'info',
      title: `M${mag.toFixed(1)} Earthquake`,
      summary: `${place}${c[2] !== undefined ? ` · Depth ${Number(c[2]).toFixed(1)} km` : ''}`,
      source: 'USGS Seismic',
      lat,
      lon,
      address: place,
      reportedAt: Number(f.properties?.time ?? Date.now()),
      distanceKm: d,
      url: f.properties?.url ? String(f.properties.url) : undefined,
    });
  }
  return out;
}

export function parseSeattleFire911Json(
  rows: Array<Record<string, unknown>>,
  centerLat: number,
  centerLon: number,
  now = Date.now(),
): LiveIncident[] {
  const out: LiveIncident[] = [];
  const maxAgeMs = 8 * 3600_000;
  for (const r of rows) {
    const lat = Number(r.latitude);
    const lon = Number(r.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const rawDt = String(r.datetime ?? '');
    const parsedTs = rawDt ? Date.parse(rawDt) : now;
    const reportedAt = Number.isFinite(parsedTs) ? parsedTs : now;
    if (now - reportedAt > maxAgeMs) continue;

    const type = String(r.type ?? 'Fire / EMS Response');
    const addr = String(r.address ?? '');
    const lower = type.toLowerCase();
    const severity: IncidentSeverity =
      lower.includes('fire') || lower.includes('rescue') || lower.includes('hazmat') || lower.includes('mvi')
        ? 'severe'
        : 'moderate';

    out.push({
      id: `sea911:${String(r.incident_number ?? `${addr}-${reportedAt}`)}`,
      category: 'fire_ems',
      severity,
      title: type,
      summary: `Seattle Fire 911 live dispatch at ${addr || 'reported location'}.`,
      source: 'Seattle Real-Time Fire 911',
      lat,
      lon,
      address: addr || undefined,
      reportedAt,
      distanceKm: distKm(centerLat, centerLon, lat, lon),
    });
  }
  return out;
}

export function parseSfFire911Json(
  rows: Array<Record<string, unknown>>,
  centerLat: number,
  centerLon: number,
): LiveIncident[] {
  const out: LiveIncident[] = [];
  for (const r of rows) {
    const pt = r.case_location as { coordinates?: [number, number] } | undefined;
    const lon = Number(pt?.coordinates?.[0]);
    const lat = Number(pt?.coordinates?.[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const callType = String(r.call_type ?? 'Fire / EMS Call');
    const addr = String(r.address ?? r.neighborhoods_analysis_boundaries ?? '');
    const ts = r.received_dttm ? Date.parse(String(r.received_dttm)) : Date.now();
    out.push({
      id: `sf911:${String(r.call_number ?? `${lat}-${lon}-${ts}`)}`,
      category: 'fire_ems',
      severity: callType.toLowerCase().includes('fire') ? 'severe' : 'moderate',
      title: callType,
      summary: `${String(r.call_type_group ?? 'Dispatch')} at ${addr || 'San Francisco'}.`,
      source: 'DataSF Fire 911 CAD',
      lat,
      lon,
      address: addr || undefined,
      reportedAt: Number.isFinite(ts) ? ts : Date.now(),
      distanceKm: distKm(centerLat, centerLon, lat, lon),
    });
  }
  return out;
}

export function parseCaltransLcsJson(
  raw: { data?: Array<{ lcs?: Record<string, unknown> }> },
  centerLat: number,
  centerLon: number,
  maxRadiusKm = 65,
): LiveIncident[] {
  const out: LiveIncident[] = [];
  for (const wrap of raw.data ?? []) {
    const lcs = wrap.lcs as
      | {
          index?: string;
          recordTimestamp?: { recordEpoch?: string };
          location?: {
            travelFlowDirection?: string;
            begin?: Record<string, string>;
            end?: Record<string, string>;
          };
          closure?: {
            typeOfClosure?: string;
            typeOfWork?: string;
            estimatedDelay?: string;
            lanesClosed?: string;
            totalExistingLanes?: string;
            code1097?: { isCode1097?: string };
          };
        }
      | undefined;
    if (!lcs?.location?.begin) continue;
    const b = lcs.location.begin;
    const e = lcs.location.end;
    const lat = Number(b.beginLatitude);
    const lon = Number(b.beginLongitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const d = distKm(centerLat, centerLon, lat, lon);
    if (d > maxRadiusKm) continue;

    const endLat = e?.endLatitude ? Number(e.endLatitude) : undefined;
    const endLon = e?.endLongitude ? Number(e.endLongitude) : undefined;
    const c = lcs.closure ?? {};
    const closureType = c.typeOfClosure ?? 'Lane Closure';
    const work = c.typeOfWork ?? 'Highway Closure';
    const route = b.beginRoute ?? 'Highway';
    const activeNow = c.code1097?.isCode1097 === 'true';
    const isFull = closureType.toLowerCase().includes('full');

    const epochSec = Number(lcs.recordTimestamp?.recordEpoch ?? 0);
    out.push({
      id: `caltrans:${String(lcs.index ?? `${lat}-${lon}`)}`,
      category: 'traffic',
      severity: isFull || activeNow ? 'severe' : 'moderate',
      title: `${route} ${closureType}${activeNow ? ' (Active)' : ''}`,
      summary: `${work}${c.lanesClosed ? ` · ${c.lanesClosed}/${c.totalExistingLanes ?? '?'} lanes closed` : ''}${c.estimatedDelay ? ` · ~${c.estimatedDelay} min delay` : ''}`,
      source: 'Caltrans Highway Closures',
      lat,
      lon,
      endLat: Number.isFinite(endLat) ? endLat : undefined,
      endLon: Number.isFinite(endLon) ? endLon : undefined,
      address: [b.beginLocationName, b.beginNearbyPlace].filter(Boolean).join(', ') || route,
      reportedAt: epochSec > 0 ? epochSec * 1000 : Date.now(),
      distanceKm: d,
    });
  }
  return out.sort((a, b) => (a.distanceKm ?? 999) - (b.distanceKm ?? 999)).slice(0, 60);
}

export function parseTomTomIncidentsJson(
  raw: {
    incidents?: Array<{
      geometry?: { type?: string; coordinates?: unknown };
      properties?: {
        id?: string;
        iconCategory?: number;
        magnitudeOfDelay?: number;
        from?: string;
        to?: string;
        startTime?: string;
        events?: Array<{ description?: string }>;
      };
    }>;
  },
  centerLat: number,
  centerLon: number,
): LiveIncident[] {
  const out: LiveIncident[] = [];
  for (const inc of raw.incidents ?? []) {
    const geom = inc.geometry;
    let lat: number | undefined;
    let lon: number | undefined;
    let endLat: number | undefined;
    let endLon: number | undefined;

    if (geom?.type === 'Point' && Array.isArray(geom.coordinates)) {
      lon = Number(geom.coordinates[0]);
      lat = Number(geom.coordinates[1]);
    } else if (geom?.type === 'LineString' && Array.isArray(geom.coordinates) && geom.coordinates.length > 0) {
      const pts = geom.coordinates as number[][];
      lon = Number(pts[0][0]);
      lat = Number(pts[0][1]);
      if (pts.length > 1) {
        endLon = Number(pts[pts.length - 1][0]);
        endLat = Number(pts[pts.length - 1][1]);
      }
    }
    if (lat === undefined || lon === undefined || !Number.isFinite(lat) || !Number.isFinite(lon)) {
      continue;
    }

    const p = inc.properties ?? {};
    const desc = p.events?.[0]?.description ?? 'Traffic Incident / Road Closure';
    const delayMag = Number(p.magnitudeOfDelay ?? 1);
    const isClosure = p.iconCategory === 8 || desc.toLowerCase().includes('closed');
    const addr = [p.from, p.to].filter(Boolean).join(' → ');

    out.push({
      id: `tomtom:${String(p.id ?? `${lat}-${lon}`)}`,
      category: 'traffic',
      severity: isClosure || delayMag >= 3 ? 'severe' : delayMag >= 2 ? 'moderate' : 'info',
      title: desc,
      summary: addr ? `Location: ${addr}` : desc,
      source: 'TomTom Live Traffic',
      lat,
      lon,
      endLat,
      endLon,
      address: addr || undefined,
      reportedAt: p.startTime ? Date.parse(p.startTime) || Date.now() : Date.now(),
      distanceKm: distKm(centerLat, centerLon, lat, lon),
    });
  }
  return out;
}

function stripHtml(text: string): { clean: string; firstUrl?: string } {
  const hrefMatch = text.match(/href=["']([^"']+)["']/i);
  const clean = text
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
  return { clean, firstUrl: hrefMatch?.[1] };
}

function pickProp(props: Record<string, unknown>, suffix: string): unknown {
  if (suffix in props) return props[suffix];
  const lower = suffix.toLowerCase();
  for (const [k, v] of Object.entries(props)) {
    const kl = k.toLowerCase();
    if (kl === lower || kl.endsWith(`.${lower}`)) return v;
  }
  return undefined;
}

function extractLineAndMidpoint(
  geom?: { type?: string; coordinates?: unknown },
): { lat: number; lon: number; polyline?: number[][] } | null {
  if (!geom || !Array.isArray(geom.coordinates)) return null;
  if (geom.type === 'Point' && geom.coordinates.length >= 2) {
    const lon = Number(geom.coordinates[0]);
    const lat = Number(geom.coordinates[1]);
    return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
  }
  let pts: number[][] | null = null;
  if (geom.type === 'LineString') {
    pts = (geom.coordinates as number[][]).filter(
      (c) => Array.isArray(c) && c.length >= 2 && Number.isFinite(Number(c[0])) && Number.isFinite(Number(c[1])),
    );
  } else if (geom.type === 'MultiLineString') {
    const first = (geom.coordinates as number[][][])[0];
    if (Array.isArray(first)) {
      pts = first.filter(
        (c) => Array.isArray(c) && c.length >= 2 && Number.isFinite(Number(c[0])) && Number.isFinite(Number(c[1])),
      );
    }
  }
  if (!pts || pts.length === 0) return null;
  const mid = pts[Math.floor(pts.length / 2)];
  return {
    lat: Number(mid[1]),
    lon: Number(mid[0]),
    polyline: pts.length >= 2 ? pts.map((c) => [Number(c[0]), Number(c[1])]) : undefined,
  };
}

export function parseWsdotAlertsGeoJson(
  raw: {
    features?: Array<{
      id?: string | number;
      geometry?: { type?: string; coordinates?: unknown };
      properties?: Record<string, unknown>;
    }>;
  },
  centerLat: number,
  centerLon: number,
  isClosureLayer = false,
  maxRadiusKm = 90,
): LiveIncident[] {
  const out: LiveIncident[] = [];
  for (const f of raw.features ?? []) {
    const loc = extractLineAndMidpoint(f.geometry);
    if (!loc) continue;
    const d = distKm(centerLat, centerLon, loc.lat, loc.lon);
    if (d > maxRadiusKm) continue;

    const p = f.properties ?? {};
    const road = String(p.Road ?? '').trim();
    const dir = String(p.RoadDirection ?? '').trim();
    const catDesc = String(p.EventCategoryDescription ?? 'Road Alert').trim();
    const closedFlag = Number(p.RoadClosedFlag ?? 0) === 1;
    const { clean, firstUrl } = stripHtml(String(p.HeadlineMessage ?? catDesc));
    const lower = `${catDesc} ${clean}`.toLowerCase();

    const isEmergency =
      isClosureLayer ||
      closedFlag ||
      lower.includes('collision') ||
      lower.includes('crash') ||
      lower.includes('blocking') ||
      lower.includes('closed') ||
      lower.includes('emergency') ||
      lower.includes('fire') ||
      lower.includes('police');

    const severity: IncidentSeverity =
      isClosureLayer || closedFlag || lower.includes('collision') || lower.includes('blocking')
        ? 'severe'
        : isEmergency || lower.includes('lane') || lower.includes('construction')
          ? 'moderate'
          : 'info';

    const titleBase = [road, dir && dir !== 'Both Directions' ? dir : ''].filter(Boolean).join(' ');
    const title = titleBase
      ? `${titleBase} — ${isClosureLayer || closedFlag ? 'Road Closed' : catDesc}`
      : catDesc;

    const lastMod = Number(p.LastModifiedDate ?? 0);
    out.push({
      id: `wsdot:${String(p.OBJECTID ?? f.id ?? `${loc.lat}-${loc.lon}`)}`,
      category: 'traffic',
      severity,
      title,
      summary: clean.slice(0, 340),
      source: 'WSDOT Live Road Alerts',
      lat: loc.lat,
      lon: loc.lon,
      polyline: loc.polyline,
      address: [road, dir].filter(Boolean).join(' · ') || 'Washington State Highway',
      reportedAt: Number.isFinite(lastMod) && lastMod > 1_000_000_000_000 ? lastMod : Date.now(),
      distanceKm: d,
      url: firstUrl ?? 'https://wsdot.com/Travel/Real-time/Map/',
    });
  }
  return out;
}

export function parseKingCountyRoadAlertsGeoJson(
  raw: {
    features?: Array<{
      id?: string | number;
      geometry?: { type?: string; coordinates?: unknown };
      properties?: Record<string, unknown>;
    }>;
  },
  centerLat: number,
  centerLon: number,
  maxRadiusKm = 90,
): LiveIncident[] {
  const byClosureId = new Map<string, LiveIncident>();
  for (const f of raw.features ?? []) {
    const loc = extractLineAndMidpoint(f.geometry);
    if (!loc) continue;
    const d = distKm(centerLat, centerLon, loc.lat, loc.lon);
    if (d > maxRadiusKm) continue;

    const p = f.properties ?? {};
    const closureId = String(pickProp(p, 'ClosureID') ?? f.id ?? `${loc.lat}-${loc.lon}`);
    const existing = byClosureId.get(closureId);
    if (existing) {
      // Keep the longest road segment polyline for a multi-segment closure
      if ((loc.polyline?.length ?? 0) > (existing.polyline?.length ?? 0)) {
        existing.polyline = loc.polyline;
        existing.lat = loc.lat;
        existing.lon = loc.lon;
        existing.distanceKm = Math.min(existing.distanceKm ?? d, d);
      }
      continue;
    }

    const name = String(pickProp(p, 'ClosureName') ?? pickProp(p, 'LocationLimits') ?? 'King County Road Alert').trim();
    const community = String(pickProp(p, 'Community') ?? '').trim();
    const reason = String(pickProp(p, 'ClosureReason') ?? '').trim();
    const statusText = String(pickProp(p, 'StatusOther') ?? pickProp(p, 'Comment') ?? '').trim();
    const statusId = Number(pickProp(p, 'StatusID') ?? 0);
    const modTs = Number(pickProp(p, 'DBModDate') ?? pickProp(p, 'ActualClosedDate') ?? 0);

    const lower = `${reason} ${statusText}`.toLowerCase();
    const isFullClosure =
      statusId === 1 ||
      lower.includes('closed to the public') ||
      lower.includes('road closed') ||
      lower.includes('washed out') ||
      lower.includes('water over roadway');

    const title = community ? `${community}: ${name}` : name;
    const summaryParts = [reason && reason !== 'Other' ? reason : '', statusText].filter(Boolean);

    byClosureId.set(closureId, {
      id: `kcroad:${closureId}`,
      category: 'traffic',
      severity: isFullClosure ? 'severe' : 'moderate',
      title: title.slice(0, 90),
      summary: (summaryParts.join(' · ') || 'Active King County road restriction or closure.').slice(0, 320),
      source: 'King County MyCommute Roads',
      lat: loc.lat,
      lon: loc.lon,
      polyline: loc.polyline,
      address: [community, String(pickProp(p, 'LocationLimits') ?? '')].filter(Boolean).join(' — ') || 'King County',
      reportedAt: Number.isFinite(modTs) && modTs > 1_000_000_000_000 ? modTs : Date.now(),
      distanceKm: d,
      url: 'https://gismaps.kingcounty.gov/mycommute/',
    });
  }
  return [...byClosureId.values()];
}

export function parsePseOutagesJson(
  raw: {
    PseMap?: Array<{
      DataProvider?: {
        Attributes?: Array<{ Name?: string; RefName?: string; Value?: string }>;
        PointOfInterest?: {
          Latitude?: string | number;
          Longitude?: string | number;
          Title?: string;
          Id?: string;
          PlannedOutage?: boolean;
        };
      };
      Polygon?: Array<{ Latitude?: string | number; Longitude?: string | number }>;
    }>;
  },
  centerLat: number,
  centerLon: number,
  maxRadiusKm = 90,
): LiveIncident[] {
  const out: LiveIncident[] = [];
  for (const item of raw.PseMap ?? []) {
    const poi = item.DataProvider?.PointOfInterest;
    const lat = Number(poi?.Latitude);
    const lon = Number(poi?.Longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const d = distKm(centerLat, centerLon, lat, lon);
    if (d > maxRadiusKm) continue;

    const attrs = new Map<string, string>();
    for (const a of item.DataProvider?.Attributes ?? []) {
      const k = (a.RefName || a.Name || '').toLowerCase();
      if (k && a.Value) attrs.set(k, a.Value);
    }

    const area = poi?.Title?.trim() || 'Puget Sound';
    const customersRaw = attrs.get('customers impacted') ?? '1';
    const customers = Number(customersRaw.replace(/[^0-9]/g, '')) || 1;
    const status = attrs.get('status') ?? 'Investigating';
    const cause = attrs.get('cause') ?? 'Under investigation';
    const etr = attrs.get('est. restoration time') ?? '';
    const startStr = attrs.get('startdate') ?? attrs.get('start time') ?? '';

    let polygon: number[][][] | undefined;
    if (Array.isArray(item.Polygon) && item.Polygon.length >= 3) {
      const ring = item.Polygon
        .map((pt) => [Number(pt.Longitude), Number(pt.Latitude)])
        .filter((c) => Number.isFinite(c[0]) && Number.isFinite(c[1]));
      if (ring.length >= 3) {
        const first = ring[0];
        const last = ring[ring.length - 1];
        if (first[0] !== last[0] || first[1] !== last[1]) {
          ring.push([first[0], first[1]]);
        }
        polygon = [ring];
      }
    }

    out.push({
      id: `pse:${String(poi?.Id ?? `${lat}-${lon}`)}`,
      category: 'power',
      severity: customers >= 50 ? 'severe' : 'moderate',
      title: `Power Outage — ${area} (${customers.toLocaleString()} affected)`,
      summary: `${cause} · Status: ${status}${etr ? ` · Est. restore: ${etr}` : ''}${startStr ? ` · Started: ${startStr}` : ''}`,
      source: 'Puget Sound Energy Outages',
      lat,
      lon,
      polygon,
      address: `${area}, WA`,
      reportedAt: Date.now(),
      distanceKm: d,
      url: 'https://www.pse.com/en/outage/outage-map',
    });
  }
  return out;
}

export function parseCustomGeoJson(
  raw: { features?: Array<{ id?: string | number; geometry?: { type?: string; coordinates?: unknown }; properties?: Record<string, unknown> }> },
  centerLat: number,
  centerLon: number,
): LiveIncident[] {
  const out: LiveIncident[] = [];
  for (let i = 0; i < (raw.features?.length ?? 0); i++) {
    const f = raw.features![i];
    const g = f.geometry;
    let lat: number | undefined;
    let lon: number | undefined;
    if (g?.type === 'Point' && Array.isArray(g.coordinates)) {
      lon = Number(g.coordinates[0]);
      lat = Number(g.coordinates[1]);
    } else if (g?.type === 'LineString' && Array.isArray(g.coordinates) && g.coordinates.length > 0) {
      const first = (g.coordinates as number[][])[0];
      lon = Number(first[0]);
      lat = Number(first[1]);
    }
    if (lat === undefined || lon === undefined || !Number.isFinite(lat) || !Number.isFinite(lon)) {
      continue;
    }
    const p = f.properties ?? {};
    const title = String(
      p.title ?? p.name ?? p.event ?? p.type ?? p.headline ?? p.incident ?? 'Local Incident',
    );
    const summary = String(
      p.description ?? p.summary ?? p.details ?? p.address ?? p.location ?? title,
    ).slice(0, 260);
    out.push({
      id: `custom:${String(f.id ?? i)}`,
      category: 'custom',
      severity: 'moderate',
      title,
      summary,
      source: 'Custom Incident Feed',
      lat,
      lon,
      address: p.address ? String(p.address) : undefined,
      reportedAt: Date.now(),
      distanceKm: distKm(centerLat, centerLon, lat, lon),
    });
  }
  return out.slice(0, 100);
}

export class IncidentsService {
  private cache = new Map<string, { expiresAt: number; data: IncidentsResponse }>();
  private latestSnapshot: LiveIncident[] = [];

  getLatestIncidents(): LiveIncident[] {
    return this.latestSnapshot;
  }

  async fetchForArea(params: {
    lat: number;
    lon: number;
    minLat: number;
    minLon: number;
    maxLat: number;
    maxLon: number;
    tomtomApiKey?: string;
    customFeedUrl?: string;
    force?: boolean;
  }): Promise<IncidentsResponse> {
    const gridKey = `${params.lat.toFixed(1)},${params.lon.toFixed(1)}:${Boolean(params.tomtomApiKey)}:${params.customFeedUrl ?? ''}`;
    const now = Date.now();
    const cached = this.cache.get(gridKey);
    if (!params.force && cached && cached.expiresAt > now) {
      return cached.data;
    }

    const feeds: IncidentFeedStatus[] = [];
    const allIncidents: LiveIncident[] = [];

    const runFeed = async (
      id: string,
      label: string,
      fn: () => Promise<LiveIncident[]>,
    ): Promise<void> => {
      try {
        const items = await fn();
        allIncidents.push(...items);
        feeds.push({ id, label, active: true, count: items.length });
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

    let environment: EnvironmentStatus | undefined;

    const tasks: Array<Promise<void>> = [
      // 1. NWS Active Alerts (Nationwide US, zero key)
      runFeed('nws', 'NWS Severe & Civil Alerts', async () => {
        const r = await fetch(
          `https://api.weather.gov/alerts/active?point=${params.lat.toFixed(4)},${params.lon.toFixed(4)}`,
          { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(8_000) },
        );
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return parseNwsAlertsGeoJson(await r.json(), params.lat, params.lon);
      }),

      // 2. NIFC Active US Wildfires (Nationwide US, zero key)
      runFeed('nifc', 'NIFC Active Wildfires', async () => {
        const geom = `${(params.lon - 1.5).toFixed(2)},${(params.lat - 1.5).toFixed(2)},${(params.lon + 1.5).toFixed(2)},${(params.lat + 1.5).toFixed(2)}`;
        const url = `https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Incident_Locations_Current/FeatureServer/0/query?where=1%3D1&geometry=${encodeURIComponent(geom)}&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=IncidentName,IncidentTypeCategory,PercentContained,IncidentSize,POOCounty,POOState,ModifiedOnDateTime_dt&resultRecordCount=40&f=geojson`;
        const r = await fetch(url, { signal: AbortSignal.timeout(8_000) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return parseNifcWildfiresGeoJson(await r.json(), params.lat, params.lon);
      }),

      // 3. USGS Earthquakes past 24h (Worldwide, zero key)
      runFeed('usgs', 'USGS Earthquakes (24h)', async () => {
        const r = await fetch(
          'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson',
          { signal: AbortSignal.timeout(8_000) },
        );
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return parseUsgsQuakesGeoJson(await r.json(), params.lat, params.lon);
      }),

      // 3b. FAA Temporary Flight Restrictions (VIP / Security / Wildfire Airspace)
      runFeed('faa-tfr', 'FAA Airspace TFRs', async () => {
        const urls = [
          'https://tfr.faa.gov/geoserver/TFR/ows?service=WFS&version=1.0.0&request=GetFeature&typeName=TFR:V_TFR_LOC&outputFormat=application/json',
          'https://raw.githubusercontent.com/airframesio/data/master/data/json/faa/tfrs.geojson',
        ];
        let lastErr = 'FAA TFR unavailable';
        for (const u of urls) {
          try {
            const r = await fetch(u, {
              headers: { 'User-Agent': USER_AGENT },
              signal: AbortSignal.timeout(8_000),
            });
            if (!r.ok) {
              lastErr = `HTTP ${r.status}`;
              continue;
            }
            return parseFaaTfrsGeoJson(await r.json(), params.lat, params.lon);
          } catch (err) {
            lastErr = err instanceof Error ? err.message : String(err);
          }
        }
        throw new Error(lastErr);
      }),

      // 3c. Open-Meteo Local Air Quality / Wildfire Smoke PM2.5 (Zero key, global)
      (async () => {
        try {
          const r = await fetch(
            `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${params.lat.toFixed(4)}&longitude=${params.lon.toFixed(4)}&current=us_aqi,pm2_5`,
            { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(6_000) },
          );
          if (r.ok) {
            environment = parseOpenMeteoAqiJson(await r.json(), now);
          }
        } catch {
          // Non-fatal
        }
      })(),
    ];

    // 4. Auto-detected Regional Free 911 Fire/EMS, DOT Road Closures & Utility Outages
    // Washington State WSDOT Live Highway Alerts & Road Closures (I-90, I-405, SR-520, SR-18, statewide)
    if (params.lat >= 45.4 && params.lat <= 49.1 && params.lon >= -124.8 && params.lon <= -116.8) {
      tasks.push(
        runFeed('wsdot', 'WSDOT Highway Alerts & Closures', async () => {
          const geom = `${(params.lon - 0.9).toFixed(3)},${(params.lat - 0.65).toFixed(3)},${(params.lon + 0.9).toFixed(3)},${(params.lat + 0.65).toFixed(3)}`;
          const qs = `where=1%3D1&geometry=${encodeURIComponent(geom)}&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=OBJECTID,Road,RoadDirection,EventCategoryDescription,HeadlineMessage,RoadClosedFlag,LastModifiedDate&resultRecordCount=80&f=geojson`;
          const base =
            'https://data.wsdot.wa.gov/arcgis/rest/services/TravelInformation/TravelInfoRoadAlerts/FeatureServer';
          const [pRes, lRes, cRes] = await Promise.allSettled([
            fetch(`${base}/0/query?${qs}`, { signal: AbortSignal.timeout(8_000) }).then((r) =>
              r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)),
            ),
            fetch(`${base}/1/query?${qs}`, { signal: AbortSignal.timeout(8_000) }).then((r) =>
              r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)),
            ),
            fetch(`${base}/2/query?${qs}`, { signal: AbortSignal.timeout(8_000) }).then((r) =>
              r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)),
            ),
          ]);
          const seen = new Set<string>();
          const combined: LiveIncident[] = [];
          const ingest = (items: LiveIncident[]) => {
            for (const item of items) {
              const dedupKey = `${item.title.toLowerCase()}|${item.summary.slice(0, 60).toLowerCase()}`;
              if (seen.has(item.id) || seen.has(dedupKey)) continue;
              seen.add(item.id);
              seen.add(dedupKey);
              combined.push(item);
            }
          };
          if (cRes.status === 'fulfilled') ingest(parseWsdotAlertsGeoJson(cRes.value, params.lat, params.lon, true));
          if (lRes.status === 'fulfilled') ingest(parseWsdotAlertsGeoJson(lRes.value, params.lat, params.lon, false));
          if (pRes.status === 'fulfilled') ingest(parseWsdotAlertsGeoJson(pRes.value, params.lat, params.lon, false));
          if (cRes.status === 'rejected' && lRes.status === 'rejected' && pRes.status === 'rejected') {
            throw new Error('WSDOT FeatureServer unreachable');
          }
          return combined;
        }),
      );
    }

    // King County MyCommute Road Alerts & Closures (Eastside: Issaquah, Preston, Snoqualmie, Redmond/Cottage Lake, Maple Valley, etc.)
    if (params.lat >= 47.05 && params.lat <= 47.85 && params.lon >= -122.55 && params.lon <= -121.05) {
      tasks.push(
        runFeed('kingco-roads', 'King County Road Closures', async () => {
          const url =
            'https://gismaps.kingcounty.gov/arcgis/rest/services/RoadAlerts/KingCo_Road_Alerts/MapServer/0/query?where=1%3D1&outFields=*&resultRecordCount=100&f=geojson';
          const r = await fetch(url, { signal: AbortSignal.timeout(8_000) });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return parseKingCountyRoadAlertsGeoJson(await r.json(), params.lat, params.lon);
        }),
      );
    }

    // Puget Sound Energy Live Power Outages (Bellevue, Redmond, Kirkland, Issaquah, Preston, Eastside & Puget Sound)
    if (params.lat >= 46.7 && params.lat <= 49.0 && params.lon >= -123.5 && params.lon <= -121.1) {
      tasks.push(
        runFeed('pse-outages', 'PSE Live Power Outages', async () => {
          const r = await fetch(
            'https://www.pse.com/api/sitecore/OutageMap/AnonymoussMapListView',
            { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(8_000) },
          );
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return parsePseOutagesJson(await r.json(), params.lat, params.lon);
        }),
      );
    }

    // Seattle Metro Fire 911 CAD
    if (params.lat >= 47.1 && params.lat <= 48.0 && params.lon >= -122.7 && params.lon <= -121.7) {
      tasks.push(
        runFeed('seattle-911', 'Seattle Real-Time Fire 911', async () => {
          const r = await fetch(
            'https://data.seattle.gov/resource/kzjm-xkqj.json?$limit=35&$order=datetime%20DESC',
            { signal: AbortSignal.timeout(8_000) },
          );
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return parseSeattleFire911Json(await r.json(), params.lat, params.lon);
        }),
      );
    }

    // California Caltrans Lane & Road Closures (auto-picks nearest D01..D12)
    const caDistrict = pickCaltransDistrict(params.lat, params.lon);
    if (caDistrict !== null) {
      const dStr = String(caDistrict).padStart(2, '0');
      tasks.push(
        runFeed(`caltrans-d${dStr}`, `Caltrans D${dStr} Road Closures`, async () => {
          const r = await fetch(
            `https://cwwp2.dot.ca.gov/data/d${caDistrict}/lcs/lcsStatusD${dStr}.json`,
            { signal: AbortSignal.timeout(10_000) },
          );
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return parseCaltransLcsJson(await r.json(), params.lat, params.lon);
        }),
      );
    }

    // San Francisco DataSF Fire 911 Calls
    if (params.lat >= 37.65 && params.lat <= 37.86 && params.lon >= -122.55 && params.lon <= -122.34) {
      tasks.push(
        runFeed('sf-911', 'San Francisco Fire 911 CAD', async () => {
          const r = await fetch(
            'https://data.sf.gov/resource/nuek-vuh3.json?$limit=25&$order=received_dttm%20DESC',
            { signal: AbortSignal.timeout(8_000) },
          );
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return parseSfFire911Json(await r.json(), params.lat, params.lon);
        }),
      );
    }

    // 5. Optional TomTom Traffic Incidents (Nationwide street closures, crashes, jams)
    const ttKey = params.tomtomApiKey?.trim() || process.env.TOMTOM_API_KEY?.trim() || '';
    if (ttKey) {
      tasks.push(
        runFeed('tomtom', 'TomTom Live Traffic & Closures', async () => {
          const bbox = `${Math.max(params.minLon, params.lon - 0.35).toFixed(4)},${Math.max(params.minLat, params.lat - 0.35).toFixed(4)},${Math.min(params.maxLon, params.lon + 0.35).toFixed(4)},${Math.min(params.maxLat, params.lat + 0.35).toFixed(4)}`;
          const url = `https://api.tomtom.com/traffic/services/5/incidentDetails?bbox=${bbox}&fields=%7Bincidents%7Btype%2Cgeometry%7Btype%2Ccoordinates%7D%2Cproperties%7Bid%2CiconCategory%2CmagnitudeOfDelay%2Cevents%7Bdescription%7D%2CstartTime%2Cfrom%2Cto%7D%7D%7D&language=en-US&key=${encodeURIComponent(ttKey)}`;
          const r = await fetch(url, { signal: AbortSignal.timeout(8_000) });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return parseTomTomIncidentsJson(await r.json(), params.lat, params.lon);
        }),
      );
    }

    // 6. Optional Custom GeoJSON / ArcGIS / Socrata Feed URL
    if (params.customFeedUrl?.trim()) {
      const customUrl = params.customFeedUrl.trim();
      tasks.push(
        runFeed('custom', 'Custom GeoJSON Feed', async () => {
          const r = await fetch(customUrl, {
            headers: { 'User-Agent': USER_AGENT },
            signal: AbortSignal.timeout(10_000),
          });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return parseCustomGeoJson(await r.json(), params.lat, params.lon);
        }),
      );
    }

    await Promise.allSettled(tasks);

    allIncidents.sort((a, b) => {
      const distA = a.distanceKm ?? 999;
      const distB = b.distanceKm ?? 999;
      // Proximity band first so truly local incidents (< 18 km) aren't drowned out by distant metros
      const bandA = distA <= 18 ? 0 : distA <= 45 ? 1 : 2;
      const bandB = distB <= 18 ? 0 : distB <= 45 ? 1 : 2;
      if (bandA !== bandB) return bandA - bandB;

      const sevOrder = { severe: 0, moderate: 1, info: 2 };
      if (sevOrder[a.severity] !== sevOrder[b.severity]) {
        return sevOrder[a.severity] - sevOrder[b.severity];
      }
      return distA - distB;
    });

    // Attach OpenMHz / Broadcastify one-click scanner links to 911 Fire/EMS incidents
    for (const inc of allIncidents) {
      if (inc.category === 'fire_ems' && !inc.scannerLinks) {
        inc.scannerLinks = scannerLinksForCoords(inc.lat, inc.lon);
      }
    }

    const response: IncidentsResponse = {
      updatedAt: now,
      feeds,
      incidents: allIncidents,
      environment,
    };

    this.latestSnapshot = allIncidents;
    this.cache.set(gridKey, { expiresAt: now + 90_000, data: response });
    return response;
  }
}
