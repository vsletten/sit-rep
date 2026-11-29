# `sit-rep` — macOS RF & Local Network Situational Awareness System Design

**Date:** 2026-11-28
**Target Repository:** `/Users/victorsletten/src/vsletten/sit-rep/main`
**Reference Upstream:** OffGridPete `Fieldwatch` (MIT License)

---

## 1. Purpose & Design Philosophy

`sit-rep` is the macOS desktop installment of a situational-awareness suite alongside `home-sentry` and `world-monitor`. Inspired by OffGridPete's Android `Fieldwatch` app, `sit-rep` brings passive radio-frequency (Wi-Fi + Bluetooth LE + 802.11 monitor sweeps) and local-network (mDNS/Bonjour, SSDP, ARP, Gateway/DNS) awareness to Apple Silicon MacBooks, paired with a multi-pane Tactical Web Command Center and a dual cloud/local LLM Analyst (`Gemini` + `Ollama`).

Core invariants carried forward from Fieldwatch:
1. **Passive & Non-Associative:** `sit-rep` listens to RF beacons, BLE advertisements, LAN broadcasts, and optional 802.11 radiotap captures; it never injects frames, associates with unknown networks, or probes targets actively unless inspecting the already-joined local subnet's OS ARP/mDNS state.
2. **Evidence Over Speculation:** OUI, Bluetooth SIG Company ID, Service UUID, and RSI-1 signature matches are presented as *hypotheses*, never personal or legal identities. RSSI is reported as signal loudness at the MacBook (`dBm`) plus CoreWLAN noise floor (`SNR dB`), never converted into fabricated meter distances.
3. **Local-First Ownership & Privacy:** All observations, Sits, Baselines, Trusted Networks, and notes live locally in SQLite on the MacBook. Cloud LLM requests automatically redact MAC tails, UAS serials, and exact coordinates by default (toggleable), while local Apple Silicon `Ollama` requests stay 100% on-device.

---

## 2. System Architecture (Approach 1: Thin Native Sensors + Smart TypeScript Core)

```
┌───────────────────────────────────────────────────────────────────────────┐
│ macOS Host (Apple Silicon, macOS 26+)                                     │
│                                                                           │
│  ┌──────────────────────────────┐   ┌──────────────────────────────────┐  │
│  │ SitRepSensor.app (Swift)     │   │ sitrep-pcap (Swift / tcpdump/BPF)│  │
│  │ • User-session Menu Bar .app │   │ • Mode A: L2 ARP/DHCP/DNS Watch  │  │
│  │ • CoreWLAN (SSID/BSSID/SNR/IE│   │ • Mode B: 802.11 Monitor Sweep   │  │
│  │ • CoreBluetooth (Adv/Mfg/Svc)│   │   (Probes, Stations, Deauths)    │  │
│  │ • CoreLocation (Lat/Lon)     │   └────────────────┬─────────────────┘  │
│  │ • NWBrowser mDNS + ARP/Route │                    │                    │
│  └──────────────┬───────────────┘                    │                    │
│                 └─────────────────┬──────────────────┘                    │
│                                   ▼ WS /ws/ingest (SensorEvent JSON)      │
│  ┌─────────────────────────────────────────────────────────────────────┐  │
│  │ packages/server (TypeScript · Bun/Node · node:sqlite)               │  │
│  │ • RadioDb Binary Lookup (SPLK v1: IEEE OUI 24/28/36, BT SIG, UUID)  │  │
│  │ • RSI-1 Signature Engine (364 built-in fleets + custom rules)       │  │
│  │ • Protocol Decoders (Continuity/FindMy, FastPair, OpenDroneID,      │  │
│  │   French RID, Matter, HomeKit, Sidewalk, BTHome, RSN/Vendor IEs)    │  │
│  │ • Behavioral Watchers (Trusted Nets, Pairing/Beacon/Deauth Floods,  │  │
│  │   Separated Trackers, Drone Swarm/Perimeter, LAN/Gateway Watch)     │  │
│  │ • Sits, Baselines, Sit-Diff, Fieldwatch Import, CoT UDP Publisher   │  │
│  │ • Dual LLM Analyst (@google/genai + Local Ollama + Redaction)       │  │
│  └────────────────────────────────┬────────────────────────────────────┘  │
│                                   ▼ HTTP /api/* + WS /ws/live             │
│  ┌─────────────────────────────────────────────────────────────────────┐  │
│  │ packages/web (React 19 + Vite + Tailwind CSS + MapLibre GL)         │  │
│  │ • 3-Pane Tactical Command Center + Anomaly Ribbon                   │  │
│  │ • Views: Live Roster, Radar & Spectrum SNR, Map & ALPR Cameras,     │  │
│  │   Hunt Geiger (WebAudio + Strip Chart), Sits & Baseline Diff,       │  │
│  │   RSI-1 Signature Catalog, Trusted Networks, AI SITREP Drawer       │  │
│  └─────────────────────────────────────────────────────────────────────┘  │
└───────────────────────────────────────────────────────────────────────────┘
```

