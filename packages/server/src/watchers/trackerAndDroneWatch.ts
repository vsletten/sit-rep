import type { AlertNotice } from '@sit-rep/shared';
import { haversineMeters } from './trustedNetworks.ts';

export class TrackerAndDroneWatcher {
  private seenUasFirstAt = new Map<string, number>();

  evaluateTrackers(
    candidates: Array<{
      key: string;
      title: string;
      separatedTracker?: boolean;
      mine: boolean;
      firstSeen: number;
      lastSeen: number;
      hitCount: number;
      rssi: number | null;
      seenPlacesCount?: number;
    }>,
    opts: { trackerPersistMin: number; now?: number },
  ): AlertNotice[] {
    const now = opts.now ?? Date.now();
    const minDwellMs = opts.trackerPersistMin * 60_000;
    const alerts: AlertNotice[] = [];

    for (const c of candidates) {
      if (c.mine || !c.separatedTracker) continue;
      if (now - c.lastSeen > 20 * 60_000) continue; // quiet > 20m

      const dwellMs = c.lastSeen - c.firstSeen;
      const multiPlace = (c.seenPlacesCount ?? 0) >= 2;
      if (dwellMs >= minDwellMs || multiPlace) {
        const mins = Math.max(1, Math.round(dwellMs / 60_000));
        alerts.push({
          id: `tracker-persist:${c.key}`,
          at: now,
          updatedAt: now,
          severity: 'warn',
          kind: 'separated_tracker',
          title: `Persistent Separated Tracker: ${c.title}`,
          detail: `Advertising separated-from-owner status for ${mins} min (${c.hitCount} hits${c.rssi !== null ? `, latest ${c.rssi} dBm` : ''}${multiPlace ? `, seen across ${c.seenPlacesCount} saved places` : ''}). Hypothesis only — use Hunt Geiger to check proximity or Mark Mine if yours.`,
          deviceKey: c.key,
          acknowledged: false,
        });
      }
    }

    return alerts;
  }

  evaluateDrones(
    drones: Array<{
      key: string;
      uasId: string;
      lat: number;
      lon: number;
      altM?: number;
      emergency?: boolean;
    }>,
    opts: {
      operator?: { lat: number; lon: number } | null;
      perimeterM: number;
      swarmCount: number;
      swarmWindowSec: number;
      now?: number;
    },
  ): AlertNotice[] {
    const now = opts.now ?? Date.now();
    const alerts: AlertNotice[] = [];

    for (const d of drones) {
      if (!this.seenUasFirstAt.has(d.uasId)) {
        this.seenUasFirstAt.set(d.uasId, now);
      }

      if (opts.operator) {
        const distM = Math.round(
          haversineMeters(opts.operator.lat, opts.operator.lon, d.lat, d.lon),
        );
        if (distM <= opts.perimeterM || d.emergency) {
          alerts.push({
            id: `drone-perimeter:${d.uasId}`,
            at: now,
            updatedAt: now,
            severity: d.emergency ? 'critical' : 'warn',
            kind: 'drone_perimeter',
            title: d.emergency
              ? `UAS Emergency Status: ${d.uasId} (${distM} m)`
              : `Remote ID Drone Inside Perimeter: ${d.uasId} (${distM} m)`,
            detail: `Aircraft ${d.uasId} reported position ${distM} m from operator (threshold ${opts.perimeterM} m${d.altM !== undefined ? `, alt ${Math.round(d.altM)} m` : ''}).`,
            deviceKey: d.key,
            acknowledged: false,
          });
        }
      } else if (d.emergency) {
        alerts.push({
          id: `drone-emergency:${d.uasId}`,
          at: now,
          updatedAt: now,
          severity: 'critical',
          kind: 'drone_perimeter',
          title: `UAS Emergency Status: ${d.uasId}`,
          detail: `Aircraft ${d.uasId} is broadcasting ASTM Remote ID emergency status.`,
          deviceKey: d.key,
          acknowledged: false,
        });
      }
    }

    // Prune stale UAS window entries and check swarm threshold
    const windowMs = opts.swarmWindowSec * 1000;
    for (const [id, seenAt] of this.seenUasFirstAt.entries()) {
      if (now - seenAt > windowMs) this.seenUasFirstAt.delete(id);
    }

    const recentUas = Array.from(this.seenUasFirstAt.keys());
    if (recentUas.length >= opts.swarmCount) {
      alerts.push({
        id: `drone-swarm:${Math.floor(now / windowMs)}`,
        at: now,
        updatedAt: now,
        severity: 'critical',
        kind: 'drone_swarm',
        title: `Drone Swarm Detected (${recentUas.length} UAS in ${opts.swarmWindowSec}s)`,
        detail: `Remote ID observed ${recentUas.length} distinct aircraft (${recentUas.slice(0, 5).join(', ')}) within ${opts.swarmWindowSec}s window.`,
        acknowledged: false,
      });
    }

    return alerts;
  }
}
