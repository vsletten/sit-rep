import type { AlertNotice, TrustedNetworkProfile } from '@sit-rep/shared';
import { cleanHex } from '../lookup/radioDb.ts';

export function rankWifiSecurity(security?: string | null): number {
  if (!security || !security.trim()) return 0;
  const u = security.toUpperCase();
  if (u.includes('WPA3') || u.includes('SAE') || u.includes('OWE') || u.includes('SUITE-B')) {
    return 4;
  }
  if (u.includes('WPA2') || u.includes('RSN')) {
    return 3;
  }
  if (u.includes('WPA')) {
    return 2;
  }
  if (u.includes('WEP')) {
    return 1;
  }
  return 0; // OPEN / NONE / ESS
}

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export class TrustedNetworksWatcher {
  private profiles = new Map<string, TrustedNetworkProfile>();

  constructor(initial: TrustedNetworkProfile[] = []) {
    for (const p of initial) this.profiles.set(p.ssid, p);
  }

  getProfiles(): TrustedNetworkProfile[] {
    return Array.from(this.profiles.values());
  }

  setProfiles(list: TrustedNetworkProfile[]): void {
    this.profiles.clear();
    for (const p of list) this.profiles.set(p.ssid, p);
  }

  trustSsid(
    ssid: string,
    opts: { label?: string; travels?: boolean; freezeAfterInitial?: boolean; now?: number } = {},
  ): TrustedNetworkProfile {
    const existing = this.profiles.get(ssid);
    if (existing) return existing;
    const created: TrustedNetworkProfile = {
      ssid,
      label: opts.label ?? ssid,
      trustedAt: opts.now ?? Date.now(),
      learningFrozen: opts.freezeAfterInitial ?? false,
      travels: opts.travels ?? false,
      learnedBssids: [],
      learnedOuis: [],
      minSecurityRank: -1,
      securityLabels: [],
      expectedGatewayMac: null,
      usualCoords: null,
    };
    this.profiles.set(ssid, created);
    return created;
  }

  removeSsid(ssid: string): void {
    this.profiles.delete(ssid);
  }

  setLearningFrozen(ssid: string, frozen: boolean): TrustedNetworkProfile | undefined {
    const p = this.profiles.get(ssid);
    if (!p) return undefined;
    p.learningFrozen = frozen;
    return p;
  }

  observeWifi(input: {
    ssid: string;
    bssid: string;
    security?: string | null;
    rssi: number;
    lat?: number | null;
    lon?: number | null;
    now?: number;
  }): AlertNotice[] {
    const profile = this.profiles.get(input.ssid);
    if (!profile) return [];
    const now = input.now ?? Date.now();
    const bssidNorm = input.bssid.toUpperCase();
    const oui = cleanHex(bssidNorm).slice(0, 6);
    const rank = rankWifiSecurity(input.security);
    const alerts: AlertNotice[] = [];

    // 1. Check security downgrade against baseline
    if (profile.minSecurityRank >= 2 && rank < profile.minSecurityRank) {
      const isOpen = rank === 0;
      alerts.push({
        id: `trusted-downgrade:${input.ssid}:${bssidNorm}`,
        at: now,
        updatedAt: now,
        severity: isOpen ? 'critical' : 'warn',
        kind: 'trusted_network',
        title: isOpen
          ? `Trusted SSID "${input.ssid}" seen as OPEN (${bssidNorm})`
          : `Trusted SSID "${input.ssid}" security weaker than baseline (${input.security ?? 'unknown'})`,
        detail: `Expected rank >= ${profile.minSecurityRank} (${profile.securityLabels.join(', ')}), observed ${input.security ?? 'OPEN'} at ${input.rssi} dBm. Classic Evil Twin / rogue AP indicator.`,
        deviceKey: `WIFI:${bssidNorm}`,
        acknowledged: false,
      });
      return alerts;
    }

    // 2. Check unlearned BSSID / OUI if learning is frozen
    const knownBssid = profile.learnedBssids.includes(bssidNorm);
    const knownOui = oui.length === 6 && profile.learnedOuis.includes(oui);

    if (!knownBssid && profile.learningFrozen) {
      alerts.push({
        id: `trusted-unlearned:${input.ssid}:${bssidNorm}`,
        at: now,
        updatedAt: now,
        severity: knownOui ? 'warn' : 'critical',
        kind: 'trusted_network',
        title: `Trusted SSID "${input.ssid}" on unlearned BSSID ${bssidNorm}`,
        detail: knownOui
          ? `New BSSID shares a known vendor OUI (${oui}) at ${input.rssi} dBm while learning is frozen. Could be a new mesh node or spoofed AP.`
          : `New BSSID uses an unlearned vendor OUI (${oui}) at ${input.rssi} dBm while learning is frozen.`,
        deviceKey: `WIFI:${bssidNorm}`,
        acknowledged: false,
      });
    } else if (!profile.learningFrozen) {
      if (!knownBssid) profile.learnedBssids.push(bssidNorm);
      if (oui.length === 6 && !knownOui) profile.learnedOuis.push(oui);
      if (profile.minSecurityRank < 0 || rank < profile.minSecurityRank) {
        profile.minSecurityRank = rank;
      }
      if (input.security && !profile.securityLabels.includes(input.security)) {
        profile.securityLabels.push(input.security);
      }
    }

    // 3. Check distant place anomaly if network does not travel
    if (
      !profile.travels &&
      input.lat !== undefined &&
      input.lat !== null &&
      input.lon !== undefined &&
      input.lon !== null
    ) {
      if (!profile.usualCoords) {
        if (!profile.learningFrozen) {
          profile.usualCoords = { lat: input.lat, lon: input.lon };
        }
      } else {
        const distM = haversineMeters(
          profile.usualCoords.lat,
          profile.usualCoords.lon,
          input.lat,
          input.lon,
        );
        if (distM > 1500) {
          alerts.push({
            id: `trusted-away:${input.ssid}:${bssidNorm}`,
            at: now,
            updatedAt: now,
            severity: 'warn',
            kind: 'trusted_network',
            title: `Trusted SSID "${input.ssid}" heard ${(distM / 1000).toFixed(1)} km from usual location`,
            detail: `Stationary trusted network "${input.ssid}" (${bssidNorm}) observed far from its learned home coordinates.`,
            deviceKey: `WIFI:${bssidNorm}`,
            acknowledged: false,
          });
        }
      }
    }

    return alerts;
  }

  observeGateway(input: {
    connectedSsid?: string | null;
    gatewayIp?: string | null;
    gatewayMac?: string | null;
    now?: number;
  }): AlertNotice | null {
    if (!input.connectedSsid || !input.gatewayMac) return null;
    const profile = this.profiles.get(input.connectedSsid);
    if (!profile) return null;
    const macNorm = input.gatewayMac.toUpperCase();
    const now = input.now ?? Date.now();

    if (!profile.expectedGatewayMac) {
      profile.expectedGatewayMac = macNorm;
      return null;
    }

    if (profile.expectedGatewayMac !== macNorm) {
      return {
        id: `gateway-arp:${input.connectedSsid}:${macNorm}`,
        at: now,
        updatedAt: now,
        severity: 'critical',
        kind: 'gateway_arp',
        title: `Gateway MAC changed on "${input.connectedSsid}" (${input.gatewayIp ?? 'default gw'})`,
        detail: `Learned gateway MAC was ${profile.expectedGatewayMac}, now ARP resolves to ${macNorm}. Verify router replacement vs ARP spoofing / MITM.`,
        deviceKey: `LAN:${macNorm}`,
        acknowledged: false,
      };
    }

    return null;
  }
}
