import fs from 'node:fs';

const PHONE_HOUSE_VENDORS = ['apple', 'google', 'samsung electronics', 'microsoft'];

const MEMBER_AND_SDO_UUIDS: Record<number, string> = {
  0xfcd2: 'BTHome v2 (Allterco / Shelly)',
  0xfd43: 'Apple Inc.',
  0xfd44: 'Apple Inc. (Find My Accessory)',
  0xfd5a: 'Samsung Electronics (SmartTag)',
  0xfd6f: 'Exposure Notification',
  0xfd87: 'Google LLC',
  0xfe2c: 'Google LLC (Fast Pair)',
  0xfe9f: 'Google LLC',
  0xfea0: 'Google LLC (Cast)',
  0xfeaa: 'Google LLC (Eddystone)',
  0xfeb8: 'Meta Platforms Technologies',
  0xfebe: 'Bose / Amazon Sidewalk',
  0xfeed: 'Tile, Inc.',
  0xfff6: 'Connectivity Standards Alliance (Matter)',
  0xfffa: 'ASTM International (OpenDroneID)',
};

export function cleanHex(raw: string): string {
  return raw.replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
}

export function isRandomizedMac(address: string): boolean {
  const hex = cleanHex(address);
  if (hex.length < 2) return false;
  // UUIDs from CoreBluetooth (32 hex chars without colons, or hyphenated 8-4-4-4-12) are ephemeral
  if (address.includes('-') && hex.length === 32) return true;
  const firstByte = parseInt(hex.slice(0, 2), 16);
  if (Number.isNaN(firstByte)) return false;
  // Locally-administered unicast bit (0x02 set, multicast 0x01 clear)
  return (firstByte & 0x02) !== 0;
}

function wifiUniversalOui24(macHex: string): string | null {
  if (macHex.length < 6) return null;
  const firstByte = parseInt(macHex.slice(0, 2), 16);
  if (Number.isNaN(firstByte)) return null;
  const cleared = (firstByte & ~0x02) & 0xff;
  return cleared.toString(16).padStart(2, '0').toUpperCase() + macHex.slice(2, 6);
}

export class RadioDb {
  readonly builtYmd: number;
  readonly nameCount: number;

  private malKeys: Int32Array;
  private malIdx: Uint16Array;
  private cidKeys: Int32Array;
  private cidIdx: Uint16Array;
  private longKeys: BigInt64Array;
  private longIdx: Uint16Array;
  private btKeys: Uint16Array;
  private btIdx: Uint16Array;
  private appKeys: Uint16Array;
  private appIdx: Uint16Array;
  private uuidKeys: Uint16Array;
  private uuidIdx: Uint16Array;
  private nameOff: Int32Array;
  private nameBlob: Buffer;

  private constructor(buf: Buffer) {
    const magic = buf.subarray(0, 4).toString('ascii');
    if (magic !== 'SPLK') {
      throw new Error(`Invalid radiodb magic: ${magic}`);
    }
    const version = buf.readUInt16LE(4);
    if (version !== 1) {
      throw new Error(`Unsupported radiodb version: ${version}`);
    }
    this.builtYmd = buf.readInt32LE(8);
    const nsec = buf.readInt32LE(12);
    const sections = new Map<string, number>();
    let cursor = 16;
    for (let i = 0; i < nsec; i++) {
      const tag = buf.subarray(cursor, cursor + 4).toString('ascii').replace(/\0+$/, '');
      const off = buf.readInt32LE(cursor + 4);
      sections.set(tag, off);
      cursor += 8;
    }

    const readInt32U16Section = (tag: string): [Int32Array, Uint16Array] => {
      const off = sections.get(tag);
      if (off === undefined) throw new Error(`Missing radiodb section: ${tag}`);
      const n = buf.readInt32LE(off);
      const keys = new Int32Array(n);
      const idx = new Uint16Array(n);
      let p = off + 4;
      for (let i = 0; i < n; i++) {
        keys[i] = buf.readInt32LE(p);
        p += 4;
      }
      for (let i = 0; i < n; i++) {
        idx[i] = buf.readUInt16LE(p);
        p += 2;
      }
      return [keys, idx];
    };

    const readU16U16Section = (tag: string): [Uint16Array, Uint16Array] => {
      const off = sections.get(tag);
      if (off === undefined) throw new Error(`Missing radiodb section: ${tag}`);
      const n = buf.readInt32LE(off);
      const keys = new Uint16Array(n);
      const idx = new Uint16Array(n);
      let p = off + 4;
      for (let i = 0; i < n; i++) {
        keys[i] = buf.readUInt16LE(p);
        p += 2;
      }
      for (let i = 0; i < n; i++) {
        idx[i] = buf.readUInt16LE(p);
        p += 2;
      }
      return [keys, idx];
    };

    [this.malKeys, this.malIdx] = readInt32U16Section('mal');
    [this.cidKeys, this.cidIdx] = readInt32U16Section('cid');

    const longOff = sections.get('long');
    if (longOff === undefined) throw new Error('Missing radiodb section: long');
    const nLong = buf.readInt32LE(longOff);
    this.longKeys = new BigInt64Array(nLong);
    this.longIdx = new Uint16Array(nLong);
    let lp = longOff + 4;
    for (let i = 0; i < nLong; i++) {
      this.longKeys[i] = buf.readBigInt64LE(lp);
      lp += 8;
    }
    for (let i = 0; i < nLong; i++) {
      this.longIdx[i] = buf.readUInt16LE(lp);
      lp += 2;
    }

    [this.btKeys, this.btIdx] = readU16U16Section('btc');
    [this.appKeys, this.appIdx] = readU16U16Section('app');
    [this.uuidKeys, this.uuidIdx] = readU16U16Section('uuid');

    const noffAt = sections.get('noff');
    if (noffAt === undefined) throw new Error('Missing radiodb section: noff');
    this.nameCount = buf.readInt32LE(noffAt);
    this.nameOff = new Int32Array(this.nameCount + 1);
    let np = noffAt + 4;
    for (let i = 0; i <= this.nameCount; i++) {
      this.nameOff[i] = buf.readInt32LE(np);
      np += 4;
    }

    const nstrAt = sections.get('nstr');
    if (nstrAt === undefined) throw new Error('Missing radiodb section: nstr');
    const blobLen = this.nameOff[this.nameCount];
    this.nameBlob = buf.subarray(nstrAt, nstrAt + blobLen);
  }

