import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { SensorEvent } from '@sit-rep/shared';

const execFileAsync = promisify(execFile);

function normalizeMac(raw: string): string {
  return raw
    .split(':')
    .map((part) => part.padStart(2, '0').toUpperCase())
    .join(':');
}

export async function probeMacLocalLan(now = Date.now()): Promise<SensorEvent | null> {
  if (process.platform !== 'darwin') return null;
  try {
    const [arpRes, routeRes] = await Promise.allSettled([
      execFileAsync('/usr/sbin/arp', ['-an'], { timeout: 3000 }),
      execFileAsync('/sbin/route', ['-n', 'get', 'default'], { timeout: 3000 }),
    ]);

    const neighbors: Array<{ ip: string; mac: string; iface?: string }> = [];
    if (arpRes.status === 'fulfilled') {
      // ? (192.168.1.1) at 78:45:58:10:20:30 on en0 ifscope [ethernet]
      const lines = arpRes.value.stdout.split('\n');
      for (const line of lines) {
        const m = line.match(
          /\((\d+\.\d+\.\d+\.\d+)\)\s+at\s+([0-9a-fA-F:]{11,17})\s+on\s+(\S+)/,
        );
        if (!m) continue;
        const mac = normalizeMac(m[2]);
        if (mac === 'FF:FF:FF:FF:FF:FF' || mac.includes('INCOMPLETE')) continue;
        neighbors.push({ ip: m[1], mac, iface: m[3] });
      }
    }

    let gatewayIp: string | null = null;
    let iface: string | null = null;
    if (routeRes.status === 'fulfilled') {
      const gwMatch = routeRes.value.stdout.match(/gateway:\s+(\S+)/);
      const ifMatch = routeRes.value.stdout.match(/interface:\s+(\S+)/);
      if (gwMatch) gatewayIp = gwMatch[1];
      if (ifMatch) iface = ifMatch[1];
    }

    const gatewayMac = gatewayIp
      ? (neighbors.find((n) => n.ip === gatewayIp)?.mac ?? null)
      : null;

    if (neighbors.length === 0 && !gatewayIp) return null;

    return {
      type: 'lan_snapshot',
      at: now,
      source: 'lan_probe',
      gatewayIp,
      gatewayMac,
      iface,
      neighbors,
    };
  } catch {
    return null;
  }
}
