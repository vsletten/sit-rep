import React, { useEffect, useState } from 'react';
import { Lock, Plus, Search, ShieldAlert, Trash2, Unlock } from 'lucide-react';
import {
  ALL_SIGNATURE_CLASSES,
  type Fleet,
  type RuleKind,
  type SignatureClass,
  type TrustedNetworkProfile,
} from '@sit-rep/shared';
import { api } from '../api.ts';

interface SignaturesTrustedViewProps {
  connectedSsid?: string | null;
  onRefreshState: () => void;
}

export const SignaturesTrustedView: React.FC<SignaturesTrustedViewProps> = ({
  connectedSsid,
  onRefreshState,
}) => {
  const [fleets, setFleets] = useState<Fleet[]>([]);
  const [trusted, setTrusted] = useState<TrustedNetworkProfile[]>([]);
  const [query, setQuery] = useState('');
  const [newSsid, setNewSsid] = useState(connectedSsid ?? '');

  // Custom signature creator
  const [sigName, setSigName] = useState('');
  const [sigClass, setSigClass] = useState<SignatureClass>('SURVEILLANCE');
  const [ruleKind, setRuleKind] = useState<RuleKind>('NAME_GLOB');
  const [ruleText, setRuleText] = useState('');
  const [attnNote, setAttnNote] = useState('');

  const loadAll = async () => {
    const [sigRes, trRes] = await Promise.all([api.getSignatures(), api.getTrusted()]);
    setFleets(sigRes.fleets);
    setTrusted(trRes.networks);
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const handleTrustSsid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSsid.trim()) return;
    const res = await api.trustNetwork(newSsid.trim());
    setTrusted(res.networks);
    setNewSsid('');
    onRefreshState();
  };

  const handleToggleFreeze = async (ssid: string, frozen: boolean) => {
    const res = await api.setTrustedFrozen(ssid, frozen);
    setTrusted(res.networks);
    onRefreshState();
  };

  const handleRemoveTrusted = async (ssid: string) => {
    const res = await api.removeTrusted(ssid);
    setTrusted(res.networks);
    onRefreshState();
  };

  const handleCreateSignature = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sigName.trim() || !ruleText.trim()) return;
    await api.saveSignature({
      name: sigName.trim(),
      enabled: true,
      matchAny: true,
      colorIndex: 1,
      kind: sigClass,
      notes: 'Custom operator rule created in sit-rep',
      attentionNote: attnNote.trim(),
      rules: [
        {
          kind: ruleKind,
          text: ruleText.trim(),
          companyId: 0,
          dataPrefixHex: '',
          radio: null,
          enabled: true,
        },
      ],
    });
    setSigName('');
    setRuleText('');
    setAttnNote('');
    await loadAll();
    onRefreshState();
  };

  const filteredFleets = fleets.filter((f) => {
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return (
      f.name.toLowerCase().includes(q) ||
      f.kind.toLowerCase().includes(q) ||
      f.notes.toLowerCase().includes(q) ||
      f.attentionNote.toLowerCase().includes(q)
    );
  });

  return (
    <div className="h-full overflow-y-auto p-4 space-y-6">
      {/* Trusted Wi-Fi Networks & Gateway Sentinel */}
      <section className="p-4 rounded-lg bg-zinc-900/60 border border-zinc-800 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-mono font-bold text-zinc-100 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-emerald-400" />
              Trusted Wi-Fi & Gateway ARP Sentinel
            </h3>
            <p className="text-xs text-zinc-400">
              Monitors trusted SSIDs for Evil Twin security downgrades, unlearned BSSIDs/OUIs when frozen, and gateway MAC changes.
            </p>
          </div>
        </div>

        <form onSubmit={handleTrustSsid} className="flex gap-2 font-mono text-xs">
          <input
            type="text"
            value={newSsid}
            onChange={(e) => setNewSsid(e.target.value)}
            placeholder="Enter SSID to watch (e.g. HomeNet or Studio-5G)…"
            className="flex-1 px-3 py-1.5 rounded bg-zinc-950 border border-zinc-800 text-zinc-100"
          />
          <button
            type="submit"
            className="px-3 py-1.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25"
          >
            + Trust SSID
          </button>
        </form>

        {trusted.length > 0 && (
          <div className="space-y-2 pt-1">
            {trusted.map((t) => (
              <div
                key={t.ssid}
                className="p-2.5 rounded bg-zinc-950 border border-zinc-800 flex flex-wrap items-center justify-between gap-2 text-xs font-mono"
              >
                <div>
                  <div className="font-bold text-zinc-100">{t.ssid}</div>
                  <div className="text-zinc-500">
                    Learned BSSIDs: {t.learnedBssids.length} · OUIs: {t.learnedOuis.join(', ') || 'learning'} · GW:{' '}
                    {t.expectedGatewayMac ?? 'pending'}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleToggleFreeze(t.ssid, !t.learningFrozen)}
                    className={`px-2.5 py-1 rounded border flex items-center gap-1 ${
                      t.learningFrozen
                        ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                        : 'border-zinc-700 text-zinc-300'
                    }`}
                  >
                    {t.learningFrozen ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                    {t.learningFrozen ? 'Frozen (Strict)' : 'Learning Open'}
                  </button>
                  <button
                    onClick={() => handleRemoveTrusted(t.ssid)}
                    className="p-1 text-zinc-500 hover:text-red-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Custom RSI-1 Signature Builder */}
      <section className="p-4 rounded-lg bg-zinc-900/60 border border-zinc-800 space-y-3">
        <div className="text-xs font-mono font-bold uppercase text-zinc-300 flex items-center gap-1.5">
          <Plus className="w-4 h-4 text-emerald-400" /> Add Custom RSI-1 Signature
        </div>
        <form onSubmit={handleCreateSignature} className="grid grid-cols-1 md:grid-cols-5 gap-2 text-xs font-mono">
          <input
            type="text"
            value={sigName}
            onChange={(e) => setSigName(e.target.value)}
            placeholder="Signature Name"
            className="px-2.5 py-1.5 rounded bg-zinc-950 border border-zinc-800 text-zinc-100"
          />
          <select
            value={sigClass}
            onChange={(e) => setSigClass(e.target.value as SignatureClass)}
            className="px-2 py-1.5 rounded bg-zinc-950 border border-zinc-800 text-zinc-100"
          >
            {ALL_SIGNATURE_CLASSES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select
            value={ruleKind}
            onChange={(e) => setRuleKind(e.target.value as RuleKind)}
            className="px-2 py-1.5 rounded bg-zinc-950 border border-zinc-800 text-zinc-100"
          >
            <option value="NAME_GLOB">NAME_GLOB (e.g. Cam-*)</option>
            <option value="NAME_CONTAINS">NAME_CONTAINS</option>
            <option value="OUI">OUI (e.g. EC:71:DB)</option>
            <option value="MAC_PREFIX">MAC_PREFIX</option>
            <option value="SERVICE_UUID">SERVICE_UUID</option>
          </select>
          <input
            type="text"
            value={ruleText}
            onChange={(e) => setRuleText(e.target.value)}
            placeholder="Pattern / Hex"
            className="px-2.5 py-1.5 rounded bg-zinc-950 border border-zinc-800 text-zinc-100"
          />
          <button
            type="submit"
            className="px-3 py-1.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25"
          >
            Save Rule
          </button>
          <input
            type="text"
            value={attnNote}
            onChange={(e) => setAttnNote(e.target.value)}
            placeholder="Optional Extra-Attention Caution Note (triggers watch banner on match)…"
            className="md:col-span-5 px-2.5 py-1.5 rounded bg-zinc-950 border border-zinc-800 text-zinc-100"
          />
        </form>
      </section>

      {/* RSI-1 Catalog Browser */}
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="text-xs font-mono font-bold uppercase text-zinc-300">
            RSI-1 Signature Library ({filteredFleets.length} / {fleets.length})
          </div>
          <div className="relative w-64">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter 364+ signatures…"
              className="w-full pl-8 pr-2 py-1 rounded bg-zinc-900 border border-zinc-800 text-xs font-mono text-zinc-100"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
          {filteredFleets.slice(0, 80).map((f) => (
            <div
              key={f.id}
              className="p-2.5 rounded bg-zinc-900/50 border border-zinc-800 text-xs font-mono space-y-1"
            >
              <div className="flex items-center justify-between">
                <span className="font-bold text-zinc-100">{f.name}</span>
                <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 text-[10px]">
                  {f.kind} · {f.rules.length} rules
                </span>
              </div>
              {f.notes && <div className="text-zinc-400">{f.notes}</div>}
              {f.attentionNote && (
                <div className="text-amber-300/90 text-[11px]">▲ {f.attentionNote}</div>
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
