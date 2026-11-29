import React from 'react';
import type { ChannelBucket, Sighting } from '@sit-rep/shared';

interface SpectrumRadarViewProps {
  sightings: Sighting[];
  channels: ChannelBucket[];
  quarantinedFloodCount: number;
  selectedKey: string | null;
  onSelect: (key: string) => void;
}

function hashAngle(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 360) * (Math.PI / 180);
}

export const SpectrumRadarView: React.FC<SpectrumRadarViewProps> = ({
  sightings,
  channels,
  quarantinedFloodCount,
  selectedKey,
  onSelect,
}) => {
  const rfSightings = sightings.filter((s) => s.rssi !== null && !s.gone);

  return (
    <div className="h-full overflow-y-auto p-4 space-y-6">
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-center">
        {/* Polar Loudness Radar */}
        <div className="p-4 rounded-lg bg-zinc-900/60 border border-zinc-800 flex flex-col items-center">
          <div className="w-full flex justify-between items-center text-xs font-mono text-zinc-400 mb-2">
            <span>POLAR LOUDNESS RADAR (CENTER = LOUDEST dBm)</span>
            <span>{rfSightings.length} RF SOURCES</span>
          </div>
          <svg viewBox="0 0 320 320" className="w-72 h-72">
            <circle cx="160" cy="160" r="140" fill="none" stroke="#27272a" strokeWidth="1" />
            <circle cx="160" cy="160" r="100" fill="none" stroke="#27272a" strokeDasharray="3 3" />
            <circle cx="160" cy="160" r="60" fill="none" stroke="#27272a" strokeDasharray="3 3" />
            <circle cx="160" cy="160" r="22" fill="none" stroke="#10b981" strokeOpacity="0.4" />
            <line x1="20" y1="160" x2="300" y2="160" stroke="#27272a" />
            <line x1="160" y1="20" x2="160" y2="300" stroke="#27272a" />

            <text x="164" y="58" fill="#52525b" fontSize="9" fontFamily="monospace">
              -55 dBm
            </text>
            <text x="164" y="98" fill="#52525b" fontSize="9" fontFamily="monospace">
              -70 dBm
            </text>
            <text x="164" y="138" fill="#52525b" fontSize="9" fontFamily="monospace">
              -85 dBm
            </text>

            {rfSightings.map((s) => {
              const rssi = Math.max(-95, Math.min(-35, s.rssi ?? -85));
              const radius = 18 + ((-35 - rssi) / 60) * 120;
              const angle = hashAngle(s.key);
              const x = 160 + Math.cos(angle) * radius;
              const y = 160 + Math.sin(angle) * radius;
              const isSelected = s.key === selectedKey;
              const color =
                s.extraAttention && !s.mine
                  ? '#f59e0b'
                  : s.kind === 'WIFI'
                    ? '#38bdf8'
                    : s.kind === 'PROBE'
                      ? '#c084fc'
                      : '#34d399';
              return (
                <g
                  key={s.key}
                  onClick={() => onSelect(s.key)}
                  className="cursor-pointer"
                >
                  {isSelected && (
                    <circle
                      cx={x}
                      cy={y}
                      r="10"
                      fill="none"
                      stroke="#10b981"
                      strokeWidth="1.5"
                    />
                  )}
                  <circle cx={x} cy={y} r={s.extraAttention ? 5.5 : 4} fill={color} />
                  <title>{`${s.title} (${s.rssi} dBm)`}</title>
                </g>
              );
            })}
          </svg>
          <div className="flex gap-4 text-[11px] font-mono text-zinc-400 mt-2">
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-sky-400" /> Wi-Fi AP
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" /> BLE
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-purple-400" /> Probe
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-400" /> Extra Attn
            </span>
          </div>
        </div>

        {/* CoreWLAN Channel Congestion & Noise Floor SNR */}
        <div className="p-4 rounded-lg bg-zinc-900/60 border border-zinc-800 space-y-3">
          <div className="flex justify-between items-center text-xs font-mono text-zinc-400">
            <span>COREWLAN SPECTRUM & NOISE FLOOR (SNR)</span>
            <span>{channels.length} ACTIVE CHANNELS</span>
          </div>

          {channels.length === 0 ? (
            <div className="text-xs font-mono text-zinc-500 py-8 text-center">
              No Wi-Fi channels scanned yet.
            </div>
          ) : (
            <div className="space-y-2.5">
              {channels.map((c) => {
                const utilPct = Math.min(100, c.apCount * 16 + Math.max(0, c.loudestRssi + 90));
                return (
                  <div key={`${c.band}:${c.channel}`} className="font-mono text-xs space-y-1">
                    <div className="flex justify-between text-zinc-300">
                      <span>
                        {c.band} · Ch {c.channel} ({c.apCount} {c.apCount === 1 ? 'AP' : 'APs'})
                      </span>
                      <span className="text-zinc-400">
                        Peak {c.loudestRssi} dBm · Noise {c.avgNoise ?? 'N/A'} dBm ·{' '}
                        <strong className="text-emerald-400">
                          SNR {c.bestSnr !== null ? `${c.bestSnr} dB` : 'N/A'}
                        </strong>
                      </span>
                    </div>
                    <div className="h-2.5 rounded bg-zinc-950 border border-zinc-800 overflow-hidden">
                      <div
                        className={`h-full ${
                          c.apCount >= 4 ? 'bg-amber-400' : 'bg-emerald-500'
                        }`}
                        style={{ width: `${utilPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="pt-2 border-t border-zinc-800 flex items-center justify-between text-xs font-mono">
            <span className="text-zinc-400">Flood Quarantine Buffer:</span>
            <span
              className={
                quarantinedFloodCount > 0 ? 'text-amber-400 font-bold' : 'text-emerald-400'
              }
            >
              {quarantinedFloodCount > 0
                ? `${quarantinedFloodCount} flood addresses isolated`
                : 'CLEAN (0 burst addresses)'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
