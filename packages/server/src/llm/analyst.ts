import { GoogleGenAI } from '@google/genai';
import {
  ALL_SIGNATURE_CLASSES,
  redactPromptText,
  type FilterQuery,
  type RadioKind,
  type SignatureClass,
} from '@sit-rep/shared';
import { computeSitDiff, type SqliteStore } from '../storage/sqliteStore.ts';
import type { SitRepEngine } from '../engine/liveEngine.ts';
import type { IncidentsService } from '../incidents/incidentsService.ts';

const SYSTEM_ANALYST_GUARDRAILS = `You are SIT-REP's passive RF & local-network situational awareness analyst running on macOS.
Strict evidentiary rules (adapted from Fieldwatch):
1. Passive observation only. OUI, Bluetooth SIG company ID, Service UUID, and RSI-1 signature hits are hypotheses — never personal, vehicle, or legal identities.
2. RSSI (dBm) and CoreWLAN SNR (dB) measure loudness and signal-to-noise at this MacBook, NEVER physical distance in meters. Never convert dBm into meters.
3. macOS CoreBluetooth uses privacy-rotated peripheral UUIDs unless a hardware address was decoded from payload or LAN/Wi-Fi.
4. Operator coordinates are where this MacBook was, not where a remote transmitter sits (except explicit OpenDroneID / French RID self-reported aircraft/operator coordinates).
5. Devices marked [MINE] belong to the operator — do not treat them as anomalous followers.
6. Be crisp, technical, calm, and structured. Never give alarmist personal-safety advice.`;

export function parseHeuristicFilter(query: string): FilterQuery {
  const q = query.toLowerCase();
  const out: FilterQuery = {};

  // Radio kinds
  const kinds: RadioKind[] = [];
  if (/\bwi-?fi\b|\bap\b|\bssid\b/.test(q)) kinds.push('WIFI');
  if (/\bble\b|\bbluetooth\b/.test(q)) kinds.push('BLE');
  if (/\blan\b|\bmdns\b|\bbonjour\b|\barp\b|\brtsp\b/.test(q)) kinds.push('LAN');
  if (/\bprobe\b|\bstation\b|\bclient\b/.test(q)) kinds.push('PROBE');
  if (kinds.length > 0) out.kinds = kinds;

  // Classes
  const classes: SignatureClass[] = [];
  const classKeywords: Array<[RegExp, SignatureClass]> = [
    [/\bcamera\b|\brtsp\b|\bcctv\b/, 'CAMERA'],
    [/\bsurveillance\b|\balpr\b|\bflock\b/, 'SURVEILLANCE'],
    [/\bdrone\b|\buas\b|\bremote\s*id\b/, 'DRONE'],
    [/\bhack\w*\b|\bflipper\b|\bpineapple\b/, 'HACKING'],
    [/\btracker\b|\bfinder\b|\bairtag\b|\btag\b/, 'FINDER'],
    [/\bglass\w*\b/, 'GLASSES'],
    [/\bvehicle\b|\bcar\b|\bdashcam\b|\btesla\b/, 'VEHICLE'],
    [/\blaw\b|\bpolice\b|\baxon\b/, 'LAW_ENFORCEMENT'],
    [/\baudio\b|\bairpods\b|\bspeaker\b/, 'AUDIO'],
    [/\bmesh\b|\bsidewalk\b|\bmeshtastic\b/, 'MESH'],
  ];
  for (const [re, cls] of classKeywords) {
    if (re.test(q) && ALL_SIGNATURE_CLASSES.includes(cls)) classes.push(cls);
  }
  if (classes.length > 0) out.classes = Array.from(new Set(classes));

  // RSSI threshold e.g. "louder than -65", "> -70 dBm", "strong"
  const rssiMatch = q.match(/(?:louder\s+than|stronger\s+than|above|>=?)\s*(-\d{2,3})/);
  if (rssiMatch) {
    out.minRssi = parseInt(rssiMatch[1], 10);
  } else if (/\bstrong\b|\bclose\b|\bloud\b/.test(q)) {
    out.minRssi = -65;
  }

  // Time window e.g. "last 5 min", "new in 10m"
  const minMatch = q.match(/(?:last|within|past|new\s+in)\s+(\d+)\s*(?:m|min|minute)/);
  if (minMatch) {
    out.newWithinSec = parseInt(minMatch[1], 10) * 60;
  } else if (/\bnew\b|\brecent\b/.test(q)) {
    out.newWithinSec = 300;
  }

  if (/\bnon-?mine\b|\bnot\s+mine\b|\bhide\s+mine\b|\bunknown\b/.test(q)) {
    out.hideMine = true;
  }
  if (/\battention\b|\bwatch\b|\bsuspicious\b|\banomal\w*\b/.test(q)) {
    out.extraAttentionOnly = true;
  }
  if (/\bpersistent\b|\bstaying\b/.test(q)) {
    out.persistentOnly = true;
  }
  if (/\bno\s+rand\w*\b|\bstable\b/.test(q)) {
    out.hideRandomizedBle = true;
  }

  return out;
}

