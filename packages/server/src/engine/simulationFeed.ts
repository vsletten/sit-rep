import type { SensorEvent } from '@sit-rep/shared';

export class SimulationFeed {
  private tick = 0;

  nextBatch(now = Date.now()): SensorEvent[] {
    this.tick++;
    const wobble = (seed: number) => Math.round(Math.sin((this.tick + seed) * 0.45) * 3);

    const events: SensorEvent[] = [
      {
        type: 'location_fix',
        at: now,
        source: 'simulation',
        lat: 37.7749,
        lon: -122.4194,
        accuracyM: 12,
        label: 'Market St · Desk Baseline (Simulated)',
      },
      {
        type: 'wifi_scan',
        at: now,
        source: 'simulation',
        connectedSsid: 'SitRep-Studio-5G',
        connectedBssid: '78:45:58:10:20:30',
        networks: [
          {
            bssid: '78:45:58:10:20:30',
            ssid: 'SitRep-Studio-5G',
            rssi: -46 + wobble(1),
            noise: -94,
            channel: 36,
            band: '5GHz',
            channelWidthMhz: 80,
            security: 'WPA3-SAE',
          },
          {
            bssid: '78:45:58:10:20:31',
            ssid: 'SitRep-Studio-5G',
            rssi: -58 + wobble(2),
            noise: -90,
            channel: 6,
            band: '2.4GHz',
            channelWidthMhz: 20,
            security: 'WPA2-PSK · WPA3-SAE',
          },
          {
            bssid: 'EC:71:DB:44:5A:91',
            ssid: 'FS-Cam-5A91',
            rssi: -65 + wobble(3),
            noise: -89,
            channel: 6,
            band: '2.4GHz',
            channelWidthMhz: 20,
            security: 'WPA2-PSK',
          },
          {
            bssid: 'AC:CC:8E:88:12:04',
            ssid: 'Axis-Setup-1204',
            rssi: -71 + wobble(4),
            noise: -89,
            channel: 11,
            band: '2.4GHz',
            channelWidthMhz: 20,
            security: 'WPA2-PSK',
          },
          {
            bssid: '60:60:1F:AA:10:02',
            ssid: 'Mavic3-Enterprise',
            rssi: -69 + wobble(5),
            noise: -93,
            channel: 149,
            band: '5GHz',
            channelWidthMhz: 40,
            security: 'WPA2-PSK',
          },
          {
            bssid: '00:13:37:A8:11:09',
            ssid: 'Free_Airport_WiFi',
            rssi: -62 + wobble(6),
            noise: -88,
            channel: 1,
            band: '2.4GHz',
            channelWidthMhz: 20,
            security: 'OPEN',
          },
        ],
      },
      {
        type: 'ble_adv',
        at: now,
        source: 'simulation',
        peripheralUuid: '9f2a71e0-1122-4821-88aa-001122334401',
        localName: null,
        rssi: -53 + wobble(2),
        txPower: 4,
        connectable: true,
        serviceUuids: ['FD44'],
        mfgRecords: [
          {
            companyId: 0x004c,
            dataHex: '1219200102030405060708090A0B0C0D0E0F101112131415161718',
          },
        ],
        serviceData: [],
      },
      {
        type: 'ble_adv',
        at: now,
        source: 'simulation',
        peripheralUuid: '80:E1:26:41:99:02',
        localName: 'Flipper Zero',
        rssi: -67 + wobble(4),
        txPower: 0,
        connectable: true,
        serviceUuids: ['308A'],
        mfgRecords: [],
        serviceData: [],
      },
      {
        type: 'ble_adv',
        at: now,
        source: 'simulation',
        peripheralUuid: '4a10bc22-5544-4a12-9012-998877665502',
        localName: null,
        rssi: -49 + wobble(1),
        txPower: 8,
        connectable: false,
        serviceUuids: [],
        mfgRecords: [
          {
            companyId: 0x004c,
            dataHex: '071901142075AA3001000045121212000000000000000000000000',
          },
        ],
        serviceData: [],
      },
      {
        type: 'ble_adv',
        at: now,
        source: 'simulation',
        peripheralUuid: '2c99e100-7788-4f10-aabb-112233445503',
        localName: 'ShellyBLU-Door',
        rssi: -61 + wobble(3),
        connectable: false,
        serviceUuids: ['FCD2'],
        mfgRecords: [],
        serviceData: [{ uuid: 'FCD2', dataHex: '4001620224081A01' }],
      },
      this.buildSimulatedDroneEvent(now),
      {
        type: 'lan_snapshot',
        at: now,
        source: 'simulation',
        gatewayIp: '192.168.1.1',
        gatewayMac: '78:45:58:10:20:30',
        iface: 'en0',
        dnsServers: ['1.1.1.1', '9.9.9.9'],
        neighbors: [
          { ip: '192.168.1.1', mac: '78:45:58:10:20:30', hostname: 'unifi-gw.local', iface: 'en0' },
          { ip: '192.168.1.48', mac: 'AC:CC:8E:12:34:56', hostname: 'axis-m1065.local', iface: 'en0' },
          { ip: '192.168.1.92', mac: 'B8:27:EB:44:10:99', hostname: 'homebridge.local', iface: 'en0' },
        ],
        mdnsServices: [
          {
            ip: '192.168.1.48',
            mac: 'AC:CC:8E:12:34:56',
            hostname: 'axis-m1065.local',
            serviceType: '_rtsp._tcp',
            instanceName: 'Axis M1065 Entryway',
            port: 554,
          },
          {
            ip: '192.168.1.92',
            mac: 'B8:27:EB:44:10:99',
            hostname: 'homebridge.local',
            serviceType: '_hap._tcp',
            instanceName: 'Homebridge Hub',
            port: 51826,
          },
        ],
      },
    ];

    return events;
  }

