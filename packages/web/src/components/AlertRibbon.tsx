import React from 'react';
import { AlertTriangle, Check, Sparkles } from 'lucide-react';
import type { AlertNotice } from '@sit-rep/shared';

interface AlertRibbonProps {
  alerts: AlertNotice[];
  onSelectDevice: (key: string) => void;
  onTriageAlert: (alert: AlertNotice) => void;
  onAckAlert: (id: string) => void;
}

export const AlertRibbon: React.FC<AlertRibbonProps> = ({
  alerts,
  onSelectDevice,
  onTriageAlert,
  onAckAlert,
}) => {
  const unacked = alerts.filter((a) => !a.acknowledged);
  if (unacked.length === 0) return null;

  const top = unacked[0];
  const isCrit = top.severity === 'critical';

  return (
    <div
      className={`px-4 py-2 border-b flex flex-wrap items-center justify-between gap-2 text-xs ${
        isCrit
          ? 'bg-red-950/40 border-red-500/40 text-red-200'
          : 'bg-amber-950/30 border-amber-500/30 text-amber-200'
      }`}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <AlertTriangle
          className={`w-4 h-4 shrink-0 ${isCrit ? 'text-red-400' : 'text-amber-400'}`}
        />
        <span className="font-mono font-bold uppercase shrink-0">
          {unacked.length > 1 ? `[${unacked.length} ALERTS]` : '[WATCH]'}
        </span>
        <span className="font-semibold truncate">{top.title}</span>
        <span className="text-zinc-400 hidden lg:inline truncate">— {top.detail}</span>
      </div>

      <div className="flex items-center gap-2 shrink-0 font-mono">
        {top.deviceKey && (
          <button
            onClick={() => onSelectDevice(top.deviceKey!)}
            className="px-2 py-0.5 rounded bg-zinc-900/80 border border-zinc-700 hover:border-zinc-500 text-zinc-200"
          >
            Inspect
          </button>
        )}
        <button
          onClick={() => onTriageAlert(top)}
          className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/40 hover:bg-emerald-500/25 text-emerald-300 flex items-center gap-1"
        >
          <Sparkles className="w-3 h-3" />
          AI Triage
        </button>
        <button
          onClick={() => onAckAlert(top.id)}
          className="px-2 py-0.5 rounded bg-zinc-900/80 border border-zinc-700 hover:border-zinc-500 text-zinc-300 flex items-center gap-1"
        >
          <Check className="w-3 h-3" />
          Dismiss
        </button>
      </div>
    </div>
  );
};