### Monorepo Directory Structure

```
sit-rep/main/
├── package.json                  # Workspace scripts (dev, build, test, sensor:build)
├── tsconfig.base.json
├── NOTICE                        # Attribution for Fieldwatch (MIT), IEEE, BT SIG, OSM ODbL
├── assets/
│   ├── fieldwatch-signatures.rsi # 364 stock RSI-1 signatures (catalog v118)
│   ├── radiodb.bin               # Binary IEEE OUI/CID + BT SIG lookup table
│   └── fieldwatch-sensors.geojson.gz # OSM/ALPR fixed camera sensor points
├── packages/
│   ├── shared/                   # TypeScript domain models, WS envelopes, filter AST, redaction
│   ├── server/                   # Core engine, decoders, watchers, SQLite store, LLM, HTTP/WS
│   └── web/                      # React + Vite + Tailwind + MapLibre Tactical Command Center
├── sensors/
│   ├── macos-sensor/             # Swift Package + .app bundle builder for SitRepSensor.app
│   └── pcap-worker/              # Elevated BPF / 802.11 radiotap capture CLI helper
└── docs/
    └── superpowers/
        ├── specs/2026-11-28-sit-rep-design.md
        └── plans/2026-11-28-sit-rep-v1.md
```

---

## 3. Component Specifications

### 3.1 Sensor Layer & Future Extensibility (`SensorEvent` Bus)

All collectors push newline-delimited or WebSocket JSON messages (`SensorEvent`) to `ws://127.0.0.1:4310/ws/ingest`:
- **`wifi_scan`**: Emitted by `SitRepSensor.app` (`CoreWLAN`). Contains `bssid`, `ssid`, `hiddenSsid`, `rssi`, `noise` (enabling `snr = rssi - noise`), `channel`, `band` (`2.4GHz` | `5GHz` | `6GHz`), `channelWidthMhz`, `security`, `beaconIntervalMs`, and raw `ieHex` (`informationElements`). Also reports current associated interface BSSID/SSID.
- **`ble_adv`**: Emitted by `SitRepSensor.app` (`CoreBluetooth`). Contains `peripheralUuid` (macOS privacy-rotated identifier), optional payload-extracted address, `localName`, `rssi`, `txPower`, `connectable`, `serviceUuids`, `serviceData` (`uuid` → `hex`), and `mfgRecords` (`companyId` → `hex`).
- **`lan_snapshot`**: Emitted by `SitRepSensor.app` + server OS probes. Contains ARP neighbor entries (`ip`, `mac`, `iface`, `permanent`), default gateway (`ip`, `mac`, `iface`), DNS resolvers, and discovered `mDNS`/`Bonjour` services (`serviceType`, `instanceName`, `hostName`, `port`, `ips`, `txtRecords`).
- **`pcap_frame`**: Emitted by `sitrep-pcap`. Supports:
  - `arp_event`: Gratuitous ARP or conflicting IP→MAC announcements on active interface.
  - `probe_request`: Client station `sourceMac`, `rssi`, `channel`, directed `ssid` (if non-wildcard), `vendorIes`.
  - `station_assoc`: Observed data/control association between `stationMac` and `bssid`.
  - `deauth_burst`: Count of 802.11 `deauth` / `disassoc` management frames per `bssid`/`targetMac` over a 5-second window.
- **`location_fix`**: Operator `lat`, `lon`, `accuracyM`, `altitudeM`, `source` (`corelocation` | `manual` | `demo`).
- **`radio_audio`** *(Reserved Phase 2 Seam)*: Schema reserved for Baofeng K1 audio input (`aprs_packet`, `same_alert`, `vox_transcript`) so Phase 2 requires zero server/bus refactoring.

