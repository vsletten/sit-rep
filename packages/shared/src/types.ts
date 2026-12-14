export type RadioKind = 'WIFI' | 'BLE' | 'LAN' | 'PROBE';

export type SignatureClass =
  | 'FINDER'
  | 'BEACON'
  | 'SIGNAGE'
  | 'WEARABLE'
  | 'SURVEILLANCE'
  | 'DRONE'
  | 'HACKING'
  | 'BODYWORN'
  | 'LAW_ENFORCEMENT'
  | 'VEHICLE'
  | 'GLASSES'
  | 'AUDIO'
  | 'CAMERA'
  | 'THERMOSTAT'
  | 'LOCK'
  | 'HEALTH'
  | 'HOME'
  | 'ISP'
  | 'MESH'
  | 'TWO_WAY'
  | 'MILITARY'
  | 'PHONE'
  | 'OTHER';

export const ALL_SIGNATURE_CLASSES: SignatureClass[] = [
  'SURVEILLANCE',
  'CAMERA',
  'DRONE',
  'HACKING',
  'FINDER',
  'LAW_ENFORCEMENT',
  'GLASSES',
  'BODYWORN',
  'VEHICLE',
  'MESH',
  'TWO_WAY',
  'MILITARY',
  'LOCK',
  'WEARABLE',
  'AUDIO',
  'BEACON',
  'HOME',
  'THERMOSTAT',
  'HEALTH',
  'SIGNAGE',
  'ISP',
  'PHONE',
  'OTHER',
];

export type RuleKind =
  | 'OUI'
  | 'MAC_PREFIX'
  | 'NAME_GLOB'
  | 'NAME_CONTAINS'
  | 'SERVICE_UUID'
  | 'MANUFACTURER_ID'
  | 'MANUFACTURER_DATA'
  | 'VENDOR_IE_OUI'
  | 'SERVICE_DATA';

export interface SignatureRule {
  kind: RuleKind;
  text: string;
  companyId: number;
  dataPrefixHex: string;
  radio: 'WIFI' | 'BLE' | null;
  enabled: boolean;
}

export interface Fleet {
  id: string;
  name: string;
  enabled: boolean;
  matchAny: boolean;
  colorIndex: number;
  rules: SignatureRule[];
  minPeers?: number;
  peerWindowSec?: number;
  clusterByOui?: boolean;
  sequentialMac?: boolean;
  notes: string;
  attentionNote: string;
  builtIn: boolean;
  kind: SignatureClass;
  publisher?: string;
  bookmarked?: boolean;
}

export interface DecodedField {
  label: string;
  value: string;
  emphasis?: boolean;
}

export interface MfgRecord {
  companyId: number;
  companyName?: string;
  dataHex: string;
}

export interface ServiceDataRecord {
  uuid: string;
  uuidName?: string;
  dataHex: string;
}

export interface VendorIeRecord {
  oui: string;
  vendorName?: string;
  type: number;
  dataHex: string;
}

export interface DroneTelemetry {
  uasId: string;
  idType?: string;
  lat: number;
  lon: number;
  altM?: number;
  speedMps?: number;
  vspeedMps?: number;
  headingDeg?: number;
  operatorLat?: number;
  operatorLon?: number;
  emergency?: boolean;
  selfIdText?: string;
  source: 'OpenDroneID-BLE' | 'OpenDroneID-WiFi' | 'French-RID';
  trail: Array<{ at: number; lat: number; lon: number; altM?: number }>;
}

export interface LanDetails {
  ip?: string;
  hostname?: string;
  iface?: string;
  isGateway?: boolean;
  mdnsServices: Array<{
    serviceType: string;
    instanceName: string;
    port?: number;
    txt?: Record<string, string>;
  }>;
}

export interface ProbeDetails {
  directedSsids: string[];
  associatedBssid?: string;
}

export interface RssiSample {
  at: number;
  rssi: number;
}

