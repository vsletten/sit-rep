#!/usr/bin/env node
/**
 * sitrep-pcap — Elevated BPF / 802.11 radiotap & L2 ARP worker for macOS.
 *
 * Modes:
 *   node sensors/pcap-worker/pcap-worker.mjs --mode arp --iface en0
 *   sudo node sensors/pcap-worker/pcap-worker.mjs --mode sweep --iface en0 --duration 15
 */
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { PcapLineParser } from '../../packages/server/src/decoders/pcapParser.ts';

const args = process.argv.slice(2);
function getArg(flag, fallback) {
  const idx = args.indexOf(flag);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
}

const mode = getArg('--mode', 'arp');
const iface = getArg('--iface', 'en0');
const durationSec = Number(getArg('--duration', '15'));
const serverUrl = getArg('--server', 'http://127.0.0.1:4310/api/ingest');

const parser = new PcapLineParser();
const queue = [];

async function flushQueue() {
  if (queue.length === 0) return;
  const batch = queue.splice(0, queue.length);
  try {
    await fetch(serverUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: batch }),
    });
  } catch {
    // Server temporarily unreachable
  }
}

const flushTimer = setInterval(flushQueue, 500);

const tcpdumpArgs =
  mode === 'sweep'
    ? ['-I', '-l', '-e', '-n', '-i', iface]
    : ['-l', '-e', '-n', '-i', iface, 'arp'];

console.log(`[sitrep-pcap] Starting ${mode} capture on ${iface}...`);
const proc = spawn('/usr/sbin/tcpdump', tcpdumpArgs, { stdio: ['ignore', 'pipe', 'pipe'] });

const rl = readline.createInterface({ input: proc.stdout });
rl.on('line', (line) => {
  const ev = parser.parseLine(line, Date.now());
  if (ev) queue.push(ev);
});

proc.stderr.on('data', (chunk) => {
  const msg = chunk.toString().trim();
  if (msg.includes('Operation not permitted') || msg.includes('Permission denied')) {
    console.error(`[sitrep-pcap] BPF permission needed on ${iface}: ${msg}`);
  }
});

if (mode === 'sweep' && durationSec > 0) {
  setTimeout(async () => {
    proc.kill('SIGINT');
    await flushQueue();
    clearInterval(flushTimer);
    console.log(`[sitrep-pcap] Completed ${durationSec}s 802.11 sweep.`);
    process.exit(0);
  }, durationSec * 1000);
}

proc.on('exit', async (code) => {
  await flushQueue();
  clearInterval(flushTimer);
  process.exit(code ?? 0);
});
