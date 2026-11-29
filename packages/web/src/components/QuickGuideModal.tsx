import React from 'react';
import { Crosshair, MapPin, Shield, Sparkles, X } from 'lucide-react';

interface QuickGuideModalProps {
  open: boolean;
  onClose: () => void;
}

export const QuickGuideModal: React.FC<QuickGuideModalProps> = ({ open, onClose }) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="w-full max-w-lg rounded-2xl bg-zinc-950 border border-white/15 shadow-2xl p-6 space-y-5">
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-base font-bold text-zinc-100">What is SIT-REP?</h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Passive wireless & local-network situational awareness for your MacBook.
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-full border border-white/10 text-zinc-400 hover:text-zinc-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-3 text-xs">
          <div className="p-3 rounded-xl bg-zinc-900/70 border border-white/10 flex gap-3">
            <MapPin className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-zinc-100">Highly Local Street Map</div>
              <p className="text-zinc-400 mt-0.5 leading-relaxed">
                Shows your block, mapped street cameras & license-plate readers (with facing cones
                where known), and overhead Remote ID drones + their pilot location.
              </p>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-zinc-900/70 border border-white/10 flex gap-3">
            <Shield className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-zinc-100">Quiet by Default — Surfaces Only What Matters</div>
              <p className="text-zinc-400 mt-0.5 leading-relaxed">
                Everyday neighbor Wi-Fi routers stay folded away. Unowned AirTags/Find My trackers,
                security cameras on your Wi-Fi, RF tools, Evil Twin Wi-Fi spoofs, and spam floods
                float cleanly to the top under <strong>Worth a Look</strong>.
              </p>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-zinc-900/70 border border-white/10 flex gap-3">
            <Crosshair className="w-5 h-5 text-sky-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-zinc-100">Honest Signal Hunt (No Fake Radar)</div>
              <p className="text-zinc-400 mt-0.5 leading-relaxed">
                A laptop antenna can’t measure direction, only loudness. Use{' '}
                <strong>Hunt & Airwaves</strong> to walk warmer/colder toward a nearby tag or
                check which Wi-Fi channels are congested.
              </p>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-zinc-900/70 border border-white/10 flex gap-3">
            <Sparkles className="w-5 h-5 text-purple-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-zinc-100">Baselines & Plain-English AI Briefs</div>
              <p className="text-zinc-400 mt-0.5 leading-relaxed">
                Save a <strong>Baseline</strong> when things look normal, then compare Right Now
                against it later — and click <strong>Ask AI</strong> on any device for an
                evidence-backed explanation.
              </p>
            </div>
          </div>
        </div>

        <button
          onClick={onClose}
          className="w-full py-2 rounded-xl bg-emerald-500/20 border border-emerald-400/50 text-emerald-200 text-xs font-semibold hover:bg-emerald-500/30"
        >
          Got It
        </button>
      </div>
    </div>
  );
};