export interface Sighting {
  key: string;
  kind: RadioKind;
  address: string;
  randomized: boolean;
  title: string;
  subtitle: string;
  customName?: string;
  observerNote?: string;
  ssid?: string;
  hiddenSsid?: boolean;
  localName?: string;
  vendor?: string;
  rssi: number | null;
  minRssi: number | null;
  maxRssi: number | null;
  noise?: number | null;
  snr?: number | null;
  txPower?: number | null;
  channel?: number | null;
  band?: string | null;
  channelWidthMhz?: number | null;
  security?: string | null;
  connectable?: boolean | null;
  appearance?: number | null;
  appearanceName?: string | null;
  serviceUuids?: string[];
  mfgRecords?: MfgRecord[];
  serviceData?: ServiceDataRecord[];
  vendorIes?: VendorIeRecord[];
  firstSeen: number;
  lastSeen: number;
  hitCount: number;
  gone: boolean;
  fleetIds: string[];
  fleetNames: string[];
  classes: SignatureClass[];
  extraAttention: boolean;
  attentionNotes: Array<{ fleetName: string; note: string }>;
  decodedFields: DecodedField[];
  protocols: string[];
  separatedTracker?: boolean;
  drone?: DroneTelemetry;
  lan?: LanDetails;
  probe?: ProbeDetails;
  associatedClients?: string[];
  rssiHistory: RssiSample[];
  mine: boolean;
  bookmarked: boolean;
  seenPlacesCount?: number;
}

export type SensorSourceId =
  | 'corewlan'
  | 'corebluetooth'
  | 'lan_probe'
  | 'pcap_80211'
  | 'corelocation'
  | 'simulation'
  | 'radio_audio';

export type SensorStatusKind =
  | 'online'
  | 'standby'
  | 'permission_needed'
  | 'degraded'
  | 'offline';

export interface SensorHealth {
  id: SensorSourceId;
  label: string;
  status: SensorStatusKind;
  detail: string;
  lastHeartbeat: number | null;
  eventCount: number;
}

export type SensorEvent =
  | {
      type: 'wifi_scan';
      at?: number;
      source?: SensorSourceId;
      permissionRedacted?: boolean;
      connectedBssid?: string | null;
      connectedSsid?: string | null;
      networks: Array<{
        bssid: string;
        ssid: string;
        hiddenSsid?: boolean;
        rssi: number;
        noise?: number | null;
        channel: number;
        band?: string;
        channelWidthMhz?: number;
        security?: string;
        beaconIntervalMs?: number;
        ieHex?: string;
      }>;
    }
  | {
      type: 'ble_adv';
      at?: number;
      source?: SensorSourceId;
      peripheralUuid: string;
      extractedMac?: string;
      localName?: string | null;
      rssi: number;
      txPower?: number | null;
      connectable?: boolean | null;
      appearance?: number | null;
      serviceUuids?: string[];
      mfgRecords?: Array<{ companyId: number; dataHex: string }>;
      serviceData?: Array<{ uuid: string; dataHex: string }>;
    }
  | {
      type: 'lan_snapshot';
      at?: number;
      source?: SensorSourceId;
      gatewayIp?: string | null;
      gatewayMac?: string | null;
      iface?: string | null;
      dnsServers?: string[];
      neighbors: Array<{
        ip: string;
        mac: string;
        hostname?: string;
        iface?: string;
      }>;
      mdnsServices?: Array<{
        ip?: string;
        mac?: string;
        hostname?: string;
        serviceType: string;
        instanceName: string;
        port?: number;
        txt?: Record<string, string>;
      }>;
    }
  | {
      type: 'pcap_frame';
      at?: number;
      source?: SensorSourceId;
      frameKind: 'probe_request' | 'station_assoc' | 'deauth_burst' | 'arp_conflict';
      sourceMac: string;
      bssid?: string;
      targetMac?: string;
      ssid?: string;
      rssi?: number;
      channel?: number;
      count?: number;
      ip?: string;
      previousMac?: string;
    }
  | {
      type: 'location_fix';
      at?: number;
      source?: SensorSourceId;
      lat: number;
      lon: number;
      accuracyM?: number;
      altM?: number;
      label?: string;
    }
  | {
      type: 'radio_audio';
      at?: number;
      source?: SensorSourceId;
      mode: 'aprs' | 'same' | 'vox_transcript';
      frequencyMhz: number;
      summary: string;
      lat?: number;
      lon?: number;
      raw?: string;
    };

export type AlertSeverity = 'info' | 'warn' | 'critical';

