import React, { useCallback, useEffect, useRef, useState } from 'react';
import { HelpCircle, Settings, Sparkles } from 'lucide-react';
import type {
  FixedSensorFeature,
  IncidentFeedStatus,
  LiveIncident,
  LiveStateSnapshot,
} from '@sit-rep/shared';
import { api, type LlmResponse } from './api.ts';
import { bucketOf } from './humanize.ts';
import { LocalMapCanvas } from './components/LocalMapCanvas.tsx';
import { AroundYourMacDeck } from './components/AroundYourMacDeck.tsx';
import { ContextDetailCard } from './components/ContextDetailCard.tsx';
import { HuntAirwavesView } from './components/HuntAirwavesView.tsx';
import { BriefCompareView } from './components/BriefCompareView.tsx';
import { ControlsDrawer } from './components/ControlsDrawer.tsx';
import { QuickGuideModal } from './components/QuickGuideModal.tsx';

type ViewMode = 'map' | 'hunt' | 'brief';

export const App: React.FC = () => {
  const [snapshot, setSnapshot] = useState<LiveStateSnapshot | null>(null);
  const [view, setView] = useState<ViewMode>('map');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [selectedCamera, setSelectedCamera] = useState<FixedSensorFeature | null>(null);
  const [selectedIncident, setSelectedIncident] = useState<LiveIncident | null>(null);
  const [incidents, setIncidents] = useState<LiveIncident[]>([]);
  const [incidentFeeds, setIncidentFeeds] = useState<IncidentFeedStatus[]>([]);
  const [showIncidents, setShowIncidents] = useState(true);
  const [focusCoords, setFocusCoords] = useState<{ lat: number; lon: number; seq: number } | null>(
    null,
  );
  const [analystOutput, setAnalystOutput] = useState<LlmResponse | null>(null);
  const [analystLoading, setAnalystLoading] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

  const viewportRef = useRef<{
    lat: number;
    lon: number;
    minLat: number;
    minLon: number;
    maxLat: number;
    maxLon: number;
  } | null>(null);

  const refreshState = useCallback(async () => {
    try {
      const snap = await api.getState();
      setSnapshot(snap);
    } catch {
      // WS will reconnect
    }
  }, []);

  const refreshIncidents = useCallback(async (force = false) => {
    const vp = viewportRef.current;
    const lat = vp?.lat ?? snapshot?.operatorLocation?.lat ?? 37.7749;
    const lon = vp?.lon ?? snapshot?.operatorLocation?.lon ?? -122.4194;
    try {
      const res = await api.getIncidents({
        lat,
        lon,
        minLat: vp?.minLat,
        minLon: vp?.minLon,
        maxLat: vp?.maxLat,
        maxLon: vp?.maxLon,
        force,
      });
      setIncidents(res.incidents);
      setIncidentFeeds(res.feeds);
    } catch {
      // Non-fatal if offline
    }
  }, [snapshot?.operatorLocation?.lat, snapshot?.operatorLocation?.lon]);

  useEffect(() => {
    void refreshState();
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;

    const connect = () => {
      ws = new WebSocket(`${proto}//${window.location.host}/ws/live`);
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data as string) as {
            type: string;
            data: LiveStateSnapshot;
          };
          if (msg.type === 'snapshot') {
            setSnapshot(msg.data);
          }
        } catch {
          // Ignore malformed frame
        }
      };
      ws.onclose = () => {
        reconnectTimer = window.setTimeout(connect, 2000);
      };
    };

    connect();
    return () => {
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [refreshState]);

  // Periodic live incidents refresh (every 90s)
  useEffect(() => {
    if (!snapshot) return;
    void refreshIncidents(false);
    const id = window.setInterval(() => void refreshIncidents(false), 90_000);
    return () => window.clearInterval(id);
  }, [Boolean(snapshot), refreshIncidents]);

  const handleViewportChange = useCallback(
    (vp: {
      lat: number;
      lon: number;
      minLat: number;
      minLon: number;
      maxLat: number;
      maxLon: number;
    }) => {
      const prev = viewportRef.current;
      viewportRef.current = vp;
      if (
        !prev ||
        Math.abs(prev.lat - vp.lat) > 0.08 ||
        Math.abs(prev.lon - vp.lon) > 0.08
      ) {
        void refreshIncidents(false);
      }
    },
    [refreshIncidents],
  );

  const handleSelectDevice = useCallback((key: string) => {
    setSelectedCamera(null);
    setSelectedIncident(null);
    setSelectedKey(key);
    setAnalystOutput(null);
  }, []);

  const handleSelectCamera = useCallback((cam: FixedSensorFeature) => {
    setSelectedKey(null);
    setSelectedIncident(null);
    setAnalystOutput(null);
    setSelectedCamera(cam);
  }, []);

  const handleSelectIncident = useCallback((inc: LiveIncident, shouldFly = false) => {
    setSelectedKey(null);
    setSelectedCamera(null);
    setAnalystOutput(null);
    setSelectedIncident(inc);
    if (shouldFly) {
      setFocusCoords((prev) => ({ lat: inc.lat, lon: inc.lon, seq: (prev?.seq ?? 0) + 1 }));
    }
  }, []);

  const handleSelectIncidentFromMap = useCallback(
    (inc: LiveIncident) => handleSelectIncident(inc, false),
    [handleSelectIncident],
  );

  const handleSelectIncidentFromDeck = useCallback(
    (inc: LiveIncident) => handleSelectIncident(inc, true),
    [handleSelectIncident],
  );

  const handleAskDeviceAi = async (key: string) => {
    setAnalystLoading(true);
    try {
      const res = await api.analyzeDevice(key);
      setAnalystOutput(res);
    } finally {
      setAnalystLoading(false);
    }
  };

  const handleQuickSitrep = async () => {
    setSelectedCamera(null);
    setSelectedIncident(null);
    setSelectedKey(null);
    setView('map');
    setAnalystLoading(true);
    try {
      const res = await api.generateSitrep(snapshot?.activeSit?.id);
      setAnalystOutput(res);
    } finally {
      setAnalystLoading(false);
    }
  };

  if (!snapshot) {
    return (
      <div className="h-screen w-screen bg-[#070b10] text-zinc-400 text-sm flex items-center justify-center">
        Starting SIT-REP local map & sensors…
      </div>
    );
  }

  const worthCount = snapshot.sightings.filter(
    (s) => !s.gone && bucketOf(s) === 'worth_a_look',
  ).length;
  const selectedSighting =
    snapshot.sightings.find((s) => s.key === selectedKey) ?? null;

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#070b10] text-zinc-100">
      {/* Floating Minimal Top HUD */}
      <header className="pointer-events-none fixed top-3 left-4 right-4 z-30 flex flex-wrap items-center justify-between gap-2">
        {/* Left Calm Status Pill */}
        <div className="pointer-events-auto flex items-center gap-3 px-3.5 py-2 rounded-full backdrop-blur-xl bg-zinc-950/82 border border-white/10 shadow-2xl text-xs">
          <span className="flex items-center gap-2 font-mono font-bold tracking-widest text-zinc-100">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            SIT-REP
          </span>
          <span className="text-white/15">|</span>
          <button
            onClick={handleQuickSitrep}
            className="flex items-center gap-1.5 hover:text-emerald-300 transition"
            title="Click for a plain-English AI Situation Report"
          >
            <span
              className={`w-2 h-2 rounded-full ${
                worthCount > 0 ? 'bg-amber-400' : 'bg-emerald-400'
              }`}
            />
            <span className="font-medium text-zinc-200">
              {worthCount > 0 ? `${worthCount} Worth a Look` : 'All Quiet'}
            </span>
          </button>
          {incidents.length > 0 && (
            <>
              <span className="text-white/15 hidden sm:inline">|</span>
              <span className="text-rose-300 hidden sm:inline">
                {incidents.length} Live Incidents
              </span>
            </>
          )}
        </div>

        {/* Right Clean 3-Mode Pill + Quiet Tools */}
        <div className="pointer-events-auto flex items-center gap-2">
          <nav className="flex items-center p-1 rounded-full backdrop-blur-xl bg-zinc-950/82 border border-white/10 shadow-2xl text-xs">
            {(
              [
                ['map', 'Local Map'],
                ['hunt', 'Hunt & Airwaves'],
                ['brief', 'Brief & Compare'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                onClick={() => setView(id)}
                className={`px-3.5 py-1.5 rounded-full font-medium transition ${
                  view === id
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          <button
            onClick={handleQuickSitrep}
            title="Generate Quick AI Situation Brief"
            className="p-2 rounded-full backdrop-blur-xl bg-zinc-950/82 border border-emerald-400/35 text-emerald-300 hover:bg-emerald-500/20 shadow-2xl transition"
          >
            <Sparkles className="w-4 h-4" />
          </button>

          <button
            onClick={() => setGuideOpen(true)}
            title="What is SIT-REP?"
            className="p-2 rounded-full backdrop-blur-xl bg-zinc-950/82 border border-white/10 text-zinc-300 hover:text-zinc-100 shadow-2xl transition"
          >
            <HelpCircle className="w-4 h-4" />
          </button>

          <button
            onClick={() => setControlsOpen(true)}
            title="Controls, Mac Sensors, Incidents & Rules"
            className="p-2 rounded-full backdrop-blur-xl bg-zinc-950/82 border border-white/10 text-zinc-300 hover:text-zinc-100 shadow-2xl transition"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Stage */}
      {view === 'map' && (
        <div className="relative w-full h-full">
          <LocalMapCanvas
            snapshot={snapshot}
            incidents={incidents}
            showIncidents={showIncidents}
            onToggleIncidents={() => setShowIncidents((v) => !v)}
            selectedKey={selectedKey}
            selectedIncidentId={selectedIncident?.id ?? null}
            focusCoords={focusCoords}
            onSelectDevice={handleSelectDevice}
            onSelectCamera={handleSelectCamera}
            onSelectIncident={handleSelectIncidentFromMap}
            onLocationUpdated={() => {
              void refreshState();
              void refreshIncidents(true);
            }}
            onViewportCenterChange={handleViewportChange}
          />
          <AroundYourMacDeck
            sightings={snapshot.sightings}
            incidents={incidents}
            now={snapshot.now}
            locationLabel={snapshot.operatorLocation?.label}
            sensors={snapshot.sensors}
            selectedKey={selectedKey}
            selectedIncidentId={selectedIncident?.id ?? null}
            onSelect={handleSelectDevice}
            onSelectIncident={handleSelectIncidentFromDeck}
            onOpenControls={() => setControlsOpen(true)}
          />
          <ContextDetailCard
            sighting={selectedSighting}
            selectedCamera={selectedCamera}
            selectedIncident={selectedIncident}
            analystOutput={analystOutput}
            analystLoading={analystLoading}
            onClose={() => {
              setSelectedKey(null);
              setSelectedCamera(null);
              setSelectedIncident(null);
              setAnalystOutput(null);
            }}
            onAskAi={handleAskDeviceAi}
            onHunt={() => setView('hunt')}
            onRefresh={refreshState}
          />
        </div>
      )}

      {view === 'hunt' && (
        <HuntAirwavesView
          sightings={snapshot.sightings}
          channels={snapshot.channels}
          quarantinedFloodCount={snapshot.quarantinedFloodCount}
          selectedKey={selectedKey}
          onSelect={setSelectedKey}
        />
      )}

      {view === 'brief' && (
        <BriefCompareView
          snapshot={snapshot}
          onSelectDeviceOnMap={(k) => {
            handleSelectDevice(k);
            setView('map');
          }}
          onRefreshState={refreshState}
        />
      )}

      <ControlsDrawer
        open={controlsOpen}
        snapshot={snapshot}
        incidentFeeds={incidentFeeds}
        onRefreshIncidents={() => void refreshIncidents(true)}
        onClose={() => setControlsOpen(false)}
        onRefresh={refreshState}
      />
      <QuickGuideModal open={guideOpen} onClose={() => setGuideOpen(false)} />
    </div>
  );
};
