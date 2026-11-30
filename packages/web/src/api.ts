import type {
  AppSettings,
  FilterQuery,
  FixedSensorFeature,
  FixedSensorKind,
  FixedSensorStats,
  Fleet,
  IncidentsResponse,
  LiveStateSnapshot,
  Sighting,
  SitDiffResult,
  SitSummary,
  TrustedNetworkProfile,
} from '@sit-rep/shared';

async function jsonReq<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  const isJson = (res.headers.get('content-type') ?? '').includes('application/json');
  if (!res.ok) {
    if (isJson) {
      try {
        const parsed = JSON.parse(text) as { error?: string };
        if (parsed.error) throw new Error(parsed.error);
      } catch (e) {
        if (e instanceof Error && e.message !== text) throw e;
      }
    }
    throw new Error(`HTTP ${res.status}: ${text.slice(0, 160)}`);
  }
  if (!isJson && text.trimStart().startsWith('<')) {
    throw new Error(
      'Server returned HTML instead of JSON — please stop and restart `npm start` so the updated server routes load.',
    );
  }
  return JSON.parse(text) as T;
}

export interface LlmResponse {
  provider: string;
  redacted: boolean;
  usedFallback: boolean;
  text: string;
}

export const api = {
  getState: () => jsonReq<LiveStateSnapshot>('/api/state'),
  updateSettings: (patch: Partial<AppSettings>) =>
    jsonReq<AppSettings>('/api/settings', { method: 'PUT', body: JSON.stringify(patch) }),
  ackAlert: (id: string) =>
    jsonReq<{ ok: boolean }>('/api/alerts/ack', { method: 'POST', body: JSON.stringify({ id }) }),
  annotateDevice: (patch: {
    key: string;
    customName?: string;
    observerNote?: string;
    mine?: boolean;
    bookmarked?: boolean;
  }) =>
    jsonReq<{ sighting: Sighting | null }>('/api/devices/annotate', {
      method: 'POST',
      body: JSON.stringify(patch),
    }),
  getFixedSensors: (
    minLat: number,
    minLon: number,
    maxLat: number,
    maxLon: number,
    kinds?: FixedSensorKind[],
  ) =>
    jsonReq<{ totalIndexed: number; stats: FixedSensorStats; features: FixedSensorFeature[] }>(
      `/api/sensors/fixed?minLat=${minLat}&minLon=${minLon}&maxLat=${maxLat}&maxLon=${maxLon}&limit=650${kinds && kinds.length > 0 ? `&kinds=${kinds.join(',')}` : ''}`,
    ),
  getSensorStats: () => jsonReq<FixedSensorStats>('/api/sensors/stats'),
  downloadPlateReaders: () =>
    jsonReq<{ stats: FixedSensorStats }>('/api/sensors/download-plates', { method: 'POST' }),
  setLocation: (lat: number, lon: number, label?: string) =>
    jsonReq<{ ok: boolean }>('/api/location', {
      method: 'POST',
      body: JSON.stringify({ lat, lon, label }),
    }),
  geocode: (q: string) =>
    jsonReq<{ results: Array<{ lat: number; lon: number; displayName: string }> }>(
      `/api/geocode?q=${encodeURIComponent(q)}`,
    ),
  getIncidents: (params: {
    lat: number;
    lon: number;
    minLat?: number;
    minLon?: number;
    maxLat?: number;
    maxLon?: number;
    force?: boolean;
  }) => {
    const qs = new URLSearchParams({
      lat: String(params.lat),
      lon: String(params.lon),
    });
    if (params.minLat !== undefined) qs.set('minLat', String(params.minLat));
    if (params.minLon !== undefined) qs.set('minLon', String(params.minLon));
    if (params.maxLat !== undefined) qs.set('maxLat', String(params.maxLat));
    if (params.maxLon !== undefined) qs.set('maxLon', String(params.maxLon));
    if (params.force) qs.set('force', '1');
    return jsonReq<IncidentsResponse>(`/api/incidents?${qs.toString()}`);
  },
  getSignatures: () => jsonReq<{ fleets: Fleet[] }>('/api/signatures'),
  saveSignature: (fleet: Partial<Fleet>) =>
    jsonReq<{ fleet: Fleet }>('/api/signatures', {
      method: 'POST',
      body: JSON.stringify(fleet),
    }),
  getTrusted: () => jsonReq<{ networks: TrustedNetworkProfile[] }>('/api/trusted'),
  trustNetwork: (ssid: string, travels = false, learningFrozen = false) =>
    jsonReq<{ networks: TrustedNetworkProfile[] }>('/api/trusted', {
      method: 'POST',
      body: JSON.stringify({ ssid, travels, learningFrozen }),
    }),
  setTrustedFrozen: (ssid: string, frozen: boolean) =>
    jsonReq<{ networks: TrustedNetworkProfile[] }>('/api/trusted/freeze', {
      method: 'PUT',
      body: JSON.stringify({ ssid, frozen }),
    }),
  removeTrusted: (ssid: string) =>
    jsonReq<{ networks: TrustedNetworkProfile[] }>(
      `/api/trusted?ssid=${encodeURIComponent(ssid)}`,
      { method: 'DELETE' },
    ),
  getSits: () => jsonReq<{ sits: SitSummary[] }>('/api/sits'),
  startSit: (name: string, placeLabel?: string) =>
    jsonReq<{ sit: SitSummary }>('/api/sits/start', {
      method: 'POST',
      body: JSON.stringify({ name, placeLabel }),
    }),
  stopSit: () => jsonReq<{ sit: SitSummary | null }>('/api/sits/stop', { method: 'POST' }),
  snapshotSit: (name: string) =>
    jsonReq<{ sit: SitSummary }>('/api/sits/snapshot', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  setBaseline: (sitId: string | null) =>
    jsonReq<{ sits: SitSummary[] }>('/api/sits/baseline', {
      method: 'POST',
      body: JSON.stringify({ sitId }),
    }),
  importSit: (payload: unknown) =>
    jsonReq<{ sit: SitSummary }>('/api/sits/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  diffSits: (left: string, right: string) =>
    jsonReq<SitDiffResult>(
      `/api/sits/diff?left=${encodeURIComponent(left)}&right=${encodeURIComponent(right)}`,
    ),
  triggerSweep: (iface = 'en0', durationSec = 15) =>
    jsonReq<{ mode: string; message?: string }>('/api/pcap/sweep', {
      method: 'POST',
      body: JSON.stringify({ iface, durationSec }),
    }),
  analyzeDevice: (key: string) =>
    jsonReq<LlmResponse>('/api/llm/device', {
      method: 'POST',
      body: JSON.stringify({ key }),
    }),
  generateSitrep: (sitId?: string) =>
    jsonReq<LlmResponse>('/api/llm/sitrep', {
      method: 'POST',
      body: JSON.stringify({ sitId }),
    }),
  analyzeDiff: (left: string, right: string) =>
    jsonReq<LlmResponse>('/api/llm/diff', {
      method: 'POST',
      body: JSON.stringify({ left, right }),
    }),
  triageAlert: (alertId: string) =>
    jsonReq<LlmResponse>('/api/llm/alert', {
      method: 'POST',
      body: JSON.stringify({ alertId }),
    }),
  parseNaturalFilter: (prompt: string) =>
    jsonReq<{ filter: FilterQuery }>('/api/llm/filter', {
      method: 'POST',
      body: JSON.stringify({ prompt }),
    }),
  getOllamaModels: () =>
    jsonReq<{
      reachable: boolean;
      baseUrl: string;
      models: Array<{ name: string; local: boolean; sizeGb?: number; runner?: string }>;
      error?: string;
    }>('/api/llm/models'),
};