**Degraded & Simulation Modes:**
- Each sensor registers heartbeats (`SensorHealth`: `online` | `degraded` | `permission_needed` | `standby` | `offline`).
- If `CoreWLAN` returns `nil` SSID/BSSID (Location permission not yet granted to `SitRepSensor.app`), the server marks `CoreWLAN` as `permission_needed` and surfaces one-click setup instructions in the UI.
- Built-in deterministic + live-ticking **Simulation / Replay Generator** allows exercising every view, decoder, flood burst, drone track, evil twin, and Sit Diff without hardware dependencies.

### 3.2 Lookup & Signature Engine (`packages/server/src/lookup` & `signatures`)

- **`RadioDb` (`SPLK` v1 Binary Reader):**
  - Parses `assets/radiodb.bin` into typed arrays (`mal`, `cid`, `long` 28/36-bit prefixes, `btc` 16-bit Bluetooth company IDs, `app` GAP Appearances with category mask fallback `0xFFC0`, `uuid` 16-bit service UUIDs, and UTF-8 `noff`/`nstr` string table).
  - Handles locally-administered/randomized MAC bit (`(firstByte & 0x02) !== 0`) identically to Fieldwatch.
- **`SignatureEngine` (RSI-1 v1):**
  - Loads `assets/fieldwatch-signatures.rsi` (364 fleets across 22 `SignatureClass` categories, 51 with `attentionNote`) plus user-created custom fleets persisted in SQLite.
  - Evaluates all RSI-1 rule types: `OUI`, `MAC_PREFIX`, `NAME_GLOB`, `NAME_CONTAINS`, `SERVICE_UUID`, `MANUFACTURER_ID`, `MANUFACTURER_DATA`, `VENDOR_IE_OUI`, and `SERVICE_DATA` respecting `matchAny` (`OR` vs `AND`) and optional `radio` (`WIFI` | `BLE`) constraints.
  - Extends matching to LAN hosts (matching ARP MAC `OUI` and mDNS instance names against RSI-1 rules!).

### 3.3 Passive Protocol Decoders (`packages/server/src/decoders`)

1. **Apple Continuity (`0x004C`)**: Decodes TLV frames — `0x02` iBeacon (UUID/major/minor/measured power, including Tesla & retail Atrius prefixes), `0x05` AirDrop, `0x07` Proximity Pairing (AirPods/Beats model lookup), `0x09`/`0x0A` AirPlay target/source, `0x0C` Handoff, `0x0D`/`0x0E` Tether Hotspot, `0x0F` Nearby Action, `0x10` Nearby Info, and `0x12` **Find My / AirTag** (extracting separated-from-owner status bits).
2. **Google Fast Pair (`0xFE2C`) & Eddystone (`0xFEAA`) & Exposure Notification (`0xFD6F`)**: Extracts 24-bit Fast Pair model IDs (mapped to consumer headset/tag names) or anti-stalking frames, Eddystone-UID/URL/TLM, and Exposure Notification metadata.
3. **Smart Home & Mesh BLE**: **Matter** (`0xFFF6` commissionable discriminator/vendor/product), **HomeKit** (`0x004C` TLV `0x06` pairing status & accessory category), **Amazon Sidewalk** (`0xFEBE` / `0x0171`), **BTHome v2** (`0xFCD2` temperature, humidity, battery, door/window open, motion binary states), and **Microsoft CDP / Swift Pair** (`0x0006`).
4. **Remote ID (UAS / Drones)**:
   - **ASTM F3411 / OpenDroneID** over BLE `0xFFFA` and Wi-Fi Vendor IE `FA:0B:BC` type `0x0D` (Basic ID / CTA-2063 serial, aircraft lat/lon/altitude/speed/heading, emergency status, Self-ID text, and System/Operator lat/lon).
   - **French Remote ID** (`6A:5C:35` Wi-Fi Vendor IE TLV aircraft/takeoff coordinates & ID).
5. **Wi-Fi Information Elements**: Parses RSN (`0x30`) cipher/AKM suites (WPA2/WPA3/SAE/OWE/802.1X), WPA1 (`00:50:F2:01`), Hotspot 2.0 Interworking (`0x6B`), DS Parameter channel (`0x03`), and Vendor IEs (`0xDD`).

### 3.4 Behavioral Anomaly Watchers (`packages/server/src/watchers`)

