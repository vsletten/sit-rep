import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  ChevronDown,
  ChevronRight,
  Crosshair,
  ExternalLink,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { FixedSensorFeature, LiveIncident, Sighting } from '@sit-rep/shared';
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
  selectedIncident: LiveIncident | null;
  analystOutput: LlmResponse | null;
  analystLoading: boolean;
  onClose: () => void;
  onAskAi: (key: string) => void;
  onHunt: () => void;
  onRefresh: () => void;
}

export const ContextDetailCard: React.FC<ContextDetailCardProps> = ({
  sighting,
  selectedCamera,
  selectedIncident,
  analystOutput,
  analystLoading,
  onClose,
  onAskAi,
  onHunt,
  onRefresh,
}) => {
  const [showTech, setShowTech] = useState(false);
  const [alias, setAlias] = useState('');
  const [notes, setNotes] = useState('');

  useEffect(() => {
    setShowTech(false);
    setAlias(sighting?.customName ?? '');
    setNotes(sighting?.observerNote ?? '');
  }, [sighting?.key, selectedCamera?.id, selectedIncident?.id]);

  if (!sighting && !selectedCamera && !selectedIncident && !analystOutput && !analystLoading) {
    return null;
  }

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

  return (
    <aside className="absolute top-16 right-4 bottom-16 z-20 w-96 max-w-[calc(100vw-2rem)] rounded-2xl backdrop-blur-xl bg-zinc-950/88 border border-white/10 shadow-2xl flex flex-col overflow-hidden text-xs">
      {/* Header */}
      <div className="px-4 py-3 border-b border-white/10 flex items-start justify-between gap-3">
        {selectedIncident ? (
          <div>
            <div
              className={`text-[11px] font-medium flex items-center gap-1.5 ${
                selectedIncident.severity === 'severe'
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
            <div className="text-[11px] font-medium flex items-center gap-1.5" style={{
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
            }}>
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
        {selectedIncident && (
          <div className="space-y-3">
            <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10 space-y-1">
              <div className="text-[11px] uppercase tracking-wider font-semibold text-zinc-400">
                Incident Summary
              </div>
              <p className="text-zinc-200 leading-relaxed">{selectedIncident.summary}</p>
            </div>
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
          </div>
        )}

        {sighting && (
          <>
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
