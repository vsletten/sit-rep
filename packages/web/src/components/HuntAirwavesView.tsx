import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  Crosshair,
  RefreshCw,
  Search,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  Volume2,
  VolumeX,
  Wifi,
} from 'lucide-react';
import type { ChannelBucket, Sighting } from '@sit-rep/shared';
import { GeigerAudio } from '../audioGeiger.ts';
import { getCloseness, humanSubtitle, humanTitle } from '../humanize.ts';

interface HuntAirwavesViewProps {
  sightings: Sighting[];
  channels: ChannelBucket[];
  quarantinedFloodCount: number;
  selectedKey: string | null;
  onSelect: (key: string) => void;
}

interface FrozenOption {
  key: string;
  title: string;
  subtitle: string;
  kind: Sighting['kind'];
  closenessLabel: string;
  rssi: number;
  extraAttention: boolean;
  mine: boolean;
}

function buildStableOptions(list: Sighting[]): FrozenOption[] {
  return list
    .filter((s) => s.rssi !== null && !s.gone)
    .map((s) => ({
      key: s.key,
      title: humanTitle(s),
      subtitle: humanSubtitle(s),
      kind: s.kind,
      closenessLabel: getCloseness(s).label,
      rssi: s.rssi!,
      extraAttention: s.extraAttention && !s.mine,
      mine: s.mine,
    }))
    .sort((a, b) => {
      if (a.extraAttention !== b.extraAttention) return a.extraAttention ? -1 : 1;
      if (a.mine !== b.mine) return a.mine ? 1 : -1;
      const cmp = a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
      return cmp !== 0 ? cmp : a.key.localeCompare(b.key);
    });
}

