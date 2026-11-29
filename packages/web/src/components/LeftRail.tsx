import React, { useState } from 'react';
import {
  Crosshair,
  GitCompare,
  ListFilter,
  Map as MapIcon,
  Radar,
  Shield,
  Sparkles,
  Table2,
} from 'lucide-react';
import type { FilterQuery, SensorHealth } from '@sit-rep/shared';
import { api } from '../api.ts';

export type StageViewId = 'roster' | 'spectrum' | 'map' | 'hunt' | 'sits' | 'signatures';

interface LeftRailProps {
  activeView: StageViewId;
  onSelectView: (v: StageViewId) => void;
  filter: FilterQuery;
  onChangeFilter: (f: FilterQuery) => void;
  sensors: SensorHealth[];
}

export const LeftRail: React.FC<LeftRailProps> = ({
  activeView,
  onSelectView,
  filter,
  onChangeFilter,
  sensors,
}) => {
  const [nlPrompt, setNlPrompt] = useState('');

  const handleNlSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nlPrompt.trim()) {
      onChangeFilter({});
      return;
    }
    const res = await api.parseNaturalFilter(nlPrompt);
    onChangeFilter(res.filter);
    onSelectView('roster');
  };

  const navItems: Array<{ id: StageViewId; label: string; icon: React.ReactNode }> = [
    { id: 'roster', label: 'Live Signals', icon: <Table2 className="w-4 h-4" /> },
    { id: 'spectrum', label: 'Radar & SNR', icon: <Radar className="w-4 h-4" /> },
    { id: 'map', label: 'Tactical Map', icon: <MapIcon className="w-4 h-4" /> },
    { id: 'hunt', label: 'Hunt Geiger', icon: <Crosshair className="w-4 h-4" /> },
    { id: 'sits', label: 'Sits & Baseline Diff', icon: <GitCompare className="w-4 h-4" /> },
    { id: 'signatures', label: 'RSI-1 & Trusted Wi-Fi', icon: <Shield className="w-4 h-4" /> },
  ];

  const statusDot = (status: SensorHealth['status']) => {
    switch (status) {
      case 'online':
        return 'bg-emerald-400';
      case 'permission_needed':
        return 'bg-amber-400';
      case 'standby':
        return 'bg-sky-400';
      case 'degraded':
        return 'bg-orange-400';
      default:
        return 'bg-zinc-600';
    }
  };

  return (
    <aside className="w-64 shrink-0 border-r border-zinc-800 bg-zinc-950 p-3 flex flex-col justify-between gap-4 overflow-y-auto">
      <div className="space-y-4">
        <div>
          <div className="text-[11px] font-mono uppercase tracking-wider text-zinc-500 mb-1.5">
            Workspace Views
          </div>
          <nav className="space-y-1">
            {navItems.map((item) => {
              const active = activeView === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => onSelectView(item.id)}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded text-xs font-mono transition border ${
                    active
                      ? 'bg-emerald-500/10 border-emerald-500/50 text-emerald-300'
                      : 'border-transparent text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="border-t border-zinc-800/80 pt-3 space-y-2">
          <div className="text-[11px] font-mono uppercase tracking-wider text-zinc-500 flex items-center justify-between">
            <span className="flex items-center gap-1">
              <ListFilter className="w-3.5 h-3.5" /> Filter Presets
            </span>
            {Object.keys(filter).length > 0 && (
              <button
                onClick={() => {
                  setNlPrompt('');
                  onChangeFilter({});
                }}
                className="text-emerald-400 hover:underline"
              >
                Reset
              </button>
            )}
          </div>

          <form onSubmit={handleNlSubmit} className="space-y-1">
            <div className="relative">
              <input
                type="text"
                value={nlPrompt}
                onChange={(e) => setNlPrompt(e.target.value)}
                placeholder='Ask: "strong cameras <5m"'
                className="w-full pl-2.5 pr-7 py-1.5 rounded bg-zinc-900 border border-zinc-800 focus:border-emerald-500/60 outline-none text-xs font-mono text-zinc-200 placeholder:text-zinc-600"
              />
              <button
                type="submit"
                title="Translate natural-language filter"
                className="absolute right-1.5 top-1.5 text-emerald-400 hover:text-emerald-300"
              >
                <Sparkles className="w-3.5 h-3.5" />
              </button>
            </div>
          </form>

          <div className="flex flex-wrap gap-1.5 text-[11px] font-mono">
            <button
              onClick={() => onChangeFilter({ extraAttentionOnly: !filter.extraAttentionOnly })}
              className={`px-2 py-1 rounded border ${
                filter.extraAttentionOnly
                  ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-400'
              }`}
            >
              ▲ Extra Attn
            </button>
            <button
              onClick={() =>
                onChangeFilter({
                  classes: filter.classes?.includes('FINDER') ? undefined : ['FINDER'],
                })
              }
              className={`px-2 py-1 rounded border ${
                filter.classes?.includes('FINDER')
                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-400'
              }`}
            >
              Trackers
            </button>
            <button
              onClick={() =>
                onChangeFilter({
                  classes: filter.classes?.includes('SURVEILLANCE')
                    ? undefined
                    : ['SURVEILLANCE', 'CAMERA'],
                })
              }
              className={`px-2 py-1 rounded border ${
                filter.classes?.includes('SURVEILLANCE')
                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-400'
              }`}
            >
              Cameras/ALPR
            </button>
            <button
              onClick={() =>
                onChangeFilter({
                  kinds: filter.kinds?.includes('LAN') ? undefined : ['LAN'],
                })
              }
              className={`px-2 py-1 rounded border ${
                filter.kinds?.includes('LAN')
                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-400'
              }`}
            >
              LAN Only
            </button>
            <button
              onClick={() =>
                onChangeFilter({
                  kinds: filter.kinds?.includes('PROBE') ? undefined : ['PROBE'],
                })
              }
              className={`px-2 py-1 rounded border ${
                filter.kinds?.includes('PROBE')
                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-400'
              }`}
            >
              802.11 Probes
            </button>
            <button
              onClick={() =>
                onChangeFilter({
                  minRssi: filter.minRssi === -65 ? null : -65,
                })
              }
              className={`px-2 py-1 rounded border ${
                filter.minRssi === -65
                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-400'
              }`}
            >
              ≥ -65 dBm
            </button>
            <button
              onClick={() => onChangeFilter({ ...filter, hideMine: !filter.hideMine })}
              className={`px-2 py-1 rounded border ${
                filter.hideMine
                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-400'
              }`}
            >
              Hide Mine
            </button>
          </div>
        </div>
      </div>

      <div className="border-t border-zinc-800/80 pt-3 space-y-2">
        <div className="text-[11px] font-mono uppercase tracking-wider text-zinc-500">
          Sensor Bus Health
        </div>
        <div className="space-y-1.5">
          {sensors.map((s) => (
            <div
              key={s.id}
              title={s.detail}
              className="p-1.5 rounded bg-zinc-900/60 border border-zinc-800/80 text-[11px] font-mono"
            >
              <div className="flex items-center justify-between">
                <span className="text-zinc-300 flex items-center gap-1.5">
                  <span className={`w-2 h-2 rounded-full ${statusDot(s.status)}`} />
                  {s.label}
                </span>
                <span className="text-zinc-500 uppercase">{s.status.replace('_', ' ')}</span>
              </div>
              <div className="text-zinc-500 truncate mt-0.5">{s.detail}</div>
            </div>
          ))}
        </div>
      </div>
    </aside>
  );
};
