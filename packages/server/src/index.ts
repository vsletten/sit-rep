import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { WebSocketServer, WebSocket } from 'ws';
import type { FixedSensorKind, Fleet, SensorEvent } from '@sit-rep/shared';
import { SqliteStore, computeSitDiff } from './storage/sqliteStore.ts';
import { SitRepEngine } from './engine/liveEngine.ts';
import { AnalystService, parseHeuristicFilter } from './llm/analyst.ts';
import { IncidentsService } from './incidents/incidentsService.ts';
import {
  TrafficCamerasService,
  isAllowedCameraMediaUrl,
} from './cameras/trafficCamerasService.ts';
import { AirspaceService } from './airspace/airspaceService.ts';
import { auditCleanRoutes, computePointExposure } from './lookup/exposureService.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');
const ASSETS_DIR = process.env.SITREP_ASSETS_DIR
  ? path.resolve(process.env.SITREP_ASSETS_DIR)
  : path.join(REPO_ROOT, 'assets');
const WEB_DIST_DIR = process.env.SITREP_WEB_DIST_DIR
  ? path.resolve(process.env.SITREP_WEB_DIST_DIR)
  : path.join(REPO_ROOT, 'packages/web/dist');
const DATA_DIR = process.env.SITREP_DATA_DIR
  ? path.resolve(process.env.SITREP_DATA_DIR)
  : null;
const PCAP_WORKER_PATH = process.env.SITREP_PCAP_WORKER_PATH
  ? path.resolve(process.env.SITREP_PCAP_WORKER_PATH)
  : path.join(REPO_ROOT, 'sensors/pcap-worker/pcap-worker.mjs');

const STATIC_MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

export interface StartedServer {
  port: number;
  engine: SitRepEngine;
  store: SqliteStore;
  close: () => Promise<void>;
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? (JSON.parse(raw) as Record<string, unknown>) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(payload));
}

