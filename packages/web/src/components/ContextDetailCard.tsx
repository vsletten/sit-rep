import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  ChevronDown,
  ChevronRight,
  Crosshair,
  ExternalLink,
  Footprints,
  Plane,
  Radio,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Video,
  X,
} from 'lucide-react';
import type {
  CoTravelerFinding,
  FixedSensorFeature,
  LiveIncident,
  LiveTrafficCamera,
  NetworkIntegrityStatus,
  OverheadAircraft,
  Sighting,
} from '@sit-rep/shared';
import {
  getCloseness,
  humanTitle,
  whatIsThis,
  whyHighlighted,
} from '../humanize.ts';
import { api, type LlmResponse } from '../api.ts';

interface ContextDetailCardProps {
  sighting: Sighting | null;
  selectedCamera: FixedSensorFeature | null;
  selectedLiveCam: LiveTrafficCamera | null;
  selectedIncident: LiveIncident | null;
  selectedAircraft: OverheadAircraft | null;
  networkIntegrity: NetworkIntegrityStatus | null;
  showNetworkDetail: boolean;
  coTravelers: CoTravelerFinding[];
  analystOutput: LlmResponse | null;
  analystLoading: boolean;
  onClose: () => void;
  onAskAi: (key: string) => void;
  onHunt: () => void;
  onSelectLiveCam: (cam: LiveTrafficCamera) => void;
  onProbeNetwork: () => void;
  onRefresh: () => void;
}

