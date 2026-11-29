import { describe, expect, it } from 'vitest';
import { PcapLineParser } from '../src/decoders/pcapParser.ts';

describe('PcapLineParser (macOS tcpdump 802.11 radiotap & ARP)', () => {
  it('parses 802.11 Probe Request, DeAuthentication bursts, station data frames, and L2 ARP conflicts', () => {
    const parser = new PcapLineParser();
    const t0 = 1_700_000_000_000;

    // 1. 802.11 Probe Request from tcpdump -I -e -n
    const probeEv = parser.parseLine(
      '20:14:02.114821 2412 MHz 11g -63dBm signal antenna 0 SA:da:a1:19:82:10:04 BSSID:Broadcast Probe Request (Corp-Sec-Internal) [1.0 2.0 5.5 11.0 Mbit]',
      t0,
    );
    expect(probeEv).not.toBeNull();
    expect(probeEv?.type).toBe('pcap_frame');
    if (probeEv?.type === 'pcap_frame') {
      expect(probeEv.frameKind).toBe('probe_request');
      expect(probeEv.sourceMac).toBe('DA:A1:19:82:10:04');
      expect(probeEv.ssid).toBe('Corp-Sec-Internal');
      expect(probeEv.rssi).toBe(-63);
      expect(probeEv.channel).toBe(1);
    }

    // 2. 802.11 Station Data association
    const assocEv = parser.parseLine(
      '20:14:03.001200 5180 MHz 11ax -58dBm signal BSSID:78:45:58:10:20:30 SA:ac:cc:8e:88:12:09 DA:78:45:58:10:20:30 Data IV:1a2b Pad 20 KeyID 0',
      t0 + 500,
    );
    expect(assocEv?.type).toBe('pcap_frame');
    if (assocEv?.type === 'pcap_frame') {
      expect(assocEv.frameKind).toBe('station_assoc');
      expect(assocEv.bssid).toBe('78:45:58:10:20:30');
      expect(assocEv.sourceMac).toBe('AC:CC:8E:88:12:09');
      expect(assocEv.channel).toBe(36);
    }

    // 3. DeAuthentication burst aggregation (>= 5 frames emits deauth_burst)
    let deauthBurst = null;
    for (let i = 0; i < 5; i++) {
      const ev = parser.parseLine(
        '20:14:04.100000 2437 MHz 11g -50dBm signal BSSID:78:45:58:10:20:30 DA:ff:ff:ff:ff:ff:ff SA:78:45:58:10:20:30 DeAuthentication: Class 3 frame received from nonassociated station',
        t0 + 1000 + i * 100,
      );
      if (ev) deauthBurst = ev;
    }
    expect(deauthBurst).not.toBeNull();
    if (deauthBurst?.type === 'pcap_frame') {
      expect(deauthBurst.frameKind).toBe('deauth_burst');
      expect(deauthBurst.count).toBeGreaterThanOrEqual(5);
      expect(deauthBurst.channel).toBe(6);
    }

    // 4. L2 ARP spoofing conflict (same IP claimed by two different MACs)
    expect(
      parser.parseLine('20:14:05.000000 ARP, Reply 192.168.1.1 is-at 78:45:58:10:20:30, length 28', t0 + 2000),
    ).toBeNull();
    const arpConflict = parser.parseLine(
      '20:14:06.000000 ARP, Reply 192.168.1.1 is-at ee:ff:00:11:22:99, length 28',
      t0 + 3000,
    );
    expect(arpConflict).not.toBeNull();
    if (arpConflict?.type === 'pcap_frame') {
      expect(arpConflict.frameKind).toBe('arp_conflict');
      expect(arpConflict.ip).toBe('192.168.1.1');
      expect(arpConflict.previousMac).toBe('78:45:58:10:20:30');
    }
  });
});
