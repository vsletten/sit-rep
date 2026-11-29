import type { Sighting } from '@sit-rep/shared';

export type HumanBucket = 'worth_a_look' | 'overhead' | 'local_net' | 'routine';

export interface ClosenessInfo {
  label: string;
  bars: number; // 0..4
  tone: 'amber' | 'emerald' | 'sky' | 'zinc';
  hint: string;
}

export function getCloseness(s: Sighting): ClosenessInfo {
  if (s.kind === 'LAN') {
    return {
      label: 'On Your Wi-Fi',
      bars: 4,
      tone: 'emerald',
      hint: 'Connected to the same local network subnet as your MacBook.',
    };
  }
  if (s.rssi === null) {
    return {
      label: 'Detected',
      bars: 2,
      tone: 'zinc',
      hint: 'Signal strength was not reported.',
    };
  }
  if (s.rssi >= -54) {
    return {
      label: 'Very Close',
      bars: 4,
      tone: s.extraAttention && !s.mine ? 'amber' : 'emerald',
      hint: `Very loud signal (${s.rssi} dBm) — likely in the same room or right nearby. Loudness is a clue, not exact meters.`,
    };
  }
  if (s.rssi >= -66) {
    return {
      label: 'Nearby',
      bars: 3,
      tone: s.extraAttention && !s.mine ? 'amber' : 'sky',
      hint: `Strong signal (${s.rssi} dBm) — nearby room, driveway, or adjacent street.`,
    };
  }
  if (s.rssi >= -78) {
    return {
      label: 'Moderate',
      bars: 2,
      tone: 'zinc',
      hint: `Medium loudness (${s.rssi} dBm) — further away or behind walls.`,
    };
  }
  return {
    label: 'Faint',
    bars: 1,
    tone: 'zinc',
    hint: `Faint signal (${s.rssi} dBm) — edge of your MacBook's radio range.`,
  };
}

export function humanTitle(s: Sighting): string {
  if (s.customName?.trim()) return s.customName.trim();
  if (s.drone) return `Drone Overhead (${s.drone.uasId.slice(0, 10)})`;
  if (s.separatedTracker) return 'Unowned Find My Tag';
  if (s.fleetNames.some((n) => n.toLowerCase().includes('flock'))) {
    return 'License Plate Camera (Flock)';
  }
  if (s.fleetNames.some((n) => n.toLowerCase().includes('flipper'))) {
    return 'Flipper Zero RF Tool';
  }
  if (s.kind === 'LAN' && s.lan?.mdnsServices.some((m) => m.serviceType.includes('rtsp'))) {
    return `${s.title} (Video Stream)`;
  }
  if (s.kind === 'LAN' && s.lan?.isGateway) {
    return `Wi-Fi Router / Gateway`;
  }
  if (s.kind === 'PROBE') {
    const firstSsid = s.probe?.directedSsids[0];
    return firstSsid ? `Nearby Device Seeking "${firstSsid}"` : 'Nearby Unconnected Wi-Fi Device';
  }
  return s.title;
}

export function humanSubtitle(s: Sighting): string {
  if (s.drone) {
    const alt = s.drone.altM !== undefined ? `Alt ${Math.round(s.drone.altM)}m` : 'Airborne';
    return `${alt} · ${s.drone.operatorLat ? 'Pilot location broadcast' : s.drone.source}`;
  }
  if (s.separatedTracker) {
    const mins = Math.max(1, Math.round((s.lastSeen - s.firstSeen) / 60_000));
    return `Away from owner · heard ${mins}m`;
  }
  if (s.kind === 'LAN') {
    const svc = s.lan?.mdnsServices[0]?.serviceType;
    return `${s.lan?.ip ?? 'Local network'}${svc ? ` · ${svc.replace('._tcp', '')}` : ''}`;
  }
  if (s.kind === 'PROBE') {
    return s.vendor ? `${s.vendor} · Captured in 802.11 sweep` : 'Searching for saved Wi-Fi';
  }
  if (s.kind === 'WIFI') {
    return `${s.band ?? 'Wi-Fi'}${s.security ? ` · ${s.security.split(' · ')[0]}` : ''}${s.vendor ? ` · ${s.vendor.split(' ')[0]}` : ''}`;
  }
  return s.protocols[0] ?? s.vendor ?? 'Bluetooth LE device';
}

