import fs from 'node:fs';
import path from 'node:path';
import dgram from 'node:dgram';
import type {
  AlertNotice,
  AppSettings,
  ChannelBucket,
  CoTravelerFinding,
  Fleet,
  LiveStateSnapshot,
  MfgRecord,
  NetworkIntegrityStatus,
  SensorEvent,
  SensorHealth,
  SensorSourceId,
  ServiceDataRecord,
  Sighting,
  SitSummary,
  TrustedNetworkProfile,
} from '@sit-rep/shared';
import { RadioDb, isRandomizedMac } from '../lookup/radioDb.ts';
import { SensorsGeoIndex } from '../lookup/sensorsGeo.ts';
import { SignatureEngine } from '../signatures/signatureEngine.ts';
import { decodeBlePayloads } from '../decoders/bleDecoders.ts';
import { decodeWifiIes } from '../decoders/wifiDecoders.ts';
import { decodeRemoteId } from '../decoders/remoteId.ts';
import { TrustedNetworksWatcher } from '../watchers/trustedNetworks.ts';
import { FloodMonitor } from '../watchers/floodMonitor.ts';
import { TrackerAndDroneWatcher } from '../watchers/trackerAndDroneWatch.ts';
import { CoTravelerWatcher } from '../watchers/coTravelerWatcher.ts';
import { NetworkIntegrityWatcher } from '../watchers/networkIntegrityWatcher.ts';
import { formatCotXml, type SqliteStore } from '../storage/sqliteStore.ts';
import { SimulationFeed } from './simulationFeed.ts';
import { probeMacLocalLan } from './macHostProbes.ts';

export interface EngineOptions {
  store: SqliteStore;
  assetsDir: string;
  dataDir?: string;
  enableHostProbes?: boolean;
  enableSimulation?: boolean;
}

export class SitRepEngine {
  readonly store: SqliteStore;
  readonly radioDb: RadioDb;
  readonly sensorsGeo: SensorsGeoIndex;
  readonly signatures: SignatureEngine;
  readonly trustedWatcher: TrustedNetworksWatcher;
  readonly floodMonitor = new FloodMonitor();
  readonly trackerDroneWatcher = new TrackerAndDroneWatcher();
  readonly coTravelerWatcher = new CoTravelerWatcher();
  readonly networkIntegrityWatcher = new NetworkIntegrityWatcher();
  readonly simulation = new SimulationFeed();

  private sightings = new Map<string, Sighting>();
  private alerts = new Map<string, AlertNotice>();
  private sensors = new Map<SensorSourceId, SensorHealth>();
  private lastPlaceRecordedAt = new Map<string, number>();
  private coTravelers: CoTravelerFinding[] = [];
  private activeSitId: string | null = null;
  private operatorLocation: LiveStateSnapshot['operatorLocation'] = null;
  private hasRealLocation = false;
  private assetsDir: string;
  private dataDir: string | null;
  private connectedWifi: LiveStateSnapshot['connectedWifi'] = null;
  private settings: AppSettings;
  private listeners = new Set<(snap: LiveStateSnapshot) => void>();
  private timers: NodeJS.Timeout[] = [];
  private udpSocket: dgram.Socket | null = null;

  constructor(opts: EngineOptions) {
    this.store = opts.store;
    this.settings = this.store.getSettings();
    if (opts.enableSimulation === false) {
      this.settings.simulationMode = false;
    }

    this.assetsDir = opts.assetsDir;
    this.dataDir = opts.dataDir ?? null;
    this.radioDb = RadioDb.fromFile(path.join(opts.assetsDir, 'radiodb.bin'));
    const userPlatesPath = this.dataDir ? path.join(this.dataDir, 'plate-readers.geojson.gz') : null;
    const platesPath =
      userPlatesPath && fs.existsSync(userPlatesPath)
        ? userPlatesPath
        : path.join(opts.assetsDir, 'plate-readers.geojson.gz');
    this.sensorsGeo = SensorsGeoIndex.fromGzipFile(
      path.join(opts.assetsDir, 'fieldwatch-sensors.geojson.gz'),
      platesPath,
    );
    this.signatures = SignatureEngine.fromRsiFile(
      path.join(opts.assetsDir, 'fieldwatch-signatures.rsi'),
      this.store.getCustomFleets(),
    );
    this.trustedWatcher = new TrustedNetworksWatcher(this.store.getTrustedNetworks());

    this.initSensorHealth();

    if (this.settings.simulationMode && opts.enableSimulation !== false) {
      this.runSimulationTick();
    }

    if (opts.enableHostProbes !== false) {
      const simTimer = setInterval(() => {
        if (this.settings.simulationMode) {
          this.runSimulationTick();
          this.notifyListeners();
        }
      }, 3000);
      const lanTimer = setInterval(async () => {
        const lanEv = await probeMacLocalLan();
        if (lanEv) {
          this.ingest(lanEv);
          this.notifyListeners();
        }
      }, 8000);
      const netIntegrityTimer = setInterval(() => {
        void this.probeNetworkIntegrity();
      }, 60_000);
      this.timers.push(simTimer, lanTimer, netIntegrityTimer);
      void probeMacLocalLan().then((ev) => {
        if (ev) this.ingest(ev);
      });
      void this.probeNetworkIntegrity();
    }
  }

  async probeNetworkIntegrity(): Promise<NetworkIntegrityStatus> {
    const res = await this.networkIntegrityWatcher.runLiveProbe();
    for (const a of res.alerts) this.pushAlert(a);
    this.notifyListeners();
    return res.status;
  }

