import React, { useMemo, useState } from 'react';
import { Bookmark, Layers, Search, ShieldCheck } from 'lucide-react';
import { matchesFilter, type FilterQuery, type Sighting } from '@sit-rep/shared';

interface SignalRosterProps {
  sightings: Sighting[];
  now: number;
  filter: FilterQuery;
  onChangeFilter: (f: FilterQuery) => void;
  selectedKey: string | null;
  onSelect: (key: string) => void;
}

function rssiBarPct(rssi: number | null): number {
  if (rssi === null) return 100;
  return Math.max(6, Math.min(100, Math.round(((rssi + 98) / 60) * 100)));
}

export const SignalRoster: React.FC<SignalRosterProps> = ({
  sightings,
  now,
  filter,
  onChangeFilter,
  selectedKey,
  onSelect,
}) => {
  const [groupByClass, setGroupByClass] = useState(false);

  const filtered = useMemo(
    () => sightings.filter((s) => matchesFilter(s, filter, now)),
    [sightings, filter, now],
  );

  const grouped = useMemo(() => {
    if (!groupByClass) return null;
    const map = new Map<string, Sighting[]>();
    for (const s of filtered) {
      const cls = s.classes[0] ?? 'UNCLASSIFIED';
      const arr = map.get(cls) ?? [];
      arr.push(s);
      map.set(cls, arr);
    }
    return Array.from(map.entries()).sort((a, b) => b[1].length - a[1].length);
  }, [filtered, groupByClass]);

  const renderRow = (s: Sighting) => {
    const selected = s.key === selectedKey;
    const kindBadge =
      s.kind === 'WIFI'
        ? 'text-sky-300 border-sky-500/40 bg-sky-500/10'
        : s.kind === 'BLE'
          ? 'text-indigo-300 border-indigo-500/40 bg-indigo-500/10'
          : s.kind === 'LAN'
            ? 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10'
            : 'text-purple-300 border-purple-500/40 bg-purple-500/10';

    return (
      <div
        key={s.key}
        onClick={() => onSelect(s.key)}
        className={`cursor-pointer px-3 py-2.5 border-b border-zinc-800/80 transition flex items-center justify-between gap-3 ${
          selected
            ? 'bg-emerald-500/10 border-l-2 border-l-emerald-400'
            : 'hover:bg-zinc-900/70'
        }`}
      >
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className={`px-1.5 py-0.5 rounded border text-[10px] font-mono ${kindBadge}`}>
              {s.kind}
            </span>
            <span className="font-mono font-semibold text-sm text-zinc-100 truncate">
              {s.title}
            </span>
            {s.extraAttention && !s.mine && (
              <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-300 text-[10px] font-mono">
                EXTRA ATTENTION
              </span>
            )}
            {s.mine && (
              <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-[10px] font-mono flex items-center gap-1">
                <ShieldCheck className="w-3 h-3" /> MINE
              </span>
            )}
            {s.bookmarked && <Bookmark className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />}
            {s.classes.map((cls) => (
              <span
                key={cls}
                className="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 text-[10px] font-mono"
              >
                {cls}
              </span>
            ))}
          </div>

          <div className="text-xs font-mono text-zinc-400 flex items-center gap-2 flex-wrap truncate">
            <span>{s.address}</span>
            <span>·</span>
            <span className="truncate">{s.subtitle}</span>
            {s.protocols.length > 0 && (
              <>
                <span>·</span>
                <span className="text-zinc-500">{s.protocols.slice(0, 3).join(', ')}</span>
              </>
            )}
          </div>
        </div>

        <div className="w-28 shrink-0 text-right font-mono space-y-1">
          <div className="text-xs font-semibold text-zinc-200">
            {s.rssi !== null ? `${s.rssi} dBm` : 'SUBNET'}
          </div>
          <div className="h-1.5 w-full rounded bg-zinc-800 overflow-hidden">
            <div
              className={`h-full ${
                s.extraAttention && !s.mine ? 'bg-amber-400' : 'bg-emerald-400'
              }`}
              style={{ width: `${rssiBarPct(s.rssi)}%` }}
            />
          </div>
          <div className="text-[10px] text-zinc-500">
            {s.snr !== null && s.snr !== undefined
              ? `SNR ${s.snr} dB · Ch ${s.channel}`
              : `${s.hitCount} hits`}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="h-full flex flex-col">
      <div className="p-3 border-b border-zinc-800 flex items-center justify-between gap-2 bg-zinc-950/80">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-zinc-500 absolute left-2.5 top-2" />
          <input
            type="text"
            value={filter.search ?? ''}
            onChange={(e) => onChangeFilter({ ...filter, search: e.target.value })}
            placeholder="Search SSID, MAC/OUI, vendor, protocol, mDNS, or probe…"
            className="w-full pl-8 pr-3 py-1.5 rounded bg-zinc-900 border border-zinc-800 focus:border-emerald-500/60 outline-none text-xs font-mono text-zinc-100"
          />
        </div>
        <button
          onClick={() => setGroupByClass((v) => !v)}
          className={`px-2.5 py-1.5 rounded text-xs font-mono border flex items-center gap-1.5 ${
            groupByClass
              ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
              : 'border-zinc-800 bg-zinc-900 text-zinc-300'
          }`}
        >
          <Layers className="w-3.5 h-3.5" />
          By Class
        </button>
        <span className="text-xs font-mono text-zinc-500 shrink-0">
          {filtered.length} / {sightings.length}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto">
        {filtered.length === 0 ? (
          <div className="p-8 text-center text-sm font-mono text-zinc-500">
            No sightings match the active filter criteria.
          </div>
        ) : groupByClass && grouped ? (
          grouped.map(([cls, list]) => (
            <div key={cls}>
              <div className="px-3 py-1.5 bg-zinc-900/90 border-y border-zinc-800 text-[11px] font-mono font-bold text-emerald-400 flex justify-between">
                <span>{cls}</span>
                <span>{list.length}</span>
              </div>
              {list.map(renderRow)}
            </div>
          ))
        ) : (
          filtered.map(renderRow)
        )}
      </div>
    </div>
  );
};
