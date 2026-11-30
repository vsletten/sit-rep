import React, { useCallback, useEffect, useRef, useState } from 'react';
import maplibregl, { type StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Compass, Download, LocateFixed, MapPin, Search } from 'lucide-react';
import type {
  FixedSensorFeature,
  FixedSensorKind,
  FixedSensorStats,
  LiveIncident,
  LiveStateSnapshot,
} from '@sit-rep/shared';
import { api } from '../api.ts';

type BasemapId = 'dark' | 'streets' | 'satellite';

interface LocalMapCanvasProps {
  snapshot: LiveStateSnapshot;
  incidents: LiveIncident[];
  showIncidents: boolean;
  onToggleIncidents: () => void;
  selectedKey: string | null;
  selectedIncidentId: string | null;
  focusCoords: { lat: number; lon: number; seq: number } | null;
  onSelectDevice: (key: string) => void;
  onSelectCamera: (cam: FixedSensorFeature) => void;
  onSelectIncident: (inc: LiveIncident) => void;
  onLocationUpdated: () => void;
  onViewportCenterChange: (view: {
    lat: number;
    lon: number;
    minLat: number;
    minLon: number;
    maxLat: number;
    maxLon: number;
  }) => void;
}

const SENSOR_META: Array<{
  kind: FixedSensorKind;
  label: string;
  color: string;
}> = [
  { kind: 'plate', label: 'Plate Readers', color: '#f43f5e' },
  { kind: 'camera', label: 'Cameras', color: '#f97316' },
  { kind: 'speed', label: 'Speed', color: '#38bdf8' },
  { kind: 'red', label: 'Red Light', color: '#ef4444' },
  { kind: 'gunshot', label: 'Gunshot', color: '#a855f7' },
];

const SATELLITE_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    esriImagery: {
      type: 'raster',
      tiles: [
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      ],
      tileSize: 256,
      maxzoom: 19,
      attribution: 'Tiles © Esri',
    },
    esriLabels: {
      type: 'raster',
      tiles: [
        'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
      ],
      tileSize: 256,
      maxzoom: 19,
    },
  },
  layers: [
    { id: 'sat-bg', type: 'background', paint: { 'background-color': '#070b10' } },
    { id: 'sat-imagery', type: 'raster', source: 'esriImagery', paint: { 'raster-brightness-max': 0.9 } },
    { id: 'sat-labels', type: 'raster', source: 'esriLabels', paint: { 'raster-opacity': 0.85 } },
  ],
};

