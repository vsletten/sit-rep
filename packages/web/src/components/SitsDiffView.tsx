import React, { useEffect, useState } from 'react';
import { Download, Pin, Sparkles, Upload } from 'lucide-react';
import type { SitDiffResult, SitSummary } from '@sit-rep/shared';
import { api, type LlmResponse } from '../api.ts';

interface SitsDiffViewProps {
  onSelectDevice: (key: string) => void;
  onRefreshState: () => void;
}

export const SitsDiffView: React.FC<SitsDiffViewProps> = ({ onSelectDevice, onRefreshState }) => {
  const [sits, setSits] = useState<SitSummary[]>([]);
  const [leftId, setLeftId] = useState<string>('live');
  const [rightId, setRightId] = useState<string>('live');
  const [diff, setDiff] = useState<SitDiffResult | null>(null);
  const [aiBrief, setAiBrief] = useState<LlmResponse | null>(null);
  const [loadingAi, setLoadingAi] = useState(false);

  const loadSits = async () => {
    const res = await api.getSits();
    setSits(res.sits);
    const baseline = res.sits.find((s) => s.isBaseline);
    if (baseline && leftId === 'live' && rightId === 'live') {
      setLeftId(baseline.id);
      setRightId('live');
    }
  };

  useEffect(() => {
    void loadSits();
  }, []);

  useEffect(() => {
    void api.diffSits(leftId, rightId).then(setDiff);
  }, [leftId, rightId, sits.length]);

  const handlePinBaseline = async (sitId: string, currentlyPinned: boolean) => {
    const res = await api.setBaseline(currentlyPinned ? null : sitId);
    setSits(res.sits);
    onRefreshState();
  };

  const handleSnapshotNow = async () => {
    const name = window.prompt('Save current window as Baseline/Sit:', 'Home Baseline');
    if (!name) return;
    const { sit } = await api.snapshotSit(name);
    await api.setBaseline(sit.id);
    await loadSits();
    setLeftId(sit.id);
    setRightId('live');
    onRefreshState();
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = JSON.parse(text);
    await api.importSit(parsed);
    await loadSits();
  };

  const runAiDiff = async () => {
    setLoadingAi(true);
    try {
      const res = await api.analyzeDiff(leftId, rightId);
      setAiBrief(res);
    } finally {
      setLoadingAi(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto p-4 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-3">
        <div>
          <h2 className="text-sm font-mono font-bold text-zinc-100 uppercase">
            Saved Sits, Baselines & Sit-to-Sit Diff
          </h2>
          <p className="text-xs text-zinc-400">
            Pin a known-clean Baseline (Home, Office, Hotel arrival) and diff against Live RF+LAN state.
          </p>
        </div>
        <div className="flex items-center gap-2 font-mono text-xs">
          <button
            onClick={handleSnapshotNow}
            className="px-3 py-1.5 rounded bg-emerald-500/15 border border-emerald-500/50 text-emerald-300 hover:bg-emerald-500/25"
          >
            + Capture & Pin Baseline
          </button>
          <label className="cursor-pointer px-3 py-1.5 rounded bg-zinc-900 border border-zinc-700 hover:border-zinc-500 text-zinc-200 flex items-center gap-1.5">
            <Upload className="w-3.5 h-3.5" />
            Import Fieldwatch JSON
            <input type="file" accept=".json" onChange={handleImportFile} className="hidden" />
          </label>
        </div>
      </div>

      {/* Saved Sits Table */}
      <div className="space-y-2">
        <div className="text-xs font-mono text-zinc-400 uppercase">Recorded Sits ({sits.length})</div>
        {sits.length === 0 ? (
          <div className="p-4 rounded bg-zinc-900/50 border border-zinc-800 text-xs font-mono text-zinc-500">
            No saved Sits yet. Click "+ Capture & Pin Baseline" above to snapshot your current environment.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {sits.map((sit) => (
              <div
                key={sit.id}
                className={`p-3 rounded border font-mono text-xs space-y-1.5 ${
                  sit.isBaseline
                    ? 'bg-emerald-950/20 border-emerald-500/50'
                    : 'bg-zinc-900/60 border-zinc-800'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-zinc-100 truncate">
                    {sit.name} {sit.isBaseline && '★ BASELINE'}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      onClick={() => handlePinBaseline(sit.id, sit.isBaseline)}
                      title="Toggle Baseline Pin"
                      className={`px-2 py-0.5 rounded border ${
                        sit.isBaseline
                          ? 'border-emerald-500 text-emerald-300'
                          : 'border-zinc-700 text-zinc-400'
                      }`}
                    >
                      <Pin className="w-3 h-3 inline mr-1" />
                      {sit.isBaseline ? 'Pinned' : 'Pin'}
                    </button>
                    <a
                      href={`/api/sits/export/${sit.id}?format=md`}
                      target="_blank"
                      rel="noreferrer"
                      className="px-2 py-0.5 rounded border border-zinc-700 text-zinc-300 hover:border-zinc-500"
                    >
                      <Download className="w-3 h-3 inline mr-1" />
                      MD
                    </a>
                    <a
                      href={`/api/sits/export/${sit.id}?format=csv`}
                      target="_blank"
                      rel="noreferrer"
                      className="px-2 py-0.5 rounded border border-zinc-700 text-zinc-300 hover:border-zinc-500"
                    >
                      CSV
                    </a>
                  </div>
                </div>
                <div className="text-zinc-400">
                  {sit.sightingCount} sightings (W:{sit.wifiCount} B:{sit.bleCount} L:{sit.lanCount} P:{sit.probeCount}) ·{' '}
                  {new Date(sit.startedAt).toLocaleString()}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Sit Diff Workbench */}
      <div className="p-4 rounded-lg bg-zinc-900/60 border border-zinc-800 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-mono text-xs">
            <span className="text-zinc-400">COMPARE:</span>
            <select
              value={leftId}
              onChange={(e) => setLeftId(e.target.value)}
              className="px-2 py-1 rounded bg-zinc-950 border border-zinc-700 text-zinc-100"
            >
              <option value="live">Live Window</option>
              {sits.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} {s.isBaseline ? '(Baseline)' : ''}
                </option>
              ))}
            </select>
            <span className="text-zinc-500">vs</span>
            <select
              value={rightId}
              onChange={(e) => setRightId(e.target.value)}
              className="px-2 py-1 rounded bg-zinc-950 border border-zinc-700 text-zinc-100"
            >
              <option value="live">Live Window</option>
              {sits.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} {s.isBaseline ? '(Baseline)' : ''}
                </option>
              ))}
            </select>
          </div>

          <button
            onClick={runAiDiff}
            disabled={loadingAi}
            className="px-3 py-1 rounded text-xs font-mono bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25 flex items-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {loadingAi ? 'Analyzing Delta…' : 'AI Diff Briefing'}
          </button>
        </div>

        {diff && (
          <div className="space-y-3 font-mono text-xs">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-center">
              <div className="p-2.5 rounded bg-zinc-950 border border-zinc-800">
                <div className="text-lg font-bold text-emerald-400">{diff.overlapPct}%</div>
                <div className="text-zinc-500">Environment Overlap</div>
              </div>
              <div className="p-2.5 rounded bg-zinc-950 border border-zinc-800">
                <div className="text-lg font-bold text-amber-400">+{diff.onlyRight.length}</div>
                <div className="text-zinc-500">Only in {diff.rightName}</div>
              </div>
              <div className="p-2.5 rounded bg-zinc-950 border border-zinc-800">
                <div className="text-lg font-bold text-sky-400">-{diff.onlyLeft.length}</div>
                <div className="text-zinc-500">Only in {diff.leftName}</div>
              </div>
              <div className="p-2.5 rounded bg-zinc-950 border border-zinc-800">
                <div className="text-lg font-bold text-zinc-300">{diff.randExclusivesCount}</div>
                <div className="text-zinc-500">RAND BLE Churn</div>
              </div>
            </div>

            {diff.exclusiveAttention.length > 0 && (
              <div className="space-y-1">
                <div className="text-amber-400 font-semibold">
                  Exclusive Extra-Attention Sightings ({diff.exclusiveAttention.length})
                </div>
                {diff.exclusiveAttention.map(({ side, sighting }) => (
                  <div
                    key={`${side}-${sighting.key}`}
                    onClick={() => onSelectDevice(sighting.key)}
                    className="cursor-pointer p-2 rounded bg-amber-950/20 border border-amber-500/30 flex justify-between hover:border-amber-400"
                  >
                    <span>
                      [{side === 'right' ? diff.rightName : diff.leftName}] {sighting.kind}{' '}
                      <strong>{sighting.title}</strong> ({sighting.address})
                    </span>
                    <span>{sighting.rssi !== null ? `${sighting.rssi} dBm` : 'LAN'}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {aiBrief && (
          <div className="p-3 rounded bg-zinc-950 border border-emerald-500/30 text-xs space-y-1.5 whitespace-pre-wrap leading-relaxed">
            <div className="font-mono text-[11px] text-emerald-400">
              ANALYST DIFF BRIEF ({aiBrief.provider})
            </div>
            <div className="text-zinc-200">{aiBrief.text}</div>
          </div>
        )}
      </div>
    </div>
  );
};
