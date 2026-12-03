import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Eye,
  Footprints,
  HelpCircle,
  Plane,
  Search,
  Sparkles,
} from 'lucide-react';
import {
  matchesFilter,
  type CoTravelerFinding,
  type FilterQuery,
  type LiveIncident,
  type OverheadAircraft,
  type PointExposureSummary,
  type SensorHealth,
  type Sighting,
} from '@sit-rep/shared';
import { bucketOf, getCloseness, humanSubtitle, humanTitle } from '../humanize.ts';
import { api } from '../api.ts';

interface AroundYourMacDeckProps {
  sightings: Sighting[];
  incidents: LiveIncident[];
  aircraft: OverheadAircraft[];
  coTravelers: CoTravelerFinding[];
  pointExposure: PointExposureSummary | null;
  now: number;
  locationLabel?: string;
  sensors: SensorHealth[];
  selectedKey: string | null;
  selectedIncidentId: string | null;
  selectedAircraftHex: string | null;
  onSelect: (key: string) => void;
  onSelectIncident: (inc: LiveIncident) => void;
  onSelectAircraft: (ac: OverheadAircraft) => void;
  onOpenControls: () => void;
}

export const AroundYourMacDeck: React.FC<AroundYourMacDeckProps> = ({
  sightings,
  incidents,
  aircraft,
  coTravelers,
  pointExposure,
  now,
  locationLabel,
  sensors,
  selectedKey,
  selectedIncidentId,
  selectedAircraftHex,
  onSelect,
  onSelectIncident,
  onSelectAircraft,
  onOpenControls,
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const [showRoutine, setShowRoutine] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [activeFilter, setActiveFilter] = useState<FilterQuery>({});

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchText.trim()) {
      setActiveFilter({});
      return;
    }
    const res = await api.parseNaturalFilter(searchText);
    const hasStructured = Object.keys(res.filter).length > 0;
    setActiveFilter(hasStructured ? res.filter : { search: searchText });
    setShowRoutine(true);
  };

  const filtered = useMemo(() => {
    const q: FilterQuery =
      Object.keys(activeFilter).length > 0
        ? activeFilter
        : searchText.trim()
          ? { search: searchText }
          : {};
    return sightings.filter((s) => matchesFilter(s, q, now));
  }, [sightings, activeFilter, searchText, now]);

  const buckets = useMemo(() => {
    const worth: Sighting[] = [];
    const overhead: Sighting[] = [];
    const lan: Sighting[] = [];
    const routine: Sighting[] = [];
    for (const s of filtered) {
      const b = bucketOf(s);
      if (b === 'worth_a_look') worth.push(s);
      else if (b === 'overhead') overhead.push(s);
      else if (b === 'local_net') lan.push(s);
      else routine.push(s);
    }
    return { worth, overhead, lan, routine };
  }, [filtered]);

  const activeSensors = sensors.filter((s) => s.status === 'online').length;
  const needsPermission = sensors.some((s) => s.status === 'permission_needed');

  if (collapsed) {
    return (
      <button
        onClick={() => setCollapsed(false)}
        className="absolute top-16 left-4 z-20 px-3 py-2 rounded-full backdrop-blur-md bg-zinc-950/85 border border-white/10 shadow-xl text-xs text-zinc-200 flex items-center gap-2 hover:border-emerald-400/50 transition"
      >
        <span>Around Your Mac ({filtered.length})</span>
        <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />
      </button>
    );
  }

  const renderCard = (s: Sighting, accent: 'amber' | 'sky' | 'emerald' | 'zinc') => {
    const isSelected = s.key === selectedKey;
    const close = getCloseness(s);
    const toneClass =
      accent === 'amber'
        ? 'text-amber-300'
        : accent === 'sky'
          ? 'text-sky-300'
          : accent === 'emerald'
            ? 'text-emerald-300'
            : 'text-zinc-400';

    return (
      <button
        key={s.key}
        onClick={() => onSelect(s.key)}
        className={`w-full text-left p-2.5 rounded-xl border transition ${
          isSelected
            ? 'bg-emerald-500/15 border-emerald-400/60 shadow-lg'
            : accent === 'amber'
              ? 'bg-amber-500/8 border-amber-500/30 hover:border-amber-400/60'
              : 'bg-white/[0.03] border-white/10 hover:border-white/25'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <span className="text-xs font-semibold text-zinc-100 leading-snug">
            {humanTitle(s)}
          </span>
          <span className={`text-[11px] shrink-0 font-medium ${toneClass}`}>{close.label}</span>
        </div>
        <div className="text-[11px] text-zinc-400 mt-0.5 truncate">{humanSubtitle(s)}</div>
      </button>
    );
  };

  return (
    <aside className="absolute top-16 left-4 bottom-4 z-20 w-80 max-w-[calc(100vw-2rem)] rounded-2xl backdrop-blur-xl bg-zinc-950/82 border border-white/10 shadow-2xl flex flex-col overflow-hidden">
      {/* Header */}
      <div className="px-3.5 py-3 border-b border-white/10 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-zinc-100">Around Your Mac</div>
          <div className="text-xs text-zinc-400 truncate">
            {locationLabel ?? 'Passive RF & Local Network'}
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setShowHelp((v) => !v)}
            title="What am I looking at?"
            className={`p-1.5 rounded-full border transition ${
              showHelp
                ? 'border-emerald-400/60 text-emerald-300 bg-emerald-500/15'
                : 'border-white/10 text-zinc-400 hover:text-zinc-100'
            }`}
          >
            <HelpCircle className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => setCollapsed(true)}
            title="Collapse panel to view full map"
            className="p-1.5 rounded-full border border-white/10 text-zinc-400 hover:text-zinc-100"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {showHelp && (
        <div className="px-3.5 py-2.5 bg-emerald-500/10 border-b border-emerald-500/25 text-xs text-emerald-100/90 leading-relaxed">
          Your Mac silently listens to nearby <strong>Wi-Fi</strong>, <strong>Bluetooth</strong>, and{' '}
          <strong>local network</strong> broadcasts. Everyday neighbor routers stay tucked away so
          notable gear—trackers, cameras, drones—stands out clearly.
        </div>
      )}

      {/* Search / Plain-English Filter */}
      <form onSubmit={handleSearchSubmit} className="p-2.5 border-b border-white/10">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchText}
            onChange={(e) => {
              setSearchText(e.target.value);
              if (!e.target.value.trim()) setActiveFilter({});
            }}
            placeholder='Filter: "cameras", "close", "on my Wi-Fi"…'
            className="w-full pl-8 pr-8 py-1.5 rounded-xl bg-white/[0.04] border border-white/10 focus:border-emerald-400/60 outline-none text-xs text-zinc-100 placeholder:text-zinc-500"
          />
          <button
            type="submit"
            title="Apply smart filter"
            className="absolute right-2.5 top-2 text-emerald-400 hover:text-emerald-300"
          >
            <Sparkles className="w-3.5 h-3.5" />
          </button>
        </div>
      </form>

      {/* Human-Grouped Signal List */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-4">
        {/* Local Surveillance Exposure Summary */}
        {pointExposure && (pointExposure.within500m.total > 0 || pointExposure.inSightlineCount > 0) && (
          <div
            className={`px-2.5 py-2 rounded-xl border text-[11px] flex items-center justify-between gap-2 ${
              pointExposure.inSightlineCount > 0
                ? 'bg-rose-500/12 border-rose-400/40 text-rose-200'
                : 'bg-white/[0.03] border-white/10 text-zinc-300'
            }`}
          >
            <span className="flex items-center gap-1.5 font-medium truncate">
              <Eye className="w-3.5 h-3.5 shrink-0 text-rose-400" />
              {pointExposure.inSightlineCount > 0
                ? `In ${pointExposure.inSightlineCount} camera sightline`
                : `${pointExposure.within500m.plate} ALPR · ${pointExposure.within500m.camera} cams (500m)`}
            </span>
            <span className="text-[10px] text-zinc-400 shrink-0 font-mono">
              {pointExposure.within1km.total}/1km
            </span>
          </div>
        )}

        {/* Chasing Your Tail — Cross-Location Co-Travelers */}
        {coTravelers.length > 0 && (
          <div className="space-y-1.5">
            <div className="px-1 text-[11px] font-semibold uppercase tracking-wider text-rose-400 flex items-center gap-1.5">
              <Footprints className="w-3 h-3" /> Possible Co-Travelers ({coTravelers.length})
            </div>
            <div className="space-y-1.5">
              {coTravelers.map((ct) => (
                <button
                  key={ct.deviceKey}
                  onClick={() => onSelect(ct.deviceKey)}
                  className={`w-full text-left p-2.5 rounded-xl border transition ${
                    ct.deviceKey === selectedKey
                      ? 'bg-rose-500/20 border-rose-400/70 shadow-lg'
                      : 'bg-rose-500/10 border-rose-500/35 hover:border-rose-400/60'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-semibold text-zinc-100 leading-snug">
                      {ct.title}
                    </span>
                    <span className="text-[10px] shrink-0 font-mono text-rose-300">
                      {ct.distinctPlaces} stops · {(ct.maxSpreadMeters / 1000).toFixed(1)} km
                    </span>
                  </div>
                  <div className="text-[11px] text-rose-200/75 mt-0.5 truncate">
                    Seen alongside you across multiple locations
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Flagged / Circling Overhead Aircraft */}
        {aircraft.filter((a) => a.isCircling || a.isInteresting).length > 0 && (
          <div className="space-y-1.5">
            <div className="px-1 text-[11px] font-semibold uppercase tracking-wider text-sky-300 flex items-center gap-1.5">
              <Plane className="w-3 h-3" /> Overhead Airspace (
              {aircraft.filter((a) => a.isCircling || a.isInteresting).length})
            </div>
            <div className="space-y-1.5">
              {aircraft
                .filter((a) => a.isCircling || a.isInteresting)
                .slice(0, 5)
                .map((ac) => (
                  <button
                    key={ac.hex}
                    onClick={() => onSelectAircraft(ac)}
                    className={`w-full text-left p-2.5 rounded-xl border transition ${
                      ac.hex === selectedAircraftHex
                        ? 'bg-sky-500/20 border-sky-400/70 shadow-lg'
                        : ac.isCircling
                          ? 'bg-rose-500/10 border-rose-400/40 hover:border-rose-400/70'
                          : 'bg-sky-500/8 border-sky-500/25 hover:border-sky-400/50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-semibold text-zinc-100 leading-snug truncate">
                        {ac.callsign}
                        {ac.isCircling ? ' · CIRCLING' : ''}
                      </span>
                      <span className="text-[10px] shrink-0 font-mono text-sky-300">
                        {ac.altFt !== null ? `${ac.altFt.toLocaleString()} ft` : `${ac.distanceKm} km`}
                      </span>
                    </div>
                    <div className="text-[11px] text-zinc-400 mt-0.5 truncate">
                      {ac.operator ?? ac.aircraftType ?? ac.flagTags.join(' · ')}
                    </div>
                  </button>
                ))}
            </div>
          </div>
        )}

        {buckets.worth.length > 0 && (
          <div className="space-y-1.5">
            <div className="px-1 text-[11px] font-semibold uppercase tracking-wider text-amber-400">
              Worth a Look ({buckets.worth.length})
            </div>
            <div className="space-y-1.5">
              {buckets.worth.map((s) => renderCard(s, 'amber'))}
            </div>
          </div>
        )}

        {incidents.length > 0 && (
          <div className="space-y-1.5">
            <div className="px-1 text-[11px] font-semibold uppercase tracking-wider text-rose-400">
              Local Incidents & Closures ({incidents.length})
            </div>
            <div className="space-y-1.5">
              {incidents.slice(0, 6).map((inc) => {
                const isSel = inc.id === selectedIncidentId;
                const badge =
                  inc.category === 'fire_ems'
                    ? '911 Fire/EMS'
                    : inc.category === 'traffic'
                      ? 'Road/Traffic'
                      : inc.category === 'power'
                        ? 'Power Outage'
                        : inc.category === 'tfr'
                          ? 'FAA TFR'
                          : inc.category === 'wildfire'
                            ? 'Fire'
                            : inc.category === 'quake'
                              ? 'Quake'
                              : 'Alert';
                return (
                  <button
                    key={inc.id}
                    onClick={() => onSelectIncident(inc)}
                    className={`w-full text-left p-2.5 rounded-xl border transition ${
                      isSel
                        ? 'bg-rose-500/15 border-rose-400/60 shadow-lg'
                        : 'bg-rose-500/6 border-rose-500/25 hover:border-rose-400/50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-semibold text-zinc-100 leading-snug">
                        {inc.title}
                      </span>
                      <span className="text-[10px] shrink-0 font-medium text-rose-300">
                        {inc.distanceKm !== undefined ? `${inc.distanceKm} km` : badge}
                      </span>
                    </div>
                    <div className="text-[11px] text-zinc-400 mt-0.5 truncate">
                      {badge} · {inc.address ?? inc.source}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {buckets.overhead.length > 0 && (
          <div className="space-y-1.5">
            <div className="px-1 text-[11px] font-semibold uppercase tracking-wider text-sky-400">
              Overhead & Probes ({buckets.overhead.length})
            </div>
            <div className="space-y-1.5">
              {buckets.overhead.map((s) => renderCard(s, 'sky'))}
            </div>
          </div>
        )}

        {buckets.lan.length > 0 && (
          <div className="space-y-1.5">
            <div className="px-1 text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
              On Your Network ({buckets.lan.length})
            </div>
            <div className="space-y-1.5">
              {buckets.lan.map((s) => renderCard(s, 'emerald'))}
            </div>
          </div>
        )}

        {/* Routine Collapsible Group */}
        <div className="space-y-1.5">
          <button
            onClick={() => setShowRoutine((v) => !v)}
            className="w-full px-2.5 py-2 rounded-xl bg-white/[0.03] border border-white/10 hover:border-white/20 flex items-center justify-between text-xs text-zinc-400 transition"
          >
            <span>
              {buckets.routine.length} Routine Nearby{' '}
              {showRoutine ? '' : '(Hidden)'}
            </span>
            {showRoutine ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
          {showRoutine && (
            <div className="space-y-1.5 pt-1">
              {buckets.routine.map((s) => renderCard(s, 'zinc'))}
            </div>
          )}
        </div>
      </div>

      {/* Subtle Footer Sensor Pill */}
      <button
        onClick={onOpenControls}
        className="px-3.5 py-2.5 border-t border-white/10 bg-black/30 hover:bg-white/[0.04] flex items-center justify-between text-xs transition"
      >
        <span className="flex items-center gap-2 text-zinc-400">
          <span
            className={`w-2 h-2 rounded-full ${
              needsPermission ? 'bg-amber-400' : 'bg-emerald-400'
            }`}
          />
          {needsPermission
            ? 'Mac Location permission needed'
            : `${activeSensors} sensors active`}
        </span>
        <span className="text-emerald-400 font-medium">Controls →</span>
      </button>
    </aside>
  );
};
