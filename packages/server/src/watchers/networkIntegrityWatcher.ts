import dns from 'node:dns/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { AlertNotice, NetworkIntegrityStatus } from '@sit-rep/shared';
import { rankWifiSecurity } from './trustedNetworks.ts';

const execFileAsync = promisify(execFile);

export function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 169 && b === 254) return true;
  return false;
}

export function parseScutilDnsServers(stdout: string): string[] {
  const servers = new Set<string>();
  for (const line of stdout.split('\n')) {
    const m = line.match(/nameserver\[\d+\]\s*:\s*([0-9a-fA-F:.]+)/);
    if (m) servers.add(m[1]);
  }
  return Array.from(servers);
}

export function detectVpnFromRouteAndIfconfig(routeStdout: string): boolean {
  const m = routeStdout.match(/interface:\s*(\S+)/);
  if (!m) return false;
  const iface = m[1].toLowerCase();
  return (
    iface.startsWith('utun') ||
    iface.startsWith('ppp') ||
    iface.startsWith('ipsec') ||
    iface.startsWith('wg') ||
    iface.startsWith('tun') ||
    iface.startsWith('tap')
  );
}

export class NetworkIntegrityWatcher {
  private ssidsByBssid = new Map<string, Set<string>>();
  private karmaAlertIds = new Set<string>();
  private previousEgress: { ip: string; org: string | null; vpnActive: boolean } | null = null;
  private status: NetworkIntegrityStatus = {
    checkedAt: null,
    status: 'unknown',
    dnsServers: [],
    dnsHijackSuspected: false,
    captivePortalSuspected: false,
    publicIp: null,
    publicOrg: null,
    publicCity: null,
    publicCountry: null,
    egressChanged: false,
    egressChangeDetail: null,
    vpnInterfaceActive: false,
    karmaAlertsCount: 0,
    issues: [],
  };

  getStatus(): NetworkIntegrityStatus {
    return {
      ...this.status,
      dnsServers: [...this.status.dnsServers],
      issues: [...this.status.issues],
    };
  }

  observeWifiScan(
    networks: Array<{ bssid: string; ssid: string; security?: string | null; rssi: number }>,
    now = Date.now(),
  ): AlertNotice[] {
    const alerts: AlertNotice[] = [];
    const openByPrefix5 = new Map<string, Array<{ ssid: string; bssid: string; rssi: number }>>();

    for (const net of networks) {
      const bssid = net.bssid.toUpperCase();
      const ssid = net.ssid.trim();
      if (!ssid) continue;

      // 1. Track multiple unrelated SSIDs emitted by the exact same BSSID (Karma / MANA)
      const seen = this.ssidsByBssid.get(bssid) ?? new Set<string>();
      seen.add(ssid);
      this.ssidsByBssid.set(bssid, seen);

      if (seen.size >= 4) {
        const id = `karma-bssid:${bssid}`;
        this.karmaAlertIds.add(id);
        const list = Array.from(seen).slice(0, 6).join(', ');
        alerts.push({
          id,
          at: now,
          updatedAt: now,
          severity: 'critical',
          kind: 'karma_ap',
          title: `Possible Karma / Rogue AP: ${bssid} (${seen.size} SSIDs)`,
          detail: `Single BSSID ${bssid} has advertised ${seen.size} different network names (${list}) at ${net.rssi} dBm — strong Wi-Fi Pineapple / Karma indicator.`,
          deviceKey: `WIFI:${bssid}`,
          acknowledged: false,
        });
      }

      // 2. Group OPEN networks sharing the same first 5 MAC octets (virtual BSSID Karma cluster)
      if (rankWifiSecurity(net.security) === 0) {
        const prefix5 = bssid.slice(0, 14); // AA:BB:CC:DD:EE
        const bucket = openByPrefix5.get(prefix5) ?? [];
        if (!bucket.some((x) => x.ssid === ssid)) {
          bucket.push({ ssid, bssid, rssi: net.rssi });
        }
        openByPrefix5.set(prefix5, bucket);
      }
    }

    for (const [prefix5, entries] of openByPrefix5.entries()) {
      if (entries.length >= 5) {
        const rssis = entries.map((e) => e.rssi);
        const spread = Math.max(...rssis) - Math.min(...rssis);
        if (spread <= 8) {
          const id = `karma-cluster:${prefix5}`;
          this.karmaAlertIds.add(id);
          const sample = entries
            .slice(0, 5)
            .map((e) => e.ssid)
            .join(', ');
          alerts.push({
            id,
            at: now,
            updatedAt: now,
            severity: 'critical',
            kind: 'karma_ap',
            title: `Open AP Cluster / Pineapple Suspect (${prefix5}:xx · ${entries.length} SSIDs)`,
            detail: `${entries.length} distinct OPEN networks (${sample}) share MAC prefix ${prefix5} within ${spread} dB RSSI spread — classic rogue multi-SSID beacon array.`,
            deviceKey: `WIFI:${entries[0].bssid}`,
            acknowledged: false,
          });
        }
      }
    }

    this.status.karmaAlertsCount = this.karmaAlertIds.size;
    this.recomputeStatusSummary();
    return alerts;
  }