export interface OllamaModelInfo {
  name: string;
  local: boolean;
  sizeGb?: number;
  runner?: string;
  family?: string;
  chatSupported?: boolean;
}

const NON_CHAT_MODEL_RE =
  /(^|[^a-z])(embed|embedding|bge|minilm|rerank|phonon|whisper|kokoro|piper|tts|stt|parakeet|bark|melotts|ocr)([^a-z]|$)/i;

const PREFERRED_CHAT_FAMILY_RE =
  /(gemma|llama|qwen|mistral|mixtral|deepseek|phi|gpt-oss|command-r|granite|smollm|olmo|yi|solar|hermes)/i;

export function isLikelyNonChatOllamaModel(name: string, family?: string): boolean {
  return NON_CHAT_MODEL_RE.test(name) || (family ? NON_CHAT_MODEL_RE.test(family) : false);
}

export function orderOllamaChatCandidates(
  models: OllamaModelInfo[],
  configuredModel?: string,
): string[] {
  const eligible = models.filter(
    (m) => m.chatSupported !== false && !isLikelyNonChatOllamaModel(m.name, m.family),
  );
  const pool = eligible.length > 0 ? eligible : models;

  const ranked = [...pool].sort((a, b) => {
    if (a.local !== b.local) return a.local ? -1 : 1;
    const aGemma = a.name.toLowerCase().includes('gemma') ? 0 : 1;
    const bGemma = b.name.toLowerCase().includes('gemma') ? 0 : 1;
    if (aGemma !== bGemma) return aGemma - bGemma;
    const aKnown = PREFERRED_CHAT_FAMILY_RE.test(a.name) || (a.family ? PREFERRED_CHAT_FAMILY_RE.test(a.family) : false) ? 0 : 1;
    const bKnown = PREFERRED_CHAT_FAMILY_RE.test(b.name) || (b.family ? PREFERRED_CHAT_FAMILY_RE.test(b.family) : false) ? 0 : 1;
    if (aKnown !== bKnown) return aKnown - bKnown;
    return (a.sizeGb ?? 999) - (b.sizeGb ?? 999);
  });

  const ordered = ranked.map((m) => m.name);
  const cfg = configuredModel?.trim();
  if (cfg && ordered.includes(cfg)) {
    return [cfg, ...ordered.filter((n) => n !== cfg)];
  }
  return ordered;
}

export class AnalystService {
  private engine: SitRepEngine;
  private store: SqliteStore;
  private incidents?: IncidentsService;

  constructor(engine: SitRepEngine, store: SqliteStore, incidents?: IncidentsService) {
    this.engine = engine;
    this.store = store;
    this.incidents = incidents;
  }

