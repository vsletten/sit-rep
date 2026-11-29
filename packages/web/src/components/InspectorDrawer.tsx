import React, { useEffect, useState } from 'react';
import { Bookmark, Crosshair, ShieldCheck, Sparkles } from 'lucide-react';
import type { Sighting } from '@sit-rep/shared';
import { api, type LlmResponse } from '../api.ts';

interface InspectorDrawerProps {
  sighting: Sighting | null;
  analystOutput: LlmResponse | null;
  analystLoading: boolean;
  onAskDeviceAnalyst: (key: string) => void;
  onJumpToHunt: () => void;
  onRefresh: () => void;
}

export const InspectorDrawer: React.FC<InspectorDrawerProps> = ({
  sighting,
  analystOutput,
  analystLoading,
  onAskDeviceAnalyst,
  onJumpToHunt,
  onRefresh,
}) => {
  const [noteDraft, setNoteDraft] = useState('');
  const [nameDraft, setNameDraft] = useState('');

  useEffect(() => {
    setNoteDraft(sighting?.observerNote ?? '');
    setNameDraft(sighting?.customName ?? '');
  }, [sighting?.key]);

  const handleToggleMine = async () => {
    if (!sighting) return;
    await api.annotateDevice({ key: sighting.key, mine: !sighting.mine });
    onRefresh();
  };

  const handleToggleBookmark = async () => {
    if (!sighting) return;
    await api.annotateDevice({ key: sighting.key, bookmarked: !sighting.bookmarked });
    onRefresh();
  };

  const handleSaveNotes = async () => {
    if (!sighting) return;
    await api.annotateDevice({
      key: sighting.key,
      customName: nameDraft,
      observerNote: noteDraft,
    });
    onRefresh();
  };

  return (
    <aside className="w-96 shrink-0 border-l border-zinc-800 bg-zinc-950 flex flex-col overflow-y-auto">
      {sighting ? (
        <div className="p-3.5 space-y-4 text-xs">
          <div className="space-y-1 border-b border-zinc-800 pb-3">
            <div className="flex items-center justify-between gap-2 font-mono">
              <span className="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-700 text-emerald-400">
                {sighting.kind}
              </span>
              <span className="text-zinc-500">
                {sighting.randomized ? 'Ephemeral / Randomized ID' : 'Hardware OUI'}
              </span>
            </div>
            <h3 className="text-base font-mono font-bold text-zinc-100 break-words">
              {sighting.title}
            </h3>
            <div className="font-mono text-zinc-400 select-all">{sighting.address}</div>
            {sighting.vendor && (
              <div className="font-mono text-emerald-400/90">{sighting.vendor}</div>
            )}
          </div>

          {/* Action Buttons */}
          <div className="grid grid-cols-3 gap-1.5 font-mono">
            <button
              onClick={onJumpToHunt}
              className="py-1.5 px-2 rounded bg-zinc-900 border border-zinc-700 hover:border-emerald-500 text-zinc-200 flex items-center justify-center gap-1"
            >
              <Crosshair className="w-3.5 h-3.5 text-emerald-400" />
              Hunt
            </button>
            <button
              onClick={handleToggleMine}
              className={`py-1.5 px-2 rounded border flex items-center justify-center gap-1 ${
                sighting.mine
                  ? 'bg-emerald-500/20 border-emerald-500 text-emerald-300'
                  : 'bg-zinc-900 border-zinc-700 text-zinc-300'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              {sighting.mine ? 'Mine ✓' : 'Mark Mine'}
            </button>
            <button
              onClick={handleToggleBookmark}
              className={`py-1.5 px-2 rounded border flex items-center justify-center gap-1 ${
                sighting.bookmarked
                  ? 'bg-amber-500/20 border-amber-500 text-amber-300'
                  : 'bg-zinc-900 border-zinc-700 text-zinc-300'
              }`}
            >
              <Bookmark className="w-3.5 h-3.5" />
              Watch
            </button>
          </div>

          {/* Attention Callouts */}
          {sighting.attentionNotes.length > 0 && (
            <div className="p-2.5 rounded bg-amber-950/30 border border-amber-500/40 space-y-1">
              <div className="font-mono font-bold text-amber-300">▲ EXTRA ATTENTION</div>
              {sighting.attentionNotes.map((n, idx) => (
                <div key={idx} className="text-amber-100/90 leading-snug">
                  <strong>{n.fleetName}:</strong> {n.note}
                </div>
              ))}
            </div>
          )}

          {/* Technical Facts */}
          <div className="p-2.5 rounded bg-zinc-900/70 border border-zinc-800 font-mono space-y-1.5">
            <div className="text-[11px] uppercase text-zinc-500">Observed Telemetry</div>
            {sighting.rssi !== null && (
              <div className="flex justify-between">
                <span className="text-zinc-400">Loudness (RSSI)</span>
                <span className="text-zinc-100">
                  {sighting.rssi} dBm ({sighting.minRssi}..{sighting.maxRssi})
                </span>
              </div>
            )}
            {sighting.snr !== null && sighting.snr !== undefined && (
              <div className="flex justify-between">
                <span className="text-zinc-400">SNR / Noise Floor</span>
                <span className="text-emerald-400">
                  {sighting.snr} dB ({sighting.noise} dBm)
                </span>
              </div>
            )}
            {sighting.channel && (
              <div className="flex justify-between">
                <span className="text-zinc-400">Channel / Band</span>
                <span className="text-zinc-200">
                  Ch {sighting.channel} ({sighting.band ?? ''})
                </span>
              </div>
            )}
            {sighting.security && (
              <div className="flex justify-between">
                <span className="text-zinc-400">Security</span>
                <span className="text-zinc-200">{sighting.security}</span>
              </div>
            )}
            {sighting.fleetNames.length > 0 && (
              <div className="flex justify-between gap-2">
                <span className="text-zinc-400">RSI-1 Signatures</span>
                <span className="text-right text-emerald-300">
                  {sighting.fleetNames.join(', ')}
                </span>
              </div>
            )}
            {sighting.decodedFields.map((f, i) => (
              <div key={i} className="flex justify-between gap-2">
                <span className="text-zinc-400">{f.label}</span>
                <span
                  className={`text-right break-all ${
                    f.emphasis ? 'text-amber-300 font-semibold' : 'text-zinc-200'
                  }`}
                >
                  {f.value}
                </span>
              </div>
            ))}
            {sighting.drone && (
              <div className="pt-1 border-t border-zinc-800 space-y-1 text-amber-300">
                <div>UAS ID: {sighting.drone.uasId} ({sighting.drone.source})</div>
                <div>
                  Pos: {sighting.drone.lat.toFixed(5)}, {sighting.drone.lon.toFixed(5)} · Alt{' '}
                  {sighting.drone.altM?.toFixed(0) ?? '?'}m
                </div>
              </div>
            )}
            {sighting.associatedClients && sighting.associatedClients.length > 0 && (
              <div className="pt-1 border-t border-zinc-800">
                <div className="text-zinc-400">Associated 802.11 Stations:</div>
                <div className="text-purple-300">{sighting.associatedClients.join(', ')}</div>
              </div>
            )}
          </div>

          {/* Operator Label & Notes */}
          <div className="space-y-1.5 font-mono">
            <input
              type="text"
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              onBlur={handleSaveNotes}
              placeholder="Custom alias…"
              className="w-full px-2.5 py-1 rounded bg-zinc-900 border border-zinc-800 text-zinc-100"
            />
            <textarea
              rows={2}
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              onBlur={handleSaveNotes}
              placeholder="Observer field notes (included in Sit exports & AI prompts)…"
              className="w-full px-2.5 py-1 rounded bg-zinc-900 border border-zinc-800 text-zinc-100"
            />
          </div>

          <button
            onClick={() => onAskDeviceAnalyst(sighting.key)}
            disabled={analystLoading}
            className="w-full py-2 rounded font-mono bg-emerald-500/15 border border-emerald-500/50 hover:bg-emerald-500/25 text-emerald-300 flex items-center justify-center gap-2"
          >
            <Sparkles className="w-4 h-4" />
            {analystLoading ? 'Querying Analyst…' : 'Identify & Stress-Test Radio'}
          </button>
        </div>
      ) : (
        <div className="p-4 text-xs font-mono text-zinc-500 border-b border-zinc-800">
          Click any Wi-Fi, BLE, LAN, or Probe row to inspect decoded frames and run AI identification.
        </div>
      )}

      {/* AI Analyst Output Panel */}
      <div className="p-3.5 flex-1 space-y-2">
        <div className="text-[11px] font-mono uppercase tracking-wider text-emerald-400 flex items-center justify-between">
          <span>AI Analyst Readout</span>
          {analystOutput && (
            <span className="text-zinc-500 text-[10px]">{analystOutput.provider}</span>
          )}
        </div>
        {analystLoading ? (
          <div className="p-4 rounded bg-zinc-900/60 border border-zinc-800 font-mono text-xs text-zinc-400 animate-pulse">
            Synthesizing passive RF & LAN observations…
          </div>
        ) : analystOutput ? (
          <div className="p-3 rounded bg-zinc-900/70 border border-zinc-800 text-xs text-zinc-200 whitespace-pre-wrap leading-relaxed">
            {analystOutput.text}
          </div>
        ) : (
          <div className="p-3 rounded bg-zinc-900/40 border border-zinc-800/70 text-xs font-mono text-zinc-500">
            Click "AI SITREP" in the top bar for a full environment brief, or "Identify & Stress-Test Radio" above.
          </div>
        )}
      </div>
    </aside>
  );
};
