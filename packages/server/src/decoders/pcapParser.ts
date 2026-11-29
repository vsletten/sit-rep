import type { SensorEvent } from '@sit-rep/shared';

function freqMhzToChannel(mhz: number): number | undefined {
  if (mhz === 2484) return 14;
  if (mhz >= 2412 && mhz <= 2472) return Math.round((mhz - 2407) / 5);
  if (mhz >= 5180 && mhz <= 5885) return Math.round((mhz - 5000) / 5);
  if (mhz >= 5955 && mhz <= 7115) return Math.round((mhz - 5950) / 5);
  return undefined;
}

function normMac(mac: string): string {
  return mac
    .split(':')
    .map((x) => x.padStart(2, '0').toUpperCase())
    .join(':');
}

export class PcapLineParser {
  private deauthWindow = new Map<string, number[]>();
  private arpTable = new Map<string, string>();

  parseLine(line: string, now = Date.now()): SensorEvent | null {
    const trimmed = line.trim();
    if (!trimmed) return null;

    // 1. L2 ARP Reply check
    const arpMatch = trimmed.match(
      /ARP,\s*Reply\s+(\d+\.\d+\.\d+\.\d+)\s+is-at\s+([0-9a-fA-F:]{11,17})/i,
    );
    if (arpMatch) {
      const ip = arpMatch[1];
      const mac = normMac(arpMatch[2]);
      const prev = this.arpTable.get(ip);
      this.arpTable.set(ip, mac);
      if (prev && prev !== mac) {
        return {
          type: 'pcap_frame',
          at: now,
          source: 'pcap_80211',
          frameKind: 'arp_conflict',
          sourceMac: mac,
          ip,
          previousMac: prev,
        };
      }
      return null;
    }

    const mhzMatch = trimmed.match(/\b(\d{4})\s*MHz\b/);
    const channel = mhzMatch ? freqMhzToChannel(parseInt(mhzMatch[1], 10)) : undefined;
    const rssiMatch = trimmed.match(/(-\d{2,3})dBm\s+signal/i);
    const rssi = rssiMatch ? parseInt(rssiMatch[1], 10) : undefined;
    const saMatch = trimmed.match(/\bSA:([0-9a-fA-F:]{17})\b/);
    const bssidMatch = trimmed.match(/\bBSSID:([0-9a-fA-F:]{17})\b/);
    const daMatch = trimmed.match(/\bDA:([0-9a-fA-F:]{17})\b/);

    // 2. 802.11 Probe Request
    if (trimmed.includes('Probe Request') && saMatch) {
      const ssidMatch = trimmed.match(/Probe Request\s*\(([^)]*)\)/);
      return {
        type: 'pcap_frame',
        at: now,
        source: 'pcap_80211',
        frameKind: 'probe_request',
        sourceMac: normMac(saMatch[1]),
        ssid: ssidMatch?.[1]?.trim() || undefined,
        rssi,
        channel,
      };
    }

    // 3. 802.11 DeAuthentication / Disassociation burst
    if (trimmed.includes('DeAuthentication') || trimmed.includes('Disassociation')) {
      const bssid = bssidMatch ? normMac(bssidMatch[1]) : saMatch ? normMac(saMatch[1]) : 'FF:FF:FF:FF:FF:FF';
      const list = (this.deauthWindow.get(bssid) ?? []).filter((ts) => now - ts <= 5_000);
      list.push(now);
      this.deauthWindow.set(bssid, list);
      if (list.length >= 5) {
        this.deauthWindow.set(bssid, []);
        return {
          type: 'pcap_frame',
          at: now,
          source: 'pcap_80211',
          frameKind: 'deauth_burst',
          sourceMac: saMatch ? normMac(saMatch[1]) : bssid,
          bssid,
          targetMac: daMatch ? normMac(daMatch[1]) : undefined,
          count: list.length,
          channel,
        };
      }
      return null;
    }

    // 4. Associated client Data frame
    if (trimmed.includes('Data') && bssidMatch && saMatch) {
      const bssid = normMac(bssidMatch[1]);
      const sa = normMac(saMatch[1]);
      const da = daMatch ? normMac(daMatch[1]) : undefined;
      const stationMac = sa === bssid && da && da !== 'FF:FF:FF:FF:FF:FF' ? da : sa;
      if (stationMac !== bssid && stationMac !== 'FF:FF:FF:FF:FF:FF') {
        return {
          type: 'pcap_frame',
          at: now,
          source: 'pcap_80211',
          frameKind: 'station_assoc',
          sourceMac: stationMac,
          bssid,
          rssi,
          channel,
        };
      }
    }

    return null;
  }
}