  async listOllamaModels(): Promise<{
    reachable: boolean;
    baseUrl: string;
    models: OllamaModelInfo[];
    error?: string;
  }> {
    const baseUrl = this.engine.getSettings().ollamaBaseUrl.replace(/\/+$/, '');
    try {
      const resp = await fetch(`${baseUrl}/api/tags`, {
        signal: AbortSignal.timeout(4_000),
      });
      if (!resp.ok) {
        return { reachable: false, baseUrl, models: [], error: `HTTP ${resp.status}` };
      }
      const data = (await resp.json()) as {
        models?: Array<{
          name: string;
          size?: number;
          remote_host?: string;
          details?: { runner?: string; family?: string };
        }>;
      };
      const rawModels: OllamaModelInfo[] = (data.models ?? []).map((m) => ({
        name: m.name,
        local: !m.remote_host && !m.name.endsWith(':cloud'),
        sizeGb: m.size && m.size > 1_000_000 ? Number((m.size / 1e9).toFixed(1)) : undefined,
        runner: m.details?.runner,
        family: m.details?.family,
      }));

      // Best-effort capability check via /api/show so embedding/audio models (e.g. phonon, nomic-embed)
      // are excluded from chat model selection
      await Promise.all(
        rawModels.map(async (m) => {
          if (isLikelyNonChatOllamaModel(m.name, m.family)) {
            m.chatSupported = false;
            return;
          }
          try {
            const showResp = await fetch(`${baseUrl}/api/show`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: m.name }),
              signal: AbortSignal.timeout(1_500),
            });
            if (showResp.ok) {
              const showData = (await showResp.json()) as { capabilities?: string[] };
              if (Array.isArray(showData.capabilities) && showData.capabilities.length > 0) {
                const caps = showData.capabilities.map((c) => c.toLowerCase());
                m.chatSupported = caps.includes('completion') || caps.includes('chat');
              }
            }
          } catch {
            // Older Ollama or slow metadata lookup — keep eligible
          }
        }),
      );

      const chatModels = rawModels.filter((m) => m.chatSupported !== false);
      const models = chatModels.length > 0 ? chatModels : rawModels;
      // Prefer local on-device chat models first, preferred chat families & smaller/faster ahead of giant ones
      const orderedNames = orderOllamaChatCandidates(models);
      const rankByName = new Map(orderedNames.map((n, idx) => [n, idx]));
      models.sort((a, b) => (rankByName.get(a.name) ?? 999) - (rankByName.get(b.name) ?? 999));
      return { reachable: true, baseUrl, models };
    } catch (err) {
      return {
        reachable: false,
        baseUrl,
        models: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private shouldRedact(): boolean {
    const s = this.engine.getSettings();
    return s.llmProvider === 'gemini' && s.redactCloudPayloads;
  }

  buildDevicePrompt(deviceKey: string): string {
    const snap = this.engine.getSnapshot();
    const d = snap.sightings.find((x) => x.key === deviceKey);
    if (!d) return `Device ${deviceKey} not found in current live snapshot.`;

    const raw = [
      `## Single-Radio Analysis Request`,
      `- Key: ${d.key} (${d.kind})`,
      `- Title: ${d.title}`,
      `- Identifier: ${d.address} (Randomized: ${d.randomized})`,
      `- Vendor / OUI: ${d.vendor ?? 'Unresolved'}`,
      `- Signal: ${d.rssi !== null ? `${d.rssi} dBm (min ${d.minRssi}, max ${d.maxRssi})` : 'LAN L2/L3'}${d.snr !== null && d.snr !== undefined ? ` · SNR ${d.snr} dB (noise ${d.noise} dBm)` : ''}`,
      `- Channel / Security: ${d.channel ? `Ch ${d.channel} (${d.band ?? ''})` : 'N/A'} · ${d.security ?? 'N/A'}`,
      `- Hits: ${d.hitCount} (first ${new Date(d.firstSeen).toISOString()}, last ${new Date(d.lastSeen).toISOString()})`,
      `- Marked Mine: ${d.mine}`,
      `- RSI-1 Signatures: ${d.fleetNames.join(', ') || 'None'} [${d.classes.join(', ') || 'UNCLASSIFIED'}]`,
      `- Extra Attention Notes: ${d.attentionNotes.map((n) => `${n.fleetName}: ${n.note}`).join(' | ') || 'None'}`,
      `- Protocols: ${d.protocols.join(', ') || 'None'}`,
      `- Decoded Fields: ${d.decodedFields.map((f) => `${f.label}=${f.value}`).join('; ') || 'None'}`,
      ...(d.mfgRecords?.length
        ? [`- BLE Mfg Hex: ${d.mfgRecords.map((m) => `0x${m.companyId.toString(16).padStart(4, '0')}:${m.dataHex}`).join(', ')}`]
        : []),
      ...(d.serviceData?.length
        ? [`- BLE Service Data: ${d.serviceData.map((s) => `${s.uuid}:${s.dataHex}`).join(', ')}`]
        : []),
      ...(d.vendorIes?.length
        ? [`- Wi-Fi Vendor IEs: ${d.vendorIes.map((v) => `${v.oui}(t=${v.type}):${v.dataHex}`).join(', ')}`]
        : []),
      ...(d.probe ? [`- Probe SSIDs: ${d.probe.directedSsids.join(', ') || 'Broadcast'}`] : []),
      ...(snap.operatorLocation
        ? [`- Operator Fix: ${snap.operatorLocation.lat}, ${snap.operatorLocation.lon}`]
        : []),
      ``,
      `Provide concise sections:`,
      `1. **Likely Product & Role** (confidence 0–100%, citing exact OUI/UUID/TLV/IE/mDNS evidence and competing hypotheses)`,
      `2. **Signal & Presence Assessment** (loudness/SNR/persistence without converting RSSI to meters)`,
      `3. **What SIT-REP Saw vs Cannot Prove**`,
      `4. **One Concrete Next Check** (e.g. Hunt Geiger, Baseline Diff, Mark Mine, or Deep 802.11 Sweep).`,
    ].join('\n');

    return redactPromptText(raw, {
      enabled: this.shouldRedact(),
      macs: [d.address],
      uasIds: d.drone ? [d.drone.uasId] : [],
    });
  }

  buildSitrepPrompt(sitId?: string): string {
    const snap = this.engine.getSnapshot();
    const sightings = sitId && sitId !== 'live' ? this.store.getSitSightings(sitId) : snap.sightings;
    const label =
      sitId && sitId !== 'live'
        ? (this.store.getSitSummary(sitId)?.name ?? sitId)
        : (snap.activeSit?.name ?? 'Live 15-Minute Rolling Window');

    const now = snap.now;
    const recent5m = sightings.filter((s) => now - s.firstSeen <= 5 * 60_000);
    const wifi = sightings.filter((s) => s.kind === 'WIFI');
    const ble = sightings.filter((s) => s.kind === 'BLE');
    const lan = sightings.filter((s) => s.kind === 'LAN');
    const probes = sightings.filter((s) => s.kind === 'PROBE');
    const randBle = ble.filter((s) => s.randomized).length;
    const attention = sightings.filter((s) => s.extraAttention && !s.mine);

    const nearbyIncidents = this.incidents?.getLatestIncidents().slice(0, 8) ?? [];

    const raw = [
      `## Executive SITREP Request — ${label}`,
      `- Totals: ${sightings.length} sightings (Wi-Fi ${wifi.length}, BLE ${ble.length} [${randBle} RAND], LAN ${lan.length}, 802.11 Probes ${probes.length})`,
      `- Arrivals in last 5m: ${recent5m.length} (${(recent5m.length / 5).toFixed(1)}/min)`,
      `- Quarantined flood addresses excluded: ${snap.quarantinedFloodCount}`,
      `- Connected Wi-Fi: ${snap.connectedWifi?.ssid ?? 'None'} (${snap.connectedWifi?.bssid ?? 'N/A'})`,
      `- Operator Position: ${snap.operatorLocation ? `${snap.operatorLocation.lat}, ${snap.operatorLocation.lon} (${snap.operatorLocation.label ?? ''})` : 'Not set'}`,
      `- Channel SNR Summary: ${snap.channels.map((c) => `${c.band} Ch${c.channel}: ${c.apCount} APs, noise ${c.avgNoise ?? '?'} dBm, best SNR ${c.bestSnr ?? '?'} dB`).join(' | ') || 'None'}`,
      ``,
      `### Nearby Live Public Incidents & Road Closures (${nearbyIncidents.length})`,
      ...(nearbyIncidents.length === 0
        ? ['- None reported in current feed window.']
        : nearbyIncidents.map(
            (inc) =>
              `- [${inc.category.toUpperCase()} · ${inc.severity}] ${inc.title} (${inc.distanceKm ?? '?'} km · ${inc.source}): ${inc.summary}`,
          )),
      ``,
      `### Unacknowledged Anomaly Alerts (${snap.alerts.filter((a) => !a.acknowledged).length})`,
      ...(snap.alerts
        .filter((a) => !a.acknowledged)
        .slice(0, 10)
        .map((a) => `- [${a.severity.toUpperCase()}] ${a.title}: ${a.detail}`)),
      ``,
      `### Non-Mine Extra Attention Rows (${attention.length})`,
      ...(attention.length === 0
        ? ['- None.']
        : attention.slice(0, 15).map(
            (s) =>
              `- ${s.kind} ${s.address} "${s.title}" (${s.rssi !== null ? `${s.rssi} dBm` : 'LAN'}) · Fleets: ${s.fleetNames.join(', ')} · Notes: ${s.attentionNotes.map((n) => n.note).join('; ')}`,
          )),
      ``,
      `Write a concise analyst SITREP with:`,
      `1. **Environment Characterization** (density, Wi-Fi SNR health, LAN posture, 5m arrival rate)`,
      `2. **Anomaly & Extra-Attention Stress Test** (evaluate alerts and Extra Attention hits with calibrated skepticism)`,
      `3. **Recommended In-App Follow-ups**`,
      `4. **Takeaway:** One closing sentence starting with "Takeaway:" citing a specific rate or ratio.`,
    ].join('\n');

    return redactPromptText(raw, {
      enabled: this.shouldRedact(),
      macs: sightings.map((s) => s.address),
      uasIds: sightings.map((s) => s.drone?.uasId ?? '').filter(Boolean),
    });
  }

  buildSitDiffPrompt(leftId: string, rightId: string): string {
    const snap = this.engine.getSnapshot();
    const leftSightings = leftId === 'live' ? snap.sightings : this.store.getSitSightings(leftId);
    const rightSightings = rightId === 'live' ? snap.sightings : this.store.getSitSightings(rightId);
    const leftName =
      leftId === 'live' ? 'Live Window' : (this.store.getSitSummary(leftId)?.name ?? leftId);
    const rightName =
      rightId === 'live' ? 'Live Window' : (this.store.getSitSummary(rightId)?.name ?? rightId);

    const diff = computeSitDiff(leftName, leftSightings, rightName, rightSightings);
    const raw = [
      `## Sit-to-Sit Baseline Diff Request`,
      `- Left: **${diff.leftName}** (${leftSightings.length} sightings)`,
      `- Right: **${diff.rightName}** (${rightSightings.length} sightings)`,
      `- Overlap: ${diff.overlapPct}% (${diff.inBoth.length} shared, ${diff.onlyLeft.length} only in ${diff.leftName}, ${diff.onlyRight.length} only in ${diff.rightName})`,
      `- Randomized BLE exclusives: ${diff.randExclusivesCount} (expected ephemeral MAC/UUID churn)`,
      ``,
      `### Exclusive Non-Mine Extra Attention (${diff.exclusiveAttention.length})`,
      ...(diff.exclusiveAttention.length === 0
        ? ['- None.']
        : diff.exclusiveAttention.map(
            (e) =>
              `- Only in ${e.side === 'left' ? diff.leftName : diff.rightName}: ${e.sighting.kind} ${e.sighting.address} "${e.sighting.title}" (${e.sighting.rssi ?? 'LAN'} dBm) [${e.sighting.fleetNames.join(', ')}]`,
          )),
      ``,
      `Assess how much of the delta is routine BLE rotation vs genuine infrastructure/LAN/surveillance change, highlight any exclusive Extra Attention items, and end with a single "Takeaway:" line.`,
    ].join('\n');

    return redactPromptText(raw, {
      enabled: this.shouldRedact(),
      macs: [...leftSightings, ...rightSightings].map((s) => s.address),
    });
  }

  private async runLlm(prompt: string, fallbackBuilder: () => string): Promise<{
    provider: string;
    redacted: boolean;
    text: string;
    usedFallback: boolean;
  }> {
    const settings = this.engine.getSettings();
    const redacted = this.shouldRedact();

    if (settings.llmProvider === 'gemini') {
      const apiKey =
        settings.geminiApiKey?.trim() || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
      if (!apiKey) {
        return {
          provider: `gemini (${settings.geminiModel} · offline fallback)`,
          redacted,
          usedFallback: true,
          text:
            `> **Note:** No Gemini API key is configured. Paste one under **Controls → AI → Gemini API**, set \`GEMINI_API_KEY\`, or switch provider to **Ollama Local**. Showing deterministic onboard brief below.\n\n` +
            fallbackBuilder(),
        };
      }
      try {
        const client = new GoogleGenAI({ apiKey });
        const interaction = await client.interactions.create({
          model: settings.geminiModel || 'gemini-4-hydrogen',
          system_instruction: SYSTEM_ANALYST_GUARDRAILS,
          input: prompt,
          store: false,
        });
        return {
          provider: `gemini (${settings.geminiModel})`,
          redacted,
          usedFallback: false,
          text: interaction.output_text || fallbackBuilder(),
        };
      } catch (err) {
        return {
          provider: `gemini (error fallback)`,
          redacted,
          usedFallback: true,
          text:
            `> **Gemini API Error:** ${err instanceof Error ? err.message : String(err)}\n\n` +
            fallbackBuilder(),
        };
      }
    }

    // Ollama native /api/chat with auto-discovery if configured model isn't installed
    const base = settings.ollamaBaseUrl.replace(/\/+$/, '');
    try {
      const discovered = await this.listOllamaModels();
      if (!discovered.reachable) {
        throw new Error(`Could not connect to Ollama at ${base} (${discovered.error ?? 'offline'})`);
      }

      const candidates = orderOllamaChatCandidates(discovered.models, settings.ollamaModel);
      if (candidates.length === 0) {
        throw new Error('Ollama is running, but no chat-capable models are installed (`ollama pull llama3.2`).');
      }

      const callChat = async (modelName: string, includeThinkFlag: boolean) => {
        const body: Record<string, unknown> = {
          model: modelName,
          stream: false,
          messages: [
            { role: 'system', content: SYSTEM_ANALYST_GUARDRAILS },
            { role: 'user', content: prompt },
          ],
          options: { temperature: 0.2 },
        };
        if (includeThinkFlag) body.think = false;
        return fetch(`${base}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(120_000),
          body: JSON.stringify(body),
        });
      };

      let lastErrMsg = 'No chat-capable Ollama model responded';
      for (const modelToUse of candidates) {
        let resp = await callChat(modelToUse, true);
        if (!resp.ok && resp.status === 400) {
          const firstErr = await resp.text().catch(() => '');
          if (firstErr.toLowerCase().includes('does not support chat')) {
            lastErrMsg = `Ollama HTTP 400: ${firstErr.slice(0, 180)}`;
            continue;
          }
          // Older Ollama versions or non-thinking models may reject `think: false`
          resp = await callChat(modelToUse, false);
        }
        if (!resp.ok) {
          const errBody = await resp.text().catch(() => '');
          lastErrMsg = `Ollama HTTP ${resp.status}${errBody ? `: ${errBody.slice(0, 180)}` : ''}`;
          if (resp.status === 400 && errBody.toLowerCase().includes('does not support chat')) {
            continue;
          }
          throw new Error(lastErrMsg);
        }
        const data = (await resp.json()) as {
          message?: { content?: string; thinking?: string };
        };
        const content = data.message?.content?.trim();
        if (!content) throw new Error('Ollama returned an empty response');
        if (settings.ollamaModel.trim() !== modelToUse) {
          this.engine.updateSettings({ ollamaModel: modelToUse });
        }
        return {
          provider: `ollama (${modelToUse})`,
          redacted: false,
          usedFallback: false,
          text: content,
        };
      }
      throw new Error(lastErrMsg);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      return {
        provider: 'onboard-heuristic (Ollama error)',
        redacted: false,
        usedFallback: true,
        text:
          `> **Ollama Error:** ${reason}\n\n` +
          fallbackBuilder(),
      };
    }
  }

  async analyzeDevice(deviceKey: string) {
    const prompt = this.buildDevicePrompt(deviceKey);
    const d = this.engine.getSighting(deviceKey);
    return this.runLlm(prompt, () => {
      if (!d) return `Sighting \`${deviceKey}\` is no longer in live memory.`;
      return [
        `### Onboard Radio Assessment: ${d.title}`,
        `- **Classification:** ${d.classes.join(', ') || 'Unclassified'} (${d.fleetNames.join(', ') || 'No RSI-1 signature match'})`,
        `- **Vendor / Registry:** ${d.vendor ?? 'Unresolved OUI / Ephemeral UUID'} · Protocols: ${d.protocols.join(', ') || 'Standard beacon'}`,
        `- **Signal Envelope:** ${d.rssi !== null ? `${d.rssi} dBm (range ${d.minRssi}..${d.maxRssi} dBm)` : 'Local subnet host'}${d.snr !== null && d.snr !== undefined ? ` · SNR ${d.snr} dB` : ''} across ${d.hitCount} observations.`,
        ...(d.attentionNotes.length > 0
          ? [`- **Extra Attention:** ${d.attentionNotes.map((n) => `${n.fleetName} — ${n.note}`).join(' | ')}`]
          : []),
        `- **Next Step:** Use **Hunt Geiger** to walk loudness trends if physical localization is needed, or **Mark Mine** if this device belongs to your kit.`,
      ].join('\n');
    });
  }

  async generateSitrep(sitId?: string) {
    const prompt = this.buildSitrepPrompt(sitId);
    const snap = this.engine.getSnapshot();
    return this.runLlm(prompt, () => {
      const attn = snap.sightings.filter((s) => s.extraAttention && !s.mine);
      const openAlerts = snap.alerts.filter((a) => !a.acknowledged);
      return [
        `### Onboard Executive SITREP`,
        `- **Posture:** ${snap.sightings.length} active sightings (${snap.sightings.filter((s) => s.kind === 'WIFI').length} Wi-Fi, ${snap.sightings.filter((s) => s.kind === 'BLE').length} BLE, ${snap.sightings.filter((s) => s.kind === 'LAN').length} LAN, ${snap.sightings.filter((s) => s.kind === 'PROBE').length} 802.11 Probes).`,
        `- **Active Warnings:** ${openAlerts.length === 0 ? 'None unacknowledged.' : openAlerts.map((a) => a.title).join(' · ')}`,
        `- **Extra Attention Candidates (${attn.length}):** ${attn.slice(0, 6).map((s) => `${s.title} (${s.rssi ?? 'LAN'} dBm)`).join(', ') || 'None'}.`,
        ``,
        `Takeaway: ${attn.length} non-mine Extra Attention signals and ${snap.quarantinedFloodCount} quarantined flood addresses are present in the current window.`,
      ].join('\n');
    });
  }

  async analyzeSitDiff(leftId: string, rightId: string) {
    const prompt = this.buildSitDiffPrompt(leftId, rightId);
    const snap = this.engine.getSnapshot();
    const leftSightings = leftId === 'live' ? snap.sightings : this.store.getSitSightings(leftId);
    const rightSightings = rightId === 'live' ? snap.sightings : this.store.getSitSightings(rightId);
    const diff = computeSitDiff(leftId, leftSightings, rightId, rightSightings);
    return this.runLlm(prompt, () => {
      return [
        `### Onboard Baseline Diff Summary`,
        `- **Overlap:** ${diff.overlapPct}% (${diff.inBoth.length} shared · +${diff.onlyRight.length} only right · -${diff.onlyLeft.length} only left).`,
        `- **Ephemeral Churn:** ${diff.randExclusivesCount} exclusive rows are randomized BLE identifiers.`,
        `- **Exclusive Extra Attention (${diff.exclusiveAttention.length}):** ${diff.exclusiveAttention.map((e) => e.sighting.title).join(', ') || 'None'}.`,
        ``,
        `Takeaway: ${diff.overlapPct}% environment overlap with ${diff.exclusiveAttention.length} exclusive Extra Attention sightings.`,
      ].join('\n');
    });
  }

  async triageAlert(alertId: string) {
    const alert = this.engine.getAlert(alertId);
    if (!alert) {
      return {
        provider: 'onboard',
        redacted: false,
        usedFallback: true,
        text: `Alert \`${alertId}\` not found.`,
      };
    }
    const rawPrompt = `Triage this passive RF/LAN anomaly alert concisely (what triggered it, benign vs concerning explanations, and one concrete verification step in sit-rep):\nTitle: ${alert.title}\nKind: ${alert.kind}\nSeverity: ${alert.severity}\nDetail: ${alert.detail}`;
    const prompt = redactPromptText(rawPrompt, { enabled: this.shouldRedact() });
    return this.runLlm(prompt, () => {
      return [
        `### Alert Triage: ${alert.title}`,
        `- **Observed Condition:** ${alert.detail}`,
        `- **Competing Hypotheses:** Could reflect legitimate infrastructure changes (mesh handoff, nearby commuter gear) or an active RF/LAN anomaly (${alert.kind}).`,
        `- **Verification:** Inspect the linked radio row in the right-hand Inspector, compare against your pinned **Baseline Sit**, or run **Hunt Geiger** to check signal stability.`,
      ].join('\n');
    });
  }
}