1. **Trusted Networks & Gateway Sentinel**:
   - Operators mark any SSID as Trusted (with optional *Travels/Mobile Hotspot* toggle and *Freeze Learning* switch).
   - Learns observed BSSIDs, vendor OUIs, security ranks (`open` < `wep` < `wpa` < `wpa2` < `wpa3`), peak RSSI, usual coordinates, and (when connected on macOS) gateway MAC & DNS servers.
   - Emits `trusted_network_anomaly` on: unlearned BSSID/OUI when learning is frozen, security downgrade (e.g. WPA2/3 → Open Evil Twin), appearance far from learned locations, or live ARP gateway MAC change on the active subnet.
2. **Flood Monitor & Quarantine**:
   - **BLE Pairing & Name Flood**: Sliding 10-second window tracking brand-new BLE identifiers advertising Continuity `0x07`/`0x0F`, Fast Pair, Swift Pair, or randomized-name bursts within a tight median-RSSI band (filtering out legitimate Find My `0x12` and Windows `0x0006:0x01` background chatter).
   - **Wi-Fi Beacon Flood**: Detects bursts of ephemeral same-loudness SSIDs appearing in a single scan cycle.
   - **802.11 Deauth Flood**: Alerts when `sitrep-pcap` reports elevated deauthentication/disassociation frame rates.
   - Quarantines flood burst device keys so rosters and Sit diffs remain clean.
3. **Tracker & Multi-Place Persistence Monitor**:
   - Tracks separated Find My / tracker-class devices continuously audible across >= 30 minutes (or configurable threshold in demo/desk mode) and across >= 2 distinct saved Sits/locations, excluding devices marked *Mine*.
4. **Drone Perimeter & Swarm Monitor**:
   - Maintains live UAS flight trails keyed by UAS ID; fires alerts when a drone enters the configured perimeter (`100m`, `250m`, `500m`, `1000m`), broadcasts emergency status, or when `>= N` distinct drones appear within the swarm window.
5. **LAN Newcomer & Surveillance Highlight**:
   - Flags newly discovered ARP MACs on Trusted Networks, RTSP/ONVIF camera mDNS announcements, and any sighting matching an RSI-1 fleet with a non-empty `attentionNote` (or bookmarked fleet).

### 3.5 SQLite Storage, Sits, Baselines & Interop (`packages/server/src/storage`)

Uses Node 24's built-in `node:sqlite` (`DatabaseSync`, WAL mode):
- Tables: `sits`, `sit_sightings`, `trusted_networks`, `custom_signatures`, `device_annotations` (`custom_name`, `observer_note`, `is_mine`, `bookmarked`), `place_sightings`, `alerts`, `settings`.
- **Sits & Baselines**:
  - Rolling in-memory live state (`LiveStore`) + one-click **Start Named Sit** / **Snapshot Last 15m as Sit** / **Pin Sit as Baseline**.
  - **`SitDiff` Engine**: Compares any two Sits (or *Live Window* vs *Pinned Baseline*), computing union/overlap %, exclusive Wi-Fi / BLE / LAN / Probe breakdowns, RAND fraction, exclusive *Extra Attention* & *Named* devices, and changed decoded states.
  - **Imports & Exports**: Export Sit as Markdown Debrief, JSON, CSV, or **ATAK Cursor-on-Target (CoT)** UDP XML; import Fieldwatch Android JSON exports for desktop inspection.

### 3.6 Dual LLM Analyst (`packages/server/src/llm`)

- **Providers**:
  - `gemini`: Official `@google/genai` SDK (`gemini-2.5-flash` default, configurable model, reads `GEMINI_API_KEY`).
  - `ollama`: Local OpenAI-compatible HTTP client (`http://127.0.0.1:11434/v1/chat/completions`, auto-discovers installed local Ollama models via `/api/tags`).
- **Privacy Redactor**:
  - When `redactCloudPayloads` is enabled (default `true` for cloud providers, `false` for localhost Ollama), masks the lower 3 octets of MACs/BSSIDs (`EC:71:DB:**:**:**`), hashes UAS serials, and rounds/masks GPS coordinates before prompt assembly, restoring display labels only locally if needed.
