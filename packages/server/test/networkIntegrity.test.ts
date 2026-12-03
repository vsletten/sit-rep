import { describe, expect, it } from 'vitest';
import {
  NetworkIntegrityWatcher,
  detectVpnFromRouteAndIfconfig,
  isPrivateIpv4,
  parseScutilDnsServers,
} from '../src/watchers/networkIntegrityWatcher.ts';

describe('NetworkIntegrityWatcher — Karma/Pineapple & DNS/VPN Guard', () => {
  it('flags a single BSSID broadcasting 4+ unrelated SSIDs (Karma / MANA)', () => {
    const w = new NetworkIntegrityWatcher();
    const bssid = 'DE:AD:BE:EF:00:01';
    w.observeWifiScan([{ bssid, ssid: 'Starbucks WiFi', security: 'OPEN', rssi: -45 }], 1000);
    w.observeWifiScan([{ bssid, ssid: 'attwifi', security: 'OPEN', rssi: -46 }], 2000);
    w.observeWifiScan([{ bssid, ssid: 'DeltaWiFi', security: 'OPEN', rssi: -45 }], 3000);
    const alerts = w.observeWifiScan(
      [{ bssid, ssid: 'Home-5G', security: 'OPEN', rssi: -44 }],
      4000,
    );
    expect(alerts.some((a) => a.kind === 'karma_ap')).toBe(true);
    expect(w.getStatus().status).toBe('alert');
  });

  it('flags an open multi-SSID cluster sharing one 5-octet MAC prefix at similar RSSI', () => {
    const w = new NetworkIntegrityWatcher();
    const alerts = w.observeWifiScan(
      [
        { bssid: '02:13:37:AA:BB:01', ssid: 'Free_Airport_WiFi', security: 'OPEN', rssi: -52 },
        { bssid: '02:13:37:AA:BB:02', ssid: 'Starbucks_Guest', security: 'OPEN', rssi: -53 },
        { bssid: '02:13:37:AA:BB:03', ssid: 'Marriott_Bonvoy', security: 'OPEN', rssi: -51 },
        { bssid: '02:13:37:AA:BB:04', ssid: 'xfinitywifi', security: 'OPEN', rssi: -54 },
        { bssid: '02:13:37:AA:BB:05', ssid: 'Boingo_Hotspot', security: 'OPEN', rssi: -52 },
      ],
      5000,
    );
    expect(alerts.some((a) => a.kind === 'karma_ap')).toBe(true);
  });

  it('detects DNS private-IP hijacking, captive portals, and VPN drop egress drift', () => {
    const w = new NetworkIntegrityWatcher();
    expect(isPrivateIpv4('192.168.1.1')).toBe(true);
    expect(isPrivateIpv4('1.1.1.1')).toBe(false);
    expect(parseScutilDnsServers('  nameserver[0] : 1.1.1.1\n  nameserver[1] : 9.9.9.9\n')).toEqual([
      '1.1.1.1',
      '9.9.9.9',
    ]);
    expect(detectVpnFromRouteAndIfconfig('  interface: utun4\n')).toBe(true);
    expect(detectVpnFromRouteAndIfconfig('  interface: en0\n')).toBe(false);

    // Baseline on VPN
    const first = w.evaluateProbeResults(
      {
        dnsServers: ['1.1.1.1'],
        resolvedCanaryIps: ['17.253.144.10'],
        captivePortalBody: '<HTML><HEAD><TITLE>Success</TITLE></HEAD><BODY>Success</BODY></HTML>',
        captivePortalHttpStatus: 200,
        vpnInterfaceActive: true,
        publicIp: '198.51.100.10',
        publicOrg: 'Mullvad VPN',
      },
      1000,
    );
    expect(first.status.status).toBe('ok');
    expect(first.alerts).toHaveLength(0);

    // VPN drops + DNS hijacked to local portal
    const second = w.evaluateProbeResults(
      {
        dnsServers: ['192.168.88.1'],
        resolvedCanaryIps: ['192.168.88.1'],
        captivePortalBody: '<html>Please Sign In</html>',
        captivePortalHttpStatus: 302,
        vpnInterfaceActive: false,
        publicIp: '203.0.113.55',
        publicOrg: 'CoffeeShop ISP',
      },
      2000,
    );
    expect(second.status.status).toBe('alert');
    expect(second.status.dnsHijackSuspected).toBe(true);
    expect(second.status.captivePortalSuspected).toBe(true);
    expect(second.status.egressChanged).toBe(true);
    expect(second.alerts.some((a) => a.title.includes('VPN'))).toBe(true);
    expect(second.alerts.some((a) => a.title.includes('DNS'))).toBe(true);
  });
});