  buildSimulatedSweepBurst(now = Date.now()): SensorEvent[] {
    return [
      {
        type: 'pcap_frame',
        at: now,
        source: 'pcap_80211',
        frameKind: 'probe_request',
        sourceMac: 'DA:A1:19:82:10:04',
        ssid: 'Corp-Sec-Internal',
        rssi: -64,
        channel: 6,
      },
      {
        type: 'pcap_frame',
        at: now + 50,
        source: 'pcap_80211',
        frameKind: 'probe_request',
        sourceMac: 'E2:44:91:09:3B:12',
        ssid: 'Starlink-RV-882',
        rssi: -71,
        channel: 11,
      },
      {
        type: 'pcap_frame',
        at: now + 100,
        source: 'pcap_80211',
        frameKind: 'station_assoc',
        sourceMac: 'AC:CC:8E:88:12:09',
        bssid: '78:45:58:10:20:30',
        rssi: -59,
        channel: 36,
      },
    ];
  }

  private buildSimulatedDroneEvent(now: number): SensorEvent {
    const angle = this.tick * 0.18;
    const lat = 37.7749 + Math.cos(angle) * 0.0022; // ~240m orbit
    const lon = -122.4194 + Math.sin(angle) * 0.0022;
    const heading = Math.round(((angle * 180) / Math.PI + 90) % 360);

    const basic = Buffer.alloc(25, 0);
    basic[0] = 0x02;
    basic[1] = 0x12;
    Buffer.from('1581F5BKD2609912', 'ascii').copy(basic, 2);

    const loc = Buffer.alloc(25, 0);
    loc[0] = 0x12;
    loc[1] = heading >= 180 ? 0x22 : 0x20;
    loc[2] = heading >= 180 ? heading - 180 : heading;
    loc[3] = 36; // 9 m/s
    loc[4] = 0;
    loc.writeInt32LE(Math.round(lat * 1e7), 5);
    loc.writeInt32LE(Math.round(lon * 1e7), 9);
    loc.writeUInt16LE(Math.round((85 + 1000) / 0.5), 15);

    const sys = Buffer.alloc(25, 0);
    sys[0] = 0x42;
    sys[1] = 0x01;
    sys.writeInt32LE(Math.round(37.7768 * 1e7), 2);
    sys.writeInt32LE(Math.round(-122.4212 * 1e7), 6);

    const pack = Buffer.concat([Buffer.from([0x0d, this.tick & 0xff, 0xf2, 25, 3]), basic, loc, sys]);

    return {
      type: 'ble_adv',
      at: now,
      source: 'simulation',
      peripheralUuid: '60:60:1F:DD:EE:01',
      localName: 'RID-1581F5',
      rssi: -68,
      connectable: false,
      serviceUuids: ['FFFA'],
      mfgRecords: [],
      serviceData: [{ uuid: 'FFFA', dataHex: pack.toString('hex').toUpperCase() }],
    };
  }
}