- **Five Structured Workflows**:
  1. `analyzeDevice(deviceKey)`: Port of Fieldwatch's `DeviceDetailPrompt` extended with LAN/mDNS, CoreWLAN SNR, and 802.11 probe context.
  2. `generateSitrep(sitId | 'live')`: Port of Fieldwatch's `DebriefPrompt` comparing 5m vs 15m arrival rates, RSSI/SNR bands, Extra Attention rows, LAN posture, and tracker stress-tests.
  3. `analyzeSitDiff(leftId, rightId)`: Port of Fieldwatch's `SitDiffPrompt` explaining whether changes represent environmental drift, cap/RAND churn, or genuine new fixtures.
  4. `triageAlert(alertId)`: Evidence-backed plain-English breakdown of a specific anomaly (e.g. Evil Twin candidate, Pairing Flood, or Separated Tag).
  5. `translateNaturalFilter(query)`: Structured JSON output translating natural-language queries (*"strong surveillance or camera devices seen in last 5 minutes"*) into `FilterQuery` AST predicates applied directly to the UI table.

### 3.7 Tactical Web Command Center (`packages/web`)

Dark, high-contrastphosphor/amber-accented analyst interface built with React, Tailwind CSS, and MapLibre GL:
- **Top Status & Action Bar**: Active Sit indicator/recorder, live counts (`Wi-Fi`, `BLE`, `LAN`, `Probes/Clients`, `Drones`), `⚡ Deep 802.11 Sweep` trigger, `Simulation/Live` toggle, and `LLM Provider + Privacy Badge`.
- **Anomaly Alert Ribbon**: Live banner for unacknowledged warnings with one-click *Inspect* and *AI Triage*.
- **Left Filter & Sensor Rail**: View switcher, quick filter presets (*All*, *Extra Attention*, *Trackers*, *Cameras & Surveillance*, *LAN Hosts*, *Client Probes*, *New <5m*, *Strong >= -60 dBm*), natural-language AI search bar, and live per-sensor health indicators.
- **Center Dynamic Stage (6 Modes)**:
  1. **Live Signals Roster**: Virtualized/fast sortable table + *By-Class* accordion mode, RSSI/SNR bars, decoded protocol chips, signature badges.
  2. **Radar & Wi-Fi Spectrum**: Polar loudness radar by class + 2.4 / 5 / 6 GHz channel congestion & CoreWLAN noise-floor SNR chart + arrival timeline.
  3. **Live Tactical Map (`MapLibre`)**: Operator position & trail, OpenDroneID aircraft + pilot vectors + perimeter rings, and viewport-queried `fieldwatch-sensors.geojson.gz` fixed camera/ALPR markers.
  4. **Hunt Geiger**: Sub-second RSSI strip chart + peak hold + optional WebAudio Geiger click synthesizer whose pitch/cadence scales with `dBm`.
  5. **Sits & Baseline Diff**: Record/manage Sits, pin a Baseline, run side-by-side Live-vs-Baseline or Sit-vs-Sit diffs, import Fieldwatch JSON, export Markdown/CSV/JSON.
  6. **Signatures & Trusted Networks**: Search/toggle all 364 RSI-1 signatures, add custom rules, bookmark signatures for alerts, and manage Trusted Wi-Fi Networks.
- **Right Radio Inspector & AI Analyst Drawer**: Full technical readout of the selected sighting (raw hex, decoded TLVs/IEs, OUI/BT SIG, RSSI history, observer notes, *Mark Mine*, *Bookmark*) + embedded *Ask Analyst* / *Executive SITREP* streaming markdown panel.

---

## 4. Error Handling & Verification Strategy

- **Independent Sensor Isolation**: Sensor disconnects, missing macOS TCC permissions, unprivileged `pcap`, or unreachable LLM endpoints never crash or block the ingest pipeline; structured status states propagate over `/ws/live` to the UI.
- **Automated Test Suite (`Vitest` / `bun test`)**:
  - Binary `radiodb.bin` lookup verification against known IEEE OUIs, BT SIG IDs, UUIDs, and randomized MACs.
  - RSI-1 `SignatureEngine` evaluation against real `fieldwatch-signatures.rsi` entries (Flock, Flipper Zero, DJI/OpenDroneID, AirTag, Axis, etc.).
  - Byte-level unit tests for Apple Continuity/Find My, Fast Pair, BTHome v2, Matter, OpenDroneID (BLE + Wi-Fi), Wi-Fi RSN/Vendor IEs, and `pcap` probe/deauth parsers.
  - Watcher state-machine tests for Trusted Network Evil Twin/downgrade detection, Pairing Flood burst + quarantine, Separated Tracker persistence, and Sit Diff calculations.
  - Privacy redaction tests verifying zero raw MAC tail or exact GPS leakage in cloud mode.
  - End-to-end HTTP/WebSocket server integration tests + production `vite build` + `swiftc` native compilation of `SitRepSensor.app` and `sitrep-pcap`.