export type AlertKind =
  | 'trusted_network'
  | 'gateway_arp'
  | 'pairing_flood'
  | 'wifi_beacon_flood'
  | 'deauth_flood'
  | 'separated_tracker'
  | 'drone_perimeter'
  | 'drone_swarm'
  | 'extra_attention'
  | 'lan_newcomer'
  | 'co_traveler'
  | 'karma_ap'
  | 'network_integrity';

export interface AlertNotice {
  id: string;
  at: number;
  updatedAt: number;
  severity: AlertSeverity;
  kind: AlertKind;
  title: string;
  detail: string;
  deviceKey?: string;
  acknowledged: boolean;
}

export interface TrustedNetworkProfile {
  ssid: string;
  label: string;
  trustedAt: number;
  learningFrozen: boolean;
  travels: boolean;
  learnedBssids: string[];
  learnedOuis: string[];
  minSecurityRank: number;
  securityLabels: string[];
  expectedGatewayMac?: string | null;
  usualCoords?: { lat: number; lon: number } | null;
}

export interface SitSummary {
  id: string;
  name: string;
  startedAt: number;
  endedAt: number | null;
  isBaseline: boolean;
  placeLabel?: string | null;
  lat?: number | null;
  lon?: number | null;
  sightingCount: number;
  wifiCount: number;
  bleCount: number;
  lanCount: number;
  probeCount: number;
  alertCount: number;
}

export interface SitDiffResult {
  leftName: string;
  rightName: string;
  overlapPct: number;
  onlyLeft: Sighting[];
  onlyRight: Sighting[];
  inBoth: Sighting[];
  exclusiveAttention: Array<{ side: 'left' | 'right'; sighting: Sighting }>;
  randExclusivesCount: number;
}

export interface FilterQuery {
  kinds?: RadioKind[];
  classes?: SignatureClass[];
  minRssi?: number | null;
  search?: string;
  extraAttentionOnly?: boolean;
  bookmarkedOnly?: boolean;
  hideMine?: boolean;
  hideRandomizedBle?: boolean;
  newWithinSec?: number | null;
  persistentOnly?: boolean;
  includeGone?: boolean;
}

export type LlmProviderId = 'ollama' | 'gemini';

export interface AppSettings {
  simulationMode: boolean;
  staleAfterSec: number;
  dronePerimeterM: number;
  droneSwarmCount: number;
  droneSwarmWindowSec: number;
  trackerPersistMin: number;
  llmProvider: LlmProviderId;
  geminiModel: string;
  geminiApiKey?: string;
  ollamaBaseUrl: string;
  ollamaModel: string;
  redactCloudPayloads: boolean;
  cotEnabled: boolean;
  cotHost: string;
  cotPort: number;
  incidentsEnabled: boolean;
  tomtomApiKey: string;
  customIncidentFeedUrl: string;
}

export type IncidentCategory =
  | 'fire_ems'
  | 'traffic'
  | 'weather'
  | 'wildfire'
  | 'quake'
  | 'power'
  | 'tfr'
  | 'custom';

export type IncidentSeverity = 'info' | 'moderate' | 'severe';

export interface ScannerLink {
  label: string;
  url: string;
  provider: 'openmhz' | 'broadcastify';
}

export interface LiveIncident {
  id: string;
  category: IncidentCategory;
  severity: IncidentSeverity;
  title: string;
  summary: string;
  source: string;
  lat: number;
  lon: number;
  endLat?: number;
  endLon?: number;
  polyline?: number[][];
  polygon?: number[][][];
  address?: string;
  reportedAt: number;
  distanceKm?: number;
  url?: string;
  scannerLinks?: ScannerLink[];
}

export interface EnvironmentStatus {
  updatedAt: number;
  aqi?: {
    value: number;
    category: string;
    pm25?: number;
    station?: string;
    source: string;
    distanceKm?: number;
  };
  radiation?: {
    cpm: number;
    status: 'normal' | 'elevated';
    station: string;
    distanceKm?: number;
    source: string;
  };
}

export interface IncidentFeedStatus {
  id: string;
  label: string;
  active: boolean;
  count: number;
  error?: string;
}

export interface IncidentsResponse {
  updatedAt: number;
  feeds: IncidentFeedStatus[];
  incidents: LiveIncident[];
  environment?: EnvironmentStatus;
}

export interface LiveTrafficCamera {
  id: string;
  name: string;
  source: string;
  lat: number;
  lon: number;
  direction?: string;
  road?: string;
  imageUrl: string;
  streamUrl?: string;
  distanceKm?: number;
  updatedAt?: number;
}

