import type { FilterQuery, Sighting } from './types.ts';

export function matchesFilter(
  s: Sighting,
  query: FilterQuery,
  now: number = Date.now(),
): boolean {
  if (!query.includeGone && s.gone) return false;

  if (query.kinds && query.kinds.length > 0 && !query.kinds.includes(s.kind)) {
    return false;
  }

  if (query.classes && query.classes.length > 0) {
    const hasClass = s.classes.some((c) => query.classes!.includes(c));
    if (!hasClass) return false;
  }

  if (query.minRssi !== undefined && query.minRssi !== null) {
    if (s.rssi === null || s.rssi < query.minRssi) return false;
  }

  if (query.extraAttentionOnly && !s.extraAttention) {
    return false;
  }

  if (query.bookmarkedOnly && !s.bookmarked) {
    return false;
  }

  if (query.hideMine && s.mine) {
    return false;
  }

  if (query.hideRandomizedBle && s.kind === 'BLE' && s.randomized) {
    return false;
  }

  if (query.newWithinSec !== undefined && query.newWithinSec !== null) {
    if (now - s.firstSeen > query.newWithinSec * 1000) return false;
  }

  if (query.persistentOnly) {
    const dwellMs = s.lastSeen - s.firstSeen;
    if (dwellMs < 5 * 60_000 && s.hitCount < 10) return false;
  }

  if (query.search && query.search.trim().length > 0) {
    const needle = query.search.trim().toLowerCase();
    const haystack = [
      s.title,
      s.subtitle,
      s.customName ?? '',
      s.observerNote ?? '',
      s.address,
      s.ssid ?? '',
      s.localName ?? '',
      s.vendor ?? '',
      ...s.fleetNames,
      ...s.classes,
      ...s.protocols,
      ...s.attentionNotes.map((n) => `${n.fleetName} ${n.note}`),
      ...s.decodedFields.map((f) => `${f.label} ${f.value}`),
      ...(s.probe?.directedSsids ?? []),
      s.lan?.ip ?? '',
      s.lan?.hostname ?? '',
    ]
      .join(' ')
      .toLowerCase();
    if (!haystack.includes(needle)) return false;
  }

  return true;
}
