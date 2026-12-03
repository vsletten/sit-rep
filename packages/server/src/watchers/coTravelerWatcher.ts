import type {
  AlertNotice,
  CoTravelerFinding,
  CoTravelerPlace,
  Sighting,
} from '@sit-rep/shared';
import { haversineMeters } from './trustedNetworks.ts';

export interface CoTravelerEvalOptions {
  minSpreadMeters?: number;
  minDistinctPlaces?: number;
  activeWindowMs?: number;
  now?: number;
}

export function computeSpatialClusters(
  places: CoTravelerPlace[],
  clusterRadiusMeters = 450,
): { clusters: CoTravelerPlace[]; maxSpreadMeters: number } {
  if (places.length === 0) return { clusters: [], maxSpreadMeters: 0 };

  const clusters: CoTravelerPlace[] = [];
  for (const p of places) {
    const existing = clusters.find(
      (c) => haversineMeters(c.lat, c.lon, p.lat, p.lon) < clusterRadiusMeters,
    );
    if (!existing) {
      clusters.push(p);
    } else if (p.seenAt > existing.seenAt) {
      existing.seenAt = p.seenAt;
      if (p.label) existing.label = p.label;
    }
  }

  let maxSpreadMeters = 0;
  for (let i = 0; i < clusters.length; i++) {
    for (let j = i + 1; j < clusters.length; j++) {
      const d = haversineMeters(
        clusters[i].lat,
        clusters[i].lon,
        clusters[j].lat,
        clusters[j].lon,
      );
      if (d > maxSpreadMeters) maxSpreadMeters = d;
    }
  }

  return { clusters, maxSpreadMeters: Math.round(maxSpreadMeters) };
}

export class CoTravelerWatcher {
  evaluate(
    sightings: Sighting[],
    placesByDevice: Map<string, CoTravelerPlace[]>,
    opts: CoTravelerEvalOptions = {},
  ): { findings: CoTravelerFinding[]; alerts: AlertNotice[] } {
    const now = opts.now ?? Date.now();
    const minSpreadMeters = opts.minSpreadMeters ?? 500;
    const minDistinctPlaces = opts.minDistinctPlaces ?? 2;
    const activeWindowMs = opts.activeWindowMs ?? 30 * 60_000;

    const findings: CoTravelerFinding[] = [];
    const alerts: AlertNotice[] = [];

    for (const s of sightings) {
      if (s.mine || s.kind === 'LAN') continue;
      if (now - s.lastSeen > activeWindowMs) continue;

      const rawPlaces = placesByDevice.get(s.key);
      if (!rawPlaces || rawPlaces.length < minDistinctPlaces) continue;

      const { clusters, maxSpreadMeters } = computeSpatialClusters(rawPlaces, 450);
      if (clusters.length < minDistinctPlaces || maxSpreadMeters < minSpreadMeters) continue;

      const finding: CoTravelerFinding = {
        deviceKey: s.key,
        title: s.customName?.trim() || s.title,
        kind: s.kind,
        distinctPlaces: clusters.length,
        maxSpreadMeters,
        places: clusters.slice(0, 8),
        lastSeen: s.lastSeen,
        rssi: s.rssi,
      };
      findings.push(finding);

      const kmStr = (maxSpreadMeters / 1000).toFixed(1);
      const placeNames = clusters
        .slice(0, 3)
        .map((p) => p.label || `${p.lat.toFixed(3)},${p.lon.toFixed(3)}`)
        .join(' → ');

      alerts.push({
        id: `co-traveler:${s.key}`,
        at: now,
        updatedAt: now,
        severity: clusters.length >= 3 || maxSpreadMeters >= 1500 ? 'critical' : 'warn',
        kind: 'co_traveler',
        title: `Possible Co-Traveler: ${finding.title} (${clusters.length} locations)`,
        detail: `Observed alongside you across ${clusters.length} distinct locations spanning ${kmStr} km (${placeNames}). If this is your own phone, car, or a companion's device, mark it as Mine to mute.`,
        deviceKey: s.key,
        acknowledged: false,
      });
    }

    findings.sort((a, b) => {
      if (b.distinctPlaces !== a.distinctPlaces) return b.distinctPlaces - a.distinctPlaces;
      return b.maxSpreadMeters - a.maxSpreadMeters;
    });

    return { findings, alerts };
  }
}