  private maybeRecordPlaceVisit(deviceKey: string, now: number): number | undefined {
    const loc = this.operatorLocation;
    if (!loc) return undefined;
    const prevAt = this.lastPlaceRecordedAt.get(deviceKey) ?? 0;
    if (now - prevAt < 45_000) return undefined;
    this.lastPlaceRecordedAt.set(deviceKey, now);
    const places = this.store.recordPlaceVisit(deviceKey, loc.lat, loc.lon, loc.label ?? null, now);
    return places.length;
  }

  private initSensorHealth(): void {
    const isDesktop = process.env.SITREP_DESKTOP === '1';
    const defs: Array<[SensorSourceId, string, SensorHealth['status'], string]> = [
      [
        'corewlan',
        'CoreWLAN Wi-Fi',
        'standby',
        isDesktop ? 'Awaiting initial CoreWLAN scan' : 'Start SitRepSensor.app for live AP & SNR scans',
      ],
      [
        'corebluetooth',
        'CoreBluetooth LE',
        'standby',
        isDesktop ? 'Awaiting nearby BLE advertisements' : 'Start SitRepSensor.app for BLE advertisements',
      ],
      ['lan_probe', 'LAN ARP / Bonjour', 'standby', 'Waiting for first ARP / mDNS snapshot'],
      ['pcap_80211', 'pcap 802.11 Sweep', 'standby', 'Ready for on-demand Deep Sweep or BPF worker'],
      ['corelocation', 'CoreLocation Fix', 'standby', 'Awaiting macOS Location Services fix'],
      [
        'simulation',
        'Simulation Feed',
        this.settings.simulationMode ? 'online' : 'offline',
        this.settings.simulationMode ? 'Generating synthetic RF + LAN sit' : 'Disabled',
      ],
    ];
    for (const [id, label, status, detail] of defs) {
      this.sensors.set(id, { id, label, status, detail, lastHeartbeat: null, eventCount: 0 });
    }
  }

  stop(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    this.udpSocket?.close();
    this.udpSocket = null;
  }

