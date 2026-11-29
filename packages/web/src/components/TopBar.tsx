import React, { useState } from 'react';
import {
  Activity,
  Cpu,
  Play,
  Radio,
  ShieldCheck,
  Square,
  Zap,
  Camera,
} from 'lucide-react';
import type { AppSettings, LiveStateSnapshot } from '@sit-rep/shared';
import { api } from '../api.ts';

interface TopBarProps {
  snapshot: LiveStateSnapshot;
  onRefresh: () => void;
  onOpenSitrepModal: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({ snapshot, onRefresh, onOpenSitrepModal }) => {
  const [sweeping, setSweeping] = useState(false);
  const [showLlmMenu, setShowLlmMenu] = useState(false);

  const wifiCount = snapshot.sightings.filter((s) => s.kind === 'WIFI' && !s.gone).length;
  const bleCount = snapshot.sightings.filter((s) => s.kind === 'BLE' && !s.gone).length;
  const lanCount = snapshot.sightings.filter((s) => s.kind === 'LAN').length;
  const probeCount = snapshot.sightings.filter((s) => s.kind === 'PROBE' && !s.gone).length;
  const droneCount = snapshot.sightings.filter((s) => s.drone !== undefined && !s.gone).length;

  const handleSweep = async () => {
    setSweeping(true);
    try {
      await api.triggerSweep('en0', 12);
      onRefresh();
    } finally {
      setTimeout(() => setSweeping(false), 1600);
    }
  };

  const toggleSimulation = async () => {
    await api.updateSettings({ simulationMode: !snapshot.settings.simulationMode });
    onRefresh();
  };

  const patchSettings = async (patch: Partial<AppSettings>) => {
    await api.updateSettings(patch);
    onRefresh();
  };

  const handleQuickSit = async () => {
    if (snapshot.activeSit) {
      await api.stopSit();
    } else {
      const name = window.prompt('Name this Sit recording:', `Sit ${new Date().toLocaleTimeString()}`);
      if (!name) return;
      await api.startSit(name);
    }
    onRefresh();
  };

  const handleSnapshot = async () => {
    const name = window.prompt(
      'Save current 15-min window as Sit:',
      `Snapshot ${new Date().toLocaleTimeString()}`,
    );
    if (!name) return;
    await api.snapshotSit(name);
    onRefresh();
  };

  return (
    <header className="border-b border-zinc-800 bg-zinc-950/95 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 relative z-30">
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2">
          <Radio className="w-5 h-5 text-emerald-400" />
          <span className="font-mono font-bold tracking-widest text-sm text-zinc-100">
            SIT-REP
          </span>
          <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
            macOS RF+LAN
          </span>
        </div>

        <div className="hidden md:flex items-center gap-3 text-xs font-mono text-zinc-400 border-l border-zinc-800 pl-3">
          <span>
            Wi-Fi <strong className="text-zinc-100">{wifiCount}</strong>
          </span>
          <span>
            BLE <strong className="text-zinc-100">{bleCount}</strong>
          </span>
          <span>
            LAN <strong className="text-zinc-100">{lanCount}</strong>
          </span>
          <span>
            Probes <strong className="text-zinc-100">{probeCount}</strong>
          </span>
          {droneCount > 0 && (
            <span className="text-amber-400">
              UAS <strong>{droneCount}</strong>
            </span>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        <button
          onClick={handleQuickSit}
          className={`px-2.5 py-1 rounded text-xs font-mono flex items-center gap-1.5 border transition ${
            snapshot.activeSit
              ? 'bg-red-500/15 border-red-500/50 text-red-300 hover:bg-red-500/25'
              : 'bg-zinc-900 border-zinc-700 text-zinc-200 hover:border-emerald-500/60'
          }`}
        >
          {snapshot.activeSit ? (
            <>
              <Square className="w-3 h-3 fill-current" />
              Stop Sit: {snapshot.activeSit.name}
            </>
          ) : (
            <>
              <Play className="w-3 h-3" />
              Record Sit
            </>
          )}
        </button>

        <button
          onClick={handleSnapshot}
          title="Save current 15-minute window as a Sit"
          className="px-2.5 py-1 rounded text-xs font-mono bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-zinc-300 flex items-center gap-1.5"
        >
          <Camera className="w-3.5 h-3.5 text-zinc-400" />
          Snapshot
        </button>

        <button
          onClick={handleSweep}
          disabled={sweeping}
          className="px-2.5 py-1 rounded text-xs font-mono bg-zinc-900 border border-amber-500/40 text-amber-300 hover:bg-amber-500/10 flex items-center gap-1.5 disabled:opacity-60"
        >
          <Zap className="w-3.5 h-3.5" />
          {sweeping ? 'Sweeping 802.11…' : 'Deep 802.11 Sweep'}
        </button>

        <button
          onClick={onOpenSitrepModal}
          className="px-2.5 py-1 rounded text-xs font-mono bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25 flex items-center gap-1.5"
        >
          <Activity className="w-3.5 h-3.5" />
          AI SITREP
        </button>

        <button
          onClick={toggleSimulation}
          className={`px-2 py-1 rounded text-xs font-mono border ${
            snapshot.settings.simulationMode
              ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
              : 'bg-zinc-900 border-zinc-800 text-zinc-400'
          }`}
        >
          {snapshot.settings.simulationMode ? 'Feed: Sim + Host' : 'Feed: Native Only'}
        </button>

        <div className="relative">
          <button
            onClick={() => setShowLlmMenu((v) => !v)}
            className="px-2.5 py-1 rounded text-xs font-mono bg-zinc-900 border border-zinc-700 text-zinc-200 hover:border-zinc-500 flex items-center gap-1.5"
          >
            <Cpu className="w-3.5 h-3.5 text-emerald-400" />
            {snapshot.settings.llmProvider === 'ollama'
              ? `Ollama (${snapshot.settings.ollamaModel})`
              : `Gemini (${snapshot.settings.redactCloudPayloads ? 'Redacted' : 'Raw'})`}
          </button>

          {showLlmMenu && (
            <div className="absolute right-0 mt-1.5 w-72 rounded-lg bg-zinc-900 border border-zinc-700 shadow-2xl p-3 space-y-2.5 text-xs z-50">
              <div className="font-mono font-semibold text-zinc-200 flex items-center justify-between">
                <span>LLM ANALYST CONFIG</span>
                <button
                  onClick={() => setShowLlmMenu(false)}
                  className="text-zinc-400 hover:text-zinc-100"
                >
                  ✕
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5 font-mono">
                <button
                  onClick={() => patchSettings({ llmProvider: 'ollama' })}
                  className={`py-1.5 rounded border ${
                    snapshot.settings.llmProvider === 'ollama'
                      ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                      : 'border-zinc-700 text-zinc-400'
                  }`}
                >
                  Ollama (Local)
                </button>
                <button
                  onClick={() => patchSettings({ llmProvider: 'gemini' })}
                  className={`py-1.5 rounded border ${
                    snapshot.settings.llmProvider === 'gemini'
                      ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                      : 'border-zinc-700 text-zinc-400'
                  }`}
                >
                  Gemini API
                </button>
              </div>

              {snapshot.settings.llmProvider === 'ollama' ? (
                <div className="space-y-1.5">
                  <label className="block text-zinc-400 font-mono">Ollama Model</label>
                  <input
                    type="text"
                    value={snapshot.settings.ollamaModel}
                    onChange={(e) => patchSettings({ ollamaModel: e.target.value })}
                    className="w-full px-2 py-1 rounded bg-zinc-950 border border-zinc-800 font-mono text-zinc-100"
                  />
                  <div className="text-[11px] text-zinc-500">
                    100% on-device Apple Silicon inference ({snapshot.settings.ollamaBaseUrl})
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <div>
                    <label className="block text-zinc-400 font-mono mb-1">Gemini Model</label>
                    <select
                      value={snapshot.settings.geminiModel}
                      onChange={(e) => patchSettings({ geminiModel: e.target.value })}
                      className="w-full px-2 py-1 rounded bg-zinc-950 border border-zinc-800 font-mono text-zinc-100"
                    >
                      <option value="gemini-4-hydrogen">gemini-4-hydrogen (Balanced)</option>
                      <option value="gemini-4-neon">gemini-4-neon (Fast Frontier)</option>
                      <option value="gemini-4-carbon">gemini-4-carbon (Deep Reasoning)</option>
                      <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite</option>
                    </select>
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer text-zinc-300">
                    <input
                      type="checkbox"
                      checked={snapshot.settings.redactCloudPayloads}
                      onChange={(e) => patchSettings({ redactCloudPayloads: e.target.checked })}
                      className="accent-emerald-500"
                    />
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                    Mask MAC tails, UAS IDs & exact GPS
                  </label>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