export async function createSitRepServer(opts: {
  port?: number;
  dbPath?: string;
  assetsDir?: string;
  dataDir?: string | null;
  webDistDir?: string;
  allowPortFallback?: boolean;
  enableHostProbes?: boolean;
  enableSimulation?: boolean;
} = {}): Promise<StartedServer> {
  const assetsDir = opts.assetsDir ?? ASSETS_DIR;
  const dataDir = opts.dataDir !== undefined ? opts.dataDir : DATA_DIR;
  const webDistDir = opts.webDistDir ?? WEB_DIST_DIR;
  if (dataDir) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  const dbPath =
    opts.dbPath ??
    (process.env.SITREP_DB_PATH
      ? path.resolve(process.env.SITREP_DB_PATH)
      : dataDir
        ? path.join(dataDir, 'sitrep.db')
        : path.join(REPO_ROOT, 'sitrep.db'));
  const store = new SqliteStore(dbPath);
  const engine = new SitRepEngine({
    store,
    assetsDir,
    dataDir: dataDir ?? undefined,
    enableHostProbes: opts.enableHostProbes,
    enableSimulation: opts.enableSimulation,
  });
  const incidentsService = new IncidentsService();
  const trafficCamerasService = new TrafficCamerasService();
  const airspaceService = new AirspaceService(assetsDir, dataDir ?? undefined);
  const analyst = new AnalystService(engine, store, incidentsService);
  let boundPort = opts.port ?? Number(process.env.PORT ?? 4310);

  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      res.end();
      return;
    }

    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const p = url.pathname;

    try {
      if (req.method === 'GET' && p === '/api/health') {
        sendJson(res, 200, { ok: true, radiodbBuiltYmd: engine.radioDb.builtYmd });
        return;
      }

      if (req.method === 'GET' && p === '/api/state') {
        sendJson(res, 200, engine.getSnapshot());
        return;
      }

      if (req.method === 'POST' && p === '/api/ingest') {
        const body = await readJsonBody(req);
        const events = Array.isArray(body.events) ? body.events : [body];
        for (const ev of events) {
          engine.ingest(ev as SensorEvent);
        }
        engine.notifyListeners();
        sendJson(res, 200, { ingested: events.length });
        return;
      }

      if (req.method === 'PUT' && p === '/api/settings') {
        const body = await readJsonBody(req);
        const updated = engine.updateSettings(body);
        sendJson(res, 200, updated);
        return;
      }

      if (req.method === 'POST' && p === '/api/alerts/ack') {
        const body = await readJsonBody(req);
        if (typeof body.id === 'string') engine.acknowledgeAlert(body.id);
        sendJson(res, 200, { ok: true });
        return;
      }

      if (req.method === 'POST' && p === '/api/devices/annotate') {
        const body = await readJsonBody(req);
        const updated = engine.annotateDevice(String(body.key ?? ''), {
          customName: typeof body.customName === 'string' ? body.customName : undefined,
          observerNote: typeof body.observerNote === 'string' ? body.observerNote : undefined,
          mine: typeof body.mine === 'boolean' ? body.mine : undefined,
          bookmarked: typeof body.bookmarked === 'boolean' ? body.bookmarked : undefined,
        });
        sendJson(res, 200, { sighting: updated });
        return;
      }

      if (req.method === 'GET' && p === '/api/sensors/fixed') {
        const minLat = Number(url.searchParams.get('minLat') ?? 37.5);
        const minLon = Number(url.searchParams.get('minLon') ?? -122.7);
        const maxLat = Number(url.searchParams.get('maxLat') ?? 37.9);
        const maxLon = Number(url.searchParams.get('maxLon') ?? -122.1);
        const limit = Number(url.searchParams.get('limit') ?? 650);
        const rawKinds = url.searchParams.get('kinds');
        const kinds = rawKinds
          ? (rawKinds.split(',').filter(Boolean) as FixedSensorKind[])
          : undefined;
        const stats = engine.sensorsGeo.getStats();
        sendJson(res, 200, {
          totalIndexed: stats.total,
          stats,
          features: engine.sensorsGeo.inBounds(minLat, minLon, maxLat, maxLon, limit, kinds),
        });
        return;
      }

      if (req.method === 'GET' && p === '/api/incidents') {
        const settings = engine.getSettings();
        if (!settings.incidentsEnabled) {
          sendJson(res, 200, { updatedAt: Date.now(), feeds: [], incidents: [] });
          return;
        }
        const snap = engine.getSnapshot();
        const lat = Number(url.searchParams.get('lat') ?? snap.operatorLocation?.lat ?? 37.7749);
        const lon = Number(url.searchParams.get('lon') ?? snap.operatorLocation?.lon ?? -122.4194);
        const minLat = Number(url.searchParams.get('minLat') ?? lat - 0.25);
        const minLon = Number(url.searchParams.get('minLon') ?? lon - 0.25);
        const maxLat = Number(url.searchParams.get('maxLat') ?? lat + 0.25);
        const maxLon = Number(url.searchParams.get('maxLon') ?? lon + 0.25);
        const force = url.searchParams.get('force') === '1';
        const data = await incidentsService.fetchForArea({
          lat,
          lon,
          minLat,
          minLon,
          maxLat,
          maxLon,
          tomtomApiKey: settings.tomtomApiKey,
          customFeedUrl: settings.customIncidentFeedUrl,
          force,
        });
        sendJson(res, 200, data);
        return;
      }

      if (req.method === 'GET' && p === '/api/sensors/stats') {
        sendJson(res, 200, engine.sensorsGeo.getStats());
        return;
      }

      if (req.method === 'GET' && p === '/api/cameras/live') {
        const snap = engine.getSnapshot();
        const lat = Number(url.searchParams.get('lat') ?? snap.operatorLocation?.lat ?? 37.7749);
        const lon = Number(url.searchParams.get('lon') ?? snap.operatorLocation?.lon ?? -122.4194);
        const minLat = url.searchParams.has('minLat') ? Number(url.searchParams.get('minLat')) : undefined;
        const minLon = url.searchParams.has('minLon') ? Number(url.searchParams.get('minLon')) : undefined;
        const maxLat = url.searchParams.has('maxLat') ? Number(url.searchParams.get('maxLat')) : undefined;
        const maxLon = url.searchParams.has('maxLon') ? Number(url.searchParams.get('maxLon')) : undefined;
        const force = url.searchParams.get('force') === '1';
        const data = await trafficCamerasService.fetchForArea({
          lat,
          lon,
          minLat,
          minLon,
          maxLat,
          maxLon,
          force,
        });
        sendJson(res, 200, data);
        return;
      }

      if (req.method === 'GET' && p === '/api/cameras/nearest') {
        const lat = Number(url.searchParams.get('lat'));
        const lon = Number(url.searchParams.get('lon'));
        const maxKm = Number(url.searchParams.get('maxKm') ?? 3.5);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
          sendJson(res, 400, { error: 'Valid lat and lon required' });
          return;
        }
        if (trafficCamerasService.getCachedCameras().length === 0) {
          await trafficCamerasService.fetchForArea({ lat, lon });
        }
        sendJson(res, 200, { camera: trafficCamerasService.findNearest(lat, lon, maxKm) });
        return;
      }

      if (req.method === 'GET' && p === '/api/cameras/image') {
        const target = url.searchParams.get('url') ?? '';
        if (!isAllowedCameraMediaUrl(target)) {
          sendJson(res, 403, { error: 'Camera media host not in public DOT allowlist' });
          return;
        }
        try {
          const upstream = await fetch(target, {
            headers: { 'User-Agent': 'sit-rep/0.1 (local-macos-situational-awareness)' },
            signal: AbortSignal.timeout(8_000),
          });
          if (!upstream.ok) {
            sendJson(res, 502, { error: `Camera image HTTP ${upstream.status}` });
            return;
          }
          const ct = upstream.headers.get('content-type') || 'image/jpeg';
          const buf = Buffer.from(await upstream.arrayBuffer());
          res.writeHead(200, {
            'Content-Type': ct,
            'Cache-Control': 'no-store, max-age=0',
            'Access-Control-Allow-Origin': '*',
          });
          res.end(buf);
        } catch (err) {
          sendJson(res, 502, {
            error: err instanceof Error ? err.message : 'Camera image fetch failed',
          });
        }
        return;
      }

      if (req.method === 'GET' && p === '/api/airspace') {
        const snap = engine.getSnapshot();
        const lat = Number(url.searchParams.get('lat') ?? snap.operatorLocation?.lat ?? 37.7749);
        const lon = Number(url.searchParams.get('lon') ?? snap.operatorLocation?.lon ?? -122.4194);
        const radiusNm = Number(url.searchParams.get('radiusNm') ?? 20);
        const includeHighAltitude = url.searchParams.get('all') === '1';
        const force = url.searchParams.get('force') === '1';
        const data = await airspaceService.fetchForArea({
          lat,
          lon,
          radiusNm,
          includeHighAltitude,
          force,
        });
        sendJson(res, 200, data);
        return;
      }

      if (req.method === 'GET' && p === '/api/exposure/point') {
        const snap = engine.getSnapshot();
        const lat = Number(url.searchParams.get('lat') ?? snap.operatorLocation?.lat ?? 37.7749);
        const lon = Number(url.searchParams.get('lon') ?? snap.operatorLocation?.lon ?? -122.4194);
        sendJson(res, 200, computePointExposure(engine.sensorsGeo, lat, lon));
        return;
      }

      if (req.method === 'POST' && p === '/api/exposure/route') {
        const body = await readJsonBody(req);
        const snap = engine.getSnapshot();
        const originLat = Number(body.originLat ?? snap.operatorLocation?.lat);
        const originLon = Number(body.originLon ?? snap.operatorLocation?.lon);
        const destLat = Number(body.destLat);
        const destLon = Number(body.destLon);
        if (
          !Number.isFinite(originLat) ||
          !Number.isFinite(originLon) ||
          !Number.isFinite(destLat) ||
          !Number.isFinite(destLon)
        ) {
          sendJson(res, 400, { error: 'Valid origin and destination coordinates required' });
          return;
        }
        const audit = await auditCleanRoutes(engine.sensorsGeo, {
          originLat,
          originLon,
          originLabel:
            typeof body.originLabel === 'string'
              ? body.originLabel
              : snap.operatorLocation?.label,
          destLat,
          destLon,
          destLabel:
            typeof body.destLabel === 'string'
              ? body.destLabel
              : `${destLat.toFixed(4)}, ${destLon.toFixed(4)}`,
          profile: body.profile === 'foot' ? 'foot' : 'driving',
        });
        sendJson(res, 200, audit);
        return;
      }

      if (req.method === 'POST' && p === '/api/network/probe') {
        const status = await engine.probeNetworkIntegrity();
        sendJson(res, 200, status);
        return;
      }

      if (req.method === 'POST' && p === '/api/sensors/download-plates') {
        const stats = await engine.downloadPlateReaders();
        sendJson(res, 200, { stats });
        return;
      }

      if (req.method === 'POST' && p === '/api/location') {
        const body = await readJsonBody(req);
        const lat = Number(body.lat);
        const lon = Number(body.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
          sendJson(res, 400, { error: 'Valid lat and lon required' });
          return;
        }
        engine.ingest({
          type: 'location_fix',
          source: 'corelocation',
          lat,
          lon,
          label: typeof body.label === 'string' ? body.label : `${lat.toFixed(4)}, ${lon.toFixed(4)}`,
        });
        engine.notifyListeners();
        sendJson(res, 200, { ok: true, lat, lon });
        return;
      }

      if (req.method === 'GET' && p === '/api/geocode') {
        const q = (url.searchParams.get('q') ?? '').trim();
        if (!q) {
          sendJson(res, 200, { results: [] });
          return;
        }
        const geoResp = await fetch(
          `https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(q)}`,
          {
            headers: { 'User-Agent': 'sit-rep/0.1 (local-macos-app)' },
            signal: AbortSignal.timeout(8_000),
          },
        );
        if (!geoResp.ok) {
          sendJson(res, 502, { error: `Geocoder HTTP ${geoResp.status}` });
          return;
        }
        const rows = (await geoResp.json()) as Array<{
          lat: string;
          lon: string;
          display_name: string;
        }>;
        sendJson(res, 200, {
          results: rows.map((r) => ({
            lat: Number(r.lat),
            lon: Number(r.lon),
            displayName: r.display_name,
          })),
        });
        return;
      }

      if (req.method === 'GET' && p === '/api/signatures') {
        sendJson(res, 200, { fleets: engine.signatures.getFleets() });
        return;
      }

      if (req.method === 'POST' && p === '/api/signatures') {
        const body = (await readJsonBody(req)) as unknown as Fleet;
        const saved = engine.addCustomFleet({
          ...body,
          id: body.id || `custom-${Date.now()}`,
          builtIn: false,
        });
        sendJson(res, 200, { fleet: saved });
        return;
      }

      if (req.method === 'GET' && p === '/api/trusted') {
        sendJson(res, 200, { networks: engine.trustedWatcher.getProfiles() });
        return;
      }

      if (req.method === 'POST' && p === '/api/trusted') {
        const body = await readJsonBody(req);
        const networks = engine.trustWifiNetwork(String(body.ssid ?? ''), {
          label: typeof body.label === 'string' ? body.label : undefined,
          travels: Boolean(body.travels),
          learningFrozen: Boolean(body.learningFrozen),
        });
        sendJson(res, 200, { networks });
        return;
      }

      if (req.method === 'PUT' && p === '/api/trusted/freeze') {
        const body = await readJsonBody(req);
        const networks = engine.setTrustedFrozen(String(body.ssid ?? ''), Boolean(body.frozen));
        sendJson(res, 200, { networks });
        return;
      }

      if (req.method === 'DELETE' && p === '/api/trusted') {
        const ssid = url.searchParams.get('ssid') ?? '';
        sendJson(res, 200, { networks: engine.removeTrustedNetwork(ssid) });
        return;
      }

      if (req.method === 'GET' && p === '/api/sits') {
        sendJson(res, 200, { sits: store.listSits() });
        return;
      }

      if (req.method === 'POST' && p === '/api/sits/start') {
        const body = await readJsonBody(req);
        const sit = engine.startSit(
          String(body.name || `Sit ${new Date().toLocaleTimeString()}`),
          typeof body.placeLabel === 'string' ? body.placeLabel : undefined,
        );
        sendJson(res, 200, { sit });
        return;
      }

      if (req.method === 'POST' && p === '/api/sits/stop') {
        sendJson(res, 200, { sit: engine.stopActiveSit() });
        return;
      }

      if (req.method === 'POST' && p === '/api/sits/snapshot') {
        const body = await readJsonBody(req);
        const sit = engine.snapshotCurrentWindowAsSit(
          String(body.name || `Snapshot ${new Date().toLocaleTimeString()}`),
        );
        sendJson(res, 200, { sit });
        return;
      }

      if (req.method === 'POST' && p === '/api/sits/baseline') {
        const body = await readJsonBody(req);
        store.setBaseline(typeof body.sitId === 'string' ? body.sitId : null);
        engine.notifyListeners();
        sendJson(res, 200, { sits: store.listSits() });
        return;
      }

      if (req.method === 'POST' && p === '/api/sits/import') {
        const body = await readJsonBody(req);
        const sit = store.importFieldwatchJson(body);
        sendJson(res, 200, { sit });
        return;
      }

      if (req.method === 'GET' && p === '/api/sits/diff') {
        const leftId = url.searchParams.get('left') ?? 'live';
        const rightId = url.searchParams.get('right') ?? 'live';
        const snap = engine.getSnapshot();
        const leftSightings =
          leftId === 'live' ? snap.sightings : store.getSitSightings(leftId);
        const rightSightings =
          rightId === 'live' ? snap.sightings : store.getSitSightings(rightId);
        const leftName =
          leftId === 'live' ? 'Live Window' : (store.getSitSummary(leftId)?.name ?? leftId);
        const rightName =
          rightId === 'live' ? 'Live Window' : (store.getSitSummary(rightId)?.name ?? rightId);
        sendJson(res, 200, computeSitDiff(leftName, leftSightings, rightName, rightSightings));
        return;
      }

      if (req.method === 'GET' && p.startsWith('/api/sits/export/')) {
        const sitId = p.replace('/api/sits/export/', '');
        const safeId = sitId.replace(/[^a-zA-Z0-9_-]/g, '') || 'sitrep';
        const format = url.searchParams.get('format') ?? 'md';
        if (format === 'csv') {
          res.writeHead(200, {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="${safeId}.csv"`,
            'Access-Control-Allow-Origin': '*',
          });
          res.end(store.exportSitCsv(sitId));
        } else if (format === 'json') {
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': `attachment; filename="${safeId}.json"`,
            'Access-Control-Allow-Origin': '*',
          });
          res.end(
            JSON.stringify(
              {
                sit: store.getSitSummary(sitId),
                sightings: store.getSitSightings(sitId),
              },
              null,
              2,
            ),
          );
        } else {
          res.writeHead(200, {
            'Content-Type': 'text/markdown; charset=utf-8',
            'Content-Disposition': `attachment; filename="${safeId}.md"`,
            'Access-Control-Allow-Origin': '*',
          });
          res.end(store.exportSitMarkdown(sitId));
        }
        return;
      }

      if (req.method === 'POST' && p === '/api/pcap/sweep') {
        const body = await readJsonBody(req);
        const rawIface = typeof body.iface === 'string' ? body.iface.trim() : 'en0';
        const iface = /^[a-zA-Z0-9]{2,12}$/.test(rawIface) ? rawIface : 'en0';
        const durationSec = Math.max(3, Math.min(60, Math.round(Number(body.durationSec ?? 12))));
        const workerPath = PCAP_WORKER_PATH;
        const ingestUrl = `http://127.0.0.1:${boundPort}/api/ingest`;

        if (engine.getSettings().simulationMode || !fs.existsSync(workerPath)) {
          engine.triggerSimulatedSweep();
          sendJson(res, 200, { mode: 'simulated', message: 'Injected 802.11 sweep probe & station burst' });
          return;
        }

        let hasBpfRead = false;
        try {
          fs.accessSync('/dev/bpf0', fs.constants.R_OK);
          hasBpfRead = true;
        } catch {
          hasBpfRead = false;
        }

        const workerArgs = [
          workerPath,
          '--mode',
          'sweep',
          '--iface',
          iface,
          '--duration',
          String(durationSec),
          '--server',
          ingestUrl,
        ];

        if (!hasBpfRead && process.env.SITREP_DESKTOP === '1' && process.platform === 'darwin') {
          const shQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
          const shellCmd = [process.execPath, ...workerArgs].map(shQuote).join(' ');
          const appleScript = `do shell script ${JSON.stringify(shellCmd)} with administrator privileges`;
          const child = spawn('/usr/bin/osascript', ['-e', appleScript], {
            detached: true,
            stdio: 'ignore',
          });
          child.unref();
          sendJson(res, 200, { mode: 'pcap_elevated', iface, durationSec });
          return;
        }

        const child = spawn(process.execPath, workerArgs, { detached: true, stdio: 'ignore' });
        child.unref();
        sendJson(res, 200, { mode: 'pcap', iface, durationSec });
        return;
      }

      if (req.method === 'GET' && p === '/api/llm/models') {
        sendJson(res, 200, await analyst.listOllamaModels());
        return;
      }

      if (req.method === 'POST' && p === '/api/llm/device') {
        const body = await readJsonBody(req);
        sendJson(res, 200, await analyst.analyzeDevice(String(body.key ?? '')));
        return;
      }

      if (req.method === 'POST' && p === '/api/llm/sitrep') {
        const body = await readJsonBody(req);
        sendJson(
          res,
          200,
          await analyst.generateSitrep(typeof body.sitId === 'string' ? body.sitId : undefined),
        );
        return;
      }

      if (req.method === 'POST' && p === '/api/llm/diff') {
        const body = await readJsonBody(req);
        sendJson(
          res,
          200,
          await analyst.analyzeSitDiff(String(body.left ?? 'live'), String(body.right ?? 'live')),
        );
        return;
      }

      if (req.method === 'POST' && p === '/api/llm/alert') {
        const body = await readJsonBody(req);
        sendJson(res, 200, await analyst.triageAlert(String(body.alertId ?? '')));
        return;
      }

      if (req.method === 'POST' && p === '/api/llm/filter') {
        const body = await readJsonBody(req);
        const query = parseHeuristicFilter(String(body.prompt ?? ''));
        sendJson(res, 200, { filter: query });
        return;
      }

      if (p.startsWith('/api/')) {
        sendJson(res, 404, {
          error: `Unknown API route ${req.method} ${p} (restart sit-rep server if recently updated)`,
        });
        return;
      }

      // Serve built frontend if available
      if (fs.existsSync(webDistDir)) {
        const rel = p === '/' ? 'index.html' : p.slice(1);
        const candidate = path.resolve(webDistDir, rel);
        const target =
          candidate.startsWith(webDistDir) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()
            ? candidate
            : path.join(webDistDir, 'index.html');
        const ext = path.extname(target).toLowerCase();
        const mime = STATIC_MIME_TYPES[ext] ?? 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': mime });
        res.end(fs.readFileSync(target));
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  });

  const wssIngest = new WebSocketServer({ noServer: true });
  const wssLive = new WebSocketServer({ noServer: true });

  wssIngest.on('connection', (ws) => {
    ws.on('message', (raw) => {
      try {
        const parsed = JSON.parse(raw.toString()) as SensorEvent | { events: SensorEvent[] };
        if ('events' in parsed && Array.isArray(parsed.events)) {
          for (const ev of parsed.events) engine.ingest(ev);
        } else {
          engine.ingest(parsed as SensorEvent);
        }
        engine.notifyListeners();
      } catch {
        // Ignore malformed sensor frame
      }
    });
  });

  wssLive.on('connection', (ws) => {
    ws.send(JSON.stringify({ type: 'snapshot', data: engine.getSnapshot() }));
  });

  const unsubscribe = engine.subscribe((snap) => {
    const payload = JSON.stringify({ type: 'snapshot', data: snap });
    for (const client of wssLive.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    }
  });

  server.on('upgrade', (request, socket, head) => {
    const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
    if (pathname === '/ws/ingest') {
      wssIngest.handleUpgrade(request, socket, head, (ws) => wssIngest.emit('connection', ws, request));
    } else if (pathname === '/ws/live') {
      wssLive.handleUpgrade(request, socket, head, (ws) => wssLive.emit('connection', ws, request));
    } else {
      socket.destroy();
    }
  });

  const targetPort = opts.port ?? Number(process.env.PORT ?? 4310);
  const allowFallback =
    opts.allowPortFallback ?? process.env.SITREP_ALLOW_PORT_FALLBACK === '1';

  const listenOn = (portToTry: number) =>
    new Promise<void>((resolve, reject) => {
      const onError = (err: NodeJS.ErrnoException) => {
        server.off('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.off('error', onError);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(portToTry, '127.0.0.1');
    });

  try {
    await listenOn(targetPort);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (allowFallback && code === 'EADDRINUSE' && targetPort !== 0) {
      await listenOn(0);
    } else {
      throw err;
    }
  }

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : targetPort;
  boundPort = actualPort;

  return {
    port: actualPort,
    engine,
    store,
    close: () =>
      new Promise<void>((resolve) => {
        unsubscribe();
        engine.stop();
        wssIngest.close();
        wssLive.close();
        server.close(() => resolve());
      }),
  };
}

const isDirectEntry =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectEntry) {
  createSitRepServer().then((srv) => {
    console.log(`[sit-rep] LISTENING http://127.0.0.1:${srv.port}`);
    console.log(`[sit-rep] Tactical server listening on http://127.0.0.1:${srv.port}`);

    let shuttingDown = false;
    const shutdown = async () => {
      if (shuttingDown) return;
      shuttingDown = true;
      await srv.close().catch(() => undefined);
      process.exit(0);
    };

    process.on('SIGTERM', () => void shutdown());
    process.on('SIGINT', () => void shutdown());

    const parentPid = Number(process.env.SITREP_PARENT_PID ?? 0);
    if (Number.isInteger(parentPid) && parentPid > 1) {
      const watchdog = setInterval(() => {
        try {
          process.kill(parentPid, 0);
        } catch {
          clearInterval(watchdog);
          void shutdown();
        }
      }, 2500);
      watchdog.unref();
    }
  });
}