export const HuntAirwavesView: React.FC<HuntAirwavesViewProps> = ({
  sightings,
  channels,
  quarantinedFloodCount,
  selectedKey,
  onSelect,
}) => {
  const [audioOn, setAudioOn] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');
  const [frozenOptions, setFrozenOptions] = useState<FrozenOption[]>([]);
  const [fallbackKey, setFallbackKey] = useState<string | null>(null);
  const pickerRef = useRef<HTMLDivElement | null>(null);
  const geigerRef = useRef<GeigerAudio | null>(null);

  const rfSightings = useMemo(
    () => sightings.filter((s) => s.rssi !== null && !s.gone),
    [sightings],
  );

  // Lock a stable default target once so it never jumps randomly on RSSI updates
  useEffect(() => {
    if (selectedKey || fallbackKey) return;
    const first =
      rfSightings.find((s) => s.extraAttention && !s.mine) ?? rfSightings[0] ?? null;
    if (first) setFallbackKey(first.key);
  }, [selectedKey, fallbackKey, rfSightings]);

  const activeKey = selectedKey ?? fallbackKey;
  // Keep locked onto chosen target even if it momentarily goes quiet
  const target =
    sightings.find((s) => s.key === activeKey && s.rssi !== null) ??
    rfSightings[0] ??
    null;

  const openPicker = () => {
    setFrozenOptions(buildStableOptions(sightings));
    setPickerQuery('');
    setPickerOpen(true);
  };

  useEffect(() => {
    if (!pickerOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setPickerOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPickerOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [pickerOpen]);

  const visibleOptions = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    if (!q) return frozenOptions;
    return frozenOptions.filter(
      (o) =>
        o.title.toLowerCase().includes(q) ||
        o.subtitle.toLowerCase().includes(q) ||
        o.kind.toLowerCase().includes(q),
    );
  }, [frozenOptions, pickerQuery]);

  useEffect(() => {
    geigerRef.current = new GeigerAudio();
    return () => geigerRef.current?.stop();
  }, []);

  useEffect(() => {
    if (!audioOn || !target || target.rssi === null) {
      geigerRef.current?.stop();
      return;
    }
    geigerRef.current?.start(target.rssi);
    geigerRef.current?.updateRssi(target.rssi);
  }, [audioOn, target?.key, target?.rssi]);

  const samples = target?.rssiHistory.slice(-36) ?? [];
  const prevRssi = samples.length >= 2 ? samples[samples.length - 2].rssi : target?.rssi ?? -80;
  const curRssi = target?.rssi ?? -80;
  const delta = curRssi - prevRssi;

  return (
    <div className="h-full overflow-y-auto pt-20 pb-8 px-6 max-w-6xl mx-auto space-y-6">
      {/* Section 1: Honest Warmer/Colder Signal Hunt */}
      <section className="rounded-2xl bg-zinc-900/70 border border-white/10 p-6 space-y-5 shadow-2xl">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs font-medium text-emerald-400 flex items-center gap-1.5">
              <Crosshair className="w-4 h-4" /> Signal Closeness Hunt (Warmer / Colder)
            </div>
            <h2 className="text-xl font-bold text-zinc-100">
              {target ? humanTitle(target) : 'No Active Wireless Signal Selected'}
            </h2>
            <p className="text-xs text-zinc-400 max-w-xl leading-relaxed">
              Your MacBook listens in all directions at once, so there is no fake compass bearing.
              Instead, walk slowly around a room or hallway and watch whether the signal gets{' '}
              <strong className="text-zinc-200">louder (warmer)</strong> or{' '}
              <strong className="text-zinc-200">quieter (colder)</strong>.
            </p>
          </div>

          <div className="flex items-center gap-2">
            {/* Frozen-on-open searchable Target Picker */}
            <div className="relative" ref={pickerRef}>
              <button
                type="button"
                onClick={() => (pickerOpen ? setPickerOpen(false) : openPicker())}
                className="px-3.5 py-2 rounded-xl bg-zinc-950 border border-white/15 hover:border-emerald-400/50 text-xs text-zinc-100 flex items-center gap-2 max-w-xs transition"
              >
                <span className="truncate">
                  {target ? humanTitle(target) : 'Choose Target Device…'}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              </button>

              {pickerOpen && (
                <div className="absolute right-0 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-2xl bg-zinc-950 border border-white/15 shadow-2xl z-40 overflow-hidden">
                  <div className="p-2.5 border-b border-white/10 space-y-2">
                    <div className="flex items-center justify-between text-[11px] text-zinc-400 px-0.5">
                      <span>List paused while choosing ({frozenOptions.length})</span>
                      <button
                        type="button"
                        onClick={() => setFrozenOptions(buildStableOptions(sightings))}
                        className="text-emerald-400 hover:text-emerald-300 flex items-center gap-1"
                      >
                        <RefreshCw className="w-3 h-3" /> Refresh
                      </button>
                    </div>
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-2" />
                      <input
                        type="text"
                        autoFocus
                        value={pickerQuery}
                        onChange={(e) => setPickerQuery(e.target.value)}
                        placeholder="Filter devices by name or type…"
                        className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-zinc-900 border border-white/10 focus:border-emerald-400/60 outline-none text-xs text-zinc-100 placeholder:text-zinc-500"
                      />
                    </div>
                  </div>

                  <div className="max-h-72 overflow-y-auto p-1.5 space-y-1">
                    {visibleOptions.length === 0 ? (
                      <div className="p-4 text-center text-xs text-zinc-500">
                        No matching wireless devices.
                      </div>
                    ) : (
                      visibleOptions.map((opt) => {
                        const isSelected = opt.key === target?.key;
                        return (
                          <button
                            key={opt.key}
                            type="button"
                            onClick={() => {
                              setFallbackKey(opt.key);
                              onSelect(opt.key);
                              setPickerOpen(false);
                            }}
                            className={`w-full text-left px-2.5 py-2 rounded-xl border transition text-xs ${
                              isSelected
                                ? 'bg-emerald-500/15 border-emerald-400/50 text-zinc-100'
                                : 'bg-transparent border-transparent hover:bg-white/[0.05] text-zinc-200'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium truncate">
                                {opt.extraAttention && (
                                  <span className="text-amber-400 mr-1">▲</span>
                                )}
                                {opt.title}
                              </span>
                              <span className="text-[11px] font-mono text-zinc-400 shrink-0">
                                {opt.closenessLabel} ({opt.rssi})
                              </span>
                            </div>
                            <div className="text-[11px] text-zinc-500 truncate mt-0.5">
                              {opt.kind} · {opt.subtitle}
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              disabled={!target}
              onClick={() => setAudioOn((v) => !v)}
              className={`px-3.5 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 border transition ${
                audioOn
                  ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                  : 'bg-zinc-950 border-white/15 text-zinc-300 hover:border-white/30'
              }`}
            >
              {audioOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              {audioOn ? 'Geiger Sound ON' : 'Geiger Clicks'}
            </button>
          </div>
        </div>

        {target && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            <div className="lg:col-span-4 rounded-xl bg-zinc-950/90 border border-white/10 p-5 flex flex-col justify-between">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>Current Closeness</span>
                {delta > 1 ? (
                  <span className="text-emerald-400 flex items-center gap-1 font-medium">
                    <TrendingUp className="w-3.5 h-3.5" /> Getting Warmer
                  </span>
                ) : delta < -1 ? (
                  <span className="text-sky-400 flex items-center gap-1 font-medium">
                    <TrendingDown className="w-3.5 h-3.5" /> Getting Colder
                  </span>
                ) : (
                  <span className="text-zinc-500">Steady</span>
                )}
              </div>

              <div className="py-4 text-center">
                <div className="text-3xl font-bold text-emerald-400">
                  {getCloseness(target).label}
                </div>
                <div className="text-sm font-mono text-zinc-400 mt-1">
                  {target.rssi} dBm · Peak {target.maxRssi} dBm
                </div>
              </div>

              <div className="text-[11px] text-zinc-500 border-t border-white/10 pt-2.5 flex justify-between">
                <span>{humanSubtitle(target)}</span>
                <span>{target.hitCount} hears</span>
              </div>
            </div>

            <div className="lg:col-span-8 rounded-xl bg-zinc-950/90 border border-white/10 p-5 flex flex-col justify-between">
              <div className="flex justify-between text-xs text-zinc-400 mb-2">
                <span>Live Signal Loudness History (Taller = Closer / Louder)</span>
                <span className="font-mono text-zinc-500">Last {samples.length} updates</span>
              </div>
              <div className="h-36 flex items-end gap-1.5 pt-3 border-b border-white/10">
                {samples.map((pt, i) => {
                  const pct = Math.max(10, Math.min(100, Math.round(((pt.rssi + 96) / 58) * 100)));
                  const hot = pt.rssi >= -56;
                  return (
                    <div
                      key={`${pt.at}-${i}`}
                      title={`${pt.rssi} dBm`}
                      className={`flex-1 rounded-t transition-all ${
                        hot ? 'bg-amber-400' : 'bg-emerald-400/80'
                      }`}
                      style={{ height: `${pct}%` }}
                    />
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Section 2: Local Wi-Fi Airwaves & Flood Shield */}
      <section className="rounded-2xl bg-zinc-900/70 border border-white/10 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-zinc-100 flex items-center gap-2">
              <Wifi className="w-4 h-4 text-sky-400" /> Local Wi-Fi Airwaves & Interference Health
            </h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              Measures how crowded each Wi-Fi channel around your MacBook is using real CoreWLAN
              signal-to-noise (SNR) readings.
            </p>
          </div>
          <div className="px-3 py-1.5 rounded-full bg-zinc-950 border border-white/10 text-xs flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <span className="text-zinc-300">
              Flood Shield:{' '}
              <strong className={quarantinedFloodCount > 0 ? 'text-amber-300' : 'text-emerald-400'}>
                {quarantinedFloodCount > 0
                  ? `${quarantinedFloodCount} spam devices isolated`
                  : 'All Clear'}
              </strong>
            </span>
          </div>
        </div>

        {channels.length === 0 ? (
          <div className="text-xs text-zinc-500 py-6 text-center">
            No Wi-Fi channel measurements received yet.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {channels.map((c) => {
              const crowded = c.apCount >= 4;
              const statusLabel = crowded ? 'Crowded' : c.apCount >= 2 ? 'Moderate' : 'Clear';
              const utilPct = Math.min(100, c.apCount * 20 + Math.max(0, c.loudestRssi + 90));
              return (
                <div
                  key={`${c.band}:${c.channel}`}
                  className="p-3.5 rounded-xl bg-zinc-950/80 border border-white/10 space-y-2"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-zinc-200">
                      {c.band} · Channel {c.channel}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] ${
                        crowded
                          ? 'bg-amber-500/15 text-amber-300'
                          : 'bg-emerald-500/15 text-emerald-300'
                      }`}
                    >
                      {statusLabel} ({c.apCount} {c.apCount === 1 ? 'router' : 'routers'})
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-zinc-900 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${crowded ? 'bg-amber-400' : 'bg-sky-400'}`}
                      style={{ width: `${utilPct}%` }}
                    />
                  </div>
                  <div className="text-[11px] text-zinc-500 flex justify-between font-mono">
                    <span>Noise floor: {c.avgNoise ?? 'N/A'} dBm</span>
                    <span>Best clarity (SNR): {c.bestSnr !== null ? `${c.bestSnr} dB` : 'N/A'}</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
