import type { AlertNotice } from '@sit-rep/shared';

interface BleArrivalSample {
  key: string;
  at: number;
  rssi: number;
  pairingFamily: string | null;
  randomizedNameOnly: boolean;
}

function median(nums: number[]): number {
  if (nums.length === 0) return -100;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? Math.round((sorted[mid - 1] + sorted[mid]) / 2) : sorted[mid];
}

export class FloodMonitor {
  private static readonly WINDOW_MS = 10_000;
  private static readonly POPUP_THRESHOLD = 6;
  private static readonly NAME_THRESHOLD = 10;
  private static readonly WIFI_BEACON_THRESHOLD = 8;
  private static readonly MAX_SPREAD_DB = 12;

  private recentBle: BleArrivalSample[] = [];
  private quarantinedKeys = new Set<string>();

  isQuarantined(key: string): boolean {
    return this.quarantinedKeys.has(key);
  }

  getQuarantinedCount(): number {
    return this.quarantinedKeys.size;
  }

  clearQuarantine(): void {
    this.quarantinedKeys.clear();
  }

  observeBleArrival(input: {
    key: string;
    isNew: boolean;
    randomized: boolean;
    pairingFamily: string | null;
    hasLocalName: boolean;
    rssi: number;
    now?: number;
  }): AlertNotice | null {
    if (!input.isNew) return null;
    const now = input.now ?? Date.now();
    this.recentBle = this.recentBle.filter((s) => now - s.at <= FloodMonitor.WINDOW_MS);

    const randomizedNameOnly = !input.pairingFamily && input.randomized && input.hasLocalName;
    if (!input.pairingFamily && !randomizedNameOnly) return null;

    this.recentBle.push({
      key: input.key,
      at: now,
      rssi: input.rssi,
      pairingFamily: input.pairingFamily,
      randomizedNameOnly,
    });

    const popups = this.recentBle.filter((s) => s.pairingFamily !== null);
    if (popups.length >= FloodMonitor.POPUP_THRESHOLD) {
      const med = median(popups.map((p) => p.rssi));
      const clustered = popups.filter((p) => Math.abs(p.rssi - med) <= FloodMonitor.MAX_SPREAD_DB);
      if (clustered.length >= FloodMonitor.POPUP_THRESHOLD) {
        for (const c of clustered) this.quarantinedKeys.add(c.key);
        const families = Array.from(new Set(clustered.map((c) => c.pairingFamily!)));
        return {
          id: `ble-pairing-flood:${Math.floor(now / 10_000)}`,
          at: now,
          updatedAt: now,
          severity: 'critical',
          kind: 'pairing_flood',
          title: `BLE Pairing Flood (${clustered.length} new addresses · ~${med} dBm)`,
          detail: `Burst of ${clustered.length} brand-new BLE pairing advertisements (${families.join(', ')}) at uniform loudness (~${med} dBm) in 10s. Burst addresses quarantined from live roster.`,
          acknowledged: false,
        };
      }
    }

    const nameBurst = this.recentBle.filter((s) => s.randomizedNameOnly);
    if (nameBurst.length >= FloodMonitor.NAME_THRESHOLD) {
      const med = median(nameBurst.map((n) => n.rssi));
      const clustered = nameBurst.filter(
        (n) => Math.abs(n.rssi - med) <= FloodMonitor.MAX_SPREAD_DB,
      );
      if (clustered.length >= FloodMonitor.NAME_THRESHOLD) {
        for (const c of clustered) this.quarantinedKeys.add(c.key);
        return {
          id: `ble-name-flood:${Math.floor(now / 10_000)}`,
          at: now,
          updatedAt: now,
          severity: 'warn',
          kind: 'pairing_flood',
          title: `BLE Randomized Name Flood (${clustered.length} addresses · ~${med} dBm)`,
          detail: `Burst of ${clustered.length} new randomized BLE name advertisements around ${med} dBm within 10s. Quarantined from roster.`,
          acknowledged: false,
        };
      }
    }

    return null;
  }

  observeWifiBatch(
    batch: Array<{ key: string; ssid: string; isNew: boolean; rssi: number }>,
    now: number = Date.now(),
  ): AlertNotice | null {
    const freshNamed = batch.filter((b) => b.isNew && b.ssid.trim().length > 0);
    // Distinct SSIDs only (ignore multi-BSSID enterprise/mesh sharing one SSID)
    const bySsid = new Map<string, { key: string; rssi: number }>();
    for (const item of freshNamed) {
      if (!bySsid.has(item.ssid)) bySsid.set(item.ssid, { key: item.key, rssi: item.rssi });
    }
    if (bySsid.size < FloodMonitor.WIFI_BEACON_THRESHOLD) return null;

    const entries = Array.from(bySsid.values());
    const med = median(entries.map((e) => e.rssi));
    const clustered = entries.filter((e) => Math.abs(e.rssi - med) <= 8);
    if (clustered.length < FloodMonitor.WIFI_BEACON_THRESHOLD) return null;

    for (const c of clustered) this.quarantinedKeys.add(c.key);
    return {
      id: `wifi-beacon-flood:${Math.floor(now / 15_000)}`,
      at: now,
      updatedAt: now,
      severity: 'critical',
      kind: 'wifi_beacon_flood',
      title: `Wi-Fi Beacon Flood (${clustered.length} new SSIDs · ~${med} dBm)`,
      detail: `Single scan introduced ${clustered.length} distinct new SSIDs clustered around ${med} dBm. Quarantined from live roster.`,
      acknowledged: false,
    };
  }

  observeDeauthBurst(input: {
    bssid: string;
    targetMac?: string;
    count: number;
    channel?: number;
    now?: number;
  }): AlertNotice | null {
    if (input.count < 5) return null;
    const now = input.now ?? Date.now();
    return {
      id: `deauth-flood:${input.bssid.toUpperCase()}:${Math.floor(now / 15_000)}`,
      at: now,
      updatedAt: now,
      severity: 'critical',
      kind: 'deauth_flood',
      title: `802.11 Deauthentication Burst (${input.count} frames on ${input.bssid.toUpperCase()})`,
      detail: `Captured ${input.count} management deauth/disassoc frames${input.channel ? ` on Ch ${input.channel}` : ''}${input.targetMac ? ` targeting ${input.targetMac}` : ''}.`,
      deviceKey: `WIFI:${input.bssid.toUpperCase()}`,
      acknowledged: false,
    };
  }
}