  subscribe(fn: (snap: LiveStateSnapshot) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  notifyListeners(): void {
    if (this.listeners.size === 0) return;
    const snap = this.getSnapshot();
    for (const fn of this.listeners) fn(snap);
  }

  runSimulationTick(now = Date.now()): void {
    for (const ev of this.simulation.nextBatch(now)) {
      this.ingest(ev);
    }
  }

  triggerSimulatedSweep(now = Date.now()): void {
    for (const ev of this.simulation.buildSimulatedSweepBurst(now)) {
      this.ingest(ev);
    }
    this.notifyListeners();
  }

  getSettings(): AppSettings {
    return { ...this.settings };
  }

  updateSettings(patch: Partial<AppSettings>): AppSettings {
    const prevSim = this.settings.simulationMode;
    this.settings = this.store.saveSettings({ ...this.settings, ...patch });
    if (prevSim && !this.settings.simulationMode) {
      // Remove simulated-only sightings when turning off simulation mode
      for (const [k, s] of this.sightings.entries()) {
        if (s.subtitle.includes('(Sim)') || this.sensors.get('corewlan')?.eventCount === 0) {
          this.sightings.delete(k);
        }
      }
      const simSensor = this.sensors.get('simulation');
      if (simSensor) {
        simSensor.status = 'offline';
        simSensor.detail = 'Disabled';
      }
    } else if (!prevSim && this.settings.simulationMode) {
      const simSensor = this.sensors.get('simulation');
      if (simSensor) {
        simSensor.status = 'online';
        simSensor.detail = 'Generating synthetic RF + LAN sit';
      }
      this.runSimulationTick();
    }
    this.notifyListeners();
    return this.getSettings();
  }

  private bumpSensor(
    id: SensorSourceId | undefined,
    now: number,
    status: SensorHealth['status'] = 'online',
    detail?: string,
  ): void {
    if (!id) return;
    const h = this.sensors.get(id);
    if (!h) return;
    h.status = status;
    h.lastHeartbeat = now;
    h.eventCount += 1;
    if (detail) h.detail = detail;
  }

  private pushAlert(alert: AlertNotice): void {
    const existing = this.alerts.get(alert.id);
    if (existing) {
      existing.updatedAt = alert.updatedAt;
      existing.detail = alert.detail;
      existing.title = alert.title;
      return;
    }
    this.alerts.set(alert.id, alert);
  }

  acknowledgeAlert(alertId: string): void {
    const a = this.alerts.get(alertId);
    if (a) a.acknowledged = true;
    this.notifyListeners();
  }

  startSit(name: string, placeLabel?: string): SitSummary {
    if (this.activeSitId) {
      this.store.closeSit(this.activeSitId);
    }
    const created = this.store.createSit(
      name,
      Date.now(),
      placeLabel ?? this.operatorLocation?.label ?? null,
      this.operatorLocation ? { lat: this.operatorLocation.lat, lon: this.operatorLocation.lon } : null,
    );
    this.activeSitId = created.id;
    // Seed current live sightings into the newly started sit
    this.store.saveSitSightingsBulk(created.id, Array.from(this.sightings.values()));
    this.notifyListeners();
    return this.store.getSitSummary(created.id)!;
  }

  stopActiveSit(): SitSummary | null {
    if (!this.activeSitId) return null;
    const closed = this.store.closeSit(this.activeSitId, Date.now());
    this.activeSitId = null;
    this.notifyListeners();
    return closed;
  }

  snapshotCurrentWindowAsSit(name: string): SitSummary {
    const now = Date.now();
    const created = this.store.createSit(
      name,
      now - 15 * 60_000,
      this.operatorLocation?.label ?? null,
      this.operatorLocation ? { lat: this.operatorLocation.lat, lon: this.operatorLocation.lon } : null,
    );
    this.store.saveSitSightingsBulk(created.id, Array.from(this.sightings.values()));
    const closed = this.store.closeSit(created.id, now)!;
    this.notifyListeners();
    return closed;
  }

  annotateDevice(
    key: string,
    patch: { customName?: string; observerNote?: string; mine?: boolean; bookmarked?: boolean },
  ): Sighting | null {
    const annotations = this.store.getAnnotations();
    const cur = annotations.get(key) ?? { key, mine: false, bookmarked: false };
    const next = {
      key,
      customName: patch.customName !== undefined ? patch.customName : cur.customName,
      observerNote: patch.observerNote !== undefined ? patch.observerNote : cur.observerNote,
      mine: patch.mine !== undefined ? patch.mine : cur.mine,
      bookmarked: patch.bookmarked !== undefined ? patch.bookmarked : cur.bookmarked,
    };
    this.store.upsertAnnotation(next);
    const live = this.sightings.get(key);
    if (live) {
      live.customName = next.customName;
      live.observerNote = next.observerNote;
      live.mine = next.mine;
      live.bookmarked = next.bookmarked;
      if (next.customName?.trim()) live.title = next.customName.trim();
      if (this.activeSitId) this.store.saveSitSighting(this.activeSitId, live);
    }
    this.notifyListeners();
    return live ?? null;
  }

  addCustomFleet(fleet: Fleet): Fleet {
    this.store.saveCustomFleet(fleet);
    this.signatures.upsertFleet(fleet);
    this.notifyListeners();
    return fleet;
  }

  trustWifiNetwork(
    ssid: string,
    opts: { label?: string; travels?: boolean; learningFrozen?: boolean } = {},
  ): TrustedNetworkProfile[] {
    const p = this.trustedWatcher.trustSsid(ssid, {
      label: opts.label,
      travels: opts.travels,
      freezeAfterInitial: opts.learningFrozen,
    });
    if (opts.learningFrozen !== undefined) {
      this.trustedWatcher.setLearningFrozen(p.ssid, opts.learningFrozen);
    }
    const all = this.trustedWatcher.getProfiles();
    this.store.saveTrustedNetworks(all);
    this.notifyListeners();
    return all;
  }

  setTrustedFrozen(ssid: string, frozen: boolean): TrustedNetworkProfile[] {
    this.trustedWatcher.setLearningFrozen(ssid, frozen);
    const all = this.trustedWatcher.getProfiles();
    this.store.saveTrustedNetworks(all);
    this.notifyListeners();
    return all;
  }

  removeTrustedNetwork(ssid: string): TrustedNetworkProfile[] {
    this.trustedWatcher.removeSsid(ssid);
    const all = this.trustedWatcher.getProfiles();
    this.store.saveTrustedNetworks(all);
    this.notifyListeners();
    return all;
  }

  async downloadPlateReaders() {
    const targetDir = this.dataDir ?? this.assetsDir;
    fs.mkdirSync(targetDir, { recursive: true });
    const dest = path.join(targetDir, 'plate-readers.geojson.gz');
    const stats = await this.sensorsGeo.downloadPlateReaders(dest);
    this.notifyListeners();
    return stats;
  }

  ingest(event: SensorEvent): void {
    const now = event.at ?? Date.now();
    const annotations = this.store.getAnnotations();

    switch (event.type) {
      case 'location_fix': {
        if (event.source === 'simulation' && this.hasRealLocation) {
          break;
        }
        if (event.source !== 'simulation') {
          this.hasRealLocation = true;
        }
        this.operatorLocation = {
          lat: event.lat,
          lon: event.lon,
          accuracyM: event.accuracyM,
          label: event.label ?? this.operatorLocation?.label,
        };
        this.bumpSensor(
          event.source ?? 'corelocation',
          now,
          'online',
          `${event.lat.toFixed(4)}, ${event.lon.toFixed(4)}`,
        );
        break;
      }

      case 'wifi_scan': {
        if (event.permissionRedacted) {
          this.bumpSensor(
            event.source ?? 'corewlan',
            now,
            'permission_needed',
            process.env.SITREP_DESKTOP === '1'
              ? 'Grant Location Services to SIT-REP in System Settings so macOS reveals Wi-Fi SSID/BSSID'
              : 'Grant Location Services to SitRepSensor.app so macOS reveals SSID/BSSID',
          );
          break;
        }
        this.bumpSensor(
          event.source ?? 'corewlan',
          now,
          'online',
          `${event.networks.length} APs scanned`,
        );
        if (event.connectedSsid !== undefined || event.connectedBssid !== undefined) {
          this.connectedWifi = {
            ssid: event.connectedSsid ?? null,
            bssid: event.connectedBssid ?? null,
          };
        }

        const batchForFlood: Array<{ key: string; ssid: string; isNew: boolean; rssi: number }> = [];
        for (const net of event.networks) {
          const bssid = net.bssid.toUpperCase();
          const key = `WIFI:${bssid}`;
          const isNew = !this.sightings.has(key);
          batchForFlood.push({ key, ssid: net.ssid, isNew, rssi: net.rssi });
        }

        const beaconFlood = this.floodMonitor.observeWifiBatch(batchForFlood, now);
        if (beaconFlood) this.pushAlert(beaconFlood);

        const karmaAlerts = this.networkIntegrityWatcher.observeWifiScan(
          event.networks.map((n) => ({
            bssid: n.bssid,
            ssid: n.ssid,
            security: n.security,
            rssi: n.rssi,
          })),
          now,
        );
        for (const ka of karmaAlerts) this.pushAlert(ka);

        for (const net of event.networks) {
          const bssid = net.bssid.toUpperCase();
          const key = `WIFI:${bssid}`;
          if (this.floodMonitor.isQuarantined(key)) continue;

          const prev = this.sightings.get(key);
          const ann = annotations.get(key);
          const ieDecoded = decodeWifiIes(net.ieHex);
          const vendorIes = ieDecoded.vendorIes.map((v) => ({
            ...v,
            vendorName: this.radioDb.vendorForOui24(v.oui),
          }));
          const vendor = this.radioDb.vendorForMac(bssid);
          const matchedFleets = this.signatures.match({
            kind: 'WIFI',
            address: bssid,
            name: net.ssid,
            hiddenSsid: net.hiddenSsid,
            serviceUuids: [],
            mfgRecords: [],
            serviceData: [],
            vendorIes,
          });

          const drone = decodeRemoteId({
            serviceData: [],
            vendorIes,
            previous: prev?.drone,
            now,
          });

          const security = ieDecoded.security ?? net.security ?? prev?.security ?? null;
          const snr =
            net.noise !== undefined && net.noise !== null ? net.rssi - net.noise : (prev?.snr ?? null);
          const band =
            net.band ??
            (net.channel <= 14 ? '2.4GHz' : net.channel <= 177 ? '5GHz' : '6GHz');

          const rssiHistory = [...(prev?.rssiHistory ?? []), { at: now, rssi: net.rssi }].slice(-40);
          const attentionNotes = matchedFleets
            .filter((f) => f.attentionNote.trim().length > 0)
            .map((f) => ({ fleetName: f.name, note: f.attentionNote }));

          const sighting: Sighting = {
            key,
            kind: 'WIFI',
            address: bssid,
            randomized: isRandomizedMac(bssid),
            title:
              ann?.customName?.trim() ||
              net.ssid.trim() ||
              matchedFleets[0]?.name ||
              `Hidden AP (${bssid.slice(-8)})`,
            subtitle: vendor ?? matchedFleets[0]?.name ?? `${band} Ch ${net.channel}`,
            customName: ann?.customName,
            observerNote: ann?.observerNote,
            ssid: net.ssid,
            hiddenSsid: net.hiddenSsid ?? net.ssid.trim().length === 0,
            vendor,
            rssi: net.rssi,
            minRssi: prev?.minRssi !== null && prev?.minRssi !== undefined ? Math.min(prev.minRssi, net.rssi) : net.rssi,
            maxRssi: prev?.maxRssi !== null && prev?.maxRssi !== undefined ? Math.max(prev.maxRssi, net.rssi) : net.rssi,
            noise: net.noise ?? prev?.noise ?? null,
            snr,
            channel: ieDecoded.dsChannel ?? net.channel,
            band,
            channelWidthMhz: net.channelWidthMhz ?? prev?.channelWidthMhz ?? null,
            security,
            vendorIes,
            firstSeen: prev?.firstSeen ?? now,
            lastSeen: now,
            hitCount: (prev?.hitCount ?? 0) + 1,
            gone: false,
            fleetIds: matchedFleets.map((f) => f.id),
            fleetNames: matchedFleets.map((f) => f.name),
            classes: Array.from(new Set(matchedFleets.map((f) => f.kind))),
            extraAttention: attentionNotes.length > 0,
            attentionNotes,
            decodedFields: ieDecoded.fields,
            protocols: Array.from(
              new Set([...(security ? [security] : []), ...ieDecoded.protocols]),
            ),
            drone: drone ?? undefined,
            associatedClients: prev?.associatedClients,
            rssiHistory,
            mine: ann?.mine ?? false,
            bookmarked: ann?.bookmarked || matchedFleets.some((f) => f.bookmarked) || false,
          };

          this.sightings.set(key, sighting);
          const placeCnt = this.maybeRecordPlaceVisit(key, now);
          if (placeCnt !== undefined) sighting.seenPlacesCount = placeCnt;
          if (this.activeSitId) this.store.saveSitSighting(this.activeSitId, sighting);

          if (sighting.extraAttention && !sighting.mine && !prev) {
            this.pushAlert({
              id: `attn:${key}`,
              at: now,
              updatedAt: now,
              severity: 'warn',
              kind: 'extra_attention',
              title: `Extra Attention Signature: ${sighting.title} (${sighting.fleetNames.join(', ')})`,
              detail: attentionNotes.map((n) => `${n.fleetName}: ${n.note}`).join(' · '),
              deviceKey: key,
              acknowledged: false,
            });
          }

          if (net.ssid.trim()) {
            const tAlerts = this.trustedWatcher.observeWifi({
              ssid: net.ssid,
              bssid,
              security,
              rssi: net.rssi,
              lat: this.operatorLocation?.lat,
              lon: this.operatorLocation?.lon,
              now,
            });
            for (const ta of tAlerts) this.pushAlert(ta);
          }

          if (drone && this.settings.cotEnabled) {
            this.publishCot({
              uid: `UAS-${drone.uasId}`,
              lat: drone.lat,
              lon: drone.lon,
              altM: drone.altM,
              callsign: drone.uasId,
            });
          }
        }
        this.store.saveTrustedNetworks(this.trustedWatcher.getProfiles());
        this.evaluateDronesAndTrackers(now);
        break;
      }

      case 'ble_adv': {
        this.bumpSensor(event.source ?? 'corebluetooth', now, 'online', 'Receiving LE advertisements');
        const rawAddr = (event.extractedMac ?? event.peripheralUuid).toUpperCase();
        const key = `BLE:${rawAddr}`;
        if (this.floodMonitor.isQuarantined(key)) break;

        const prev = this.sightings.get(key);
        const isNew = !prev;
        const mfgRecords: MfgRecord[] = (event.mfgRecords ?? []).map((m) => ({
          companyId: m.companyId,
          companyName: this.radioDb.company(m.companyId),
          dataHex: m.dataHex,
        }));
        const serviceData: ServiceDataRecord[] = (event.serviceData ?? []).map((sd) => ({
          uuid: sd.uuid.toUpperCase(),
          uuidName: this.radioDb.serviceUuid(sd.uuid),
          dataHex: sd.dataHex,
        }));
        const serviceUuids = (event.serviceUuids ?? []).map((u) => u.toUpperCase());

        const bleDecoded = decodeBlePayloads({ mfgRecords, serviceData, serviceUuids });
        const randomized = isRandomizedMac(rawAddr);

        const floodNotice = this.floodMonitor.observeBleArrival({
          key,
          isNew,
          randomized,
          pairingFamily: bleDecoded.pairingFamily,
          hasLocalName: Boolean(event.localName && event.localName.trim().length > 0),
          rssi: event.rssi,
          now,
        });
        if (floodNotice) {
          this.pushAlert(floodNotice);
          if (this.floodMonitor.isQuarantined(key)) {
            this.sightings.delete(key);
            break;
          }
        }

        const matchedFleets = this.signatures.match({
          kind: 'BLE',
          address: rawAddr,
          name: event.localName ?? '',
          serviceUuids,
          mfgRecords,
          serviceData,
          vendorIes: [],
        });

        const drone = decodeRemoteId({
          serviceData,
          vendorIes: [],
          previous: prev?.drone,
          now,
        });

        const ann = annotations.get(key);
        const vendor =
          this.radioDb.vendorForMac(rawAddr) ?? mfgRecords[0]?.companyName ?? undefined;
        const appearanceName =
          event.appearance !== undefined && event.appearance !== null
            ? this.radioDb.appearance(event.appearance)
            : prev?.appearanceName;

        const attentionNotes = matchedFleets
          .filter((f) => f.attentionNote.trim().length > 0)
          .map((f) => ({ fleetName: f.name, note: f.attentionNote }));

        const classes = Array.from(
          new Set([
            ...matchedFleets.map((f) => f.kind),
            ...(bleDecoded.separatedTracker ? (['FINDER'] as const) : []),
            ...(drone ? (['DRONE'] as const) : []),
          ]),
        );

        const rssiHistory = [...(prev?.rssiHistory ?? []), { at: now, rssi: event.rssi }].slice(-50);

        const sighting: Sighting = {
          key,
          kind: 'BLE',
          address: rawAddr,
          randomized,
          title:
            ann?.customName?.trim() ||
            event.localName?.trim() ||
            (drone ? `UAS ${drone.uasId}` : undefined) ||
            bleDecoded.roleTitleHint ||
            matchedFleets[0]?.name ||
            appearanceName ||
            vendor ||
            `BLE ${rawAddr.slice(0, 8)}`,
          subtitle:
            vendor ??
            bleDecoded.protocols[0] ??
            (randomized ? 'BLE Ephemeral / Randomized' : 'Bluetooth LE'),
          customName: ann?.customName,
          observerNote: ann?.observerNote,
          localName: event.localName ?? prev?.localName ?? undefined,
          vendor,
          rssi: event.rssi,
          minRssi: prev?.minRssi !== null && prev?.minRssi !== undefined ? Math.min(prev.minRssi, event.rssi) : event.rssi,
          maxRssi: prev?.maxRssi !== null && prev?.maxRssi !== undefined ? Math.max(prev.maxRssi, event.rssi) : event.rssi,
          txPower: event.txPower ?? prev?.txPower ?? null,
          connectable: event.connectable ?? prev?.connectable ?? null,
          appearance: event.appearance ?? prev?.appearance ?? null,
          appearanceName: appearanceName ?? null,
          serviceUuids,
          mfgRecords,
          serviceData,
          firstSeen: prev?.firstSeen ?? now,
          lastSeen: now,
          hitCount: (prev?.hitCount ?? 0) + 1,
          gone: false,
          fleetIds: matchedFleets.map((f) => f.id),
          fleetNames: matchedFleets.map((f) => f.name),
          classes,
          extraAttention: attentionNotes.length > 0 || bleDecoded.separatedTracker,
          attentionNotes: [
            ...attentionNotes,
            ...(bleDecoded.separatedTracker
              ? [{ fleetName: 'Separated Tracker', note: 'Tag reports separated-from-owner state.' }]
              : []),
          ],
          decodedFields: bleDecoded.fields,
          protocols: bleDecoded.protocols,
          separatedTracker: bleDecoded.separatedTracker || prev?.separatedTracker,
          drone: drone ?? undefined,
          rssiHistory,
          mine: ann?.mine ?? false,
          bookmarked: ann?.bookmarked || matchedFleets.some((f) => f.bookmarked) || false,
        };

        this.sightings.set(key, sighting);
        const blePlaceCnt = this.maybeRecordPlaceVisit(key, now);
        if (blePlaceCnt !== undefined) sighting.seenPlacesCount = blePlaceCnt;
        if (this.activeSitId) this.store.saveSitSighting(this.activeSitId, sighting);

        if (attentionNotes.length > 0 && !sighting.mine && isNew) {
          this.pushAlert({
            id: `attn:${key}`,
            at: now,
            updatedAt: now,
            severity: 'warn',
            kind: 'extra_attention',
            title: `Extra Attention BLE: ${sighting.title}`,
            detail: attentionNotes.map((n) => `${n.fleetName}: ${n.note}`).join(' · '),
            deviceKey: key,
            acknowledged: false,
          });
        }

        if (drone && this.settings.cotEnabled) {
          this.publishCot({
            uid: `UAS-${drone.uasId}`,
            lat: drone.lat,
            lon: drone.lon,
            altM: drone.altM,
            callsign: drone.uasId,
          });
        }

        this.evaluateDronesAndTrackers(now);
        break;
      }

      case 'lan_snapshot': {
        this.bumpSensor(
          event.source ?? 'lan_probe',
          now,
          'online',
          `${event.neighbors.length} ARP hosts${event.mdnsServices ? ` · ${event.mdnsServices.length} mDNS` : ''}`,
        );

        const gwAlert = this.trustedWatcher.observeGateway({
          connectedSsid: this.connectedWifi?.ssid,
          gatewayIp: event.gatewayIp,
          gatewayMac: event.gatewayMac,
          now,
        });
        if (gwAlert) this.pushAlert(gwAlert);

        const mdnsByIpOrMac = new Map<
          string,
          NonNullable<Extract<SensorEvent, { type: 'lan_snapshot' }>['mdnsServices']>
        >();
        for (const svc of event.mdnsServices ?? []) {
          const k = (svc.mac?.toUpperCase() || svc.ip || svc.instanceName);
          const list = mdnsByIpOrMac.get(k) ?? [];
          list.push(svc);
          mdnsByIpOrMac.set(k, list);
        }

        for (const n of event.neighbors) {
          const mac = n.mac.toUpperCase();
          const key = `LAN:${mac}`;
          const prev = this.sightings.get(key);
          const ann = annotations.get(key);
          const vendor = this.radioDb.vendorForMac(mac);
          const svcs = [
            ...(mdnsByIpOrMac.get(mac) ?? []),
            ...(mdnsByIpOrMac.get(n.ip) ?? []),
          ];
          const primaryName =
            svcs[0]?.instanceName || n.hostname || (n.ip === event.gatewayIp ? `Gateway (${n.ip})` : n.ip);

          const matchedFleets = this.signatures.match({
            kind: 'LAN',
            address: mac,
            name: primaryName,
            serviceUuids: [],
            mfgRecords: [],
            serviceData: [],
            vendorIes: [],
          });

          const hasCameraSvc = svcs.some((s) =>
            ['_rtsp._tcp', '_axis-video._tcp', '_onvif._tcp'].includes(s.serviceType),
          );
          const classes = Array.from(
            new Set([
              ...matchedFleets.map((f) => f.kind),
              ...(hasCameraSvc ? (['CAMERA'] as const) : []),
            ]),
          );
          const attentionNotes = [
            ...matchedFleets
              .filter((f) => f.attentionNote.trim().length > 0)
              .map((f) => ({ fleetName: f.name, note: f.attentionNote })),
            ...(hasCameraSvc
              ? [{ fleetName: 'LAN Stream Discovery', note: 'Host advertises RTSP/ONVIF video service on local subnet.' }]
              : []),
          ];

          const sighting: Sighting = {
            key,
            kind: 'LAN',
            address: mac,
            randomized: isRandomizedMac(mac),
            title: ann?.customName?.trim() || primaryName,
            subtitle: `${n.ip}${vendor ? ` · ${vendor}` : ''}`,
            customName: ann?.customName,
            observerNote: ann?.observerNote,
            vendor,
            rssi: null,
            minRssi: null,
            maxRssi: null,
            firstSeen: prev?.firstSeen ?? now,
            lastSeen: now,
            hitCount: (prev?.hitCount ?? 0) + 1,
            gone: false,
            fleetIds: matchedFleets.map((f) => f.id),
            fleetNames: matchedFleets.map((f) => f.name),
            classes,
            extraAttention: attentionNotes.length > 0,
            attentionNotes,
            decodedFields: [
              { label: 'IPv4 Address', value: n.ip },
              ...(n.iface ? [{ label: 'Interface', value: n.iface }] : []),
              ...svcs.map((s) => ({
                label: `mDNS ${s.serviceType}`,
                value: `${s.instanceName}${s.port ? `:${s.port}` : ''}`,
                emphasis: hasCameraSvc,
              })),
            ],
            protocols: Array.from(
              new Set(['ARP', ...svcs.map((s) => s.serviceType)]),
            ),
            lan: {
              ip: n.ip,
              hostname: n.hostname,
              iface: n.iface,
              isGateway: n.ip === event.gatewayIp,
              mdnsServices: svcs.map((s) => ({
                serviceType: s.serviceType,
                instanceName: s.instanceName,
                port: s.port,
                txt: s.txt,
              })),
            },
            rssiHistory: [],
            mine: ann?.mine ?? false,
            bookmarked: ann?.bookmarked ?? false,
          };

          this.sightings.set(key, sighting);
          if (this.activeSitId) this.store.saveSitSighting(this.activeSitId, sighting);

          if (!prev && hasCameraSvc && !sighting.mine) {
            this.pushAlert({
              id: `lan-cam:${key}`,
              at: now,
              updatedAt: now,
              severity: 'warn',
              kind: 'lan_newcomer',
              title: `LAN Camera / RTSP Service Discovered: ${sighting.title} (${n.ip})`,
              detail: `Host ${mac} (${vendor ?? 'Unknown OUI'}) is advertising RTSP/video service on the local network.`,
              deviceKey: key,
              acknowledged: false,
            });
          }
        }

        // Also surface standalone mDNS services (e.g. from NWBrowser when IP/ARP isn't paired yet)
        if (event.neighbors.length === 0 && event.mdnsServices && event.mdnsServices.length > 0) {
          for (const svc of event.mdnsServices) {
            const key = `LAN:MDNS:${svc.serviceType}:${svc.instanceName}`;
            const prev = this.sightings.get(key);
            const ann = annotations.get(key);
            const hasCameraSvc = ['_rtsp._tcp', '_axis-video._tcp', '_onvif._tcp'].includes(
              svc.serviceType,
            );
            const matchedFleets = this.signatures.match({
              kind: 'LAN',
              address: key,
              name: svc.instanceName,
              serviceUuids: [],
              mfgRecords: [],
              serviceData: [],
              vendorIes: [],
            });
            const sighting: Sighting = {
              key,
              kind: 'LAN',
              address: `${svc.instanceName}.local`,
              randomized: false,
              title: ann?.customName?.trim() || svc.instanceName,
              subtitle: `Bonjour ${svc.serviceType}`,
              customName: ann?.customName,
              observerNote: ann?.observerNote,
              rssi: null,
              minRssi: null,
              maxRssi: null,
              firstSeen: prev?.firstSeen ?? now,
              lastSeen: now,
              hitCount: (prev?.hitCount ?? 0) + 1,
              gone: false,
              fleetIds: matchedFleets.map((f) => f.id),
              fleetNames: matchedFleets.map((f) => f.name),
              classes: Array.from(
                new Set([
                  ...matchedFleets.map((f) => f.kind),
                  ...(hasCameraSvc ? (['CAMERA'] as const) : []),
                ]),
              ),
              extraAttention: hasCameraSvc || matchedFleets.some((f) => f.attentionNote.length > 0),
              attentionNotes: hasCameraSvc
                ? [{ fleetName: 'Bonjour Camera', note: `Advertises ${svc.serviceType} on local link.` }]
                : [],
              decodedFields: [{ label: 'Bonjour Service', value: `${svc.instanceName} (${svc.serviceType})` }],
              protocols: ['mDNS', svc.serviceType],
              lan: {
                mdnsServices: [{ serviceType: svc.serviceType, instanceName: svc.instanceName, port: svc.port }],
              },
              rssiHistory: [],
              mine: ann?.mine ?? false,
              bookmarked: ann?.bookmarked ?? false,
            };
            this.sightings.set(key, sighting);
            if (this.activeSitId) this.store.saveSitSighting(this.activeSitId, sighting);
          }
        }
        break;
      }

      case 'pcap_frame': {
        this.bumpSensor(
          event.source ?? 'pcap_80211',
          now,
          'online',
          `Last frame: ${event.frameKind}`,
        );
        const srcMac = event.sourceMac.toUpperCase();

        if (event.frameKind === 'deauth_burst') {
          const alert = this.floodMonitor.observeDeauthBurst({
            bssid: event.bssid ?? srcMac,
            targetMac: event.targetMac,
            count: event.count ?? 5,
            channel: event.channel,
            now,
          });
          if (alert) this.pushAlert(alert);
          break;
        }

        if (event.frameKind === 'arp_conflict') {
          this.pushAlert({
            id: `arp-conflict:${event.ip ?? srcMac}:${Math.floor(now / 30_000)}`,
            at: now,
            updatedAt: now,
            severity: 'critical',
            kind: 'gateway_arp',
            title: `L2 ARP Conflict on ${event.ip ?? 'subnet'}`,
            detail: `IP ${event.ip ?? '?'} claimed by ${srcMac} (previously ${event.previousMac ?? 'different MAC'}).`,
            acknowledged: false,
          });
          break;
        }

        if (event.frameKind === 'station_assoc' && event.bssid) {
          const apKey = `WIFI:${event.bssid.toUpperCase()}`;
          const ap = this.sightings.get(apKey);
          if (ap) {
            const clients = new Set(ap.associatedClients ?? []);
            clients.add(srcMac);
            ap.associatedClients = Array.from(clients);
          }
        }

        const key = `PROBE:${srcMac}`;
        const prev = this.sightings.get(key);
        const ann = annotations.get(key);
        const vendor = this.radioDb.vendorForMac(srcMac);
        const directed = new Set(prev?.probe?.directedSsids ?? []);
        if (event.ssid && event.ssid.trim().length > 0 && event.ssid !== '<broadcast>') {
          directed.add(event.ssid.trim());
        }
        const directedList = Array.from(directed);
        const rssi = event.rssi ?? prev?.rssi ?? -75;

        const matchedFleets = this.signatures.match({
          kind: 'PROBE',
          address: srcMac,
          name: directedList[0] ?? '',
          serviceUuids: [],
          mfgRecords: [],
          serviceData: [],
          vendorIes: [],
        });

        const sighting: Sighting = {
          key,
          kind: 'PROBE',
          address: srcMac,
          randomized: isRandomizedMac(srcMac),
          title:
            ann?.customName?.trim() ||
            (directedList.length > 0
              ? `Station → "${directedList[0]}"`
              : `802.11 Client ${srcMac.slice(-8)}`),
          subtitle:
            vendor ??
            (event.bssid ? `Associated → ${event.bssid.toUpperCase()}` : '802.11 Monitor Probe'),
          customName: ann?.customName,
          observerNote: ann?.observerNote,
          vendor,
          rssi,
          minRssi: prev?.minRssi !== null && prev?.minRssi !== undefined ? Math.min(prev.minRssi, rssi) : rssi,
          maxRssi: prev?.maxRssi !== null && prev?.maxRssi !== undefined ? Math.max(prev.maxRssi, rssi) : rssi,
          channel: event.channel ?? prev?.channel ?? null,
          firstSeen: prev?.firstSeen ?? now,
          lastSeen: now,
          hitCount: (prev?.hitCount ?? 0) + 1,
          gone: false,
          fleetIds: matchedFleets.map((f) => f.id),
          fleetNames: matchedFleets.map((f) => f.name),
          classes: Array.from(new Set(matchedFleets.map((f) => f.kind))),
          extraAttention: matchedFleets.some((f) => f.attentionNote.trim().length > 0),
          attentionNotes: matchedFleets
            .filter((f) => f.attentionNote.trim().length > 0)
            .map((f) => ({ fleetName: f.name, note: f.attentionNote })),
          decodedFields: [
            ...(directedList.length > 0
              ? [{ label: 'Directed SSID Probes', value: directedList.join(', '), emphasis: true }]
              : []),
            ...(event.bssid
              ? [{ label: 'Associated BSSID', value: event.bssid.toUpperCase() }]
              : []),
          ],
          protocols: ['802.11 Radiotap'],
          probe: {
            directedSsids: directedList,
            associatedBssid: event.bssid?.toUpperCase() ?? prev?.probe?.associatedBssid,
          },
          rssiHistory: [...(prev?.rssiHistory ?? []), { at: now, rssi }].slice(-40),
          mine: ann?.mine ?? false,
          bookmarked: ann?.bookmarked ?? false,
        };

        this.sightings.set(key, sighting);
        const probePlaceCnt = this.maybeRecordPlaceVisit(key, now);
        if (probePlaceCnt !== undefined) sighting.seenPlacesCount = probePlaceCnt;
        if (this.activeSitId) this.store.saveSitSighting(this.activeSitId, sighting);
        this.evaluateDronesAndTrackers(now);
        break;
      }

      case 'radio_audio': {
        this.bumpSensor('radio_audio', now, 'online', `${event.mode.toUpperCase()} ${event.frequencyMhz} MHz`);
        break;
      }
    }
  }

  private evaluateDronesAndTrackers(now: number): void {
    const all = Array.from(this.sightings.values());
    const trackerAlerts = this.trackerDroneWatcher.evaluateTrackers(all, {
      trackerPersistMin: this.settings.trackerPersistMin,
      now,
    });
    for (const a of trackerAlerts) this.pushAlert(a);

    // Chasing Your Tail: evaluate cross-location co-travelers across all non-mine radios
    const multiPlaceMap = this.store.getMultiPlaceDevices(2, 7 * 86_400_000, now);
    if (multiPlaceMap.size > 0) {
      const { findings, alerts: coAlerts } = this.coTravelerWatcher.evaluate(all, multiPlaceMap, {
        now,
      });
      this.coTravelers = findings;
      for (const ca of coAlerts) this.pushAlert(ca);
    } else {
      this.coTravelers = [];
    }

    const drones = all
      .filter((s) => s.drone !== undefined)
      .map((s) => ({
        key: s.key,
        uasId: s.drone!.uasId,
        lat: s.drone!.lat,
        lon: s.drone!.lon,
        altM: s.drone!.altM,
        emergency: s.drone!.emergency,
      }));
    if (drones.length > 0) {
      const droneAlerts = this.trackerDroneWatcher.evaluateDrones(drones, {
        operator: this.operatorLocation,
        perimeterM: this.settings.dronePerimeterM,
        swarmCount: this.settings.droneSwarmCount,
        swarmWindowSec: this.settings.droneSwarmWindowSec,
        now,
      });
      for (const a of droneAlerts) this.pushAlert(a);
    }
  }

  private publishCot(input: {
    uid: string;
    lat: number;
    lon: number;
    altM?: number;
    callsign: string;
  }): void {
    try {
      if (!this.udpSocket) {
        this.udpSocket = dgram.createSocket('udp4');
      }
      const xml = formatCotXml(input);
      this.udpSocket.send(xml, this.settings.cotPort, this.settings.cotHost);
    } catch {
      // Non-fatal UDP send failure
    }
  }

  private computeChannels(sightings: Sighting[]): ChannelBucket[] {
    const byBandCh = new Map<string, { band: ChannelBucket['band']; channel: number; rssis: number[]; noises: number[]; snrs: number[] }>();
    for (const s of sightings) {
      if (s.kind !== 'WIFI' || s.gone || !s.channel || s.rssi === null) continue;
      const band = (s.band === '5GHz' || s.band === '6GHz' ? s.band : '2.4GHz') as ChannelBucket['band'];
      const mapKey = `${band}:${s.channel}`;
      const bucket = byBandCh.get(mapKey) ?? {
        band,
        channel: s.channel,
        rssis: [],
        noises: [],
        snrs: [],
      };
      bucket.rssis.push(s.rssi);
      if (s.noise !== undefined && s.noise !== null) bucket.noises.push(s.noise);
      if (s.snr !== undefined && s.snr !== null) bucket.snrs.push(s.snr);
      byBandCh.set(mapKey, bucket);
    }

    return Array.from(byBandCh.values())
      .map((b) => ({
        band: b.band,
        channel: b.channel,
        apCount: b.rssis.length,
        loudestRssi: Math.max(...b.rssis),
        avgNoise:
          b.noises.length > 0
            ? Math.round(b.noises.reduce((acc, v) => acc + v, 0) / b.noises.length)
            : null,
        bestSnr: b.snrs.length > 0 ? Math.max(...b.snrs) : null,
      }))
      .sort((a, b) => a.channel - b.channel);
  }

  getSighting(key: string): Sighting | undefined {
    return this.sightings.get(key);
  }

  getAlert(id: string): AlertNotice | undefined {
    return this.alerts.get(id);
  }

  getSnapshot(now = Date.now()): LiveStateSnapshot {
    const staleMs = this.settings.staleAfterSec * 1000;
    for (const s of this.sightings.values()) {
      if (s.kind !== 'LAN') {
        s.gone = now - s.lastSeen > staleMs;
      }
    }

    const sightings = Array.from(this.sightings.values()).sort((a, b) => {
      if (a.extraAttention !== b.extraAttention) return a.extraAttention ? -1 : 1;
      return (b.rssi ?? -999) - (a.rssi ?? -999);
    });

    const alerts = Array.from(this.alerts.values()).sort((a, b) => b.updatedAt - a.updatedAt);

    return {
      now,
      activeSit: this.activeSitId ? this.store.getSitSummary(this.activeSitId) : null,
      pinnedBaseline: this.store.getPinnedBaseline(),
      operatorLocation: this.operatorLocation,
      connectedWifi: this.connectedWifi,
      sightings,
      alerts,
      sensors: Array.from(this.sensors.values()),
      channels: this.computeChannels(sightings),
      quarantinedFloodCount: this.floodMonitor.getQuarantinedCount(),
      coTravelers: this.coTravelers,
      networkIntegrity: this.networkIntegrityWatcher.getStatus(),
      settings: this.getSettings(),
    };
  }
}
