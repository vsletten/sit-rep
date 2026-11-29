import React, { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Compass, LocateFixed } from 'lucide-react';
import type { FixedSensorFeature, LiveStateSnapshot } from '@sit-rep/shared';
import { api } from '../api.ts';

interface LocalMapCanvasProps {
  snapshot: LiveStateSnapshot;
  selectedKey: string | null;
  onSelectDevice: (key: string) => void;
  onSelectCamera: (cam: FixedSensorFeature) => void;
}

function makeCirclePolygon(lat: number, lon: number, radiusM: number, steps = 48) {
  const coords: [number, number][] = [];
  const dLat = radiusM / 111_320;
  const dLon = radiusM / (111_320 * Math.cos((lat * Math.PI) / 180));
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    coords.push([lon + Math.cos(a) * dLon, lat + Math.sin(a) * dLat]);
  }
  return coords;
}

function parseDirectionDeg(raw?: string): number | null {
  if (!raw) return null;
  const num = parseFloat(raw);
  if (Number.isFinite(num)) return ((num % 360) + 360) % 360;
  const cardinals: Record<string, number> = {
    N: 0,
    NE: 45,
    E: 90,
    SE: 135,
    S: 180,
    SW: 225,
    W: 270,
    NW: 315,
  };
  return cardinals[raw.trim().toUpperCase()] ?? null;
}

function makeCameraFovWedge(lat: number, lon: number, deg: number, rangeM = 38) {
  const dLat = rangeM / 111_320;
  const dLon = rangeM / (111_320 * Math.cos((lat * Math.PI) / 180));
  const halfAngle = 22;
  const pts: [number, number][] = [[lon, lat]];
  for (let offset = -halfAngle; offset <= halfAngle; offset += 11) {
    const rad = ((90 - (deg + offset)) * Math.PI) / 180;
    pts.push([lon + Math.cos(rad) * dLon, lat + Math.sin(rad) * dLat]);
  }
  pts.push([lon, lat]);
  return pts;
}

