import React, { useCallback, useEffect, useRef, useState } from 'react';
import { HelpCircle, Settings, ShieldAlert, ShieldCheck, Sparkles, Wind } from 'lucide-react';
import type {
  EnvironmentStatus,
  FixedSensorFeature,
  IncidentFeedStatus,
  LiveIncident,
  LiveStateSnapshot,
  LiveTrafficCamera,
  OverheadAircraft,
  PointExposureSummary,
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
  const [selectedLiveCam, setSelectedLiveCam] = useState<LiveTrafficCamera | null>(null);
  const [selectedIncident, setSelectedIncident] = useState<LiveIncident | null>(null);
  const [selectedAircraft, setSelectedAircraft] = useState<OverheadAircraft | null>(null);
  const [showNetworkDetail, setShowNetworkDetail] = useState(false);

  const [incidents, setIncidents] = useState<LiveIncident[]>([]);
  const [incidentFeeds, setIncidentFeeds] = useState<IncidentFeedStatus[]>([]);
  const [environment, setEnvironment] = useState<EnvironmentStatus | undefined>(undefined);
  const [liveCameras, setLiveCameras] = useState<LiveTrafficCamera[]>([]);
  const [aircraft, setAircraft] = useState<OverheadAircraft[]>([]);
  const [pointExposure, setPointExposure] = useState<PointExposureSummary | null>(null);

  const [showIncidents, setShowIncidents] = useState(true);
  const [showLiveCams, setShowLiveCams] = useState(true);
  const [showAirspace, setShowAirspace] = useState(true);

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

  const clearSelection = useCallback(() => {
    setSelectedKey(null);
    setSelectedCamera(null);
    setSelectedLiveCam(null);
    setSelectedIncident(null);
    setSelectedAircraft(null);
    setShowNetworkDetail(false);
    setAnalystOutput(null);
  }, []);

  const refreshState = useCallback(async () => {
    try {
      const snap = await api.getState();
      setSnapshot(snap);
    } catch {
      // WS will reconnect
    }
  }, []);

  const refreshIncidents = useCallback(
    async (force = false) => {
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
        if (res.environment) setEnvironment(res.environment);
      } catch {
        // Non-fatal if offline
      }
    },
    [snapshot?.operatorLocation?.lat, snapshot?.operatorLocation?.lon],
  );

  const refreshLiveCameras = useCallback(
    async (force = false) => {
      const vp = viewportRef.current;
      const lat = vp?.lat ?? snapshot?.operatorLocation?.lat ?? 37.7749;
      const lon = vp?.lon ?? snapshot?.operatorLocation?.lon ?? -122.4194;
      try {
        const res = await api.getLiveTrafficCameras({
          lat,
          lon,
          minLat: vp?.minLat,
          minLon: vp?.minLon,
          maxLat: vp?.maxLat,
          maxLon: vp?.maxLon,
          force,
        });
        setLiveCameras(res.cameras);
      } catch {
        // Non-fatal if offline
      }
    },
    [snapshot?.operatorLocation?.lat, snapshot?.operatorLocation?.lon],
  );

  const refreshAirspace = useCallback(
    async (force = false) => {
      const vp = viewportRef.current;
      const lat = vp?.lat ?? snapshot?.operatorLocation?.lat ?? 37.7749;
      const lon = vp?.lon ?? snapshot?.operatorLocation?.lon ?? -122.4194;
      try {
        const res = await api.getAirspace({ lat, lon, radiusNm: 20, force });
        setAircraft(res.aircraft);
        // Keep selected aircraft telemetry fresh if open
        setSelectedAircraft((prev) => {
          if (!prev) return null;
          return res.aircraft.find((a) => a.hex === prev.hex) ?? prev;
        });
      } catch {
        // Non-fatal if offline
      }
    },
    [snapshot?.operatorLocation?.lat, snapshot?.operatorLocation?.lon],
  );

  const refreshPointExposure = useCallback(async () => {
    const loc = snapshot?.operatorLocation;
    if (!loc) return;
    try {
      const res = await api.getPointExposure(loc.lat, loc.lon);
      setPointExposure(res);
    } catch {
      // Non-fatal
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

  // Periodic live incidents + traffic cameras refresh
  useEffect(() => {
    if (!snapshot) return;
    void refreshIncidents(false);
    void refreshLiveCameras(false);
    const id = window.setInterval(() => {
      void refreshIncidents(false);
      void refreshLiveCameras(false);
    }, 90_000);
    return () => window.clearInterval(id);
  }, [Boolean(snapshot), refreshIncidents, refreshLiveCameras]);

  // Periodic overhead airspace refresh (every 15s when enabled)
  useEffect(() => {
    if (!snapshot || !showAirspace) return;
    void refreshAirspace(false);
    const id = window.setInterval(() => void refreshAirspace(false), 15_000);
    return () => window.clearInterval(id);
  }, [Boolean(snapshot), showAirspace, refreshAirspace]);

  // Refresh local surveillance exposure summary when operator pin changes
  useEffect(() => {
    void refreshPointExposure();
  }, [refreshPointExposure]);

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
        void refreshLiveCameras(false);
        if (showAirspace) void refreshAirspace(false);
      }
    },
    [refreshIncidents, refreshLiveCameras, refreshAirspace, showAirspace],
  );

  const handleSelectDevice = useCallback(
    (key: string) => {
      clearSelection();
      setSelectedKey(key);
    },
    [clearSelection],
  );

  const handleSelectCamera = useCallback(
    (cam: FixedSensorFeature) => {
      clearSelection();
      setSelectedCamera(cam);
    },
    [clearSelection],
  );

  const handleSelectLiveCam = useCallback(
    (cam: LiveTrafficCamera) => {
      clearSelection();
      setSelectedLiveCam(cam);
      setFocusCoords((prev) => ({ lat: cam.lat, lon: cam.lon, seq: (prev?.seq ?? 0) + 1 }));
    },
    [clearSelection],
  );

  const handleSelectIncident = useCallback(
    (inc: LiveIncident, shouldFly = false) => {
      clearSelection();
      setSelectedIncident(inc);
      if (shouldFly) {
        setFocusCoords((prev) => ({ lat: inc.lat, lon: inc.lon, seq: (prev?.seq ?? 0) + 1 }));
      }
    },
    [clearSelection],
  );

  const handleSelectIncidentFromMap = useCallback(
    (inc: LiveIncident) => handleSelectIncident(inc, false),
    [handleSelectIncident],
  );

  const handleSelectIncidentFromDeck = useCallback(
    (inc: LiveIncident) => handleSelectIncident(inc, true),
    [handleSelectIncident],
  );

  const handleSelectAircraft = useCallback(
    (ac: OverheadAircraft, shouldFly = false) => {
      clearSelection();
      setSelectedAircraft(ac);
      if (shouldFly) {
        setFocusCoords((prev) => ({ lat: ac.lat, lon: ac.lon, seq: (prev?.seq ?? 0) + 1 }));
      }
    },
    [clearSelection],
  );

  const handleSelectAircraftFromMap = useCallback(
    (ac: OverheadAircraft) => handleSelectAircraft(ac, false),
    [handleSelectAircraft],
  );

  const handleSelectAircraftFromDeck = useCallback(
    (ac: OverheadAircraft) => handleSelectAircraft(ac, true),
    [handleSelectAircraft],
  );

  const handleOpenNetworkDetail = () => {
    clearSelection();
    setShowNetworkDetail(true);
  };

  const handleProbeNetwork = async () => {
    await api.probeNetworkIntegrity();
    await refreshState();
  };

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
    clearSelection();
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
  const net = snapshot.networkIntegrity ?? null;
  const circlingCount = aircraft.filter((a) => a.isCircling).length;

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#070b10] text-zinc-100">
      {/* Floating Minimal Top HUD */}
      <header className="pointer-events-none fixed top-3 left-4 right-4 z-30 flex flex-wrap items-center justify-between gap-2">
        {/* Left Calm Status Pill */}
        <div className="pointer-events-auto flex items-center gap-2.5 px-3.5 py-2 rounded-full backdrop-blur-xl bg-zinc-950/82 border border-white/10 shadow-2xl text-xs">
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

          {circlingCount > 0 && (
            <>
              <span className="text-white/15 hidden sm:inline">|</span>
              <span className="text-rose-400 font-semibold hidden sm:inline animate-pulse">
                {circlingCount} Circling Overhead
              </span>
            </>
          )}

          {incidents.length > 0 && (
            <>
              <span className="text-white/15 hidden sm:inline">|</span>
              <span className="text-rose-300 hidden sm:inline">
                {incidents.length} Incidents
              </span>
            </>
          )}

          {environment?.aqi && (
            <>
              <span className="text-white/15 hidden md:inline">|</span>
              <span
                title={`Local Air Quality: ${environment.aqi.category}${environment.aqi.pm25 !== undefined ? ` (PM2.5 ${environment.aqi.pm25} µg/m³)` : ''}`}
                className={`hidden md:flex items-center gap-1 font-mono text-[11px] ${
                  environment.aqi.value >= 150
                    ? 'text-rose-400 font-semibold'
                    : environment.aqi.value >= 100
                      ? 'text-amber-300'
                      : 'text-zinc-300'
                }`}
              >
                <Wind className="w-3 h-3" />
                AQI {environment.aqi.value}
              </span>
            </>
          )}

          {net && (
            <>
              <span className="text-white/15 hidden md:inline">|</span>
              <button
                onClick={handleOpenNetworkDetail}
                title="Inspect DNS, Captive Portal, VPN Egress & Karma AP Guard"
                className={`hidden md:flex items-center gap-1 text-[11px] font-medium transition ${
                  net.status === 'alert'
                    ? 'text-rose-400 font-semibold animate-pulse'
                    : net.status === 'warn'
                      ? 'text-amber-300'
                      : 'text-emerald-300 hover:text-emerald-200'
                }`}
              >
                {net.status === 'alert' || net.status === 'warn' ? (
                  <ShieldAlert className="w-3.5 h-3.5" />
                ) : (
                  <ShieldCheck className="w-3.5 h-3.5" />
                )}
                {net.status === 'alert'
                  ? 'Net Alert'
                  : net.status === 'warn'
                    ? 'Net Warn'
                    : net.vpnInterfaceActive
                      ? 'VPN OK'
                      : 'Net OK'}
              </button>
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
            liveCameras={liveCameras}
            aircraft={aircraft}
            showIncidents={showIncidents}
            showLiveCams={showLiveCams}
            showAirspace={showAirspace}
            onToggleIncidents={() => setShowIncidents((v) => !v)}
            onToggleLiveCams={() => setShowLiveCams((v) => !v)}
            onToggleAirspace={() => setShowAirspace((v) => !v)}
            selectedKey={selectedKey}
            selectedIncidentId={selectedIncident?.id ?? null}
            selectedLiveCamId={selectedLiveCam?.id ?? null}
            selectedAircraftHex={selectedAircraft?.hex ?? null}
            focusCoords={focusCoords}
            onSelectDevice={handleSelectDevice}
            onSelectCamera={handleSelectCamera}
            onSelectLiveCam={handleSelectLiveCam}
            onSelectIncident={handleSelectIncidentFromMap}
            onSelectAircraft={handleSelectAircraftFromMap}
            onLocationUpdated={() => {
              void refreshState();
              void refreshIncidents(true);
              void refreshLiveCameras(true);
              void refreshAirspace(true);
              void refreshPointExposure();
            }}
            onViewportCenterChange={handleViewportChange}
          />
          <AroundYourMacDeck
            sightings={snapshot.sightings}
            incidents={incidents}
            aircraft={aircraft}
            coTravelers={snapshot.coTravelers ?? []}
            pointExposure={pointExposure}
            now={snapshot.now}
            locationLabel={snapshot.operatorLocation?.label}
            sensors={snapshot.sensors}
            selectedKey={selectedKey}
            selectedIncidentId={selectedIncident?.id ?? null}
            selectedAircraftHex={selectedAircraft?.hex ?? null}
            onSelect={handleSelectDevice}
            onSelectIncident={handleSelectIncidentFromDeck}
            onSelectAircraft={handleSelectAircraftFromDeck}
            onOpenControls={() => setControlsOpen(true)}
          />
          <ContextDetailCard
            sighting={selectedSighting}
            selectedCamera={selectedCamera}
            selectedLiveCam={selectedLiveCam}
            selectedIncident={selectedIncident}
            selectedAircraft={selectedAircraft}
            networkIntegrity={net}
            showNetworkDetail={showNetworkDetail}
            coTravelers={snapshot.coTravelers ?? []}
            analystOutput={analystOutput}
            analystLoading={analystLoading}
            onClose={clearSelection}
            onAskAi={handleAskDeviceAi}
            onHunt={() => setView('hunt')}
            onSelectLiveCam={handleSelectLiveCam}
            onProbeNetwork={handleProbeNetwork}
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
