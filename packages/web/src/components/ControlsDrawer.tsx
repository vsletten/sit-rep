import React, { useEffect, useState } from 'react';
import {
  Cpu,
  Download,
  Lock,
  MapPin,
  Radio,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Unlock,
  X,
  Zap,
} from 'lucide-react';
import type {
  AppSettings,
  FixedSensorStats,
  Fleet,
  IncidentFeedStatus,
  LiveStateSnapshot,
  TrustedNetworkProfile,
} from '@sit-rep/shared';
import { api } from '../api.ts';

interface ControlsDrawerProps {
  open: boolean;
  snapshot: LiveStateSnapshot;
  incidentFeeds: IncidentFeedStatus[];
  onRefreshIncidents: () => void;
  onClose: () => void;
  onRefresh: () => void;
}

export const ControlsDrawer: React.FC<ControlsDrawerProps> = ({
  open,
  snapshot,
  incidentFeeds,
  onRefreshIncidents,
  onClose,
  onRefresh,
}) => {
  const [tab, setTab] = useState<'sensors' | 'incidents' | 'ai' | 'trusted' | 'library'>('sensors');
  const [trusted, setTrusted] = useState<TrustedNetworkProfile[]>([]);
  const [fleets, setFleets] = useState<Fleet[]>([]);
  const [newSsid, setNewSsid] = useState(snapshot.connectedWifi?.ssid ?? '');
  const [sigQuery, setSigQuery] = useState('');
  const [sweeping, setSweeping] = useState(false);
  const [ollamaInfo, setOllamaInfo] = useState<{
    reachable: boolean;
    baseUrl: string;
    models: Array<{ name: string; local: boolean; sizeGb?: number; runner?: string }>;
    error?: string;
  } | null>(null);
  const [sensorStats, setSensorStats] = useState<FixedSensorStats | null>(null);
  const [downloadingPlates, setDownloadingPlates] = useState(false);
  const [platesError, setPlatesError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    void api.getTrusted().then((r) => setTrusted(r.networks));
    void api.getSignatures().then((r) => setFleets(r.fleets));
    void api.getOllamaModels().then(setOllamaInfo).catch(() => null);
    void api.getSensorStats().then(setSensorStats).catch(() => null);
  }, [open]);

  if (!open) return null;

  const patchSettings = async (patch: Partial<AppSettings>) => {
    await api.updateSettings(patch);
    onRefresh();
  };

  const handleSweep = async () => {
    setSweeping(true);
    try {
      await api.triggerSweep('en0', 12);
      onRefresh();
    } finally {
      setTimeout(() => setSweeping(false), 1500);
    }
  };

  const filteredFleets = fleets.filter((f) => {
    if (!sigQuery.trim()) return true;
    const q = sigQuery.toLowerCase();
    return f.name.toLowerCase().includes(q) || f.kind.toLowerCase().includes(q) || f.notes.toLowerCase().includes(q);
  });

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-sm">
      <div className="w-full max-w-md h-full bg-zinc-950 border-l border-white/10 shadow-2xl flex flex-col text-xs">
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-zinc-100">Controls & Advanced Tools</h2>
            <p className="text-[11px] text-zinc-400">
              Mac sensors, Deep 802.11 Sweeps, AI engine, Trusted Wi-Fi, and 364 signature rules.
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-full border border-white/10 text-zinc-400 hover:text-zinc-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 py-2 border-b border-white/10 flex gap-1 overflow-x-auto">
          {(
            [
              ['sensors', 'Sensors'],
              ['incidents', 'Incidents'],
              ['ai', 'AI'],
              ['trusted', 'Wi-Fi'],
              ['library', `Rules (${fleets.length || 364})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 rounded-lg transition ${
                tab === id
                  ? 'bg-emerald-500/15 text-emerald-300 font-medium'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {tab === 'sensors' && (
            <>
              <div className="p-3.5 rounded-xl bg-zinc-900/70 border border-white/10 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-semibold text-zinc-100">Data Source Mode</div>
                    <div className="text-[11px] text-zinc-400">
                      {typeof window !== 'undefined' &&
                      (window as unknown as { __SITREP_DESKTOP__?: boolean }).__SITREP_DESKTOP__ ? (
                        <>
                          Built-in macOS <code>CoreWLAN</code>, <code>CoreBluetooth</code> &amp; Bonjour
                          sensors run automatically in <code>SIT-REP.app</code>.
                        </>
                      ) : (
                        <>
                          Turn off Simulation once <code>SitRepSensor.app</code> is running in your menu bar.
                        </>
                      )}
                    </div>
                  </div>
                  <button
                    onClick={() => patchSettings({ simulationMode: !snapshot.settings.simulationMode })}
                    className={`px-3 py-1.5 rounded-lg font-medium border ${
                      snapshot.settings.simulationMode
                        ? 'bg-sky-500/15 border-sky-400/50 text-sky-300'
                        : 'bg-emerald-500/15 border-emerald-400/50 text-emerald-300'
                    }`}
                  >
                    {snapshot.settings.simulationMode ? 'Sim + Host' : 'Native Only'}
                  </button>
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-rose-500/8 border border-rose-500/30 space-y-2">
                <div className="font-semibold text-rose-300 flex items-center gap-1.5">
                  <MapPin className="w-4 h-4" /> Mapped Cameras & Plate Readers (ALPR)
                </div>
                {sensorStats && (
                  <div className="grid grid-cols-2 gap-1 text-[11px] font-mono text-zinc-300">
                    <div>Plate Readers: {sensorStats.plate.toLocaleString()}</div>
                    <div>Cameras: {sensorStats.camera.toLocaleString()}</div>
                    <div>Gunshot: {sensorStats.gunshot.toLocaleString()}</div>
                    <div>Speed / Red: {(sensorStats.speed + sensorStats.red).toLocaleString()}</div>
                  </div>
                )}
                <p className="text-[11px] text-zinc-400 leading-relaxed">
                  Downloads Fieldwatch’s community License Plate Reader dataset (Flock & other ALPRs
                  from <code>dontgetflocked.com</code>, ~38 MB) and caches it offline in{' '}
                  <code>assets/plate-readers.geojson.gz</code>.
                </p>
                <button
                  onClick={async () => {
                    setDownloadingPlates(true);
                    setPlatesError(null);
                    try {
                      const res = await api.downloadPlateReaders();
                      setSensorStats(res.stats);
                      onRefresh();
                    } catch (err) {
                      setPlatesError(err instanceof Error ? err.message : 'Download failed');
                    } finally {
                      setDownloadingPlates(false);
                    }
                  }}
                  disabled={downloadingPlates}
                  className="px-3 py-1.5 rounded-lg bg-rose-500/20 border border-rose-400/50 text-rose-200 hover:bg-rose-500/30 font-medium flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  {downloadingPlates
                    ? 'Downloading & Indexing ALPRs…'
                    : sensorStats?.platesLoaded
                      ? 'Refresh Plate Readers Dataset'
                      : 'Download Plate Readers (ALPR / Flock)'}
                </button>
                {platesError && <div className="text-[11px] text-red-400">{platesError}</div>}
              </div>

              <div className="p-3.5 rounded-xl bg-amber-500/8 border border-amber-500/30 space-y-2">
                <div className="font-semibold text-amber-300 flex items-center gap-1.5">
                  <Zap className="w-4 h-4" /> Deep 802.11 Monitor Sweep
                </div>
                <p className="text-[11px] text-zinc-300 leading-relaxed">
                  Briefly listens to raw 802.11 management frames to reveal unconnected phones
                  probing for saved Wi-Fi names and Wi-Fi deauthentication attacks.
                </p>
                <button
                  onClick={handleSweep}
                  disabled={sweeping}
                  className="px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/50 text-amber-200 hover:bg-amber-500/30 font-medium"
                >
                  {sweeping ? 'Sweeping Airwaves…' : 'Run 12-Second Deep Sweep'}
                </button>
              </div>

              <div className="space-y-2">
                <div className="font-semibold text-zinc-300 flex items-center gap-1.5">
                  <Radio className="w-3.5 h-3.5 text-emerald-400" /> Mac Sensor Status
                </div>
                {snapshot.sensors.map((s) => (
                  <div
                    key={s.id}
                    className="p-2.5 rounded-xl bg-zinc-900/60 border border-white/10 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-zinc-200">{s.label}</div>
                      <div className="text-[11px] text-zinc-500 truncate">{s.detail}</div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-mono uppercase shrink-0 ${
                        s.status === 'online'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : s.status === 'permission_needed'
                            ? 'bg-amber-500/15 text-amber-300'
                            : 'bg-zinc-800 text-zinc-400'
                      }`}
                    >
                      {s.status.replace('_', ' ')}
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}

          {tab === 'incidents' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-zinc-900/70 border border-white/10 flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-zinc-100">Live Public Incident Feeds</div>
                  <div className="text-[11px] text-zinc-400">
                    NWS alerts, NIFC wildfires, USGS quakes, plus auto-detected regional 911 & DOT closures.
                  </div>
                </div>
                <button
                  onClick={async () => {
                    await patchSettings({ incidentsEnabled: !snapshot.settings.incidentsEnabled });
                    onRefreshIncidents();
                  }}
                  className={`px-3 py-1.5 rounded-lg font-medium border ${
                    snapshot.settings.incidentsEnabled
                      ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-300'
                      : 'bg-zinc-950 border-white/10 text-zinc-400'
                  }`}
                >
                  {snapshot.settings.incidentsEnabled ? 'Enabled' : 'Paused'}
                </button>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-zinc-300">Active Regional & US Feeds</span>
                  <button
                    onClick={onRefreshIncidents}
                    className="text-emerald-400 hover:underline text-[11px]"
                  >
                    Refresh Now
                  </button>
                </div>
                {incidentFeeds.length === 0 ? (
                  <div className="p-2.5 rounded-xl bg-zinc-900/50 border border-white/10 text-zinc-500">
                    Pan or center the map to pull live feeds for that region.
                  </div>
                ) : (
                  incidentFeeds.map((f) => (
                    <div
                      key={f.id}
                      className="p-2.5 rounded-xl bg-zinc-900/60 border border-white/10 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-zinc-200">{f.label}</div>
                        {f.error && <div className="text-[11px] text-amber-400 truncate">{f.error}</div>}
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-mono shrink-0 ${
                          f.active
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        {f.active ? `${f.count} live` : 'offline'}
                      </span>
                    </div>
                  ))
                )}
              </div>

              <div className="space-y-2 pt-2 border-t border-white/10">
                <label className="block font-semibold text-zinc-200">
                  TomTom Traffic API Key (Optional Free Tier)
                </label>
                <p className="text-[11px] text-zinc-400 leading-relaxed">
                  Unlocks real-time street-by-street crashes, road closures, and construction
                  anywhere in the US (2,500 free req/day at developer.tomtom.com).
                </p>
                <input
                  type="password"
                  value={snapshot.settings.tomtomApiKey}
                  onChange={(e) => patchSettings({ tomtomApiKey: e.target.value })}
                  onBlur={onRefreshIncidents}
                  placeholder="Paste free TomTom key (or set TOMTOM_API_KEY env)…"
                  className="w-full px-3 py-1.5 rounded-xl bg-zinc-900 border border-white/10 text-zinc-100 font-mono"
                />
              </div>

              <div className="space-y-2">
                <label className="block font-semibold text-zinc-200">
                  Custom Local 911 / 511 GeoJSON URL (Optional)
                </label>
                <p className="text-[11px] text-zinc-400 leading-relaxed">
                  Paste any county ArcGIS FeatureServer (<code>?f=geojson</code>) or Socrata{' '}
                  <code>.geojson</code> dispatch/closure endpoint.
                </p>
                <input
                  type="url"
                  value={snapshot.settings.customIncidentFeedUrl}
                  onChange={(e) => patchSettings({ customIncidentFeedUrl: e.target.value })}
                  onBlur={onRefreshIncidents}
                  placeholder="https://…/incidents.geojson"
                  className="w-full px-3 py-1.5 rounded-xl bg-zinc-900 border border-white/10 text-zinc-100 font-mono text-[11px]"
                />
              </div>
            </div>
          )}

          {tab === 'ai' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => patchSettings({ llmProvider: 'ollama' })}
                  className={`p-3 rounded-xl border text-left space-y-1 ${
                    snapshot.settings.llmProvider === 'ollama'
                      ? 'bg-emerald-500/15 border-emerald-400/60 text-emerald-200'
                      : 'bg-zinc-900/60 border-white/10 text-zinc-400'
                  }`}
                >
                  <div className="font-semibold flex items-center gap-1.5">
                    <Cpu className="w-3.5 h-3.5" /> Ollama Local
                  </div>
                  <div className="text-[11px] opacity-80">Runs on your Mac. Zero data leaves.</div>
                </button>
                <button
                  onClick={() => patchSettings({ llmProvider: 'gemini' })}
                  className={`p-3 rounded-xl border text-left space-y-1 ${
                    snapshot.settings.llmProvider === 'gemini'
                      ? 'bg-emerald-500/15 border-emerald-400/60 text-emerald-200'
                      : 'bg-zinc-900/60 border-white/10 text-zinc-400'
                  }`}
                >
                  <div className="font-semibold">Gemini API</div>
                  <div className="text-[11px] opacity-80">Cloud reasoning via GEMINI_API_KEY.</div>
                </button>
              </div>

              {snapshot.settings.llmProvider === 'ollama' ? (
                <div className="space-y-3">
                  <div className="p-2.5 rounded-xl bg-zinc-900/70 border border-white/10 flex items-center justify-between text-[11px]">
                    <span className="flex items-center gap-2 text-zinc-300">
                      <span
                        className={`w-2 h-2 rounded-full ${
                          ollamaInfo?.reachable ? 'bg-emerald-400' : 'bg-amber-400'
                        }`}
                      />
                      {ollamaInfo?.reachable
                        ? `Ollama Connected (${ollamaInfo.models.length} models found)`
                        : `Ollama status: ${ollamaInfo?.error ?? 'checking…'}`}
                    </span>
                    <button
                      onClick={() => void api.getOllamaModels().then(setOllamaInfo)}
                      className="text-emerald-400 hover:underline"
                    >
                      Refresh
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-zinc-400">Installed Ollama Model</label>
                    {ollamaInfo?.reachable && ollamaInfo.models.length > 0 ? (
                      <select
                        value={snapshot.settings.ollamaModel || ollamaInfo.models[0].name}
                        onChange={(e) => patchSettings({ ollamaModel: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-white/10 text-zinc-100 font-mono"
                      >
                        {ollamaInfo.models.map((m) => (
                          <option key={m.name} value={m.name}>
                            {m.name} {m.local ? `[Local${m.sizeGb ? ` · ${m.sizeGb}GB` : ''}]` : '[Cloud]'}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={snapshot.settings.ollamaModel}
                        onChange={(e) => patchSettings({ ollamaModel: e.target.value })}
                        placeholder="Auto-detect installed model…"
                        className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-white/10 text-zinc-100 font-mono"
                      />
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-zinc-400">Ollama Endpoint URL</label>
                    <input
                      type="text"
                      value={snapshot.settings.ollamaBaseUrl}
                      onChange={(e) => patchSettings({ ollamaBaseUrl: e.target.value })}
                      className="w-full px-3 py-1.5 rounded-xl bg-zinc-900 border border-white/10 text-zinc-300 font-mono text-[11px]"
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div>
                    <label className="block text-zinc-400 mb-1">Gemini Model</label>
                    <select
                      value={snapshot.settings.geminiModel}
                      onChange={(e) => patchSettings({ geminiModel: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-white/10 text-zinc-100 font-mono"
                    >
                      <option value="gemini-4-hydrogen">gemini-4-hydrogen</option>
                      <option value="gemini-4-neon">gemini-4-neon</option>
                      <option value="gemini-4-carbon">gemini-4-carbon</option>
                      <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-zinc-400 mb-1">
                      Gemini API Key (Optional if <code>GEMINI_API_KEY</code> is set)
                    </label>
                    <input
                      type="password"
                      value={snapshot.settings.geminiApiKey ?? ''}
                      onChange={(e) => patchSettings({ geminiApiKey: e.target.value })}
                      placeholder="Paste Gemini API key for standalone app mode…"
                      className="w-full px-3 py-1.5 rounded-xl bg-zinc-900 border border-white/10 text-zinc-100 font-mono"
                    />
                  </div>
                  <label className="flex items-center gap-2 p-3 rounded-xl bg-zinc-900/70 border border-white/10 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={snapshot.settings.redactCloudPayloads}
                      onChange={(e) => patchSettings({ redactCloudPayloads: e.target.checked })}
                      className="accent-emerald-500"
                    />
                    <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span className="text-zinc-200">
                      Automatically mask MAC tails, drone serials & exact GPS before calling cloud
                      AI
                    </span>
                  </label>
                </div>
              )}
            </div>
          )}

          {tab === 'trusted' && (
            <div className="space-y-4">
              <p className="text-zinc-400 leading-relaxed">
                Add your home or office Wi-Fi name here. SIT-REP learns its legitimate router hardware
                and alerts you if an Evil Twin spoof or security downgrade appears.
              </p>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!newSsid.trim()) return;
                  const r = await api.trustNetwork(newSsid.trim());
                  setTrusted(r.networks);
                  setNewSsid('');
                  onRefresh();
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={newSsid}
                  onChange={(e) => setNewSsid(e.target.value)}
                  placeholder="Wi-Fi name (SSID)…"
                  className="flex-1 px-3 py-1.5 rounded-xl bg-zinc-900 border border-white/10 text-zinc-100"
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-400/50 text-emerald-300"
                >
                  Trust
                </button>
              </form>

              <div className="space-y-2">
                {trusted.map((t) => (
                  <div
                    key={t.ssid}
                    className="p-3 rounded-xl bg-zinc-900/70 border border-white/10 flex items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-semibold text-zinc-100 flex items-center gap-1.5">
                        <ShieldAlert className="w-3.5 h-3.5 text-emerald-400" /> {t.ssid}
                      </div>
                      <div className="text-[11px] text-zinc-500">
                        {t.learnedBssids.length} routers learned
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={async () => {
                          const r = await api.setTrustedFrozen(t.ssid, !t.learningFrozen);
                          setTrusted(r.networks);
                        }}
                        className="px-2 py-1 rounded-lg border border-white/10 text-zinc-300 flex items-center gap-1"
                      >
                        {t.learningFrozen ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                        {t.learningFrozen ? 'Strict' : 'Learning'}
                      </button>
                      <button
                        onClick={async () => {
                          const r = await api.removeTrusted(t.ssid);
                          setTrusted(r.networks);
                        }}
                        className="p-1 text-zinc-500 hover:text-red-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'library' && (
            <div className="space-y-3">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={sigQuery}
                  onChange={(e) => setSigQuery(e.target.value)}
                  placeholder="Search 364 built-in Fieldwatch signatures…"
                  className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-zinc-900 border border-white/10 text-zinc-100"
                />
              </div>
              <div className="space-y-2">
                {filteredFleets.slice(0, 60).map((f) => (
                  <div
                    key={f.id}
                    className="p-2.5 rounded-xl bg-zinc-900/60 border border-white/10 space-y-0.5"
                  >
                    <div className="flex justify-between">
                      <span className="font-semibold text-zinc-100">{f.name}</span>
                      <span className="text-[10px] font-mono text-zinc-400">{f.kind}</span>
                    </div>
                    {f.notes && <div className="text-[11px] text-zinc-400">{f.notes}</div>}
                    {f.attentionNote && (
                      <div className="text-[11px] text-amber-300/90">▲ {f.attentionNote}</div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