export const LocalMapCanvas: React.FC<LocalMapCanvasProps> = ({
  snapshot,
  selectedKey,
  onSelectDevice,
  onSelectCamera,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const camerasByIdRef = useRef<Map<string, FixedSensorFeature>>(new Map());
  const [visibleCams, setVisibleCams] = useState(0);
  const [totalCams, setTotalCams] = useState(0);
  const [zoomPreset, setZoomPreset] = useState<'block' | 'neighborhood' | 'district'>('block');

  const centerLat = snapshot.operatorLocation?.lat ?? 37.7749;
  const centerLon = snapshot.operatorLocation?.lon ?? -122.4194;

  const refreshCameras = async (map: maplibregl.Map) => {
    try {
      const b = map.getBounds();
      const res = await api.getFixedSensors(
        b.getSouth(),
        b.getWest(),
        b.getNorth(),
        b.getEast(),
      );
      setVisibleCams(res.features.length);
      setTotalCams(res.totalIndexed);

      const lookup = new Map<string, FixedSensorFeature>();
      const camPoints = [];
      const fovCones = [];

      for (const f of res.features) {
        lookup.set(f.id, f);
        camPoints.push({
          type: 'Feature' as const,
          geometry: { type: 'Point' as const, coordinates: [f.lon, f.lat] },
          properties: {
            id: f.id,
            kind: f.kind,
            operator: f.operator ?? '',
            manufacturer: f.manufacturer ?? '',
          },
        });
        const deg = parseDirectionDeg(f.direction);
        if (deg !== null) {
          fovCones.push({
            type: 'Feature' as const,
            geometry: {
              type: 'Polygon' as const,
              coordinates: [makeCameraFovWedge(f.lat, f.lon, deg)],
            },
            properties: { id: f.id },
          });
        }
      }
      camerasByIdRef.current = lookup;

      const camSrc = map.getSource('fixed-cameras') as maplibregl.GeoJSONSource | undefined;
      if (camSrc) camSrc.setData({ type: 'FeatureCollection', features: camPoints });
      const coneSrc = map.getSource('camera-cones') as maplibregl.GeoJSONSource | undefined;
      if (coneSrc) coneSrc.setData({ type: 'FeatureCollection', features: fovCones });
    } catch {
      // Non-fatal while panning
    }
  };

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      attributionControl: false,
      style: {
        version: 8,
        sources: {
          cartoDark: {
            type: 'raster',
            tiles: ['https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png'],
            tileSize: 256,
          },
          'local-zones': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
          'camera-cones': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
          'fixed-cameras': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
          'drone-trails': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
          'pilot-tethers': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
        },
        layers: [
          {
            id: 'bg',
            type: 'background',
            paint: { 'background-color': '#070b10' },
          },
          {
            id: 'carto-tiles',
            type: 'raster',
            source: 'cartoDark',
            paint: { 'raster-opacity': 0.92, 'raster-contrast': 0.08 },
          },
          {
            id: 'local-zone-fill',
            type: 'fill',
            source: 'local-zones',
            paint: {
              'fill-color': '#10b981',
              'fill-opacity': ['get', 'fillOpacity'],
            },
          },
          {
            id: 'local-zone-line',
            type: 'line',
            source: 'local-zones',
            paint: {
              'line-color': ['get', 'stroke'],
              'line-width': 1.2,
              'line-dasharray': [4, 4],
              'line-opacity': 0.5,
            },
          },
          {
            id: 'camera-cones-fill',
            type: 'fill',
            source: 'camera-cones',
            paint: {
              'fill-color': '#ef4444',
              'fill-opacity': 0.18,
            },
          },
          {
            id: 'fixed-cameras-halo',
            type: 'circle',
            source: 'fixed-cameras',
            paint: {
              'circle-radius': 10,
              'circle-color': '#ef4444',
              'circle-opacity': 0.18,
            },
          },
          {
            id: 'fixed-cameras-dot',
            type: 'circle',
            source: 'fixed-cameras',
            paint: {
              'circle-radius': 4.5,
              'circle-color': '#f87171',
              'circle-stroke-width': 1.5,
              'circle-stroke-color': '#450a0a',
            },
          },
          {
            id: 'pilot-tethers-line',
            type: 'line',
            source: 'pilot-tethers',
            paint: {
              'line-color': '#c084fc',
              'line-width': 1.5,
              'line-dasharray': [2, 3],
              'line-opacity': 0.75,
            },
          },
          {
            id: 'drone-trails-line',
            type: 'line',
            source: 'drone-trails',
            paint: {
              'line-color': '#fbbf24',
              'line-width': 2.5,
              'line-dasharray': [4, 2],
            },
          },
        ],
      },
      center: [centerLon, centerLat],
      zoom: 16.4, // Highly local street-block scale!
      pitch: 24,
    });

    map.on('load', () => {
      void refreshCameras(map);
    });
    map.on('moveend', () => {
      void refreshCameras(map);
    });
    map.on('click', 'fixed-cameras-dot', (e) => {
      const id = e.features?.[0]?.properties?.id;
      if (typeof id === 'string') {
        const cam = camerasByIdRef.current.get(id);
        if (cam) onSelectCamera(cam);
      }
    });
    map.on('mouseenter', 'fixed-cameras-dot', () => {
      map.getCanvas().style.cursor = 'pointer';
    });
    map.on('mouseleave', 'fixed-cameras-dot', () => {
      map.getCanvas().style.cursor = '';
    });

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Update dynamic overlays (operator real accuracy/range rings + drones + pilot tethers)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    for (const m of markersRef.current) m.remove();
    markersRef.current = [];

    const updateGeoSources = () => {
      if (!map.isStyleLoaded()) return;

      // Real geographic reference circles around operator: 40m immediate block & drone watch perimeter
      const zonesSrc = map.getSource('local-zones') as maplibregl.GeoJSONSource | undefined;
      if (zonesSrc && snapshot.operatorLocation) {
        const { lat, lon } = snapshot.operatorLocation;
        zonesSrc.setData({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Polygon', coordinates: [makeCirclePolygon(lat, lon, 45)] },
              properties: { stroke: '#34d399', fillOpacity: 0.06 },
            },
            {
              type: 'Feature',
              geometry: {
                type: 'Polygon',
                coordinates: [makeCirclePolygon(lat, lon, snapshot.settings.dronePerimeterM)],
              },
              properties: { stroke: '#38bdf8', fillOpacity: 0.015 },
            },
          ],
        });
      }

      const drones = snapshot.sightings.filter((s) => s.drone !== undefined);
      const trailSrc = map.getSource('drone-trails') as maplibregl.GeoJSONSource | undefined;
      if (trailSrc) {
        trailSrc.setData({
          type: 'FeatureCollection',
          features: drones
            .filter((s) => (s.drone?.trail.length ?? 0) >= 2)
            .map((s) => ({
              type: 'Feature' as const,
              geometry: {
                type: 'LineString' as const,
                coordinates: s.drone!.trail.map((pt) => [pt.lon, pt.lat]),
              },
              properties: { uasId: s.drone!.uasId },
            })),
        });
      }

      const tetherSrc = map.getSource('pilot-tethers') as maplibregl.GeoJSONSource | undefined;
      if (tetherSrc) {
        tetherSrc.setData({
          type: 'FeatureCollection',
          features: drones
            .filter(
              (s) => s.drone?.operatorLat !== undefined && s.drone?.operatorLon !== undefined,
            )
            .map((s) => ({
              type: 'Feature' as const,
              geometry: {
                type: 'LineString' as const,
                coordinates: [
                  [s.drone!.lon, s.drone!.lat],
                  [s.drone!.operatorLon!, s.drone!.operatorLat!],
                ],
              },
              properties: {},
            })),
        });
      }
    };

    if (map.isStyleLoaded()) {
      updateGeoSources();
    } else {
      map.once('load', updateGeoSources);
    }

    // Operator Beacon
    if (snapshot.operatorLocation) {
      const wrap = document.createElement('div');
      wrap.className = 'relative flex items-center justify-center';
      wrap.innerHTML = `
        <span class="absolute w-8 h-8 rounded-full bg-emerald-400/25 animate-ping"></span>
        <span class="relative w-4 h-4 rounded-full bg-emerald-400 border-2 border-zinc-950 shadow-[0_0_16px_#10b981]"></span>
      `;
      wrap.title = `Your MacBook (${snapshot.operatorLocation.label ?? 'Live Position'})`;
      const m = new maplibregl.Marker({ element: wrap })
        .setLngLat([snapshot.operatorLocation.lon, snapshot.operatorLocation.lat])
        .addTo(map);
      markersRef.current.push(m);
    }

    // Drones & Pilots
    const drones = snapshot.sightings.filter((s) => s.drone !== undefined);
    for (const s of drones) {
      const d = s.drone!;
      const isSelected = s.key === selectedKey;
      const droneBtn = document.createElement('button');
      droneBtn.className = `px-2 py-0.5 rounded-full font-mono text-[11px] font-bold shadow-xl cursor-pointer transition border ${
        isSelected
          ? 'bg-amber-400 text-zinc-950 border-white scale-110'
          : 'bg-zinc-950/90 text-amber-300 border-amber-400/70 hover:bg-amber-400 hover:text-zinc-950'
      }`;
      droneBtn.textContent = `✈ ${d.altM !== undefined ? `${Math.round(d.altM)}m` : 'UAS'}`;
      droneBtn.onclick = () => onSelectDevice(s.key);
      markersRef.current.push(
        new maplibregl.Marker({ element: droneBtn }).setLngLat([d.lon, d.lat]).addTo(map),
      );

      if (d.operatorLat !== undefined && d.operatorLon !== undefined) {
        const pilotEl = document.createElement('button');
        pilotEl.className =
          'px-2 py-0.5 rounded-full bg-purple-950/90 text-purple-200 border border-purple-400/70 font-mono text-[10px] shadow-lg cursor-pointer';
        pilotEl.textContent = 'Pilot';
        pilotEl.onclick = () => onSelectDevice(s.key);
        markersRef.current.push(
          new maplibregl.Marker({ element: pilotEl })
            .setLngLat([d.operatorLon, d.operatorLat])
            .addTo(map),
        );
      }
    }
  }, [snapshot, selectedKey, onSelectDevice]);

  const flyScale = (preset: 'block' | 'neighborhood' | 'district') => {
    setZoomPreset(preset);
    const map = mapRef.current;
    if (!map) return;
    const zoom = preset === 'block' ? 17.2 : preset === 'neighborhood' ? 15.2 : 13.4;
    const pitch = preset === 'block' ? 32 : preset === 'neighborhood' ? 18 : 0;
    map.flyTo({ center: [centerLon, centerLat], zoom, pitch, duration: 700 });
  };

  const recenter = () => {
    mapRef.current?.flyTo({ center: [centerLon, centerLat], duration: 550 });
  };

  return (
    <div className="relative w-full h-full overflow-hidden">
      <div ref={containerRef} className="w-full h-full" />

      {/* Bottom Center Clean Map Legend */}
      <div className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 hidden md:flex items-center gap-4 px-3.5 py-1.5 rounded-full backdrop-blur-md bg-zinc-950/80 border border-white/10 text-xs text-zinc-300 shadow-xl">
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" />
          Your Mac (45m ring)
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-red-400" />
          Mapped Cameras ({visibleCams} here · {totalCams.toLocaleString()} total)
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-amber-400" />
          Drones & Pilots
        </span>
      </div>

      {/* Bottom-Right Local Scale Selector */}
      <div className="absolute bottom-4 right-4 flex items-center gap-1.5">
        <div className="flex items-center p-1 rounded-full backdrop-blur-md bg-zinc-950/85 border border-white/10 shadow-xl text-xs">
          {(['block', 'neighborhood', 'district'] as const).map((p) => (
            <button
              key={p}
              onClick={() => flyScale(p)}
              className={`px-2.5 py-1 rounded-full capitalize transition ${
                zoomPreset === p
                  ? 'bg-emerald-500/20 text-emerald-300 font-medium'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              {p}
            </button>
          ))}
        </div>
        <button
          onClick={recenter}
          title="Re-center on your MacBook"
          className="p-2 rounded-full backdrop-blur-md bg-zinc-950/85 border border-white/10 text-zinc-300 hover:text-emerald-300 hover:border-emerald-500/40 shadow-xl"
        >
          <LocateFixed className="w-4 h-4" />
        </button>
        <button
          onClick={() => mapRef.current?.easeTo({ bearing: 0, pitch: 0, duration: 400 })}
          title="Reset north & flat view"
          className="p-2 rounded-full backdrop-blur-md bg-zinc-950/85 border border-white/10 text-zinc-300 hover:text-zinc-100 shadow-xl"
        >
          <Compass className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