  evaluateProbeResults(
    input: {
      dnsServers: string[];
      resolvedCanaryIps: string[];
      captivePortalBody?: string | null;
      captivePortalHttpStatus?: number | null;
      vpnInterfaceActive: boolean;
      publicIp?: string | null;
      publicOrg?: string | null;
      publicCity?: string | null;
      publicCountry?: string | null;
    },
    now = Date.now(),
  ): { status: NetworkIntegrityStatus; alerts: AlertNotice[] } {
    const alerts: AlertNotice[] = [];
    const dnsHijackSuspected =
      input.resolvedCanaryIps.length > 0 && input.resolvedCanaryIps.some((ip) => isPrivateIpv4(ip));

    const captivePortalSuspected =
      (input.captivePortalHttpStatus !== undefined &&
        input.captivePortalHttpStatus !== null &&
        input.captivePortalHttpStatus !== 200) ||
      (typeof input.captivePortalBody === 'string' &&
        input.captivePortalBody.length > 0 &&
        !input.captivePortalBody.includes('Success'));

    let egressChanged = false;
    let egressChangeDetail: string | null = null;

    if (input.publicIp) {
      if (this.previousEgress) {
        if (this.previousEgress.vpnActive && !input.vpnInterfaceActive) {
          egressChanged = true;
          egressChangeDetail = `VPN tunnel dropped — egress shifted from ${this.previousEgress.org ?? this.previousEgress.ip} to ${input.publicOrg ?? input.publicIp}`;
          alerts.push({
            id: `net-vpn-drop:${now}`,
            at: now,
            updatedAt: now,
            severity: 'critical',
            kind: 'network_integrity',
            title: 'VPN Tunnel Dropped — Egress Exposed',
            detail: egressChangeDetail,
            acknowledged: false,
          });
        } else if (this.previousEgress.ip !== input.publicIp) {
          egressChanged = true;
          egressChangeDetail = `Public IP changed: ${this.previousEgress.ip} → ${input.publicIp}${input.publicOrg ? ` (${input.publicOrg})` : ''}`;
          alerts.push({
            id: `net-egress-drift:${input.publicIp}`,
            at: now,
            updatedAt: now,
            severity: 'warn',
            kind: 'network_integrity',
            title: 'Public Egress IP / ASN Changed',
            detail: egressChangeDetail,
            acknowledged: false,
          });
        }
      }
      this.previousEgress = {
        ip: input.publicIp,
        org: input.publicOrg ?? null,
        vpnActive: input.vpnInterfaceActive,
      };
    }

    if (dnsHijackSuspected) {
      alerts.push({
        id: 'net-dns-hijack',
        at: now,
        updatedAt: now,
        severity: 'critical',
        kind: 'network_integrity',
        title: 'DNS Interception / Private-IP Redirect Detected',
        detail: `Public canary hostname resolved to private address (${input.resolvedCanaryIps.join(', ')}) via DNS ${input.dnsServers.join(', ') || 'system'}. Possible captive portal or hostile DNS proxy.`,
        acknowledged: false,
      });
    } else if (captivePortalSuspected) {
      alerts.push({
        id: 'net-captive-portal',
        at: now,
        updatedAt: now,
        severity: 'warn',
        kind: 'network_integrity',
        title: 'Captive Portal / HTTP Interception Active',
        detail: 'Apple captive-portal probe did not return expected Success payload. Traffic on this Wi-Fi is being intercepted or gated.',
        acknowledged: false,
      });
    }

    this.status = {
      checkedAt: now,
      status: 'ok',
      dnsServers: input.dnsServers,
      dnsHijackSuspected,
      captivePortalSuspected,
      publicIp: input.publicIp ?? this.status.publicIp,
      publicOrg: input.publicOrg ?? this.status.publicOrg,
      publicCity: input.publicCity ?? this.status.publicCity,
      publicCountry: input.publicCountry ?? this.status.publicCountry,
      egressChanged,
      egressChangeDetail,
      vpnInterfaceActive: input.vpnInterfaceActive,
      karmaAlertsCount: this.karmaAlertIds.size,
      issues: [],
    };
    this.recomputeStatusSummary();
    return { status: this.getStatus(), alerts };
  }

