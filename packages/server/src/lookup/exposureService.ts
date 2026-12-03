import type {
  FixedSensorFeature,
  PointExposureSummary,
  RouteAuditResponse,
  RouteExposureOption,
  SensorBreakdownCounts,
} from '@sit-rep/shared';
import type { SensorsGeoIndex } from './sensorsGeo.ts';
import { haversineMeters } from '../watchers/trustedNetworks.ts';

const USER_AGENT = 'sit-rep/0.1 (local-macos-situational-awareness)';

function emptyCounts(): SensorBreakdownCounts {
  return { total: 0, plate: 0, camera: 0, speed: 0, red: 0, gunshot: 0 };
}

function addCount(counts: SensorBreakdownCounts, sensor: FixedSensorFeature): void {
  counts.total += 1;
  counts[sensor.kind] += 1;
}

export function bearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLon = toRad(lon2 - lon1);
  const y = Math.sin(dLon) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function angularDiffDeg(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

export function isPointInSensorSightline(
  sensor: FixedSensorFeature,
  lat: number,
  lon: number,
): boolean {
  const distM = haversineMeters(sensor.lat, sensor.lon, lat, lon);
  if (sensor.kind === 'gunshot') {
    return distM <= 120;
  }
  const facings = sensor.facings ?? [];
  if (facings.length > 0) {
    if (distM > 60) return false;
    const brg = bearingDeg(sensor.lat, sensor.lon, lat, lon);
    return facings.some((f) => angularDiffDeg(brg, f) <= 28);
  }
  return distM <= 30;
}

export function computePointExposure(
  sensorsGeo: SensorsGeoIndex,
  lat: number,
  lon: number,
): PointExposureSummary {
  const padLat = 0.011; // ~1.2 km
  const padLon = 0.011 / Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const nearby = sensorsGeo.inBounds(
    lat - padLat,
    lon - padLon,
    lat + padLat,
    lon + padLon,
    4000,
  );

  const within500m = emptyCounts();
  const within1km = emptyCounts();
  const inSightlineSensors: FixedSensorFeature[] = [];

  for (const s of nearby) {
    const d = haversineMeters(lat, lon, s.lat, s.lon);
    if (d <= 1000) addCount(within1km, s);
    if (d <= 500) addCount(within500m, s);
    if (d <= 120 && isPointInSensorSightline(s, lat, lon)) {
      inSightlineSensors.push(s);
    }
  }

  return {
    lat,
    lon,
    inSightlineCount: inSightlineSensors.length,
    inSightlineSensors: inSightlineSensors.slice(0, 25),
    within500m,
    within1km,
  };
}

function pointToSegmentMeters(
  pLat: number,
  pLon: number,
  aLon: number,
  aLat: number,
  bLon: number,
  bLat: number,
): number {
  const cosLat = Math.cos((pLat * Math.PI) / 180);
  const kx = 111_320 * cosLat;
  const ky = 111_320;

  const px = (pLon - aLon) * kx;
  const py = (pLat - aLat) * ky;
  const dx = (bLon - aLon) * kx;
  const dy = (bLat - aLat) * ky;

  const lenSq = dx * dx + dy * dy;
  const t = lenSq > 0 ? Math.max(0, Math.min(1, (px * dx + py * dy) / lenSq)) : 0;
  const cx = t * dx;
  const cy = t * dy;
  return Math.hypot(px - cx, py - cy);
}

export function scoreRouteGeometry(
  sensorsGeo: SensorsGeoIndex,
  geometry: Array<[number, number]>,
  corridorMeters = 45,
): { counts: SensorBreakdownCounts; exposureScore: number; hits: FixedSensorFeature[] } {
  if (geometry.length < 2) {
    return { counts: emptyCounts(), exposureScore: 0, hits: [] };
  }

  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  for (const [lon, lat] of geometry) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
  }

  const padDeg = 0.0015;
  const candidates = sensorsGeo.inBounds(
    minLat - padDeg,
    minLon - padDeg,
    maxLat + padDeg,
    maxLon + padDeg,
    6000,
  );

  // Downsample ultra-dense geometries slightly only if huge, preserving fidelity
  const counts = emptyCounts();
  const hits: FixedSensorFeature[] = [];
  const degPad = corridorMeters / 100_000 + 0.0005;

  for (const s of candidates) {
    let minD = Infinity;
    for (let i = 0; i < geometry.length - 1; i++) {
      const [aLon, aLat] = geometry[i];
      const [bLon, bLat] = geometry[i + 1];
      if (
        s.lat < Math.min(aLat, bLat) - degPad ||
        s.lat > Math.max(aLat, bLat) + degPad ||
        s.lon < Math.min(aLon, bLon) - degPad ||
        s.lon > Math.max(aLon, bLon) + degPad
      ) {
        continue;
      }
      const d = pointToSegmentMeters(s.lat, s.lon, aLon, aLat, bLon, bLat);
      if (d < minD) minD = d;
      if (minD <= corridorMeters) break;
    }

    if (minD <= corridorMeters) {
      addCount(counts, s);
      hits.push(s);
    }
  }

  const exposureScore =
    counts.plate * 5 +
    counts.red * 3 +
    counts.speed * 3 +
    counts.camera * 2 +
    counts.gunshot * 1;

  return { counts, exposureScore, hits: hits.slice(0, 120) };
}