export function whatIsThis(s: Sighting): string {
  if (s.drone) {
    return `An unmanned aircraft broadcasting public FAA/ASTM Remote ID telemetry over the air — sharing its live GPS coordinates, altitude, speed, and (when provided) its pilot or takeoff location.`;
  }
  if (s.separatedTracker) {
    return `A Bluetooth item tracker (like an Apple AirTag or Find My accessory) advertising that it is currently separated from its owner's phone. It could belong to a neighbor, a guest's bag, or something nearby.`;
  }
  if (s.fleetNames.some((n) => n.toLowerCase().includes('flock'))) {
    return `A Wi-Fi access point whose hardware manufacturer prefix or naming pattern matches Flock Safety automated license-plate reader (ALPR) street cameras. Passive match only — look along nearby poles to confirm.`;
  }
  if (s.fleetNames.some((n) => n.toLowerCase().includes('flipper'))) {
    return `A Bluetooth signal matching a Flipper Zero portable RF multi-tool. These are popular with hardware hobbyists and security researchers — seeing one simply means someone nearby has one powered on.`;
  }
  if (s.kind === 'LAN' && s.classes.includes('CAMERA')) {
    return `A networked security camera connected to the exact same Wi-Fi/LAN network as your MacBook, advertising a live video stream (RTSP/ONVIF). Useful to check when staying at a hotel, rental, or unfamiliar office.`;
  }
  if (s.kind === 'LAN' && s.lan?.isGateway) {
    return `Your local network's default router/gateway. SIT-REP watches its hardware MAC address so you get warned if anything on the network attempts ARP spoofing.`;
  }
  if (s.kind === 'LAN') {
    return `A computer, smart-home hub, printer, or accessory currently active on the same local network as your MacBook (discovered via ARP & Apple Bonjour).`;
  }
  if (s.kind === 'PROBE') {
    return `A phone, laptop, or IoT device that isn't connected to your Wi-Fi, captured during a Deep 802.11 Sweep while actively calling out for previously saved Wi-Fi network names.`;
  }
  if (s.protocols.includes('BTHome v2')) {
    return `A local Bluetooth smart-home sensor (such as a Shelly BLU door, window, or temperature sensor) broadcasting live readings openly over BLE.`;
  }
  if (s.protocols.includes('Apple Proximity Pairing')) {
    return `Apple headphones or audio gear (such as AirPods or Beats) advertising quick-pairing status over Bluetooth LE.`;
  }
  if (s.kind === 'WIFI') {
    if (s.security?.toUpperCase() === 'OPEN') {
      return `An unencrypted (Open) Wi-Fi access point nearby. Anyone can hear traffic sent without HTTPS/VPN, and attackers sometimes clone common names as Open Evil Twins.`;
    }
    return `A nearby Wi-Fi router or access point passively heard by your MacBook's wireless card${s.vendor ? ` (hardware maker: ${s.vendor})` : ''}.`;
  }
  return `A nearby Bluetooth Low Energy device broadcasting periodic identification packets${s.vendor ? ` (${s.vendor})` : ''}. macOS assigns each BLE device a local privacy ID rather than revealing its raw MAC address.`;
}

export function whyHighlighted(s: Sighting): string {
  if (s.mine) {
    return `You marked this device as "Mine", so SIT-REP treats it as expected gear and mutes alerts for it.`;
  }
  if (s.attentionNotes.length > 0) {
    return s.attentionNotes.map((n) => `${n.fleetName}: ${n.note}`).join(' ');
  }
  if (s.drone) {
    return `Plotted live on the local map with its flight track and watched against your drone perimeter radius.`;
  }
  if (s.kind === 'LAN') {
    return `Shares your local network subnet — visible to your MacBook over local ARP or Bonjour discovery.`;
  }
  if (s.kind === 'PROBE') {
    return `Revealed only during Deep 802.11 Monitor Sweeps, which pick up unconnected client devices looking for saved Wi-Fi networks.`;
  }
  return `Routine background wireless traffic — tucked out of the way by default so unusual equipment stands out.`;
}

export function bucketOf(s: Sighting): HumanBucket {
  if (s.mine) return 'routine';
  if (
    s.extraAttention ||
    s.separatedTracker ||
    s.classes.some((c) => ['SURVEILLANCE', 'HACKING', 'LAW_ENFORCEMENT', 'GLASSES'].includes(c)) ||
    (s.kind === 'LAN' && s.classes.includes('CAMERA'))
  ) {
    return 'worth_a_look';
  }
  if (s.drone || s.kind === 'PROBE') return 'overhead';
  if (s.kind === 'LAN') return 'local_net';
  return 'routine';
}