  static fromFile(filePath: string): RadioDb {
    return new RadioDb(fs.readFileSync(filePath));
  }

  private nameAt(index: number): string | undefined {
    if (index < 0 || index >= this.nameCount) return undefined;
    const start = this.nameOff[index];
    const end = this.nameOff[index + 1];
    if (start < 0 || end < start || end > this.nameBlob.length) return undefined;
    return this.nameBlob.subarray(start, end).toString('utf8');
  }

  private searchInt32(keys: Int32Array, idx: Uint16Array, target: number): string | undefined {
    let lo = 0;
    let hi = keys.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const v = keys[mid];
      if (v < target) lo = mid + 1;
      else if (v > target) hi = mid - 1;
      else return this.nameAt(idx[mid]);
    }
    return undefined;
  }

  private searchU16(keys: Uint16Array, idx: Uint16Array, target: number): string | undefined {
    let lo = 0;
    let hi = keys.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const v = keys[mid];
      if (v < target) lo = mid + 1;
      else if (v > target) hi = mid - 1;
      else return this.nameAt(idx[mid]);
    }
    return undefined;
  }

  private searchLong(bits: number, prefix: bigint): string | undefined {
    const key = (BigInt(bits) << 56n) | prefix;
    let lo = 0;
    let hi = this.longKeys.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const v = this.longKeys[mid];
      if (v < key) lo = mid + 1;
      else if (v > key) hi = mid - 1;
      else return this.nameAt(this.longIdx[mid]);
    }
    return undefined;
  }

  vendorForOui24(oui: string): string | undefined {
    const hex = cleanHex(oui);
    if (hex.length < 6) return undefined;
    const key = parseInt(hex.slice(0, 6), 16);
    if (Number.isNaN(key)) return undefined;
    return this.searchInt32(this.malKeys, this.malIdx, key) ?? this.searchInt32(this.cidKeys, this.cidIdx, key);
  }

  vendorForMac(mac: string): string | undefined {
    if (mac.includes('-')) return undefined; // CoreBluetooth UUID
    const hex = cleanHex(mac);
    if (hex.length < 6) return undefined;

    if (isRandomizedMac(mac)) {
      const univ = wifiUniversalOui24(hex);
      if (!univ) return undefined;
      const recovered = this.vendorForOui24(univ);
      if (!recovered) return undefined;
      const lower = recovered.toLowerCase();
      if (PHONE_HOUSE_VENDORS.some((p) => lower.includes(p))) return undefined;
      return recovered;
    }

    if (hex.length >= 9) {
      const hit36 = this.searchLong(36, BigInt('0x' + hex.slice(0, 9)));
      if (hit36) return hit36;
    }
    if (hex.length >= 7) {
      const hit28 = this.searchLong(28, BigInt('0x' + hex.slice(0, 7)));
      if (hit28) return hit28;
    }
    return this.searchInt32(this.malKeys, this.malIdx, parseInt(hex.slice(0, 6), 16));
  }

  company(id: number): string | undefined {
    return this.searchU16(this.btKeys, this.btIdx, id & 0xffff);
  }

  appearance(value: number): string | undefined {
    const v = value & 0xffff;
    const exact = this.searchU16(this.appKeys, this.appIdx, v);
    if (exact) return exact;
    const category = v & 0xffc0;
    if (category !== v) return this.searchU16(this.appKeys, this.appIdx, category);
    return undefined;
  }

  serviceUuid(uuid: string): string | undefined {
    const hex = cleanHex(uuid);
    let short: number | null = null;
    if (hex.length === 4) {
      short = parseInt(hex, 16);
    } else if (hex.length === 8 && hex.startsWith('0000')) {
      short = parseInt(hex.slice(4, 8), 16);
    } else if (
      hex.length === 32 &&
      hex.startsWith('0000') &&
      hex.endsWith('00001000800000805F9B34FB')
    ) {
      short = parseInt(hex.slice(4, 8), 16);
    }
    if (short === null || Number.isNaN(short)) return undefined;
    return this.searchU16(this.uuidKeys, this.uuidIdx, short) ?? MEMBER_AND_SDO_UUIDS[short];
  }
}