export async function auditCleanRoutes(
  sensorsGeo: SensorsGeoIndex,
  params: {
    originLat: number;
    originLon: number;
    originLabel?: string;
    destLat: number;
    destLon: number;
    destLabel: string;
    profile?: 'driving' | 'foot';
  },
): Promise<RouteAuditResponse> {
  const profile = params.profile === 'foot' ? 'foot' : 'driving';
  const url = `https://router.project-osrm.org/route/v1/${profile}/${params.originLon.toFixed(6)},${params.originLat.toFixed(6)};${params.destLon.toFixed(6)},${params.destLat.toFixed(6)}?alternatives=3&overview=full&geometries=geojson`;

  const r = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(10_000),
  });
  if (!r.ok) {
    throw new Error(`OSRM routing failed: HTTP ${r.status}`);
  }
  const json = (await r.json()) as {
    routes?: Array<{
      distance: number;
      duration: number;
      geometry?: { coordinates?: Array<[number, number]> };
    }>;
  };

  const rawRoutes = json.routes ?? [];
  const scored: RouteExposureOption[] = rawRoutes.map((rt, idx) => {
    const geometry = rt.geometry?.coordinates ?? [];
    const { counts, exposureScore, hits } = scoreRouteGeometry(sensorsGeo, geometry);
    return {
      id: `route-${idx + 1}`,
      label: idx === 0 ? 'Fastest Route' : `Alternative ${idx}`,
      distanceKm: Number((rt.distance / 1000).toFixed(1)),
      durationMin: Math.max(1, Math.round(rt.duration / 60)),
      geometry,
      exposureScore,
      counts,
      hits,
      isCleanest: false,
    };
  });

  if (scored.length > 0) {
    let bestIdx = 0;
    for (let i = 1; i < scored.length; i++) {
      if (
        scored[i].exposureScore < scored[bestIdx].exposureScore ||
        (scored[i].exposureScore === scored[bestIdx].exposureScore &&
          scored[i].durationMin < scored[bestIdx].durationMin)
      ) {
        bestIdx = i;
      }
    }
    scored[bestIdx].isCleanest = true;
    if (bestIdx > 0) {
      scored[bestIdx].label = `Cleanest Route (Alt ${bestIdx})`;
    } else if (scored.length > 1) {
      scored[0].label = 'Fastest & Cleanest';
    }
  }

  return {
    origin: {
      lat: params.originLat,
      lon: params.originLon,
      label: params.originLabel,
    },
    destination: {
      lat: params.destLat,
      lon: params.destLon,
      label: params.destLabel,
    },
    routes: scored,
  };
}
