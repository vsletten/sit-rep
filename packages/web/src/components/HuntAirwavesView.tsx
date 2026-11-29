import React, { useEffect, useRef, useState } from 'react';
import {
  Crosshair,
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

export const HuntAirwavesView: React.FC<HuntAirwavesViewProps> = ({
  sightings,
  channels,
  quarantinedFloodCount,
  selectedKey,
  onSelect,
}) => {
  const [audioOn, setAudioOn] = useState(false);
  const geigerRef = useRef<GeigerAudio | null>(null);

  const rfSightings = sightings.filter((s) => s.rssi !== null && !s.gone);
  const target =
    rfSightings.find((s) => s.key === selectedKey) ??
    rfSightings.find((s) => s.extraAttention && !s.mine) ??
    rfSightings[0] ??
    null;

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
            <select
              value={target?.key ?? ''}
              onChange={(e) => onSelect(e.target.value)}
              className="px-3 py-2 rounded-xl bg-zinc-950 border border-white/15 text-xs text-zinc-100 max-w-xs"
            >
              {rfSightings.map((s) => (
                <option key={s.key} value={s.key}>
                  {humanTitle(s)} ({getCloseness(s).label} · {s.rssi} dBm)
                </option>
              ))}
            </select>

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
