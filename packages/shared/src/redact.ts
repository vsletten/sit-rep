export interface RedactOptions {
  enabled: boolean;
  macs?: string[];
  uasIds?: string[];
}

const MAC_REGEX = /\b([0-9A-Fa-f]{2})[:-]([0-9A-Fa-f]{2})[:-]([0-9A-Fa-f]{2})[:-][0-9A-Fa-f]{2}[:-][0-9A-Fa-f]{2}[:-][0-9A-Fa-f]{2}\b/g;
const COORD_PAIR_REGEX = /(-?\d{1,2}\.\d{4,8})(\s*,\s*)(-?\d{1,3}\.\d{4,8})/g;

export function redactIdentifier(id: string, enabled: boolean): string {
  if (!enabled) return id;
  return id.replace(MAC_REGEX, (_full, o1: string, o2: string, o3: string) => {
    return `${o1.toUpperCase()}:${o2.toUpperCase()}:${o3.toUpperCase()}:**:**:**`;
  });
}

export function redactPromptText(text: string, opts: RedactOptions): string {
  if (!opts.enabled) return text;
  let out = text.replace(MAC_REGEX, (_full, o1: string, o2: string, o3: string) => {
    return `${o1.toUpperCase()}:${o2.toUpperCase()}:${o3.toUpperCase()}:**:**:**`;
  });

  if (opts.uasIds && opts.uasIds.length > 0) {
    const unique = Array.from(new Set(opts.uasIds.filter((u) => u && u.trim().length >= 4)));
    unique.forEach((uas, idx) => {
      out = out.split(uas).join(`UAS-[REDACTED-${idx + 1}]`);
    });
  }

  out = out.replace(COORD_PAIR_REGEX, (_full, latRaw: string, sep: string, lonRaw: string) => {
    const latNum = Number(latRaw);
    const lonNum = Number(lonRaw);
    const latRounded = Number.isFinite(latNum) ? latNum.toFixed(2) : latRaw.slice(0, 5);
    const lonRounded = Number.isFinite(lonNum) ? lonNum.toFixed(2) : lonRaw.slice(0, 6);
    return `${latRounded}**${sep}${lonRounded}**`;
  });

  return out;
}
