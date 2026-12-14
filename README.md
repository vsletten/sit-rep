# SIT-REP — macOS RF & Local Network Situational Awareness

`sit-rep` is a passive radio-frequency and local-network situational awareness command center for Apple Silicon MacBooks — the third installment alongside `home-sentry` and `world-monitor`, inspired by [OffGridPete/Fieldwatch](https://github.com/OffGridPete/Fieldwatch) (MIT).

## Capabilities

- **Native macOS RF & LAN Sensing (`SitRepSensor.app`)**:
  - `CoreWLAN`: Passive AP scanning with real BSSIDs, SSIDs, RSSI, **noise floor (`SNR dB`)**, channel/band/width, and raw 802.11 Information Elements (requires Location Services permission on macOS).
  - `CoreBluetooth`: Continuous Bluetooth LE advertisement capture (Manufacturer Data, Service UUIDs, Service Data, TX power, RSSI).
  - `CoreLocation` + `NWBrowser` Bonjour/mDNS (`_rtsp._tcp`, `_axis-video._tcp`, `_onvif._tcp`, `_hap._tcp`, `_matter._tcp`, `_airplay._tcp`, `_googlecast._tcp`, `_ssh._tcp`, `_smb._tcp`) + host ARP/Gateway probing.
- **Elevated Deep Packet Worker (`sensors/pcap-worker/pcap-worker.mjs`)**:
  - Passive L2 ARP spoofing watch + timed 802.11 monitor sweeps capturing client **Probe Requests**, **Station-to-AP associations**, and **802.11 Deauthentication bursts**.
- **RSI-1 Signature Engine & Binary `RadioDb`**:
  - Ships with **364 stock RSI-1 signatures** across 22 classes (Surveillance, Cameras, Drones, Hacking tools, Finders, Smart Glasses, Vehicles, Law Enforcement, etc.), binary IEEE 24/28/36-bit OUI + Bluetooth SIG lookup (`radiodb.bin`), and OpenStreetMap/ALPR fixed camera index (`fieldwatch-sensors.geojson.gz`).
- **Passive Protocol Decoders**:
  - Apple Continuity (`iBeacon`, `AirPods`, `AirDrop`, `Handoff`, `Nearby`, and **Separated Find My / AirTag** state), Google Fast Pair, Eddystone, BTHome v2, Matter, HomeKit, Amazon Sidewalk, ASTM F3411 **OpenDroneID** (BLE + Wi-Fi), French Remote ID, and Wi-Fi RSN/WPA3/Hotspot 2.0 IEs.
- **Behavioral Anomaly Watchers**:
  - Trusted Wi-Fi Networks & Gateway ARP Sentinel, BLE Pairing/Name Flood & Wi-Fi Beacon/Deauth Flood quarantine, Persistent Separated Tracker watch, Drone Perimeter & Swarm alerts, and LAN camera/RTSP discovery.
- **Sits, Baselines & Dual LLM Analyst (`Ollama` Local + `Gemini 4`)**:
  - Record Sits, pin a clean **Baseline**, run Live-vs-Baseline or Sit-vs-Sit diffs, import Fieldwatch Android JSON sits, export Markdown/CSV/JSON or ATAK CoT UDP, and run **Single-Radio Identification**, **Executive SITREPs**, **Baseline Diff Briefings**, **Alert Triage**, and **Natural-Language Filters** via local Apple Silicon `Ollama` or privacy-redacted `Gemini` (`@google/genai`).

## Quick Start

### Standalone macOS Desktop App (`SIT-REP.app`)

Build a self-contained macOS `.app` bundle (with native `WKWebView` window, custom Retina icon, menu bar monitor, embedded Node runtime + offline databases, and built-in `CoreWLAN` / `CoreBluetooth` / `CoreLocation` / Bonjour sensors) and install it into `/Applications`:

```bash
# Build dist/SIT-REP.app and install to /Applications/SIT-REP.app
npm run install:app

# Launch like any regular macOS app (or open from Finder / Dock / Spotlight)
open /Applications/SIT-REP.app
```

User data (Sits, Baselines, Trusted Wi-Fi profiles, Device Annotations, and logs) persists in `~/Library/Application Support/SIT-REP/`.

### Browser + CLI Mode

```bash
# One-command build & launch (starts SitRepSensor.app + http://127.0.0.1:4310)
bash scripts/start-sitrep.sh
```

Or in development mode (hot-reloading server + Vite UI):

```bash
npm run dev:server
# In a second terminal:
npm run dev:web
```

### Granting macOS Sensor Permissions

1. When `SitRepSensor.app` launches in your menu bar (`📡 SIT-REP`), macOS prompts for **Bluetooth** and **Location Services**.
2. Approve **Location Services** in *System Settings → Privacy & Security → Location Services → SitRepSensor* so `CoreWLAN` exposes real Wi-Fi SSIDs and BSSIDs.
3. Toggle **Feed: Sim + Host** → **Feed: Native Only** in the top bar once `SitRepSensor.app` is online.

### Optional: Elevated 802.11 Monitor Sweep / ARP Watch

```bash
# Non-disruptive L2 ARP spoofing watch on en0:
sudo node sensors/pcap-worker/pcap-worker.mjs --mode arp --iface en0

# 15-second 802.11 radiotap sweep (captures client probes, associations, and deauth bursts):
sudo node sensors/pcap-worker/pcap-worker.mjs --mode sweep --iface en0 --duration 15
```

### Enabling Cloud Gemini or Local Ollama

- **Local Ollama (default, zero data leaves Mac):** Run `ollama serve` and pull a model (e.g. `ollama pull llama3.2`), then select it in the top-right **LLM Config** menu.
- **Gemini API:** Export `GEMINI_API_KEY=...` before starting the server and switch the top-right selector to **Gemini API** (MAC tails, UAS serials, and exact GPS coordinates are automatically masked by default).

## Verification

```bash
npm test
npm run typecheck
npm run build:web
npm run build:sensor
```

See [NOTICE](NOTICE) for attribution to OffGridPete's Fieldwatch (MIT), IEEE, Bluetooth SIG, and OpenStreetMap contributors.
