import React, { useCallback, useEffect, useState } from 'react';
import type { AlertNotice, FilterQuery, LiveStateSnapshot } from '@sit-rep/shared';
import { api, type LlmResponse } from './api.ts';
import { TopBar } from './components/TopBar.tsx';
import { AlertRibbon } from './components/AlertRibbon.tsx';
import { LeftRail, type StageViewId } from './components/LeftRail.tsx';
import { SignalRoster } from './components/SignalRoster.tsx';
import { SpectrumRadarView } from './components/SpectrumRadarView.tsx';
import { TacticalMapView } from './components/TacticalMapView.tsx';
import { HuntGeigerView } from './components/HuntGeigerView.tsx';
import { SitsDiffView } from './components/SitsDiffView.tsx';
import { SignaturesTrustedView } from './components/SignaturesTrustedView.tsx';
import { InspectorDrawer } from './components/InspectorDrawer.tsx';

export const App: React.FC = () => {
  const [snapshot, setSnapshot] = useState<LiveStateSnapshot | null>(null);
  const [activeView, setActiveView] = useState<StageViewId>('roster');
  const [filter, setFilter] = useState<FilterQuery>({});
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [analystOutput, setAnalystOutput] = useState<LlmResponse | null>(null);
  const [analystLoading, setAnalystLoading] = useState(false);

  const refreshState = useCallback(async () => {
    try {
      const snap = await api.getState();
      setSnapshot(snap);
      setSelectedKey((prev) => prev ?? snap.sightings[0]?.key ?? null);
    } catch {
      // Retry via WS/poll
    }
  }, []);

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
            setSelectedKey((prev) => prev ?? msg.data.sightings[0]?.key ?? null);
          }
        } catch {
          // Ignore invalid frame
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

  const handleAskDevice = async (key: string) => {
    setAnalystLoading(true);
    try {
      const res = await api.analyzeDevice(key);
      setAnalystOutput(res);
    } finally {
      setAnalystLoading(false);
    }
  };

  const handleGenerateSitrep = async () => {
    setAnalystLoading(true);
    try {
      const res = await api.generateSitrep(snapshot?.activeSit?.id);
      setAnalystOutput(res);
    } finally {
      setAnalystLoading(false);
    }
  };

  const handleTriageAlert = async (alert: AlertNotice) => {
    if (alert.deviceKey) setSelectedKey(alert.deviceKey);
    setAnalystLoading(true);
    try {
      const res = await api.triageAlert(alert.id);
      setAnalystOutput(res);
    } finally {
      setAnalystLoading(false);
    }
  };

  const handleAckAlert = async (id: string) => {
    await api.ackAlert(id);
    await refreshState();
  };

  if (!snapshot) {
    return (
      <div className="h-screen w-screen bg-zinc-950 text-zinc-400 font-mono text-sm flex items-center justify-center">
        Connecting to SIT-REP sensor & signature engine…
      </div>
    );
  }

  const selectedSighting =
    snapshot.sightings.find((s) => s.key === selectedKey) ?? null;

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-zinc-950 text-zinc-100">
      <TopBar
        snapshot={snapshot}
        onRefresh={refreshState}
        onOpenSitrepModal={handleGenerateSitrep}
      />

      <AlertRibbon
        alerts={snapshot.alerts}
        onSelectDevice={(k) => {
          setSelectedKey(k);
          setActiveView('roster');
        }}
        onTriageAlert={handleTriageAlert}
        onAckAlert={handleAckAlert}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <LeftRail
          activeView={activeView}
          onSelectView={setActiveView}
          filter={filter}
          onChangeFilter={setFilter}
          sensors={snapshot.sensors}
        />

        <main className="flex-1 min-w-0 bg-zinc-950/60 overflow-hidden">
          {activeView === 'roster' && (
            <SignalRoster
              sightings={snapshot.sightings}
              now={snapshot.now}
              filter={filter}
              onChangeFilter={setFilter}
              selectedKey={selectedKey}
              onSelect={setSelectedKey}
            />
          )}

          {activeView === 'spectrum' && (
            <SpectrumRadarView
              sightings={snapshot.sightings}
              channels={snapshot.channels}
              quarantinedFloodCount={snapshot.quarantinedFloodCount}
              selectedKey={selectedKey}
              onSelect={setSelectedKey}
            />
          )}

          {activeView === 'map' && (
            <TacticalMapView
              snapshot={snapshot}
              onSelectDevice={(k) => setSelectedKey(k)}
            />
          )}

          {activeView === 'hunt' && <HuntGeigerView sighting={selectedSighting} />}

          {activeView === 'sits' && (
            <SitsDiffView
              onSelectDevice={(k) => {
                setSelectedKey(k);
                setActiveView('roster');
              }}
              onRefreshState={refreshState}
            />
          )}

          {activeView === 'signatures' && (
            <SignaturesTrustedView
              connectedSsid={snapshot.connectedWifi?.ssid}
              onRefreshState={refreshState}
            />
          )}
        </main>

        <InspectorDrawer
          sighting={selectedSighting}
          analystOutput={analystOutput}
          analystLoading={analystLoading}
          onAskDeviceAnalyst={handleAskDevice}
          onJumpToHunt={() => setActiveView('hunt')}
          onRefresh={refreshState}
        />
      </div>
    </div>
  );
};
