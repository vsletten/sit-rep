import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AlertNotice,
  AppSettings,
  CoTravelerPlace,
  Fleet,
  RadioKind,
  Sighting,
  SitDiffResult,
  SitSummary,
  TrustedNetworkProfile,
} from '@sit-rep/shared';
import { isRandomizedMac } from '../lookup/radioDb.ts';

export const DEFAULT_SETTINGS: AppSettings = {
  staleAfterSec: 90,
  dronePerimeterM: 500,
  droneSwarmCount: 3,
  droneSwarmWindowSec: 120,
  trackerPersistMin: 30,
  llmProvider: 'ollama',
  geminiModel: 'gemini-4-hydrogen',
  geminiApiKey: '',
  ollamaBaseUrl: 'http://127.0.0.1:11434',
  ollamaModel: '',
  redactCloudPayloads: true,
  cotEnabled: false,
  cotHost: '239.2.3.1',
  cotPort: 6969,
  incidentsEnabled: true,
  tomtomApiKey: '',
  customIncidentFeedUrl: '',
};

export interface DeviceAnnotation {
  key: string;
  customName?: string;
  observerNote?: string;
  mine: boolean;
  bookmarked: boolean;
}

export function computeSitDiff(
  leftName: string,
  leftSightings: Sighting[],
  rightName: string,
  rightSightings: Sighting[],
): SitDiffResult {
  const leftMap = new Map(leftSightings.map((s) => [s.key, s]));
  const rightMap = new Map(rightSightings.map((s) => [s.key, s]));

  const onlyLeft: Sighting[] = [];
  const onlyRight: Sighting[] = [];
  const inBoth: Sighting[] = [];

  for (const [k, s] of leftMap) {
    if (rightMap.has(k)) inBoth.push(rightMap.get(k)!);
    else onlyLeft.push(s);
  }
  for (const [k, s] of rightMap) {
    if (!leftMap.has(k)) onlyRight.push(s);
  }

  const unionCount = onlyLeft.length + onlyRight.length + inBoth.length;
  const overlapPct = unionCount === 0 ? 100 : Math.round((inBoth.length * 100) / unionCount);

  const exclusiveAttention: SitDiffResult['exclusiveAttention'] = [
    ...onlyLeft
      .filter((s) => s.extraAttention && !s.mine)
      .map((sighting) => ({ side: 'left' as const, sighting })),
    ...onlyRight
      .filter((s) => s.extraAttention && !s.mine)
      .map((sighting) => ({ side: 'right' as const, sighting })),
  ];

  const randExclusivesCount = [...onlyLeft, ...onlyRight].filter(
    (s) => s.kind === 'BLE' && s.randomized,
  ).length;

  return {
    leftName,
    rightName,
    overlapPct,
    onlyLeft,
    onlyRight,
    inBoth,
    exclusiveAttention,
    randExclusivesCount,
  };
}

export function formatCotXml(input: {
  uid: string;
  lat: number;
  lon: number;
  altM?: number;
  callsign: string;
  cotType?: string;
  remarks?: string;
}): string {
  const nowIso = new Date().toISOString();
  const staleIso = new Date(Date.now() + 120_000).toISOString();
  const hae = (input.altM ?? 0).toFixed(1);
  const cotType = input.cotType ?? 'a-u-A-M-H-Q';
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  return `<?xml version="1.0" encoding="UTF-8"?><event version="2.0" uid="${esc(input.uid)}" type="${esc(cotType)}" how="m-g" time="${nowIso}" start="${nowIso}" stale="${staleIso}"><point lat="${input.lat}" lon="${input.lon}" hae="${hae}" ce="25.0" le="25.0"/><detail><contact callsign="${esc(input.callsign)}"/><remarks>${esc(input.remarks ?? 'sit-rep passive RF observation')}</remarks></detail></event>`;
}