function styleForBasemap(basemap: BasemapId): string | StyleSpecification {
  if (basemap === 'dark') return 'https://tiles.openfreemap.org/styles/dark';
  if (basemap === 'streets') return 'https://tiles.openfreemap.org/styles/liberty';
  return SATELLITE_STYLE;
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

function makeCameraFovWedge(lat: number, lon: number, deg: number, rangeM = 40) {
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

function applyKindFilter(map: maplibregl.Map, kinds: FixedSensorKind[]): void {
  const filter: maplibregl.FilterSpecification =
    kinds.length === 0
      ? ['==', ['get', 'kind'], '__none__']
      : ['in', ['get', 'kind'], ['literal', kinds]];
  for (const layerId of ['fixed-cameras-dot', 'fixed-cameras-halo', 'camera-cones-fill']) {
    if (map.getLayer(layerId)) {
      map.setFilter(layerId, filter);
    }
  }
}

function ensureOverlayLayers(map: maplibregl.Map): void {
  const emptyFc = { type: 'FeatureCollection' as const, features: [] };

  const kindColorExpr: maplibregl.ExpressionSpecification = [
    'match',
    ['get', 'kind'],
    'plate',
    '#f43f5e',
    'camera',
    '#f97316',
    'speed',
    '#38bdf8',
    'red',
    '#ef4444',
    'gunshot',
    '#a855f7',
    '#f97316',
  ];

  if (!map.getSource('local-zones')) {
    map.addSource('local-zones', { type: 'geojson', data: emptyFc });
    map.addLayer({
      id: 'local-zone-fill',
      type: 'fill',
      source: 'local-zones',
      paint: { 'fill-color': '#10b981', 'fill-opacity': ['get', 'fillOpacity'] },
    });
    map.addLayer({
      id: 'local-zone-line',
      type: 'line',
      source: 'local-zones',
      paint: {
        'line-color': ['get', 'stroke'],
        'line-width': 1.4,
        'line-dasharray': [4, 4],
        'line-opacity': 0.65,
      },
    });
  }

  if (!map.getSource('camera-cones')) {
    map.addSource('camera-cones', { type: 'geojson', data: emptyFc });
    map.addLayer({
      id: 'camera-cones-fill',
      type: 'fill',
      source: 'camera-cones',
      paint: { 'fill-color': kindColorExpr, 'fill-opacity': 0.22 },
    });
  }

  if (!map.getSource('fixed-cameras')) {
    map.addSource('fixed-cameras', { type: 'geojson', data: emptyFc });
    map.addLayer({
      id: 'fixed-cameras-halo',
      type: 'circle',
      source: 'fixed-cameras',
      paint: { 'circle-radius': 10, 'circle-color': kindColorExpr, 'circle-opacity': 0.2 },
    });
    map.addLayer({
      id: 'fixed-cameras-dot',
      type: 'circle',
      source: 'fixed-cameras',
      paint: {
        'circle-radius': 5,
        'circle-color': kindColorExpr,
        'circle-stroke-width': 1.5,
        'circle-stroke-color': '#09090b',
      },
    });
  }

  if (!map.getSource('pilot-tethers')) {
    map.addSource('pilot-tethers', { type: 'geojson', data: emptyFc });
    map.addLayer({
      id: 'pilot-tethers-line',
      type: 'line',
      source: 'pilot-tethers',
      paint: {
        'line-color': '#c084fc',
        'line-width': 1.6,
        'line-dasharray': [2, 3],
        'line-opacity': 0.8,
      },
    });
  }

  if (!map.getSource('drone-trails')) {
    map.addSource('drone-trails', { type: 'geojson', data: emptyFc });
    map.addLayer({
      id: 'drone-trails-line',
      type: 'line',
      source: 'drone-trails',
      paint: {
        'line-color': '#fbbf24',
        'line-width': 2.5,
        'line-dasharray': [4, 2],
      },
    });
  }

  if (!map.getSource('incident-polygons')) {
    map.addSource('incident-polygons', { type: 'geojson', data: emptyFc });
    map.addLayer({
      id: 'incident-polygons-fill',
      type: 'fill',
      source: 'incident-polygons',
      paint: {
        'fill-color': ['match', ['get', 'severity'], 'severe', '#ef4444', 'moderate', '#f59e0b', '#38bdf8'],
        'fill-opacity': 0.14,
      },
    });
    map.addLayer({
      id: 'incident-polygons-line',
      type: 'line',
      source: 'incident-polygons',
      paint: {
        'line-color': ['match', ['get', 'severity'], 'severe', '#f87171', 'moderate', '#fbbf24', '#38bdf8'],
        'line-width': 1.8,
        'line-dasharray': [3, 2],
      },
    });
  }

  if (!map.getSource('incident-closures')) {
    map.addSource('incident-closures', { type: 'geojson', data: emptyFc });
    map.addLayer({
      id: 'incident-closures-line',
      type: 'line',
      source: 'incident-closures',
      paint: {
        'line-color': '#facc15',
        'line-width': 4,
        'line-opacity': 0.9,
      },
    });
  }
}

export const LocalMapCanvas: React.FC<LocalMapCanvasProps> = ({
  snapshot,
  incidents,
  showIncidents,
  onToggleIncidents,
  selectedKey,
  selectedIncidentId,
  focusCoords,
  onSelectDevice,
  onSelectCamera,
  onSelectIncident,
  onLocationUpdated,
  onViewportCenterChange,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const incidentMarkersRef = useRef<maplibregl.Marker[]>([]);
  const camerasByIdRef = useRef<Map<string, FixedSensorFeature>>(new Map());
  const snapshotRef = useRef<LiveStateSnapshot>(snapshot);
  snapshotRef.current = snapshot;
  const incidentsRef = useRef<LiveIncident[]>(incidents);
  incidentsRef.current = incidents;
  const showIncidentsRef = useRef<boolean>(showIncidents);
  showIncidentsRef.current = showIncidents;
  const onViewportChangeRef = useRef(onViewportCenterChange);
  onViewportChangeRef.current = onViewportCenterChange;

  const [sensorStats, setSensorStats] = useState<FixedSensorStats | null>(null);
  const [visibleCount, setVisibleCount] = useState(0);
  const [enabledKinds, setEnabledKinds] = useState<FixedSensorKind[]>([
    'plate',
    'camera',
    'speed',
    'red',
    'gunshot',
  ]);
  const enabledKindsRef = useRef<FixedSensorKind[]>(enabledKinds);
  enabledKindsRef.current = enabledKinds;
  const styleReadyRef = useRef(false);
  const fetchSeqRef = useRef(0);

  const [zoomPreset, setZoomPreset] = useState<'block' | 'neighborhood' | 'district'>('block');
  const [basemap, setBasemap] = useState<BasemapId>('dark');
  const [placeQuery, setPlaceQuery] = useState('');
  const [placeBusy, setPlaceBusy] = useState(false);
  const [placeMsg, setPlaceMsg] = useState<string | null>(null);
  const [downloadingPlates, setDownloadingPlates] = useState(false);

  const centerLat = snapshot.operatorLocation?.lat ?? 37.7749;
  const centerLon = snapshot.operatorLocation?.lon ?? -122.4194;

  const syncDynamicGeoData = useCallback((map: maplibregl.Map, snap: LiveStateSnapshot) => {
    if (!styleReadyRef.current) return;
    ensureOverlayLayers(map);

    const zonesSrc = map.getSource('local-zones') as maplibregl.GeoJSONSource | undefined;
    if (zonesSrc && snap.operatorLocation) {
      const { lat, lon } = snap.operatorLocation;
      zonesSrc.setData({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: { type: 'Polygon', coordinates: [makeCirclePolygon(lat, lon, 45)] },
            properties: { stroke: '#34d399', fillOpacity: 0.08 },
          },
          {
            type: 'Feature',
            geometry: {
              type: 'Polygon',
              coordinates: [makeCirclePolygon(lat, lon, snap.settings.dronePerimeterM)],
            },
            properties: { stroke: '#38bdf8', fillOpacity: 0.02 },
          },
        ],
      });
    }

    const drones = snap.sightings.filter((s) => s.drone !== undefined);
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
          .filter((s) => s.drone?.operatorLat !== undefined && s.drone?.operatorLon !== undefined)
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
  }, []);

  const refreshCameras = useCallback(async (map: maplibregl.Map) => {
    const seq = ++fetchSeqRef.current;
    try {
      const b = map.getBounds();
      const kinds = enabledKindsRef.current;
      if (styleReadyRef.current) {
        ensureOverlayLayers(map);
        applyKindFilter(map, kinds);
      }

      if (kinds.length === 0) {
        setVisibleCount(0);
        if (styleReadyRef.current) {
          (map.getSource('fixed-cameras') as maplibregl.GeoJSONSource | undefined)?.setData({
            type: 'FeatureCollection',
            features: [],
          });
          (map.getSource('camera-cones') as maplibregl.GeoJSONSource | undefined)?.setData({
            type: 'FeatureCollection',
            features: [],
          });
        }
        return;
      }

      const res = await api.getFixedSensors(
        b.getSouth(),
        b.getWest(),
        b.getNorth(),
        b.getEast(),
        kinds,
      );
      if (seq !== fetchSeqRef.current) return;
      setSensorStats(res.stats);
      setVisibleCount(res.features.length);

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
          },
        });
        for (const deg of f.facings ?? []) {
          fovCones.push({
            type: 'Feature' as const,
            geometry: {
              type: 'Polygon' as const,
              coordinates: [makeCameraFovWedge(f.lat, f.lon, deg)],
            },
            properties: { id: f.id, kind: f.kind },
          });
        }
      }
      camerasByIdRef.current = lookup;

      if (!styleReadyRef.current) return;
      ensureOverlayLayers(map);
      applyKindFilter(map, enabledKindsRef.current);
      (map.getSource('fixed-cameras') as maplibregl.GeoJSONSource | undefined)?.setData({
        type: 'FeatureCollection',
        features: camPoints,
      });
      (map.getSource('camera-cones') as maplibregl.GeoJSONSource | undefined)?.setData({
        type: 'FeatureCollection',
        features: fovCones,
      });
    } catch {
      // Non-fatal while panning
    }
  }, []);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      attributionControl: false,
      style: styleForBasemap('dark'),
      center: [centerLon, centerLat],
      zoom: 16.4,
      pitch: 24,
    });

    const emitViewport = () => {
      const c = map.getCenter();
      const b = map.getBounds();
      onViewportChangeRef.current({
        lat: c.lat,
        lon: c.lng,
        minLat: b.getSouth(),
        minLon: b.getWest(),
        maxLat: b.getNorth(),
        maxLon: b.getEast(),
      });
    };

    const onStyleReady = () => {
      styleReadyRef.current = true;
      ensureOverlayLayers(map);
      applyKindFilter(map, enabledKindsRef.current);
      syncDynamicGeoData(map, snapshotRef.current);
      void refreshCameras(map);
      emitViewport();
    };

    map.on('style.load', onStyleReady);
    map.on('moveend', () => {
      void refreshCameras(map);
      emitViewport();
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
  }, [refreshCameras, syncDynamicGeoData]);

  // Fly smoothly to selected incident when clicked in the left deck
  useEffect(() => {
    if (!focusCoords || !mapRef.current) return;
    mapRef.current.flyTo({
      center: [focusCoords.lon, focusCoords.lat],
      zoom: Math.max(mapRef.current.getZoom(), 14.8),
      duration: 650,
    });
  }, [focusCoords?.seq]);

  // Render live incident polygons, road closure segments, and clickable badges
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    for (const m of incidentMarkersRef.current) m.remove();
    incidentMarkersRef.current = [];

    const activeList = showIncidents ? incidents : [];

    if (styleReadyRef.current) {
      ensureOverlayLayers(map);
      const polySrc = map.getSource('incident-polygons') as maplibregl.GeoJSONSource | undefined;
      if (polySrc) {
        polySrc.setData({
          type: 'FeatureCollection',
          features: activeList
            .filter((i) => i.polygon && i.polygon.length > 0)
            .map((i) => ({
              type: 'Feature' as const,
              geometry: { type: 'Polygon' as const, coordinates: i.polygon! },
              properties: { id: i.id, severity: i.severity },
            })),
        });
      }

      const closureSrc = map.getSource('incident-closures') as maplibregl.GeoJSONSource | undefined;
      if (closureSrc) {
        closureSrc.setData({
          type: 'FeatureCollection',
          features: activeList
            .filter((i) => i.endLat !== undefined && i.endLon !== undefined)
            .map((i) => ({
              type: 'Feature' as const,
              geometry: {
                type: 'LineString' as const,
                coordinates: [
                  [i.lon, i.lat],
                  [i.endLon!, i.endLat!],
                ],
              },
              properties: { id: i.id },
            })),
        });
      }
    }

    for (const inc of activeList.slice(0, 80)) {
      const isSelected = inc.id === selectedIncidentId;
      const emoji =
        inc.category === 'fire_ems'
          ? '🚒'
          : inc.category === 'traffic'
            ? '🚧'
            : inc.category === 'wildfire'
              ? '🔥'
              : inc.category === 'quake'
                ? '⚡'
                : inc.category === 'weather'
                  ? '⚠️'
                  : '📍';
      const borderColor =
        inc.category === 'fire_ems' || inc.category === 'wildfire'
          ? 'border-red-400/80 text-red-200'
          : inc.category === 'traffic'
            ? 'border-yellow-400/80 text-yellow-200'
            : 'border-sky-400/80 text-sky-200';
      const btn = document.createElement('button');
      btn.className = `px-1.5 py-0.5 rounded-lg bg-zinc-950/92 border shadow-xl text-[11px] font-medium cursor-pointer transition flex items-center gap-1 ${
        isSelected ? 'border-white scale-110 ring-2 ring-rose-400/60' : borderColor
      }`;
      btn.textContent = `${emoji} ${inc.title.slice(0, 18)}`;
      btn.title = `${inc.title} (${inc.source})`;
      btn.onclick = () => onSelectIncident(inc);
      incidentMarkersRef.current.push(
        new maplibregl.Marker({ element: btn }).setLngLat([inc.lon, inc.lat]).addTo(map),
      );
    }
  }, [incidents, showIncidents, selectedIncidentId, onSelectIncident]);

  // Immediately filter rendered MapLibre layers + refresh viewport query whenever toggles change
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (styleReadyRef.current) {
      applyKindFilter(map, enabledKinds);
    }
    void refreshCameras(map);
  }, [enabledKinds, refreshCameras]);

  const switchBasemap = (next: BasemapId) => {
    if (next === basemap) return;
    styleReadyRef.current = false;
    setBasemap(next);
    mapRef.current?.setStyle(styleForBasemap(next));
  };

  const toggleKind = (kind: FixedSensorKind) => {
    setEnabledKinds((prev) =>
      prev.includes(kind) ? prev.filter((k) => k !== kind) : [...prev, kind],
    );
  };

  const handleDownloadPlates = async () => {
    setDownloadingPlates(true);
    try {
      const res = await api.downloadPlateReaders();
      setSensorStats(res.stats);
      if (mapRef.current) void refreshCameras(mapRef.current);
    } finally {
      setDownloadingPlates(false);
    }
  };

  const handleJumpPlace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!placeQuery.trim()) return;
    setPlaceBusy(true);
    setPlaceMsg(null);
    try {
      const res = await api.geocode(placeQuery.trim());
      if (res.results.length === 0) {
        setPlaceMsg('Place not found');
        return;
      }
      const first = res.results[0];
      const shortLabel = first.displayName.split(',').slice(0, 2).join(', ');
      await api.setLocation(first.lat, first.lon, shortLabel);
      onLocationUpdated();
      mapRef.current?.flyTo({ center: [first.lon, first.lat], zoom: 15.6, pitch: 20, duration: 900 });
      setPlaceQuery('');
    } catch {
      setPlaceMsg('Lookup failed');
    } finally {
      setPlaceBusy(false);
    }
  };

  const handleUseBrowserGps = () => {
    if (!('geolocation' in navigator)) {
      setPlaceMsg('Geolocation unavailable');
      return;
    }
    setPlaceBusy(true);
    setPlaceMsg(null);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude } = pos.coords;
        await api.setLocation(latitude, longitude, 'My Current Location');
        onLocationUpdated();
        mapRef.current?.flyTo({
          center: [longitude, latitude],
          zoom: 16.4,
          pitch: 24,
          duration: 900,
        });
        setPlaceBusy(false);
      },
      () => {
        setPlaceMsg('Allow browser location or type your city');
        setPlaceBusy(false);
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    for (const m of markersRef.current) m.remove();
    markersRef.current = [];

    if (styleReadyRef.current) {
      syncDynamicGeoData(map, snapshot);
    }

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
  }, [snapshot, selectedKey, onSelectDevice, syncDynamicGeoData]);

  const flyScale = (preset: 'block' | 'neighborhood' | 'district') => {
    setZoomPreset(preset);
    const map = mapRef.current;
    if (!map) return;
    const zoom = preset === 'block' ? 17.2 : preset === 'neighborhood' ? 15.2 : 13.4;
    const pitch = preset === 'block' ? 32 : preset === 'neighborhood' ? 18 : 0;
    map.flyTo({ center: [centerLon, centerLat], zoom, pitch, duration: 700 });
  };

  return (
    <div className="relative w-full h-full overflow-hidden">
      <div ref={containerRef} className="w-full h-full" />

      {/* Top-Center Compact Jump-to-City / My Location Pill */}
      <form
        onSubmit={handleJumpPlace}
        className="absolute top-16 left-1/2 -translate-x-1/2 z-10 hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-full backdrop-blur-xl bg-zinc-950/80 border border-white/10 shadow-xl text-xs"
      >
        <Search className="w-3.5 h-3.5 text-zinc-500 ml-1" />
        <input
          type="text"
          value={placeQuery}
          onChange={(e) => setPlaceQuery(e.target.value)}
          placeholder="Jump to city, ZIP, or intersection…"
          className="w-52 bg-transparent outline-none text-zinc-100 placeholder:text-zinc-500"
        />
        <button
          type="button"
          onClick={handleUseBrowserGps}
          disabled={placeBusy}
          title="Use my browser / MacBook real location"
          className="px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/40 text-emerald-300 hover:bg-emerald-500/25 flex items-center gap-1 font-medium transition"
        >
          <MapPin className="w-3 h-3" />
          My Location
        </button>
        {placeMsg && <span className="text-amber-300 px-1.5">{placeMsg}</span>}
      </form>

      {/* Bottom-Center Interactive Color-Coded Sensor Legend & Toggles */}
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-10 hidden lg:flex items-center gap-1.5 px-2.5 py-1.5 rounded-full backdrop-blur-xl bg-zinc-950/85 border border-white/10 text-[11px] shadow-2xl">
        {SENSOR_META.map((m) => {
          const active = enabledKinds.includes(m.kind);
          const count = sensorStats?.[m.kind] ?? 0;
          if (m.kind === 'plate' && sensorStats && !sensorStats.platesLoaded) {
            return (
              <button
                key={m.kind}
                onClick={handleDownloadPlates}
                disabled={downloadingPlates}
                title="Download community License Plate Reader (Flock / ALPR) map dataset (~38MB, cached offline)"
                className="px-2.5 py-1 rounded-full bg-rose-500/15 border border-rose-400/40 text-rose-200 hover:bg-rose-500/25 flex items-center gap-1.5 transition"
              >
                <Download className="w-3 h-3" />
                {downloadingPlates ? 'Downloading ALPRs…' : 'Get Plate Readers'}
              </button>
            );
          }
          return (
            <button
              key={m.kind}
              onClick={() => toggleKind(m.kind)}
              title={`Toggle ${m.label} (${count.toLocaleString()} indexed nationwide)`}
              className={`px-2 py-1 rounded-full flex items-center gap-1.5 border transition ${
                active
                  ? 'bg-white/[0.06] border-white/15 text-zinc-100'
                  : 'border-transparent text-zinc-500 opacity-50 hover:opacity-80'
              }`}
            >
              <span
                className="w-2.5 h-2.5 rounded-full"
                style={{ backgroundColor: m.color }}
              />
              <span>{m.label}</span>
            </button>
          );
        })}
        <button
          onClick={onToggleIncidents}
          title="Toggle live first-responder dispatches, road closures, and NWS/fire/quake hazards"
          className={`px-2 py-1 rounded-full flex items-center gap-1.5 border transition ${
            showIncidents
              ? 'bg-yellow-500/15 border-yellow-400/40 text-yellow-200'
              : 'border-transparent text-zinc-500 opacity-50 hover:opacity-80'
          }`}
        >
          <span className="w-2.5 h-2.5 rounded-sm bg-yellow-400" />
          <span>Incidents ({incidents.length})</span>
        </button>
        <span className="text-zinc-500 font-mono pl-1 pr-1.5">{visibleCount} cams</span>
      </div>

      {/* Bottom-Right Basemap + Local Scale Controls */}
      <div className="absolute bottom-4 right-4 z-10 flex flex-wrap items-center justify-end gap-1.5">
        <div className="flex items-center p-1 rounded-full backdrop-blur-md bg-zinc-950/85 border border-white/10 shadow-xl text-xs">
          {(
            [
              ['dark', 'Dark'],
              ['streets', 'Streets'],
              ['satellite', 'Satellite'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => switchBasemap(id)}
              className={`px-2.5 py-1 rounded-full transition ${
                basemap === id
                  ? 'bg-sky-500/20 text-sky-300 font-medium'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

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
          onClick={() => mapRef.current?.flyTo({ center: [centerLon, centerLat], duration: 550 })}
          title="Re-center on your pin"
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
