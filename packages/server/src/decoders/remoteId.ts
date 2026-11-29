import type { DroneTelemetry, ServiceDataRecord, VendorIeRecord } from '@sit-rep/shared';
import { cleanHex } from '../lookup/radioDb.ts';

const MSG_SIZE = 25;

interface PartialDrone {
  uasId?: string;
  idType?: string;
  lat?: number;
  lon?: number;
  altM?: number;
  speedMps?: number;
  vspeedMps?: number;
  headingDeg?: number;
  operatorLat?: number;
  operatorLon?: number;
  emergency?: boolean;
  selfIdText?: string;
  source?: DroneTelemetry['source'];
}

function extractOdidMessages(buf: Buffer, startOffset: number): Buffer[] {
  if (startOffset >= buf.length) return [];
  const head = buf[startOffset];
  if ((head >> 4) === 0x0f && startOffset + 3 <= buf.length) {
    const singleSize = Math.max(MSG_SIZE, buf[startOffset + 1]);
    const count = buf[startOffset + 2];
    const out: Buffer[] = [];
    let p = startOffset + 3;
    for (let i = 0; i < count && p + MSG_SIZE <= buf.length; i++) {
      out.push(buf.subarray(p, p + MSG_SIZE));
      p += singleSize;
    }
    return out;
  }
  const out: Buffer[] = [];
  let p = startOffset;
  while (p + MSG_SIZE <= buf.length) {
    out.push(buf.subarray(p, p + MSG_SIZE));
    p += MSG_SIZE;
  }
  return out;
}

function parseOdidMessages(msgs: Buffer[], acc: PartialDrone, source: DroneTelemetry['source']): void {
  for (const m of msgs) {
    if (m.length < MSG_SIZE) continue;
    const msgType = (m[0] >> 4) & 0x0f;
    acc.source = source;

    if (msgType === 0) {
      // Basic ID
      const idTypeCode = (m[1] >> 4) & 0x0f;
      const rawId = m
        .subarray(2, 22)
        .toString('ascii')
        .replace(/[\0 ]+$/g, '')
        .trim();
      if (rawId) {
        acc.uasId = rawId;
        acc.idType = idTypeCode === 1 ? 'CTA-2063 Serial' : idTypeCode === 2 ? 'CAA Reg ID' : 'UTM UUID';
      }
    } else if (msgType === 1) {
      // Location / Vector
      const flags = m[1];
      const status = (flags >> 4) & 0x0f;
      const ew = (flags >> 1) & 0x01;
      const speedMult = flags & 0x01;
      const dirRaw = m[2];
      const heading = dirRaw === 255 ? undefined : (dirRaw + (ew === 1 ? 180 : 0)) % 360;
      const speedRaw = m[3];
      const speed =
        speedRaw === 255
          ? undefined
          : speedMult === 0
            ? speedRaw * 0.25
            : speedRaw * 0.75 + 255 * 0.25;
      const vRaw = m.readInt8(4);
      const vspeed = vRaw * 0.5;
      const lat = m.readInt32LE(5) * 1e-7;
      const lon = m.readInt32LE(9) * 1e-7;
      const altGeo = m.readUInt16LE(15) * 0.5 - 1000.0;
      if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat !== 0 || lon !== 0)) {
        acc.lat = lat;
        acc.lon = lon;
      }
      if (altGeo > -900) acc.altM = altGeo;
      acc.headingDeg = heading;
      acc.speedMps = speed;
      acc.vspeedMps = vspeed;
      if (status === 3) acc.emergency = true;
    } else if (msgType === 3) {
      // Self-ID
      const descType = m[1];
      const text = m
        .subarray(2, 25)
        .toString('ascii')
        .replace(/[\0 ]+$/g, '')
        .trim();
      if (text) acc.selfIdText = text;
      if (descType === 1) acc.emergency = true;
    } else if (msgType === 4) {
      // System / Operator Location
      const opLat = m.readInt32LE(2) * 1e-7;
      const opLon = m.readInt32LE(6) * 1e-7;
      if (Math.abs(opLat) <= 90 && Math.abs(opLon) <= 180 && (opLat !== 0 || opLon !== 0)) {
        acc.operatorLat = opLat;
        acc.operatorLon = opLon;
      }
    }
  }
}