  private recomputeStatusSummary(): void {
    const issues: string[] = [];
    if (this.status.karmaAlertsCount > 0) {
      issues.push(`${this.status.karmaAlertsCount} Karma / rogue AP indicator(s)`);
    }
    if (this.status.dnsHijackSuspected) {
      issues.push('DNS canary resolved to private IP');
    }
    if (this.status.captivePortalSuspected) {
      issues.push('Captive portal / HTTP interception active');
    }
    if (this.status.egressChanged && this.status.egressChangeDetail) {
      issues.push(this.status.egressChangeDetail);
    }

    this.status.issues = issues;
    if (
      this.status.dnsHijackSuspected ||
      this.status.karmaAlertsCount > 0 ||
      (this.status.egressChanged && this.status.egressChangeDetail?.includes('VPN'))
    ) {
      this.status.status = 'alert';
    } else if (this.status.captivePortalSuspected || this.status.egressChanged) {
      this.status.status = 'warn';
    } else if (this.status.checkedAt !== null) {
      this.status.status = 'ok';
    } else {
      this.status.status = 'unknown';
    }
  }

  async runLiveProbe(now = Date.now()): Promise<{ status: NetworkIntegrityStatus; alerts: AlertNotice[] }> {
    let dnsServers: string[] = [];
    let vpnInterfaceActive = false;

    if (process.platform === 'darwin') {
      const [scutilRes, routeRes] = await Promise.allSettled([
        execFileAsync('/usr/sbin/scutil', ['--dns'], { timeout: 2500 }),
        execFileAsync('/sbin/route', ['-n', 'get', 'default'], { timeout: 2500 }),
      ]);
      if (scutilRes.status === 'fulfilled') {
        dnsServers = parseScutilDnsServers(scutilRes.value.stdout);
      }
      if (routeRes.status === 'fulfilled') {
        vpnInterfaceActive = detectVpnFromRouteAndIfconfig(routeRes.value.stdout);
      }
    }

    let resolvedCanaryIps: string[] = [];
    try {
      resolvedCanaryIps = await dns.resolve4('captive.apple.com');
    } catch {
      // Offline or DNS failure
    }

    let captivePortalBody: string | null = null;
    let captivePortalHttpStatus: number | null = null;
    try {
      const r = await fetch('http://captive.apple.com/hotspot-detect.html', {
        redirect: 'manual',
        signal: AbortSignal.timeout(4_000),
      });
      captivePortalHttpStatus = r.status;
      captivePortalBody = await r.text();
    } catch {
      // Offline
    }

    let publicIp: string | null = null;
    let publicOrg: string | null = null;
    let publicCity: string | null = null;
    let publicCountry: string | null = null;
    try {
      const r = await fetch('https://ipwho.is/', {
        signal: AbortSignal.timeout(4_500),
      });
      if (r.ok) {
        const j = (await r.json()) as {
          success?: boolean;
          ip?: string;
          city?: string;
          country_code?: string;
          connection?: { org?: string; isp?: string };
        };
        if (j.success !== false && j.ip) {
          publicIp = j.ip;
          publicOrg = j.connection?.org || j.connection?.isp || null;
          publicCity = j.city || null;
          publicCountry = j.country_code || null;
        }
      }
    } catch {
      // Offline
    }

    return this.evaluateProbeResults(
      {
        dnsServers,
        resolvedCanaryIps,
        captivePortalBody,
        captivePortalHttpStatus,
        vpnInterfaceActive,
        publicIp,
        publicOrg,
        publicCity,
        publicCountry,
      },
      now,
    );
  }
}