export const ContextDetailCard: React.FC<ContextDetailCardProps> = ({
  sighting,
  selectedCamera,
  selectedLiveCam,
  selectedIncident,
  selectedAircraft,
  networkIntegrity,
  showNetworkDetail,
  coTravelers,
  analystOutput,
  analystLoading,
  onClose,
  onAskAi,
  onHunt,
  onSelectLiveCam,
  onProbeNetwork,
  onRefresh,
}) => {
  const [showTech, setShowTech] = useState(false);
  const [alias, setAlias] = useState('');
  const [notes, setNotes] = useState('');
  const [camBust, setCamBust] = useState(() => Date.now());
  const [camImgError, setCamImgError] = useState(false);
  const [nearestCam, setNearestCam] = useState<LiveTrafficCamera | null>(null);
  const [probingNet, setProbingNet] = useState(false);

  useEffect(() => {
    setShowTech(false);
    setAlias(sighting?.customName ?? '');
    setNotes(sighting?.observerNote ?? '');
    setCamBust(Date.now());
    setCamImgError(false);
  }, [
    sighting?.key,
    selectedCamera?.id,
    selectedLiveCam?.id,
    selectedIncident?.id,
    selectedAircraft?.hex,
    showNetworkDetail,
  ]);

  // Auto-refresh live traffic camera snapshot every 25s while viewing
  useEffect(() => {
    if (!selectedLiveCam) return;
    const id = window.setInterval(() => {
      setCamBust(Date.now());
      setCamImgError(false);
    }, 25_000);
    return () => window.clearInterval(id);
  }, [selectedLiveCam?.id]);

  // Look up nearest live traffic camera whenever an incident is selected
  useEffect(() => {
    if (!selectedIncident) {
      setNearestCam(null);
      return;
    }
    let cancelled = false;
    setNearestCam(null);
    void api
      .getNearestLiveCamera(selectedIncident.lat, selectedIncident.lon, 3.5)
      .then((res) => {
        if (!cancelled) setNearestCam(res.camera);
      })
      .catch(() => {
        if (!cancelled) setNearestCam(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedIncident?.id]);

  if (
    !sighting &&
    !selectedCamera &&
    !selectedLiveCam &&
    !selectedIncident &&
    !selectedAircraft &&
    !showNetworkDetail &&
    !analystOutput &&
    !analystLoading
  ) {
    return null;
  }

  const coTravelerMatch = sighting
    ? coTravelers.find((c) => c.deviceKey === sighting.key) ?? null
    : null;

  const handleToggleMine = async () => {
    if (!sighting) return;
    await api.annotateDevice({ key: sighting.key, mine: !sighting.mine });
    onRefresh();
  };

  const handleSaveMeta = async () => {
    if (!sighting) return;
    await api.annotateDevice({
      key: sighting.key,
      customName: alias,
      observerNote: notes,
    });
    onRefresh();
  };

  const handleProbeNet = async () => {
    setProbingNet(true);
    try {
      await onProbeNetwork();
    } finally {
      setProbingNet(false);
    }
  };

  return (
    <aside className="absolute top-16 right-4 bottom-16 z-20 w-96 max-w-[calc(100vw-2rem)] rounded-2xl backdrop-blur-xl bg-zinc-950/90 border border-white/10 shadow-2xl flex flex-col overflow-hidden text-xs">
      {/* Header */}
      <div className="px-4 py-3 border-b border-white/10 flex items-start justify-between gap-3">
        {selectedLiveCam ? (
          <div>
            <div className="text-[11px] font-medium flex items-center gap-1.5 text-cyan-300">
              <Video className="w-3.5 h-3.5" />
              {selectedLiveCam.source}
              {selectedLiveCam.direction ? ` · Facing ${selectedLiveCam.direction}` : ''}
            </div>
            <h3 className="text-base font-bold text-zinc-100 mt-0.5 leading-snug">
              {selectedLiveCam.name}
            </h3>
          </div>
        ) : selectedAircraft ? (
          <div>
            <div
              className={`text-[11px] font-medium flex items-center gap-1.5 ${
                selectedAircraft.isCircling
                  ? 'text-rose-400'
                  : selectedAircraft.isInteresting
                    ? 'text-amber-300'
                    : 'text-sky-300'
              }`}
            >
              <Plane className="w-3.5 h-3.5" />
              {selectedAircraft.isCircling
                ? 'Circling / Loitering Overhead'
                : selectedAircraft.isInteresting
                  ? 'Flagged Overhead Aircraft'
                  : 'Low-Altitude Overhead Aircraft'}
            </div>
            <h3 className="text-base font-bold text-zinc-100 mt-0.5 leading-snug">
              {selectedAircraft.callsign}
              {selectedAircraft.operator ? ` · ${selectedAircraft.operator}` : ''}
            </h3>
          </div>
        ) : showNetworkDetail && networkIntegrity ? (
          <div>
            <div
              className={`text-[11px] font-medium flex items-center gap-1.5 ${
                networkIntegrity.status === 'alert'
                  ? 'text-rose-400'
                  : networkIntegrity.status === 'warn'
                    ? 'text-amber-300'
                    : 'text-emerald-400'
              }`}
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              Network Integrity & Hostile Wi-Fi Guard
            </div>
            <h3 className="text-base font-bold text-zinc-100 mt-0.5 leading-snug">
              {networkIntegrity.status === 'alert'
                ? 'Anomaly Detected'
                : networkIntegrity.status === 'warn'
                  ? 'Caution Advised'
                  : 'Connection Looks Clean'}
            </h3>
          </div>
        ) : selectedIncident ? (
          <div>
            <div
              className={`text-[11px] font-medium flex items-center gap-1.5 ${
                selectedIncident.category === 'tfr' || selectedIncident.severity === 'severe'
                  ? 'text-red-400'
                  : selectedIncident.category === 'traffic'
                    ? 'text-amber-300'
                    : 'text-sky-300'
              }`}
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              {selectedIncident.category === 'fire_ems'
                ? 'Live First Responder Dispatch'
                : selectedIncident.category === 'traffic'
                  ? 'Road Closure / Traffic Incident'
                  : selectedIncident.category === 'power'
                    ? 'Live Utility Power Outage'
                    : selectedIncident.category === 'tfr'
                      ? 'FAA Airspace Restriction (TFR)'
                      : selectedIncident.category === 'wildfire'
                        ? 'Active Fire Incident'
                        : selectedIncident.category === 'quake'
                          ? 'Seismic Activity'
                          : selectedIncident.category === 'weather'
                            ? 'NWS Active Hazard Alert'
                            : 'Local Incident Report'}
            </div>
            <h3 className="text-base font-bold text-zinc-100 mt-0.5 leading-snug">
              {selectedIncident.title}
            </h3>
          </div>
        ) : selectedCamera ? (
          <div>
            <div
              className="text-[11px] font-medium flex items-center gap-1.5"
              style={{
                color:
                  selectedCamera.kind === 'plate'
                    ? '#fb7185'
                    : selectedCamera.kind === 'speed'
                      ? '#38bdf8'
                      : selectedCamera.kind === 'gunshot'
                        ? '#c084fc'
                        : selectedCamera.kind === 'red'
                          ? '#f87171'
                          : '#fb923c',
              }}
            >
              <Camera className="w-3.5 h-3.5" />
              {selectedCamera.kind === 'plate'
                ? 'License Plate Reader (ALPR)'
                : selectedCamera.kind === 'speed'
                  ? 'Speed Enforcement Camera'
                  : selectedCamera.kind === 'red'
                    ? 'Red-Light Traffic Camera'
                    : selectedCamera.kind === 'gunshot'
                      ? 'Acoustic Gunshot Detector'
                      : 'Mapped Street Camera (OSM)'}
            </div>
            <h3 className="text-base font-bold text-zinc-100 mt-0.5">
              {selectedCamera.brand ||
                selectedCamera.operator ||
                selectedCamera.manufacturer ||
                (selectedCamera.kind === 'plate'
                  ? 'Automated Plate Reader'
                  : selectedCamera.kind === 'gunshot'
                    ? 'Gunshot Sensor'
                    : selectedCamera.kind === 'speed'
                      ? 'Speed Camera'
                      : selectedCamera.kind === 'red'
                        ? 'Red-Light Camera'
                        : 'Surveillance Camera')}
            </h3>
          </div>
        ) : sighting ? (
          <div>
            <div className="flex items-center gap-2 text-[11px] font-medium">
              <span
                className={
                  sighting.extraAttention && !sighting.mine
                    ? 'text-amber-400'
                    : 'text-emerald-400'
                }
              >
                ● {getCloseness(sighting).label}
              </span>
              <span className="text-zinc-500">·</span>
              <span className="text-zinc-400">
                {sighting.kind === 'WIFI'
                  ? 'Wi-Fi'
                  : sighting.kind === 'BLE'
                    ? 'Bluetooth'
                    : sighting.kind === 'LAN'
                      ? 'Your Network'
                      : '802.11 Sweep'}
              </span>
            </div>
            <h3 className="text-base font-bold text-zinc-100 mt-0.5 leading-snug">
              {humanTitle(sighting)}
            </h3>
          </div>
        ) : (
          <div>
            <div className="text-[11px] font-medium text-emerald-400">✦ AI Situation Brief</div>
            <h3 className="text-base font-bold text-zinc-100 mt-0.5">Analyst Readout</h3>
          </div>
        )}

        <button
          onClick={onClose}
          className="p-1 rounded-full border border-white/10 text-zinc-400 hover:text-zinc-100 shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* Live DOT Traffic Camera Viewer */}
        {selectedLiveCam && (
          <div className="space-y-3">
            <div className="rounded-xl overflow-hidden bg-black border border-cyan-500/30 relative">
              {!camImgError ? (
                <img
                  src={api.cameraImageProxyUrl(selectedLiveCam.imageUrl, camBust)}
                  alt={selectedLiveCam.name}
                  onError={() => setCamImgError(true)}
                  className="w-full h-52 object-cover bg-zinc-900"
                />
              ) : (
                <div className="h-44 flex flex-col items-center justify-center text-zinc-400 p-4 text-center gap-2">
                  <Video className="w-6 h-6 text-zinc-600" />
                  <span>Live snapshot temporarily unavailable from DOT server.</span>
                </div>
              )}
              <div className="px-3 py-1.5 bg-zinc-950/90 border-t border-white/10 flex items-center justify-between text-[11px]">
                <span className="text-cyan-300 flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse" />
                  Auto-refreshes every 25s
                </span>
                <button
                  onClick={() => {
                    setCamBust(Date.now());
                    setCamImgError(false);
                  }}
                  className="text-zinc-300 hover:text-white flex items-center gap-1"
                >
                  <RefreshCw className="w-3 h-3" /> Refresh
                </button>
              </div>
            </div>

            {selectedLiveCam.streamUrl && (
              <a
                href={selectedLiveCam.streamUrl}
                target="_blank"
                rel="noreferrer"
                className="w-full py-2 px-3 rounded-xl bg-cyan-500/15 border border-cyan-400/50 hover:bg-cyan-500/25 text-cyan-200 font-medium flex items-center justify-center gap-1.5"
              >
                <Video className="w-3.5 h-3.5" /> Open Live Motion Stream (HLS)
              </a>
            )}

            <div className="p-3 rounded-xl bg-black/30 border border-white/10 font-mono text-[11px] space-y-1 text-zinc-300">
              <div>Source: {selectedLiveCam.source}</div>
              {selectedLiveCam.road && <div>Corridor: {selectedLiveCam.road}</div>}
              {selectedLiveCam.direction && <div>Facing: {selectedLiveCam.direction}</div>}
              {selectedLiveCam.distanceKm !== undefined && (
                <div>Distance from view center: {selectedLiveCam.distanceKm} km</div>
              )}
              <div className="text-zinc-500">
                Coords: {selectedLiveCam.lat.toFixed(5)}, {selectedLiveCam.lon.toFixed(5)}
              </div>
            </div>
          </div>
        )}

        {/* Overhead Aircraft Inspector */}
        {selectedAircraft && (
          <div className="space-y-3">
            {selectedAircraft.flagTags.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {selectedAircraft.flagTags.map((tag) => (
                  <span
                    key={tag}
                    className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                      tag === 'Circling' || tag.includes('Emergency') || tag.includes('Gov')
                        ? 'bg-rose-500/15 border-rose-400/50 text-rose-200'
                        : 'bg-amber-500/15 border-amber-400/50 text-amber-200'
                    }`}
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}

            {selectedAircraft.isCircling && (
              <div className="p-3 rounded-xl bg-rose-500/12 border border-rose-400/40 text-rose-100 leading-relaxed">
                <strong>Orbiting pattern detected:</strong> This aircraft has turned{' '}
                <strong>{selectedAircraft.cumulativeTurnDeg}°</strong> inside a tight local box —
                characteristic of air support, news coverage, or aerial surveillance holding overhead.
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
              <div className="p-2.5 rounded-xl bg-white/[0.04] border border-white/10">
                <div className="text-zinc-500 text-[10px]">ALTITUDE</div>
                <div className="text-zinc-100 font-semibold mt-0.5">
                  {selectedAircraft.altFt !== null
                    ? `${selectedAircraft.altFt.toLocaleString()} ft`
                    : 'Unknown'}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-white/[0.04] border border-white/10">
                <div className="text-zinc-500 text-[10px]">SPEED / HEADING</div>
                <div className="text-zinc-100 font-semibold mt-0.5">
                  {selectedAircraft.groundSpeedKt !== null
                    ? `${selectedAircraft.groundSpeedKt} kt`
                    : '—'}{' '}
                  ·{' '}
                  {selectedAircraft.trackDeg !== null
                    ? `${Math.round(selectedAircraft.trackDeg)}°`
                    : '—'}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-white/[0.04] border border-white/10">
                <div className="text-zinc-500 text-[10px]">DISTANCE</div>
                <div className="text-zinc-100 font-semibold mt-0.5">
                  {selectedAircraft.distanceKm} km away
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-white/[0.04] border border-white/10">
                <div className="text-zinc-500 text-[10px]">SQUAWK / ICAO</div>
                <div className="text-zinc-100 font-semibold mt-0.5">
                  {selectedAircraft.squawk ?? '—'} · {selectedAircraft.hex}
                </div>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-black/30 border border-white/10 font-mono text-[11px] space-y-1 text-zinc-300">
              {selectedAircraft.operator && <div>Operator: {selectedAircraft.operator}</div>}
              {selectedAircraft.registration && (
                <div>Registration: {selectedAircraft.registration}</div>
              )}
              {selectedAircraft.aircraftType && (
                <div>Airframe: {selectedAircraft.aircraftType}</div>
              )}
              {selectedAircraft.verticalRateFpm !== null && (
                <div>Vertical Rate: {selectedAircraft.verticalRateFpm} fpm</div>
              )}
              <div>Track samples: {selectedAircraft.trail.length} pts</div>
            </div>

            <a
              href={`https://globe.adsb.lol/?icao=${selectedAircraft.hex.toLowerCase()}`}
              target="_blank"
              rel="noreferrer"
              className="w-full py-2 px-3 rounded-xl bg-white/[0.04] border border-white/15 hover:border-white/30 text-zinc-200 font-medium flex items-center justify-center gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5" /> Track Full History on ADSB.lol
            </a>
          </div>
        )}

        {/* Network Integrity & Hostile Wi-Fi Guard Detail */}
        {showNetworkDetail && networkIntegrity && (
          <div className="space-y-3">
            {networkIntegrity.issues.length > 0 ? (
              <div className="p-3 rounded-xl bg-rose-500/12 border border-rose-400/40 space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-rose-300">
                  Active Findings
                </div>
                {networkIntegrity.issues.map((iss, i) => (
                  <div key={i} className="text-rose-100 leading-snug">
                    • {iss}
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-400/30 text-emerald-100 leading-relaxed">
                No DNS private-IP hijacking, captive portal interception, Karma/Pineapple multi-SSID
                beacons, or unexpected egress drops detected.
              </div>
            )}

            <div className="p-3 rounded-xl bg-black/30 border border-white/10 font-mono text-[11px] space-y-1.5 text-zinc-300">
              <div>
                VPN Tunnel:{' '}
                <span
                  className={
                    networkIntegrity.vpnInterfaceActive ? 'text-emerald-300' : 'text-zinc-400'
                  }
                >
                  {networkIntegrity.vpnInterfaceActive ? 'Active (utun/wg)' : 'Not detected'}
                </span>
              </div>
              <div>
                Public Egress: {networkIntegrity.publicIp ?? 'Unknown'}
                {networkIntegrity.publicOrg ? ` (${networkIntegrity.publicOrg})` : ''}
              </div>
              {networkIntegrity.publicCity && (
                <div>
                  Egress Region: {networkIntegrity.publicCity}
                  {networkIntegrity.publicCountry ? `, ${networkIntegrity.publicCountry}` : ''}
                </div>
              )}
              <div>
                System DNS:{' '}
                {networkIntegrity.dnsServers.length > 0
                  ? networkIntegrity.dnsServers.join(', ')
                  : 'Default'}
              </div>
              <div>
                DNS Canary Check:{' '}
                {networkIntegrity.dnsHijackSuspected ? 'HIJACK SUSPECTED' : 'Clean'}
              </div>
              <div>
                Captive Portal:{' '}
                {networkIntegrity.captivePortalSuspected ? 'Intercepted' : 'None'}
              </div>
              <div>Karma / Rogue AP Flags: {networkIntegrity.karmaAlertsCount}</div>
            </div>

            <button
              onClick={handleProbeNet}
              disabled={probingNet}
              className="w-full py-2 px-3 rounded-xl bg-emerald-500/15 border border-emerald-400/40 hover:bg-emerald-500/25 text-emerald-200 font-medium flex items-center justify-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${probingNet ? 'animate-spin' : ''}`} />
              {probingNet ? 'Probing DNS & Egress…' : 'Re-Check Network Now'}
            </button>
          </div>
        )}

        {/* Live Incident Inspector */}
        {selectedIncident && (
          <div className="space-y-3">
            <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10 space-y-1">
              <div className="text-[11px] uppercase tracking-wider font-semibold text-zinc-400">
                Incident Summary
              </div>
              <p className="text-zinc-200 leading-relaxed">{selectedIncident.summary}</p>
            </div>

            {/* Nearest Live Traffic Camera Preview for Visual Verification */}
            {nearestCam && (
              <div className="rounded-xl overflow-hidden bg-black/50 border border-cyan-500/35">
                <div className="px-3 py-2 bg-cyan-500/10 border-b border-cyan-500/25 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-cyan-200 flex items-center gap-1.5 truncate">
                    <Video className="w-3.5 h-3.5 shrink-0" />
                    Nearest Live Cam ({nearestCam.distanceKm} km)
                  </span>
                  <button
                    onClick={() => onSelectLiveCam(nearestCam)}
                    className="text-[11px] text-cyan-300 hover:text-white shrink-0 font-medium"
                  >
                    Expand →
                  </button>
                </div>
                <img
                  src={api.cameraImageProxyUrl(nearestCam.imageUrl, camBust)}
                  alt={nearestCam.name}
                  className="w-full h-36 object-cover bg-zinc-900 cursor-pointer"
                  onClick={() => onSelectLiveCam(nearestCam)}
                />
                <div className="px-3 py-1.5 text-[11px] text-zinc-400 truncate">
                  {nearestCam.name} · {nearestCam.source}
                </div>
              </div>
            )}

            {/* One-Click OpenMHz / Broadcastify Live Scanner Audio for 911 Dispatches */}
            {selectedIncident.scannerLinks && selectedIncident.scannerLinks.length > 0 && (
              <div className="p-3 rounded-xl bg-rose-500/8 border border-rose-500/25 space-y-2">
                <div className="text-[11px] uppercase tracking-wider font-semibold text-rose-300 flex items-center gap-1.5">
                  <Radio className="w-3.5 h-3.5" /> Listen to Local Radio Dispatch
                </div>
                <div className="space-y-1.5">
                  {selectedIncident.scannerLinks.map((lnk) => (
                    <a
                      key={lnk.url}
                      href={lnk.url}
                      target="_blank"
                      rel="noreferrer"
                      className="w-full py-1.5 px-3 rounded-lg bg-zinc-950/70 border border-white/10 hover:border-rose-400/50 text-zinc-200 font-medium flex items-center justify-between gap-2 transition"
                    >
                      <span className="truncate">{lnk.label}</span>
                      <ExternalLink className="w-3 h-3 text-rose-300 shrink-0" />
                    </a>
                  ))}
                </div>
              </div>
            )}

            <div className="p-3 rounded-xl bg-black/30 border border-white/10 font-mono text-[11px] space-y-1 text-zinc-300">
              <div>Source: {selectedIncident.source}</div>
              <div>Severity: {selectedIncident.severity.toUpperCase()}</div>
              {selectedIncident.address && <div>Location: {selectedIncident.address}</div>}
              {selectedIncident.distanceKm !== undefined && (
                <div>Distance from view center: {selectedIncident.distanceKm} km</div>
              )}
              <div>Reported: {new Date(selectedIncident.reportedAt).toLocaleString()}</div>
              <div className="text-zinc-500">
                Coords: {selectedIncident.lat.toFixed(5)}, {selectedIncident.lon.toFixed(5)}
              </div>
            </div>
            {selectedIncident.url && (
              <a
                href={selectedIncident.url}
                target="_blank"
                rel="noreferrer"
                className="w-full py-2 px-3 rounded-xl bg-white/[0.04] border border-white/15 hover:border-white/30 text-zinc-200 font-medium flex items-center justify-center gap-1.5"
              >
                <ExternalLink className="w-3.5 h-3.5" /> Open Official Feed Record
              </a>
            )}
          </div>
        )}

        {/* Fixed Surveillance Camera / ALPR Inspector */}
        {selectedCamera && (
          <div className="space-y-3">
            <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10 space-y-1">
              <div className="text-[11px] uppercase tracking-wider font-semibold text-zinc-400">
                What is this?
              </div>
              <p className="text-zinc-200 leading-relaxed">
                {selectedCamera.kind === 'plate'
                  ? 'An Automated License Plate Reader (ALPR), such as a Flock Safety or Vigilant roadside camera, logged in the community plate-reader dataset. Colored wedges show its recorded viewing direction(s).'
                  : selectedCamera.kind === 'gunshot'
                    ? 'An acoustic gunshot detection microphone (such as ShotSpotter) mapped in OpenStreetMap. Acoustic sensors listen omnidirectionally and have no camera facing cone.'
                    : selectedCamera.kind === 'speed'
                      ? 'A fixed roadside speed-enforcement camera mapped in OpenStreetMap.'
                      : selectedCamera.kind === 'red'
                        ? 'An intersection red-light enforcement camera mapped in OpenStreetMap.'
                        : 'A fixed street-mounted surveillance camera mapped by OpenStreetMap contributors. The colored wedge (when shown) indicates its recorded facing direction.'}
              </p>
            </div>
            <div className="p-3 rounded-xl bg-black/30 border border-white/10 font-mono text-[11px] space-y-1 text-zinc-300">
              <div>Category: {selectedCamera.kind.toUpperCase()}</div>
              {selectedCamera.brand && <div>Brand: {selectedCamera.brand}</div>}
              {selectedCamera.operator && <div>Operator: {selectedCamera.operator}</div>}
              {selectedCamera.manufacturer && (
                <div>Manufacturer: {selectedCamera.manufacturer}</div>
              )}
              {selectedCamera.direction && <div>Facing: {selectedCamera.direction}</div>}
              <div className="text-zinc-500">
                Coords: {selectedCamera.lat.toFixed(5)}, {selectedCamera.lon.toFixed(5)}
              </div>
            </div>
            <div className="text-[11px] text-zinc-500 leading-relaxed">
              Private surveillance & ALPR cameras do not expose public streams. Toggle{' '}
              <span className="text-cyan-300">Live Cams</span> in the bottom bar to view public DOT
              traffic cameras.
            </div>
          </div>
        )}

        {/* RF / LAN Sighting Inspector */}
        {sighting && (
          <>
            {coTravelerMatch && (
              <div className="p-3 rounded-xl bg-rose-500/12 border border-rose-400/45 space-y-1.5">
                <div className="text-[11px] uppercase tracking-wider font-semibold text-rose-300 flex items-center gap-1.5">
                  <Footprints className="w-3.5 h-3.5" /> Chasing Your Tail · Co-Traveler Alert
                </div>
                <p className="text-rose-100 leading-relaxed">
                  Heard alongside you across <strong>{coTravelerMatch.distinctPlaces} distinct locations</strong>{' '}
                  spanning <strong>{(coTravelerMatch.maxSpreadMeters / 1000).toFixed(1)} km</strong>.
                </p>
                <div className="space-y-0.5 font-mono text-[10px] text-rose-200/80 pt-1">
                  {coTravelerMatch.places.slice(0, 4).map((pl) => (
                    <div key={pl.placeKey}>
                      • {pl.label ?? `${pl.lat.toFixed(4)}, ${pl.lon.toFixed(4)}`} (
                      {new Date(pl.seenAt).toLocaleTimeString()})
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Visual Closeness Bar */}
            {sighting.rssi !== null && (
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-zinc-200">
                    Signal Loudness: {getCloseness(sighting).label}
                  </span>
                  <div className="flex items-end gap-1 h-4">
                    {[1, 2, 3, 4].map((b) => (
                      <span
                        key={b}
                        className={`w-1.5 rounded-sm ${
                          b <= getCloseness(sighting).bars
                            ? sighting.extraAttention && !sighting.mine
                              ? 'bg-amber-400'
                              : 'bg-emerald-400'
                            : 'bg-zinc-700'
                        }`}
                        style={{ height: `${b * 25}%` }}
                      />
                    ))}
                  </div>
                </div>
                <p className="text-[11px] text-zinc-400 leading-snug">
                  {getCloseness(sighting).hint}
                </p>
              </div>
            )}

            {/* Plain-English "What is this?" */}
            <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10 space-y-1">
              <div className="text-[11px] uppercase tracking-wider font-semibold text-zinc-400">
                What is this?
              </div>
              <p className="text-zinc-200 leading-relaxed">{whatIsThis(sighting)}</p>
            </div>

            {/* Plain-English "Why highlighted" */}
            <div className="space-y-1">
              <div className="text-[11px] uppercase tracking-wider font-semibold text-zinc-400">
                Why it’s shown here
              </div>
              <p className="text-zinc-300 leading-relaxed">{whyHighlighted(sighting)}</p>
            </div>

            {/* Owned LAN Camera Stream Hint */}
            {sighting.kind === 'LAN' &&
              sighting.mine &&
              sighting.lan?.ip &&
              sighting.classes.includes('CAMERA') && (
                <div className="p-3 rounded-xl bg-cyan-500/10 border border-cyan-400/35 space-y-1">
                  <div className="text-[11px] font-semibold text-cyan-200 flex items-center gap-1.5">
                    <Video className="w-3.5 h-3.5" /> Owned LAN Camera Endpoint
                  </div>
                  <div className="font-mono text-[11px] text-cyan-100 break-all">
                    rtsp://{sighting.lan.ip}:
                    {sighting.lan.mdnsServices.find((m) => m.port)?.port ?? 554}/
                  </div>
                  <div className="text-[10px] text-zinc-400">
                    Open in VLC or QuickTime to view your local camera stream.
                  </div>
                </div>
              )}

            {/* Action Buttons */}
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => onAskAi(sighting.key)}
                disabled={analystLoading}
                className="py-2 px-3 rounded-xl bg-emerald-500/15 border border-emerald-400/50 hover:bg-emerald-500/25 text-emerald-300 font-medium flex items-center justify-center gap-1.5 transition"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {analystLoading ? 'Thinking…' : 'Ask AI'}
              </button>
              <button
                onClick={onHunt}
                disabled={sighting.rssi === null}
                className="py-2 px-3 rounded-xl bg-white/[0.04] border border-white/15 hover:border-white/30 text-zinc-200 font-medium flex items-center justify-center gap-1.5 disabled:opacity-40 transition"
              >
                <Crosshair className="w-3.5 h-3.5 text-sky-400" />
                Hunt Signal
              </button>
              <button
                onClick={handleToggleMine}
                className={`col-span-2 py-1.5 px-3 rounded-xl border flex items-center justify-center gap-1.5 transition ${
                  sighting.mine
                    ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-300'
                    : 'bg-white/[0.02] border-white/10 text-zinc-400 hover:text-zinc-100'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                {sighting.mine
                  ? 'Marked as Mine (alerts muted)'
                  : 'That’s Mine (mute & tuck away)'}
              </button>
            </div>

            {/* Progressive Disclosure: Technical Radio Data */}
            <div className="border-t border-white/10 pt-3">
              <button
                onClick={() => setShowTech((v) => !v)}
                className="flex items-center gap-1.5 text-xs font-mono text-zinc-400 hover:text-zinc-200"
              >
                {showTech ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
                Technical Radio Details
              </button>

              {showTech && (
                <div className="mt-2.5 space-y-2.5">
                  <div className="p-2.5 rounded-xl bg-black/40 border border-white/10 font-mono text-[11px] space-y-1 text-zinc-300">
                    <div>ID / MAC: {sighting.address}</div>
                    {sighting.vendor && <div>OUI / Maker: {sighting.vendor}</div>}
                    {sighting.rssi !== null && (
                      <div>
                        RSSI: {sighting.rssi} dBm (range {sighting.minRssi}..{sighting.maxRssi})
                      </div>
                    )}
                    {sighting.snr !== null && sighting.snr !== undefined && (
                      <div>
                        SNR: {sighting.snr} dB (noise floor {sighting.noise} dBm)
                      </div>
                    )}
                    {sighting.channel && (
                      <div>
                        Channel: {sighting.channel} ({sighting.band}) · {sighting.security ?? 'N/A'}
                      </div>
                    )}
                    {sighting.fleetNames.length > 0 && (
                      <div>RSI-1 Match: {sighting.fleetNames.join(', ')}</div>
                    )}
                    {sighting.decodedFields.map((f, i) => (
                      <div key={i}>
                        {f.label}: {f.value}
                      </div>
                    ))}
                  </div>

                  <div className="space-y-1.5">
                    <input
                      type="text"
                      value={alias}
                      onChange={(e) => setAlias(e.target.value)}
                      onBlur={handleSaveMeta}
                      placeholder="Give this device a nickname…"
                      className="w-full px-2.5 py-1.5 rounded-lg bg-white/[0.04] border border-white/10 text-zinc-100 text-xs"
                    />
                    <textarea
                      rows={2}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      onBlur={handleSaveMeta}
                      placeholder="Personal notes (saved to Sit exports)…"
                      className="w-full px-2.5 py-1.5 rounded-lg bg-white/[0.04] border border-white/10 text-zinc-100 text-xs"
                    />
                  </div>
                </div>
              )}
            </div>
          </>
        )}

        {/* AI Analyst Output */}
        {(analystLoading || analystOutput) && (
          <div className="p-3 rounded-xl bg-emerald-500/8 border border-emerald-400/30 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-semibold text-emerald-300">
              <span>✦ AI Analyst</span>
              {analystOutput && (
                <span className="font-mono text-zinc-400">{analystOutput.provider}</span>
              )}
            </div>
            {analystLoading ? (
              <div className="text-zinc-400 animate-pulse">
                Analyzing passive RF & local network evidence…
              </div>
            ) : (
              <div className="text-zinc-200 whitespace-pre-wrap leading-relaxed">
                {analystOutput?.text}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
