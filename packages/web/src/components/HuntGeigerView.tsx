import React, { useEffect, useRef, useState } from 'react';
import { Crosshair, Volume2, VolumeX } from 'lucide-react';
import type { Sighting } from '@sit-rep/shared';
import { GeigerAudio } from '../audioGeiger.ts';

interface HuntGeigerViewProps {
  sighting: Sighting | null;
}

export const HuntGeigerView: React.FC<HuntGeigerViewProps> = ({ sighting }) => {
  const [audioOn, setAudioOn] = useState(false);
  const geigerRef = useRef<GeigerAudio | null>(null);

  useEffect(() => {
    geigerRef.current = new GeigerAudio();
    return () => {
      geigerRef.current?.stop();
    };
  }, []);

  useEffect(() => {
    if (!audioOn || !sighting || sighting.rssi === null) {
      geigerRef.current?.stop();
      return;
    }
    geigerRef.current?.start(sighting.rssi);
    geigerRef.current?.updateRssi(sighting.rssi);
  }, [audioOn, sighting?.key, sighting?.rssi]);

  if (!sighting) {
    return (
      <div className="h-full flex items-center justify-center p-8 text-center font-mono text-sm text-zinc-500">
        Select any Wi-Fi, BLE, or 802.11 Probe radio in the roster to open Hunt Geiger localization.
      </div>
    );
  }

  const samples = sighting.rssiHistory.slice(-40);
  const rssi = sighting.rssi ?? -85;
  const pct = Math.max(4, Math.min(100, Math.round(((rssi + 98) / 60) * 100)));

  return (
    <div className="h-full overflow-y-auto p-6 space-y-6">
      <div className="flex items-center justify-between gap-4 border-b border-zinc-800 pb-4">
        <div>
          <div className="text-xs font-mono uppercase text-emerald-400 flex items-center gap-1.5">
            <Crosshair className="w-4 h-4" /> Passive Loudness Hunt
          </div>
          <h2 className="text-xl font-mono font-bold text-zinc-100 mt-1">{sighting.title}</h2>
          <div className="text-xs font-mono text-zinc-400">
            {sighting.kind} · {sighting.address} · {sighting.vendor ?? sighting.subtitle}
          </div>
        </div>

        <button
          disabled={sighting.rssi === null}
          onClick={() => setAudioOn((v) => !v)}
          className={`px-4 py-2 rounded font-mono text-xs flex items-center gap-2 border transition ${
            audioOn
              ? 'bg-emerald-500/20 border-emerald-500 text-emerald-300'
              : 'bg-zinc-900 border-zinc-700 text-zinc-300 hover:border-zinc-500'
          }`}
        >
          {audioOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          {audioOn ? 'Geiger Audio ON' : 'Enable Geiger Clicks'}
        </button>
      </div>

      {sighting.rssi === null ? (
        <div className="p-6 rounded-lg bg-zinc-900 border border-zinc-800 font-mono text-xs text-zinc-400">
          This sighting is a wired/ARP LAN host without over-the-air RSSI measurements.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 font-mono">
            <div className="p-5 rounded-lg bg-zinc-900/80 border border-zinc-800 text-center">
              <div className="text-xs text-zinc-400">LIVE LOUDNESS</div>
              <div className="text-4xl font-bold text-emerald-400 mt-1">{rssi} dBm</div>
              <div className="mt-3 h-2.5 rounded bg-zinc-950 overflow-hidden border border-zinc-800">
                <div className="h-full bg-emerald-400 transition-all" style={{ width: `${pct}%` }} />
              </div>
            </div>

            <div className="p-5 rounded-lg bg-zinc-900/80 border border-zinc-800 text-center">
              <div className="text-xs text-zinc-400">SESSION PEAK / MIN</div>
              <div className="text-2xl font-bold text-zinc-100 mt-2">
                {sighting.maxRssi} / {sighting.minRssi} dBm
              </div>
              <div className="text-xs text-zinc-500 mt-2">{sighting.hitCount} total advertisements</div>
            </div>

            <div className="p-5 rounded-lg bg-zinc-900/80 border border-zinc-800 text-center">
              <div className="text-xs text-zinc-400">SIGNAL QUALITY</div>
              <div className="text-2xl font-bold text-sky-400 mt-2">
                {sighting.snr !== null && sighting.snr !== undefined
                  ? `SNR ${sighting.snr} dB`
                  : sighting.txPower !== null && sighting.txPower !== undefined
                    ? `TX ${sighting.txPower} dBm`
                    : 'Passive BLE'}
              </div>
              <div className="text-xs text-zinc-500 mt-2">
                RSSI reflects loudness at MacBook, not meters
              </div>
            </div>
          </div>

          <div className="p-4 rounded-lg bg-zinc-900/60 border border-zinc-800 space-y-2">
            <div className="flex justify-between text-xs font-mono text-zinc-400">
              <span>REAL-TIME RSSI TRACE (LAST {samples.length} SAMPLES)</span>
              <span>WARMER = LOUDER</span>
            </div>
            <div className="h-44 flex items-end gap-1.5 pt-4 border-b border-zinc-800">
              {samples.map((pt, idx) => {
                const barH = Math.max(8, Math.min(100, Math.round(((pt.rssi + 98) / 60) * 100)));
                const warm = pt.rssi >= -58;
                return (
                  <div
                    key={`${pt.at}-${idx}`}
                    title={`${pt.rssi} dBm`}
                    className={`flex-1 rounded-t transition-all ${
                      warm ? 'bg-amber-400' : 'bg-emerald-500/80'
                    }`}
                    style={{ height: `${barH}%` }}
                  />
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