export interface TrafficCamerasResponse {
  updatedAt: number;
  feeds: IncidentFeedStatus[];
  cameras: LiveTrafficCamera[];
}

export interface OverheadAircraft {
  hex: string;
  callsign: string;
  registration?: string;
  aircraftType?: string;
  category?: string;
  operator?: string;
  flagTags: string[];
  isInteresting: boolean;
  isCircling: boolean;
  cumulativeTurnDeg: number;
  lat: number;
  lon: number;
  altFt: number | null;
  groundSpeedKt: number | null;
  trackDeg: number | null;
  verticalRateFpm: number | null;
  squawk?: string;
  distanceKm: number;
  trail: Array<{ at: number; lat: number; lon: number; altFt?: number | null }>;
  lastSeen: number;
}

export interface AirspaceResponse {
  updatedAt: number;
  source: string;
  aircraft: OverheadAircraft[];
  circlingCount: number;
  flaggedCount: number;
  error?: string;
}

export interface CoTravelerPlace {
  placeKey: string;
  label?: string;
  lat: number;
  lon: number;
  seenAt: number;
}

export interface CoTravelerFinding {
  deviceKey: string;
  title: string;
  kind: RadioKind;
  distinctPlaces: number;
  maxSpreadMeters: number;
  places: CoTravelerPlace[];
  lastSeen: number;
  rssi: number | null;
}

export interface SensorBreakdownCounts {
  total: number;
  plate: number;
  camera: number;
  speed: number;
  red: number;
  gunshot: number;
}

export interface PointExposureSummary {
  lat: number;
  lon: number;
  inSightlineCount: number;
  inSightlineSensors: FixedSensorFeature[];
  within500m: SensorBreakdownCounts;
  within1km: SensorBreakdownCounts;
}

export interface RouteExposureOption {
  id: string;
  label: string;
  distanceKm: number;
  durationMin: number;
  geometry: Array<[number, number]>;
  exposureScore: number;
  counts: SensorBreakdownCounts;
  hits: FixedSensorFeature[];
  isCleanest: boolean;
}

export interface RouteAuditResponse {
  origin: { lat: number; lon: number; label?: string };
  destination: { lat: number; lon: number; label: string };
  routes: RouteExposureOption[];
}

export interface NetworkIntegrityStatus {
  checkedAt: number | null;
  status: 'ok' | 'warn' | 'alert' | 'unknown';
  dnsServers: string[];
  dnsHijackSuspected: boolean;
  captivePortalSuspected: boolean;
  publicIp?: string | null;
  publicOrg?: string | null;
  publicCity?: string | null;
  publicCountry?: string | null;
  egressChanged: boolean;
  egressChangeDetail?: string | null;
  vpnInterfaceActive: boolean;
  karmaAlertsCount: number;
  issues: string[];
}

export type FixedSensorKind = 'plate' | 'camera' | 'speed' | 'red' | 'gunshot';

export interface FixedSensorFeature {
  id: string;
  lat: number;
  lon: number;
  kind: FixedSensorKind;
  operator?: string;
  manufacturer?: string;
  brand?: string;
  facings?: number[];
  direction?: string;
}

export interface FixedSensorStats {
  total: number;
  plate: number;
  camera: number;
  speed: number;
  red: number;
  gunshot: number;
  platesLoaded: boolean;
  platesUpdatedAt: number | null;
}

export interface ChannelBucket {
  band: '2.4GHz' | '5GHz' | '6GHz';
  channel: number;
  apCount: number;
  loudestRssi: number;
  avgNoise: number | null;
  bestSnr: number | null;
}

export interface LiveStateSnapshot {
  now: number;
  activeSit: SitSummary | null;
  pinnedBaseline: SitSummary | null;
  operatorLocation: { lat: number; lon: number; accuracyM?: number; label?: string } | null;
  connectedWifi: { ssid: string | null; bssid: string | null } | null;
  sightings: Sighting[];
  alerts: AlertNotice[];
  sensors: SensorHealth[];
  channels: ChannelBucket[];
  quarantinedFloodCount: number;
  coTravelers?: CoTravelerFinding[];
  networkIntegrity?: NetworkIntegrityStatus;
  settings: AppSettings;
}
