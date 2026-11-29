import fs from 'node:fs';
import type {
  Fleet,
  MfgRecord,
  RadioKind,
  ServiceDataRecord,
  SignatureRule,
  VendorIeRecord,
} from '@sit-rep/shared';
import { cleanHex } from '../lookup/radioDb.ts';

const WIFI_PROTOCOL_IE_OUIS = new Set(['0050F2', '000FAC']);
const TESLA_IBEACON_PREFIX = '021574278BDA';

export interface MatchCandidate {
  kind: RadioKind;
  address: string;
  name: string;
  hiddenSsid?: boolean;
  serviceUuids: string[];
  mfgRecords: MfgRecord[];
  serviceData: ServiceDataRecord[];
  vendorIes: VendorIeRecord[];
}

interface CompiledFleet {
  fleet: Fleet;
  ouiPrefixes: Array<{ hex: string; radio: 'WIFI' | 'BLE' | null; bssid: boolean; vendorIe: boolean }>;
  compiledGlobs: Map<SignatureRule, RegExp>;
}

function compileGlob(pattern: string): RegExp {
  let expr = '^';
  for (const ch of pattern) {
    if (ch === '*') expr += '.*';
    else if (ch === '?') expr += '.';
    else expr += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  expr += '$';
  return new RegExp(expr, 'i');
}

function normalizeUuidShortOrFull(uuid: string): string[] {
  const hex = cleanHex(uuid);
  if (!hex) return [];
  const out = [hex];
  if (hex.length === 4) {
    out.push(`0000${hex}00001000800000805F9B34FB`);
  } else if (
    hex.length === 32 &&
    hex.startsWith('0000') &&
    hex.endsWith('00001000800000805F9B34FB')
  ) {
    out.push(hex.slice(4, 8));
  }
  return out;
}

function isAppleContinuityPhoneOrMac(c: MatchCandidate): boolean {
  for (const mfg of c.mfgRecords) {
    if (mfg.companyId !== 0x004c) continue;
    const hex = cleanHex(mfg.dataHex);
    let i = 0;
    while (i + 4 <= hex.length) {
      const tlvType = parseInt(hex.slice(i, i + 2), 16);
      const tlvLen = parseInt(hex.slice(i + 2, i + 4), 16);
      if (Number.isNaN(tlvType) || Number.isNaN(tlvLen)) break;
      // 0x05 AirDrop, 0x09/0x0A AirPlay, 0x0C Handoff, 0x0D/0x0E Hotspot, 0x0F/0x10 Nearby
      if ([0x05, 0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x10].includes(tlvType)) {
        return true;
      }
      i += 4 + tlvLen * 2;
    }
  }
  return false;
}

export class SignatureEngine {
  private fleets: Fleet[] = [];
  private compiled: CompiledFleet[] = [];

  constructor(initialFleets: Fleet[] = []) {
    this.setFleets(initialFleets);
  }

  static fromRsiFile(filePath: string, customFleets: Fleet[] = []): SignatureEngine {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as { fleets?: Fleet[] };
    const stock = (raw.fleets ?? []).map((f) => ({
      ...f,
      builtIn: f.builtIn ?? true,
      notes: f.notes ?? '',
      attentionNote: f.attentionNote ?? '',
    }));
    return new SignatureEngine([...stock, ...customFleets]);
  }

  setFleets(fleets: Fleet[]): void {
    this.fleets = fleets;
    this.compiled = fleets.map((fleet) => {
      const ouiPrefixes: CompiledFleet['ouiPrefixes'] = [];
      const compiledGlobs = new Map<SignatureRule, RegExp>();
      for (const r of fleet.rules) {
        if (!r.enabled) continue;
        if (r.kind === 'OUI') {
          const hex = cleanHex(r.text);
          if (hex) ouiPrefixes.push({ hex, radio: r.radio, bssid: true, vendorIe: true });
        } else if (r.kind === 'MAC_PREFIX') {
          const hex = cleanHex(r.text);
          if (hex) ouiPrefixes.push({ hex, radio: r.radio, bssid: true, vendorIe: false });
        } else if (r.kind === 'VENDOR_IE_OUI') {
          const hex = cleanHex(r.text);
          if (hex) ouiPrefixes.push({ hex, radio: 'WIFI', bssid: false, vendorIe: true });
        } else if (r.kind === 'NAME_GLOB' && r.text.trim()) {
          compiledGlobs.set(r, compileGlob(r.text.trim()));
        }
      }
      return { fleet, ouiPrefixes, compiledGlobs };
    });
  }

  getFleets(): Fleet[] {
    return this.fleets;
  }

  upsertFleet(fleet: Fleet): void {
    const idx = this.fleets.findIndex((f) => f.id === fleet.id);
    const next = [...this.fleets];
    if (idx >= 0) next[idx] = fleet;
    else next.push(fleet);
    this.setFleets(next);
  }

  private ruleAppliesToKind(rule: SignatureRule, kind: RadioKind): boolean {
    if (kind === 'LAN' || kind === 'PROBE') {
      // LAN hosts and 802.11 client probes can match OUI, MAC_PREFIX, NAME_GLOB, NAME_CONTAINS
      return ['OUI', 'MAC_PREFIX', 'NAME_GLOB', 'NAME_CONTAINS', 'VENDOR_IE_OUI'].includes(
        rule.kind,
      );
    }
    if (rule.radio && rule.radio !== kind) return false;
    if (rule.kind === 'VENDOR_IE_OUI' && kind !== 'WIFI') return false;
    if (
      ['SERVICE_UUID', 'SERVICE_DATA', 'MANUFACTURER_ID', 'MANUFACTURER_DATA'].includes(
        rule.kind,
      ) &&
      kind !== 'BLE'
    ) {
      return false;
    }
    return true;
  }

  private ruleMatches(
    c: MatchCandidate,
    rule: SignatureRule,
    cf: CompiledFleet,
    addrHex: string,
    hasRealMac: boolean,
  ): boolean {
    if (!this.ruleAppliesToKind(rule, c.kind)) return false;

    switch (rule.kind) {
      case 'OUI': {
        const prefix = cleanHex(rule.text);
        if (!prefix) return false;
        if (hasRealMac && addrHex.startsWith(prefix)) return true;
        if ((c.kind === 'WIFI' || c.kind === 'PROBE') && !WIFI_PROTOCOL_IE_OUIS.has(prefix)) {
          return c.vendorIes.some((ie) => cleanHex(ie.oui).startsWith(prefix));
        }
        return false;
      }
      case 'MAC_PREFIX': {
        const prefix = cleanHex(rule.text);
        return Boolean(prefix && hasRealMac && addrHex.startsWith(prefix));
      }
      case 'VENDOR_IE_OUI': {
        const prefix = cleanHex(rule.text);
        if (!prefix || WIFI_PROTOCOL_IE_OUIS.has(prefix)) return false;
        return c.vendorIes.some((ie) => cleanHex(ie.oui).startsWith(prefix));
      }
      case 'NAME_CONTAINS': {
        if (!c.name || !rule.text) return false;
        return c.name.toLowerCase().includes(rule.text.toLowerCase());
      }
      case 'NAME_GLOB': {
        if (!c.name) return false;
        const re = cf.compiledGlobs.get(rule);
        return re ? re.test(c.name) : false;
      }
      case 'SERVICE_UUID': {
        const want = new Set(normalizeUuidShortOrFull(rule.text));
        if (want.size === 0) return false;
        const allUuids = [...c.serviceUuids, ...c.serviceData.map((s) => s.uuid)];
        return allUuids.some((u) => normalizeUuidShortOrFull(u).some((alias) => want.has(alias)));
      }
      case 'MANUFACTURER_ID': {
        return c.mfgRecords.some((m) => m.companyId === rule.companyId);
      }
      case 'MANUFACTURER_DATA': {
        const prefix = cleanHex(rule.dataPrefixHex);
        if (!prefix) return false;
        return c.mfgRecords.some(
          (m) => m.companyId === rule.companyId && cleanHex(m.dataHex).startsWith(prefix),
        );
      }
      case 'SERVICE_DATA': {
        const prefix = cleanHex(rule.dataPrefixHex);
        const want = new Set(normalizeUuidShortOrFull(rule.text));
        return c.serviceData.some((sd) => {
          const uuidOk =
            want.size === 0 ||
            normalizeUuidShortOrFull(sd.uuid).some((alias) => want.has(alias));
          if (!uuidOk) return false;
          if (!prefix) return true;
          const data = cleanHex(sd.dataHex);
          return want.size === 0 ? data.includes(prefix) : data.startsWith(prefix);
        });
      }
      default:
        return false;
    }
  }

  match(candidate: MatchCandidate): Fleet[] {
    const hasRealMac = !candidate.address.includes('-');
    const addrHex = hasRealMac ? cleanHex(candidate.address) : '';
    const hitIds = new Set<string>();
    const byId = new Map<string, Fleet>();

    for (const cf of this.compiled) {
      const { fleet } = cf;
      if (!fleet.enabled) continue;
      // Skip cluster-only multi-peer signatures on single-device pass
      if ((fleet.minPeers ?? 0) > 1) continue;

      const activeRules = fleet.rules.filter((r) => r.enabled);
      if (activeRules.length === 0) continue;

      let matched = false;
      if (fleet.matchAny) {
        matched = activeRules.some((r) =>
          this.ruleMatches(candidate, r, cf, addrHex, hasRealMac),
        );
      } else {
        const applicable = activeRules.filter((r) => this.ruleAppliesToKind(r, candidate.kind));
        matched =
          applicable.length > 0 &&
          applicable.every((r) => this.ruleMatches(candidate, r, cf, addrHex, hasRealMac));
      }

      if (matched) {
        hitIds.add(fleet.id);
        byId.set(fleet.id, fleet);
      }
    }

    // Fieldwatch disambiguation passes
    if (hitIds.has('fleet-ibeacon')) {
      const isTeslaKey = candidate.mfgRecords.some(
        (m) => m.companyId === 0x004c && cleanHex(m.dataHex).startsWith(TESLA_IBEACON_PREFIX),
      );
      const hasNonBeacon = Array.from(hitIds).some((id) => {
        if (id === 'fleet-ibeacon') return false;
        const fl = byId.get(id);
        return fl && fl.kind !== 'BEACON';
      });
      if (isTeslaKey || hasNonBeacon) hitIds.delete('fleet-ibeacon');
    }
    if (hitIds.has('fleet-osmo') || hitIds.has('fleet-dji-power')) hitIds.delete('fleet-dji');
    if (hitIds.has('fleet-sidewalk')) hitIds.delete('fleet-amazon');
    if (hitIds.has('fleet-polar')) hitIds.delete('fleet-gopro');
    if (hitIds.has('fleet-meta-quest')) hitIds.delete('fleet-meta-glasses');
    if (hitIds.has('fleet-meraki')) hitIds.delete('fleet-cisco');

    if (hitIds.has('fleet-airtag')) {
      const namedAirTag = candidate.name.toLowerCase().includes('airtag');
      const hasFd44 = [...candidate.serviceUuids, ...candidate.serviceData.map((s) => s.uuid)].some(
        (u) => normalizeUuidShortOrFull(u).includes('FD44'),
      );
      if (!namedAirTag && !hasFd44) {
        const isPhoneOrAudio =
          hitIds.has('fleet-apple-device') ||
          hitIds.has('fleet-apple-audio') ||
          isAppleContinuityPhoneOrMac(candidate);
        if (isPhoneOrAudio) {
          hitIds.delete('fleet-airtag');
        }
      }
    }

    return Array.from(hitIds)
      .map((id) => byId.get(id)!)
      .filter(Boolean);
  }
}