export class SqliteStore {
  private db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    if (dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
    }
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sits (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        ended_at INTEGER,
        is_baseline INTEGER NOT NULL DEFAULT 0,
        place_label TEXT,
        lat REAL,
        lon REAL,
        alert_count INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS sit_sightings (
        sit_id TEXT NOT NULL,
        device_key TEXT NOT NULL,
        kind TEXT NOT NULL,
        json TEXT NOT NULL,
        PRIMARY KEY (sit_id, device_key)
      );

      CREATE TABLE IF NOT EXISTS device_annotations (
        device_key TEXT PRIMARY KEY,
        custom_name TEXT,
        observer_note TEXT,
        mine INTEGER NOT NULL DEFAULT 0,
        bookmarked INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS trusted_networks (
        ssid TEXT PRIMARY KEY,
        json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS custom_fleets (
        id TEXT PRIMARY KEY,
        json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS place_sightings (
        device_key TEXT NOT NULL,
        place_key TEXT NOT NULL,
        seen_at INTEGER NOT NULL,
        PRIMARY KEY (device_key, place_key)
      );

      CREATE TABLE IF NOT EXISTS place_visits (
        device_key TEXT NOT NULL,
        place_key TEXT NOT NULL,
        label TEXT,
        lat REAL NOT NULL,
        lon REAL NOT NULL,
        first_seen INTEGER NOT NULL,
        last_seen INTEGER NOT NULL,
        PRIMARY KEY (device_key, place_key)
      );
    `);
    this.purgeLegacySimulatedArtifacts();
  }

  private purgeLegacySimulatedArtifacts(): void {
    const legacySimKeys = [
      'WIFI:78:45:58:10:20:30',
      'WIFI:78:45:58:10:20:31',
      'WIFI:EC:71:DB:44:5A:91',
      'WIFI:AC:CC:8E:88:12:04',
      'WIFI:60:60:1F:AA:10:02',
      'WIFI:00:13:37:A8:11:09',
      'BLE:9F2A71E0-1122-4821-88AA-001122334401',
      'BLE:80:E1:26:41:99:02',
      'BLE:4A10BC22-5544-4A12-9012-998877665502',
      'BLE:2C99E100-7788-4F10-AABB-112233445503',
      'BLE:60:60:1F:DD:EE:01',
      'LAN:78:45:58:10:20:30',
      'LAN:AC:CC:8E:12:34:56',
      'LAN:B8:27:EB:44:10:99',
      'PROBE:DA:A1:19:82:10:04',
      'PROBE:E2:44:91:09:3B:12',
      'PROBE:AC:CC:8E:88:12:09',
    ];
    this.db.exec(`DELETE FROM place_visits WHERE label LIKE '%(Simulated)%';`);
    const delVisit = this.db.prepare('DELETE FROM place_visits WHERE device_key = ?');
    const delSighting = this.db.prepare('DELETE FROM place_sightings WHERE device_key = ?');
    for (const key of legacySimKeys) {
      delVisit.run(key);
      delSighting.run(key);
    }
  }

  getSettings(): AppSettings {
    const row = this.db.prepare('SELECT json FROM settings WHERE id = 1').get() as
      | { json: string }
      | undefined;
    if (!row) return { ...DEFAULT_SETTINGS };
    try {
      const parsed = JSON.parse(row.json) as Partial<AppSettings> & { simulationMode?: unknown };
      delete parsed.simulationMode;
      return { ...DEFAULT_SETTINGS, ...parsed };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  saveSettings(settings: AppSettings): AppSettings {
    this.db
      .prepare('INSERT OR REPLACE INTO settings (id, json) VALUES (1, ?)')
      .run(JSON.stringify(settings));
    return settings;
  }

  getAnnotations(): Map<string, DeviceAnnotation> {
    const rows = this.db.prepare('SELECT * FROM device_annotations').all() as Array<{
      device_key: string;
      custom_name: string | null;
      observer_note: string | null;
      mine: number;
      bookmarked: number;
    }>;
    const out = new Map<string, DeviceAnnotation>();
    for (const r of rows) {
      out.set(r.device_key, {
        key: r.device_key,
        customName: r.custom_name ?? undefined,
        observerNote: r.observer_note ?? undefined,
        mine: Boolean(r.mine),
        bookmarked: Boolean(r.bookmarked),
      });
    }
    return out;
  }

  upsertAnnotation(ann: DeviceAnnotation): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO device_annotations
         (device_key, custom_name, observer_note, mine, bookmarked)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        ann.key,
        ann.customName ?? null,
        ann.observerNote ?? null,
        ann.mine ? 1 : 0,
        ann.bookmarked ? 1 : 0,
      );
  }

  getTrustedNetworks(): TrustedNetworkProfile[] {
    const rows = this.db.prepare('SELECT json FROM trusted_networks').all() as Array<{
      json: string;
    }>;
    return rows.map((r) => JSON.parse(r.json) as TrustedNetworkProfile);
  }

  saveTrustedNetworks(profiles: TrustedNetworkProfile[]): void {
    this.db.exec('DELETE FROM trusted_networks');
    const stmt = this.db.prepare('INSERT INTO trusted_networks (ssid, json) VALUES (?, ?)');
    for (const p of profiles) {
      stmt.run(p.ssid, JSON.stringify(p));
    }
  }

  getCustomFleets(): Fleet[] {
    const rows = this.db.prepare('SELECT json FROM custom_fleets').all() as Array<{ json: string }>;
    return rows.map((r) => JSON.parse(r.json) as Fleet);
  }

  saveCustomFleet(fleet: Fleet): void {
    this.db
      .prepare('INSERT OR REPLACE INTO custom_fleets (id, json) VALUES (?, ?)')
      .run(fleet.id, JSON.stringify(fleet));
  }

  deleteCustomFleet(id: string): void {
    this.db.prepare('DELETE FROM custom_fleets WHERE id = ?').run(id);
  }

  recordPlaceSighting(deviceKey: string, placeKey: string, now = Date.now()): number {
    this.db
      .prepare(
        'INSERT OR REPLACE INTO place_sightings (device_key, place_key, seen_at) VALUES (?, ?, ?)',
      )
      .run(deviceKey, placeKey, now);
    const row = this.db
      .prepare('SELECT COUNT(*) as cnt FROM place_sightings WHERE device_key = ?')
      .get(deviceKey) as { cnt: number };
    return row.cnt;
  }

  recordPlaceVisit(
    deviceKey: string,
    lat: number,
    lon: number,
    label?: string | null,
    now = Date.now(),
  ): CoTravelerPlace[] {
    // Quantize to ~250m grid cells so small GPS drift stays in one place bucket
    const qLat = Math.round(lat * 400) / 400;
    const qLon = Math.round(lon * 400) / 400;
    const placeKey = `${qLat.toFixed(4)},${qLon.toFixed(4)}`;

    this.db
      .prepare(
        `INSERT INTO place_visits (device_key, place_key, label, lat, lon, first_seen, last_seen)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(device_key, place_key) DO UPDATE SET
           label = COALESCE(excluded.label, place_visits.label),
           last_seen = excluded.last_seen`,
      )
      .run(deviceKey, placeKey, label ?? null, lat, lon, now, now);

    return this.getDevicePlaces(deviceKey);
  }

  getDevicePlaces(deviceKey: string): CoTravelerPlace[] {
    const rows = this.db
      .prepare(
        `SELECT place_key, label, lat, lon, last_seen
         FROM place_visits
         WHERE device_key = ?
         ORDER BY last_seen DESC`,
      )
      .all(deviceKey) as Array<{
      place_key: string;
      label: string | null;
      lat: number;
      lon: number;
      last_seen: number;
    }>;
    return rows.map((r) => ({
      placeKey: r.place_key,
      label: r.label ?? undefined,
      lat: r.lat,
      lon: r.lon,
      seenAt: r.last_seen,
    }));
  }

  getMultiPlaceDevices(minPlaces = 2, maxAgeMs = 7 * 86_400_000, now = Date.now()): Map<string, CoTravelerPlace[]> {
    const cutoff = now - maxAgeMs;
    const rows = this.db
      .prepare(
        `SELECT pv.device_key, pv.place_key, pv.label, pv.lat, pv.lon, pv.last_seen
         FROM place_visits pv
         WHERE pv.last_seen >= ?
           AND pv.device_key IN (
             SELECT device_key FROM place_visits
             WHERE last_seen >= ?
             GROUP BY device_key
             HAVING COUNT(*) >= ?
           )
         ORDER BY pv.last_seen DESC`,
      )
      .all(cutoff, cutoff, minPlaces) as Array<{
      device_key: string;
      place_key: string;
      label: string | null;
      lat: number;
      lon: number;
      last_seen: number;
    }>;
    const out = new Map<string, CoTravelerPlace[]>();
    for (const r of rows) {
      const list = out.get(r.device_key) ?? [];
      list.push({
        placeKey: r.place_key,
        label: r.label ?? undefined,
        lat: r.lat,
        lon: r.lon,
        seenAt: r.last_seen,
      });
      out.set(r.device_key, list);
    }
    return out;
  }

  createSit(
    name: string,
    startedAt = Date.now(),
    placeLabel?: string | null,
    coords?: { lat: number; lon: number } | null,
  ): SitSummary {
    const id = `sit-${crypto.randomUUID().slice(0, 8)}`;
    this.db
      .prepare(
        `INSERT INTO sits (id, name, started_at, ended_at, is_baseline, place_label, lat, lon, alert_count)
         VALUES (?, ?, ?, NULL, 0, ?, ?, ?, 0)`,
      )
      .run(id, name, startedAt, placeLabel ?? null, coords?.lat ?? null, coords?.lon ?? null);
    return this.getSitSummary(id)!;
  }

  closeSit(id: string, endedAt = Date.now()): SitSummary | null {
    this.db.prepare('UPDATE sits SET ended_at = ? WHERE id = ?').run(endedAt, id);
    return this.getSitSummary(id);
  }

  deleteSit(id: string): void {
    this.db.prepare('DELETE FROM sit_sightings WHERE sit_id = ?').run(id);
    this.db.prepare('DELETE FROM sits WHERE id = ?').run(id);
  }

  setBaseline(sitId: string | null): void {
    this.db.exec('UPDATE sits SET is_baseline = 0');
    if (sitId) {
      this.db.prepare('UPDATE sits SET is_baseline = 1 WHERE id = ?').run(sitId);
    }
  }

  saveSitSighting(sitId: string, sighting: Sighting): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO sit_sightings (sit_id, device_key, kind, json)
         VALUES (?, ?, ?, ?)`,
      )
      .run(sitId, sighting.key, sighting.kind, JSON.stringify(sighting));

    if (!sighting.randomized) {
      this.recordPlaceSighting(sighting.key, sitId, sighting.lastSeen);
    }
  }

  saveSitSightingsBulk(sitId: string, sightings: Sighting[]): void {
    const stmt = this.db.prepare(
      `INSERT OR REPLACE INTO sit_sightings (sit_id, device_key, kind, json)
       VALUES (?, ?, ?, ?)`,
    );
    for (const s of sightings) {
      stmt.run(sitId, s.key, s.kind, JSON.stringify(s));
    }
  }

  getSitSightings(sitId: string): Sighting[] {
    const rows = this.db
      .prepare('SELECT json FROM sit_sightings WHERE sit_id = ?')
      .all(sitId) as Array<{ json: string }>;
    return rows.map((r) => JSON.parse(r.json) as Sighting);
  }

  getSitSummary(sitId: string): SitSummary | null {
    const r = this.db.prepare('SELECT * FROM sits WHERE id = ?').get(sitId) as
      | {
          id: string;
          name: string;
          started_at: number;
          ended_at: number | null;
          is_baseline: number;
          place_label: string | null;
          lat: number | null;
          lon: number | null;
          alert_count: number;
        }
      | undefined;
    if (!r) return null;
    const counts = this.db
      .prepare('SELECT kind, COUNT(*) as cnt FROM sit_sightings WHERE sit_id = ? GROUP BY kind')
      .all(sitId) as Array<{ kind: RadioKind; cnt: number }>;
    let wifiCount = 0;
    let bleCount = 0;
    let lanCount = 0;
    let probeCount = 0;
    for (const c of counts) {
      if (c.kind === 'WIFI') wifiCount = c.cnt;
      else if (c.kind === 'BLE') bleCount = c.cnt;
      else if (c.kind === 'LAN') lanCount = c.cnt;
      else if (c.kind === 'PROBE') probeCount = c.cnt;
    }
    return {
      id: r.id,
      name: r.name,
      startedAt: r.started_at,
      endedAt: r.ended_at,
      isBaseline: Boolean(r.is_baseline),
      placeLabel: r.place_label,
      lat: r.lat,
      lon: r.lon,
      sightingCount: wifiCount + bleCount + lanCount + probeCount,
      wifiCount,
      bleCount,
      lanCount,
      probeCount,
      alertCount: r.alert_count,
    };
  }

  listSits(): SitSummary[] {
    const ids = this.db
      .prepare('SELECT id FROM sits ORDER BY started_at DESC')
      .all() as Array<{ id: string }>;
    return ids.map((x) => this.getSitSummary(x.id)!).filter(Boolean);
  }

  getPinnedBaseline(): SitSummary | null {
    const row = this.db.prepare('SELECT id FROM sits WHERE is_baseline = 1 LIMIT 1').get() as
      | { id: string }
      | undefined;
    return row ? this.getSitSummary(row.id) : null;
  }

  exportSitMarkdown(sitId: string): string {
    const summary = this.getSitSummary(sitId);
    if (!summary) return '# Sit not found\n';
    const sightings = this.getSitSightings(sitId);
    const attention = sightings.filter((s) => s.extraAttention && !s.mine);
    const lines: string[] = [
      `# SIT-REP Debrief: ${summary.name}`,
      ``,
      `- **Started:** ${new Date(summary.startedAt).toISOString()}`,
      `- **Ended:** ${summary.endedAt ? new Date(summary.endedAt).toISOString() : 'Active'}`,
      `- **Place:** ${summary.placeLabel ?? 'Unlabeled'}`,
      `- **Totals:** ${summary.sightingCount} observations (Wi-Fi ${summary.wifiCount} · BLE ${summary.bleCount} · LAN ${summary.lanCount} · Probes ${summary.probeCount})`,
      ``,
      `## Extra Attention Callouts (${attention.length})`,
    ];
    if (attention.length === 0) {
      lines.push('- None.');
    } else {
      for (const a of attention) {
        const notes = a.attentionNotes.map((n) => `${n.fleetName}: ${n.note}`).join(' | ');
        lines.push(
          `- **${a.title}** (\`${a.kind}\` \`${a.address}\`, ${a.rssi ?? 'LAN'} dBm) — ${notes}`,
        );
      }
    }
    lines.push('', '## Inventory');
    for (const s of sightings) {
      lines.push(
        `- \`${s.kind}\` **${s.title}** (\`${s.address}\`) · ${s.rssi !== null ? `${s.rssi} dBm` : 'LAN'} · ${s.classes.join(', ') || 'UNCLASSIFIED'}${s.mine ? ' · [MINE]' : ''}`,
      );
    }
    return lines.join('\n') + '\n';
  }

  exportSitCsv(sitId: string): string {
    const sightings = this.getSitSightings(sitId);
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [
      ['kind', 'address', 'title', 'vendor', 'rssi', 'snr', 'channel', 'classes', 'fleets', 'extraAttention', 'mine', 'firstSeen', 'lastSeen'].join(','),
    ];
    for (const s of sightings) {
      rows.push(
        [
          esc(s.kind),
          esc(s.address),
          esc(s.title),
          esc(s.vendor ?? ''),
          esc(s.rssi ?? ''),
          esc(s.snr ?? ''),
          esc(s.channel ?? ''),
          esc(s.classes.join('|')),
          esc(s.fleetNames.join('|')),
          esc(s.extraAttention),
          esc(s.mine),
          esc(new Date(s.firstSeen).toISOString()),
          esc(new Date(s.lastSeen).toISOString()),
        ].join(','),
      );
    }
    return rows.join('\n') + '\n';
  }

  importFieldwatchJson(payload: {
    sitName?: string;
    name?: string;
    startedAt?: number;
    endedAt?: number;
    devices?: Array<{
      kind?: string;
      mac?: string;
      address?: string;
      name?: string;
      title?: string;
      vendor?: string;
      rssi?: number;
      randomized?: boolean;
      fleetNames?: string[];
      extraAttention?: boolean;
      mine?: boolean;
    }>;
    sightings?: Sighting[];
  }): SitSummary {
    const now = Date.now();
    const sit = this.createSit(
      payload.sitName ?? payload.name ?? `Imported Sit ${new Date(now).toISOString().slice(0, 16)}`,
      payload.startedAt ?? now,
      'Imported from Fieldwatch',
    );
    if (payload.sightings && Array.isArray(payload.sightings)) {
      this.saveSitSightingsBulk(sit.id, payload.sightings);
    } else if (payload.devices && Array.isArray(payload.devices)) {
      const mapped: Sighting[] = payload.devices.map((d, i) => {
        const kind: RadioKind = d.kind === 'WIFI' ? 'WIFI' : 'BLE';
        const addr = (d.mac ?? d.address ?? `UNKNOWN-${i}`).toUpperCase();
        const rssi = d.rssi ?? -80;
        return {
          key: `${kind}:${addr}`,
          kind,
          address: addr,
          randomized: d.randomized ?? isRandomizedMac(addr),
          title: d.name || d.title || addr,
          subtitle: d.vendor ?? kind,
          vendor: d.vendor,
          rssi,
          minRssi: rssi,
          maxRssi: rssi,
          firstSeen: payload.startedAt ?? now,
          lastSeen: payload.endedAt ?? now,
          hitCount: 1,
          gone: false,
          fleetIds: [],
          fleetNames: d.fleetNames ?? [],
          classes: [],
          extraAttention: Boolean(d.extraAttention),
          attentionNotes: [],
          decodedFields: [],
          protocols: [],
          rssiHistory: [{ at: now, rssi }],
          mine: Boolean(d.mine),
          bookmarked: false,
        };
      });
      this.saveSitSightingsBulk(sit.id, mapped);
    }
    this.closeSit(sit.id, payload.endedAt ?? now);
    return this.getSitSummary(sit.id)!;
  }
}
