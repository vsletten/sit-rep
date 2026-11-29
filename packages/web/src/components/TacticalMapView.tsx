import React, { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { LiveStateSnapshot } from '@sit-rep/shared';
import { api } from '../api.ts';

interface TacticalMapViewProps {
  snapshot: LiveStateSnapshot;
  onSelectDevice: (key: string) => void;
}

export const TacticalMapView: React.FC<TacticalMapViewProps> = ({ snapshot, onSelectDevice }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const [sensorTotal, setSensorTotal] = useState<number>(0);
  const [visibleSensors, setVisibleSensors] = useState<number>(0);

  const centerLat = snapshot.operatorLocation?.lat ?? 37.7749;
  const centerLon = snapshot.operatorLocation?.lon ?? -122.4194;

  const loadCamerasInView = async (map: maplibregl.Map) => {
    try {
      const b = map.getBounds();
      const res = await api.getFixedSensors(
        b.getSouth(),
        b.getWest(),
        b.getNorth(),
        b.getEast(),
      );
      setSensorTotal(res.totalIndexed);
      setVisibleSensors(res.features.length);
      const src = map.getSource('fixed-sensors') as maplibregl.GeoJSONSource | undefined;
      if (src) {
        src.setData({
          type: 'FeatureCollection',
          features: res.features.map((f) => ({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [f.lon, f.lat] },
            properties: {
              id: f.id,
              kind: f.kind,
              operator: f.operator ?? '',
              manufacturer: f.manufacturer ?? '',
            },
          })),
        });
      }
    } catch {
      // Non-fatal if offline or map moving rapidly
    }
  };

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: {
        version: 8,
        sources: {
          cartoDark: {
            type: 'raster',
            tiles: ['https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png'],
            tileSize: 256,
            attribution: '© OpenStreetMap · © CARTO',
          },
          'fixed-sensors': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
          'drone-trails': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
        },
        layers: [
          {
            id: 'background',
            type: 'background',
            paint: { 'background-color': '#09090b' },
          },
          {
            id: 'cartoDarkLayer',
            type: 'raster',
            source: 'cartoDark',
            paint: { 'raster-opacity': 0.85 },
          },
          {
            id: 'fixed-sensors-circle',
            type: 'circle',
            source: 'fixed-sensors',
            paint: {
              'circle-radius': 4.5,
              'circle-color': '#ef4444',
              'circle-stroke-width': 1,
              'circle-stroke-color': '#450a0a',
              'circle-opacity': 0.85,
            },
          },
          {
            id: 'drone-trails-line',
            type: 'line',
            source: 'drone-trails',
            paint: {
              'line-color': '#f59e0b',
              'line-width': 2,
              'line-dasharray': [2, 1],
            },
          },
        ],
      },
      center: [centerLon, centerLat],
      zoom: 13.8,
    });

    map.on('load', () => {
      void loadCamerasInView(map);
    });
    map.on('moveend', () => {
      void loadCamerasInView(map);
    });

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    // Clear previous HTML markers
    for (const m of markersRef.current) m.remove();
    markersRef.current = [];

    // Operator marker
    if (snapshot.operatorLocation) {
      const el = document.createElement('div');
      el.className =
        'w-4 h-4 rounded-full bg-emerald-400 border-2 border-zinc-950 shadow-[0_0_12px_#10b981]';
      el.title = `MacBook Operator (${snapshot.operatorLocation.label ?? 'Live'})`;
      const m = new maplibregl.Marker({ element: el })
        .setLngLat([snapshot.operatorLocation.lon, snapshot.operatorLocation.lat])
        .addTo(map);
      markersRef.current.push(m);
    }

    // Remote ID Drones + Operators + Trails
    const drones = snapshot.sightings.filter((s) => s.drone !== undefined);
    const trailFeatures = drones
      .filter((s) => (s.drone?.trail.length ?? 0) >= 2)
      .map((s) => ({
        type: 'Feature' as const,
        geometry: {
          type: 'LineString' as const,
          coordinates: s.drone!.trail.map((pt) => [pt.lon, pt.lat]),
        },
        properties: { uasId: s.drone!.uasId },
      }));

    const trailSrc = map.getSource('drone-trails') as maplibregl.GeoJSONSource | undefined;
    if (trailSrc && map.isStyleLoaded()) {
      trailSrc.setData({ type: 'FeatureCollection', features: trailFeatures });
    }

    for (const s of drones) {
      const d = s.drone!;
      const droneEl = document.createElement('button');
      droneEl.className =
        'px-1.5 py-0.5 rounded bg-amber-500 text-zinc-950 font-mono text-[10px] font-bold shadow-lg cursor-pointer';
      droneEl.textContent = `▲ ${d.uasId.slice(0, 8)}`;
      droneEl.onclick = () => onSelectDevice(s.key);
      const dm = new maplibregl.Marker({ element: droneEl })
        .setLngLat([d.lon, d.lat])
        .addTo(map);
      markersRef.current.push(dm);

      if (d.operatorLat !== undefined && d.operatorLon !== undefined) {
        const opEl = document.createElement('div');
        opEl.className =
          'px-1.5 py-0.5 rounded bg-purple-500/90 text-white font-mono text-[9px] border border-purple-200';
        opEl.textContent = `PILOT (${d.uasId.slice(0, 6)})`;
        const om = new maplibregl.Marker({ element: opEl })
          .setLngLat([d.operatorLon, d.operatorLat])
          .addTo(map);
        markersRef.current.push(om);
      }
    }
  }, [snapshot, onSelectDevice]);

  return (
    <div className="h-full flex flex-col relative">
      <div className="px-4 py-2 border-b border-zinc-800 bg-zinc-950/90 flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5 text-emerald-400">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" /> Operator Fix
          </span>
          <span className="flex items-center gap-1.5 text-amber-400">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-400" /> Remote ID UAS + Trail
          </span>
          <span className="flex items-center gap-1.5 text-red-400">
            <span className="w-2.5 h-2.5 rounded-full bg-red-500" /> Known Sensors/ALPR ({visibleSensors} in view / {sensorTotal.toLocaleString()} indexed)
          </span>
        </div>
        <div className="text-zinc-500">
          Drone Perimeter Alert: {snapshot.settings.dronePerimeterM}m
        </div>
      </div>
      <div ref={containerRef} className="flex-1 w-full" />
    </div>
  );
};