function parseFrenchRid(dataHex: string, acc: PartialDrone): void {
  const clean = cleanHex(dataHex);
  if (!clean || clean.length % 2 !== 0) return;
  const buf = Buffer.from(clean, 'hex');
  let i = 0;
  acc.source = 'French-RID';
  while (i + 2 <= buf.length) {
    const t = buf[i];
    const l = buf[i + 1];
    if (i + 2 + l > buf.length) break;
    const v = buf.subarray(i + 2, i + 2 + l);
    i += 2 + l;
    if ((t === 0x02 || t === 0x03) && v.length > 0) {
      const id = v.toString('ascii').replace(/\0+$/g, '').trim();
      if (id) acc.uasId ??= id;
    } else if (t === 0x04 && v.length === 4) {
      acc.lat = v.readInt32BE(0) * 1e-5;
    } else if (t === 0x05 && v.length === 4) {
      acc.lon = v.readInt32BE(0) * 1e-5;
    } else if (t === 0x06 && v.length === 2) {
      acc.altM = v.readInt16BE(0);
    } else if (t === 0x08 && v.length === 4) {
      acc.operatorLat = v.readInt32BE(0) * 1e-5;
    } else if (t === 0x09 && v.length === 4) {
      acc.operatorLon = v.readInt32BE(0) * 1e-5;
    } else if (t === 0x0a && v.length === 1) {
      acc.speedMps = v[0];
    } else if (t === 0x0b && v.length === 2) {
      acc.headingDeg = v.readUInt16BE(0) % 360;
    }
  }
}

export function decodeRemoteId(input: {
  serviceData: ServiceDataRecord[];
  vendorIes: VendorIeRecord[];
  previous?: DroneTelemetry;
  now?: number;
}): DroneTelemetry | null {
  const now = input.now ?? Date.now();
  const acc: PartialDrone = {};

  for (const sd of input.serviceData) {
    const hexUuid = cleanHex(sd.uuid);
    const isFffa =
      hexUuid === 'FFFA' || (hexUuid.length >= 8 && hexUuid.slice(4, 8) === 'FFFA');
    if (!isFffa) continue;
    const clean = cleanHex(sd.dataHex);
    if (!clean || clean.length % 2 !== 0) continue;
    const buf = Buffer.from(clean, 'hex');
    const start = buf.length >= 2 + MSG_SIZE && buf[0] === 0x0d ? 2 : 0;
    parseOdidMessages(extractOdidMessages(buf, start), acc, 'OpenDroneID-BLE');
  }

  for (const ie of input.vendorIes) {
    const oui = ie.oui.toUpperCase();
    if (oui === 'FA:0B:BC' && ie.type === 0x0d) {
      const clean = cleanHex(ie.dataHex);
      if (!clean || clean.length % 2 !== 0) continue;
      const buf = Buffer.from(clean, 'hex');
      const start = buf.length >= 2 + MSG_SIZE && buf[0] === 0x0d ? 2 : 1;
      parseOdidMessages(extractOdidMessages(buf, start), acc, 'OpenDroneID-WiFi');
    } else if (oui === '6A:5C:35' && ie.type === 0x01) {
      parseFrenchRid(ie.dataHex, acc);
    }
  }

  const prev = input.previous;
  const lat = acc.lat ?? prev?.lat;
  const lon = acc.lon ?? prev?.lon;
  const uasId = acc.uasId ?? prev?.uasId;

  if (lat === undefined || lon === undefined) return prev ?? null;

  const trail = [...(prev?.trail ?? [])];
  const lastPt = trail[trail.length - 1];
  if (!lastPt || Math.abs(lastPt.lat - lat) > 1e-6 || Math.abs(lastPt.lon - lon) > 1e-6) {
    trail.push({ at: now, lat, lon, altM: acc.altM ?? prev?.altM });
    if (trail.length > 80) trail.shift();
  }

  return {
    uasId: uasId ?? 'UNKNOWN-UAS',
    idType: acc.idType ?? prev?.idType,
    lat,
    lon,
    altM: acc.altM ?? prev?.altM,
    speedMps: acc.speedMps ?? prev?.speedMps,
    vspeedMps: acc.vspeedMps ?? prev?.vspeedMps,
    headingDeg: acc.headingDeg ?? prev?.headingDeg,
    operatorLat: acc.operatorLat ?? prev?.operatorLat,
    operatorLon: acc.operatorLon ?? prev?.operatorLon,
    emergency: acc.emergency ?? prev?.emergency,
    selfIdText: acc.selfIdText ?? prev?.selfIdText,
    source: acc.source ?? prev?.source ?? 'OpenDroneID-BLE',
    trail,
  };
}
