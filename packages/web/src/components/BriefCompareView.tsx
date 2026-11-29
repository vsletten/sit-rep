import React, { useEffect, useState } from 'react';
import { Download, Pin, Play, Sparkles, Square, Upload } from 'lucide-react';
import type { LiveStateSnapshot, SitDiffResult, SitSummary } from '@sit-rep/shared';
import { api, type LlmResponse } from '../api.ts';
import { humanTitle } from '../humanize.ts';

interface BriefCompareViewProps {
  snapshot: LiveStateSnapshot;
  onSelectDeviceOnMap: (key: string) => void;
  onRefreshState: () => void;
}

export const BriefCompareView: React.FC<BriefCompareViewProps> = ({
  snapshot,
  onSelectDeviceOnMap,
  onRefreshState,
}) => {
  const [sits, setSits] = useState<SitSummary[]>([]);
  const [leftId, setLeftId] = useState('live');
  const [rightId, setRightId] = useState('live');
  const [diff, setDiff] = useState<SitDiffResult | null>(null);
  const [sitrep, setSitrep] = useState<LlmResponse | null>(null);
  const [loadingBrief, setLoadingBrief] = useState(false);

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

  const handleGenerateBrief = async () => {
    setLoadingBrief(true);
    try {
      const res =
        leftId !== rightId
          ? await api.analyzeDiff(leftId, rightId)
          : await api.generateSitrep(snapshot.activeSit?.id);
      setSitrep(res);
    } finally {
      setLoadingBrief(false);
    }
  };

  const handleSaveBaseline = async () => {
    const name = window.prompt(
      'Name this saved snapshot (e.g. "Home Office Normal"):',
      'Home Baseline',
    );
    if (!name) return;
    const { sit } = await api.snapshotSit(name);
    await api.setBaseline(sit.id);
    await loadSits();
    setLeftId(sit.id);
    setRightId('live');
    onRefreshState();
  };

  const handleToggleRecordSit = async () => {
    if (snapshot.activeSit) {
      await api.stopSit();
    } else {
      const name = window.prompt('Name this recording session:', `Walk ${new Date().toLocaleTimeString()}`);
      if (!name) return;
      await api.startSit(name);
    }
    await loadSits();
    onRefreshState();
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await api.importSit(JSON.parse(await file.text()));
    await loadSits();
  };

  return (
    <div className="h-full overflow-y-auto pt-20 pb-8 px-6 max-w-5xl mx-auto space-y-6">
      {/* AI Plain-English Situation Brief */}
      <section className="rounded-2xl bg-zinc-900/75 border border-white/10 p-6 space-y-4 shadow-2xl">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-zinc-100 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-emerald-400" /> AI Situation Report
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Turns your MacBook’s raw wireless & network telemetry into a calm, plain-English
              briefing using{' '}
              <strong className="text-zinc-200">
                {snapshot.settings.llmProvider === 'ollama'
                  ? `Local Ollama (${snapshot.settings.ollamaModel || 'Auto-detect'})`
                  : `Gemini (${snapshot.settings.redactCloudPayloads ? 'privacy-redacted' : 'raw'})`}
              </strong>
              .
            </p>
          </div>
          <button
            onClick={handleGenerateBrief}
            disabled={loadingBrief}
            className="px-4 py-2 rounded-xl bg-emerald-500/20 border border-emerald-400/60 hover:bg-emerald-500/30 text-emerald-200 text-xs font-medium flex items-center gap-1.5"
          >
            <Sparkles className="w-4 h-4" />
            {loadingBrief
              ? 'Writing Briefing…'
              : leftId !== rightId
                ? 'Explain What Changed'
                : 'Generate Current SITREP'}
          </button>
        </div>

        {sitrep ? (
          <div className="p-4 rounded-xl bg-zinc-950/90 border border-emerald-500/25 text-sm text-zinc-200 whitespace-pre-wrap leading-relaxed">
            <div className="text-[11px] font-mono text-emerald-400 mb-2">
              {sitrep.provider} {sitrep.redacted ? '· MACs & exact GPS masked' : ''}
            </div>
            {sitrep.text}
          </div>
        ) : (
          <div className="p-4 rounded-xl bg-zinc-950/60 border border-white/10 text-xs text-zinc-400">
            Click <strong>Generate Current SITREP</strong> for an instant assessment of your
            environment, or save a Baseline below to compare what appeared or disappeared.
          </div>
        )}
      </section>

      {/* Baselines & Snapshots ("Sits") */}
      <section className="rounded-2xl bg-zinc-900/75 border border-white/10 p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-zinc-100">
              Saved Snapshots ("Sits") & Baseline Compare
            </h3>
            <p className="text-xs text-zinc-400 mt-0.5 max-w-xl">
              A <strong>Sit</strong> is a saved snapshot of everything your Mac heard at a place.
              Pin a normal day as your <strong>Baseline</strong> so you can later see only what’s
              new.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              onClick={handleSaveBaseline}
              className="px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-400/50 text-emerald-300 hover:bg-emerald-500/25 font-medium"
            >
              + Save & Pin Baseline
            </button>
            <button
              onClick={handleToggleRecordSit}
              className={`px-3 py-1.5 rounded-xl border flex items-center gap-1.5 ${
                snapshot.activeSit
                  ? 'bg-red-500/20 border-red-400/60 text-red-200'
                  : 'bg-zinc-950 border-white/15 text-zinc-200 hover:border-white/30'
              }`}
            >
              {snapshot.activeSit ? (
                <>
                  <Square className="w-3 h-3 fill-current" /> Stop Recording
                </>
              ) : (
                <>
                  <Play className="w-3 h-3" /> Record Live Sit
                </>
              )}
            </button>
            <label className="cursor-pointer px-3 py-1.5 rounded-xl bg-zinc-950 border border-white/15 text-zinc-300 hover:border-white/30 flex items-center gap-1.5">
              <Upload className="w-3.5 h-3.5" /> Import Fieldwatch
              <input type="file" accept=".json" onChange={handleImport} className="hidden" />
            </label>
          </div>
        </div>

        {/* Comparison Picker + Results */}
        <div className="p-4 rounded-xl bg-zinc-950/80 border border-white/10 space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-zinc-400">Compare</span>
            <select
              value={leftId}
              onChange={(e) => setLeftId(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-white/15 text-zinc-100"
            >
              <option value="live">Right Now (Live)</option>
              {sits.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} {s.isBaseline ? '★ Baseline' : ''}
                </option>
              ))}
            </select>
            <span className="text-zinc-500">against</span>
            <select
              value={rightId}
              onChange={(e) => setRightId(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-white/15 text-zinc-100"
            >
              <option value="live">Right Now (Live)</option>
              {sits.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} {s.isBaseline ? '★ Baseline' : ''}
                </option>
              ))}
            </select>
          </div>

          {diff && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-center">
                <div className="p-3 rounded-xl bg-zinc-900/70 border border-white/10">
                  <div className="text-xl font-bold text-emerald-400">{diff.overlapPct}%</div>
                  <div className="text-[11px] text-zinc-400">Same as Baseline</div>
                </div>
                <div className="p-3 rounded-xl bg-zinc-900/70 border border-white/10">
                  <div className="text-xl font-bold text-amber-400">+{diff.onlyRight.length}</div>
                  <div className="text-[11px] text-zinc-400">New Now</div>
                </div>
                <div className="p-3 rounded-xl bg-zinc-900/70 border border-white/10">
                  <div className="text-xl font-bold text-sky-400">-{diff.onlyLeft.length}</div>
                  <div className="text-[11px] text-zinc-400">Gone</div>
                </div>
                <div className="p-3 rounded-xl bg-zinc-900/70 border border-white/10">
                  <div className="text-xl font-bold text-zinc-300">{diff.randExclusivesCount}</div>
                  <div className="text-[11px] text-zinc-400">Normal BLE Rotation</div>
                </div>
              </div>

              {diff.exclusiveAttention.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-amber-300">
                    New or Changed Notable Gear ({diff.exclusiveAttention.length})
                  </div>
                  {diff.exclusiveAttention.map(({ side, sighting }) => (
                    <button
                      key={`${side}-${sighting.key}`}
                      onClick={() => onSelectDeviceOnMap(sighting.key)}
                      className="w-full text-left p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 hover:border-amber-400 flex items-center justify-between text-xs"
                    >
                      <span>
                        <strong className="text-zinc-100">{humanTitle(sighting)}</strong>{' '}
                        <span className="text-zinc-400">
                          — only in {side === 'right' ? diff.rightName : diff.leftName}
                        </span>
                      </span>
                      <span className="text-emerald-300">Inspect on Map →</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Saved Sits List */}
        {sits.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {sits.map((sit) => (
              <div
                key={sit.id}
                className="p-3 rounded-xl bg-zinc-950/70 border border-white/10 flex items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-zinc-100 truncate">
                    {sit.name} {sit.isBaseline && <span className="text-emerald-400">★ Baseline</span>}
                  </div>
                  <div className="text-[11px] text-zinc-500">
                    {sit.sightingCount} devices · {new Date(sit.startedAt).toLocaleString()}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={async () => {
                      await api.setBaseline(sit.isBaseline ? null : sit.id);
                      await loadSits();
                      onRefreshState();
                    }}
                    className="p-1.5 rounded-lg border border-white/10 text-zinc-400 hover:text-emerald-300"
                    title="Pin as Baseline"
                  >
                    <Pin className="w-3.5 h-3.5" />
                  </button>
                  <a
                    href={`/api/sits/export/${sit.id}?format=md`}
                    target="_blank"
                    rel="noreferrer"
                    className="p-1.5 rounded-lg border border-white/10 text-zinc-400 hover:text-zinc-100"
                    title="Download Markdown Debrief"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
