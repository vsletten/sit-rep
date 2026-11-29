import Foundation
import AppKit
import CoreWLAN
import CoreBluetooth
import CoreLocation
import Network

extension Data {
    var hexUpper: String {
        map { String(format: "%02X", $0) }.joined()
    }
}

final class EventShipper {
    private let endpoint: URL
    private let queue = DispatchQueue(label: "com.vsletten.sitrep.shipper")
    private var pending: [[String: Any]] = []
    private var flushTimer: DispatchSourceTimer?

    init(endpointString: String) {
        self.endpoint = URL(string: endpointString)!
        let timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(deadline: .now() + .milliseconds(600), repeating: .milliseconds(600))
        timer.setEventHandler { [weak self] in
            self?.flushLocked()
        }
        timer.resume()
        self.flushTimer = timer
    }

    func enqueue(_ event: [String: Any]) {
        queue.async {
            self.pending.append(event)
            if self.pending.count >= 35 {
                self.flushLocked()
            }
        }
    }

    private func flushLocked() {
        guard !pending.isEmpty else { return }
        let batch = pending
        pending.removeAll(keepingCapacity: true)
        guard let body = try? JSONSerialization.data(withJSONObject: ["events": batch]) else { return }
        var req = URLRequest(url: endpoint)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = body
        req.timeoutInterval = 4.0
        URLSession.shared.dataTask(with: req) { _, _, _ in }.resume()
    }
}

final class SensorCoordinator: NSObject, CBCentralManagerDelegate, CLLocationManagerDelegate {
    private let shipper: EventShipper
    private var btManager: CBCentralManager!
    private let locManager = CLLocationManager()
    private var wifiTimer: Timer?
    private var browsers: [NWBrowser] = []
    private var mdnsEntries: [[String: Any]] = []

    var onStatusChange: ((String) -> Void)?
    private(set) var lastWifiCount = 0
    private(set) var bleCount = 0
    private var seenBleIds = Set<String>()

    init(shipper: EventShipper) {
        self.shipper = shipper
        super.init()
    }

    func start() {
        locManager.delegate = self
        locManager.desiredAccuracy = kCLLocationAccuracyBest
        locManager.requestWhenInUseAuthorization()
        locManager.startUpdatingLocation()

        btManager = CBCentralManager(delegate: self, queue: DispatchQueue(label: "com.vsletten.sitrep.ble"))

        startBonjourBrowsers()
        scanWifiAsync()
        wifiTimer = Timer.scheduledTimer(withTimeInterval: 7.0, repeats: true) { [weak self] _ in
            self?.scanWifiAsync()
        }
    }

    func requestLocationPrompt() {
        locManager.requestWhenInUseAuthorization()
        locManager.startUpdatingLocation()
    }

    func scanWifiAsync() {
        DispatchQueue.global(qos: .utility).async { [weak self] in
            guard let self = self else { return }
            guard let iface = CWWiFiClient.shared().interface() else { return }
            let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
            let connectedSsid = iface.ssid()
            let connectedBssid = iface.bssid()

            guard let networks = try? iface.scanForNetworks(withName: nil) else { return }
            if !networks.isEmpty && networks.allSatisfy({ $0.ssid == nil && $0.bssid == nil }) {
                self.shipper.enqueue([
                    "type": "wifi_scan",
                    "at": nowMs,
                    "source": "corewlan",
                    "permissionRedacted": true,
                    "networks": []
                ])
                DispatchQueue.main.async {
                    self.onStatusChange?("SIT-REP · Location Needed")
                }
                return
            }

            var serialized: [[String: Any]] = []
            for net in networks {
                guard let bssid = net.bssid else { continue }
                let chNum = net.wlanChannel?.channelNumber ?? 0
                let bandStr: String
                switch net.wlanChannel?.channelBand {
                case .band2GHz: bandStr = "2.4GHz"
                case .band5GHz: bandStr = "5GHz"
                case .band6GHz: bandStr = "6GHz"
                default: bandStr = chNum <= 14 ? "2.4GHz" : "5GHz"
                }
                let widthMhz: Int
                switch net.wlanChannel?.channelWidth {
                case .width20MHz: widthMhz = 20
                case .width40MHz: widthMhz = 40
                case .width80MHz: widthMhz = 80
                case .width160MHz: widthMhz = 160
                default: widthMhz = 20
                }
                var item: [String: Any] = [
                    "bssid": bssid.uppercased(),
                    "ssid": net.ssid ?? "",
                    "hiddenSsid": (net.ssid ?? "").isEmpty,
                    "rssi": net.rssiValue,
                    "noise": net.noiseMeasurement,
                    "channel": chNum,
                    "band": bandStr,
                    "channelWidthMhz": widthMhz,
                    "beaconIntervalMs": net.beaconInterval
                ]
                if let ie = net.informationElementData, !ie.isEmpty {
                    item["ieHex"] = ie.hexUpper
                }
                serialized.append(item)
            }

            self.lastWifiCount = serialized.count
            var ev: [String: Any] = [
                "type": "wifi_scan",
                "at": nowMs,
                "source": "corewlan",
                "networks": serialized
            ]
            if let cs = connectedSsid { ev["connectedSsid"] = cs }
            if let cb = connectedBssid { ev["connectedBssid"] = cb.uppercased() }
            self.shipper.enqueue(ev)

            DispatchQueue.main.async {
                self.onStatusChange?("SIT-REP · \(self.lastWifiCount)W \(self.bleCount)B")
            }
        }
    }

    // MARK: - CoreBluetooth
    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        if central.state == .poweredOn {
            central.scanForPeripherals(
                withServices: nil,
                options: [CBCentralManagerScanOptionAllowDuplicatesKey: true]
            )
        }
    }

    func centralManager(
        _ central: CBCentralManager,
        didDiscover peripheral: CBPeripheral,
        advertisementData: [String: Any],
        rssi RSSI: NSNumber
    ) {
        let rssiVal = RSSI.intValue
        if rssiVal == 127 || rssiVal < -115 { return }
        let uuid = peripheral.identifier.uuidString
        seenBleIds.insert(uuid)
        bleCount = seenBleIds.count

        var ev: [String: Any] = [
            "type": "ble_adv",
            "at": Int64(Date().timeIntervalSince1970 * 1000),
            "source": "corebluetooth",
            "peripheralUuid": uuid,
            "rssi": rssiVal
        ]
        if let name = advertisementData[CBAdvertisementDataLocalNameKey] as? String ?? peripheral.name {
            ev["localName"] = name
        }
        if let tx = advertisementData[CBAdvertisementDataTxPowerLevelKey] as? NSNumber {
            ev["txPower"] = tx.intValue
        }
        if let conn = advertisementData[CBAdvertisementDataIsConnectable] as? NSNumber {
            ev["connectable"] = conn.boolValue
        }
        if let uuids = advertisementData[CBAdvertisementDataServiceUUIDsKey] as? [CBUUID] {
            ev["serviceUuids"] = uuids.map { $0.uuidString.uppercased() }
        }
        if let mfgData = advertisementData[CBAdvertisementDataManufacturerDataKey] as? Data, mfgData.count >= 2 {
            let companyId = Int(mfgData[0]) | (Int(mfgData[1]) << 8)
            let payloadHex = mfgData.subdata(in: 2..<mfgData.count).hexUpper
            ev["mfgRecords"] = [["companyId": companyId, "dataHex": payloadHex]]
        }
        if let svcMap = advertisementData[CBAdvertisementDataServiceDataKey] as? [CBUUID: Data] {
            ev["serviceData"] = svcMap.map { (k, v) in
                ["uuid": k.uuidString.uppercased(), "dataHex": v.hexUpper]
            }
        }
        shipper.enqueue(ev)
    }

    // MARK: - CoreLocation
    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let loc = locations.last else { return }
        shipper.enqueue([
            "type": "location_fix",
            "at": Int64(Date().timeIntervalSince1970 * 1000),
            "source": "corelocation",
            "lat": loc.coordinate.latitude,
            "lon": loc.coordinate.longitude,
            "accuracyM": loc.horizontalAccuracy,
            "altM": loc.altitude
        ])
    }

    // MARK: - Bonjour / mDNS Browser
    private func startBonjourBrowsers() {
        let types = [
            "_rtsp._tcp", "_axis-video._tcp", "_onvif._tcp",
            "_hap._tcp", "_matter._tcp", "_airplay._tcp",
            "_googlecast._tcp", "_ssh._tcp", "_smb._tcp", "_ipp._tcp"
        ]
        for svcType in types {
            let browser = NWBrowser(for: .bonjour(type: svcType, domain: "local."), using: .tcp)
            browser.browseResultsChangedHandler = { [weak self] results, _ in
                guard let self = self else { return }
                var entries: [[String: Any]] = []
                for res in results {
                    if case let .service(name, type, _, _) = res.endpoint {
                        entries.append([
                            "serviceType": type,
                            "instanceName": name
                        ])
                    }
                }
                if !entries.isEmpty {
                    self.shipper.enqueue([
                        "type": "lan_snapshot",
                        "at": Int64(Date().timeIntervalSince1970 * 1000),
                        "source": "lan_probe",
                        "neighbors": [],
                        "mdnsServices": entries
                    ])
                }
            }
            browser.start(queue: .main)
            browsers.append(browser)
        }
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    private var statusItem: NSStatusItem!
    private var coordinator: SensorCoordinator!

    func applicationDidFinishLaunching(_ notification: Notification) {
        let endpoint = ProcessInfo.processInfo.environment["SITREP_INGEST_URL"]
            ?? "http://127.0.0.1:4310/api/ingest"
        let shipper = EventShipper(endpointString: endpoint)
        coordinator = SensorCoordinator(shipper: shipper)

        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        statusItem.button?.title = "📡 SIT-REP"

        let menu = NSMenu()
        menu.addItem(NSMenuItem(title: "Open Command Center", action: #selector(openDashboard), keyEquivalent: "o"))
        menu.addItem(NSMenuItem(title: "Scan Wi-Fi Now", action: #selector(scanNow), keyEquivalent: "r"))
        menu.addItem(NSMenuItem(title: "Prompt Location Permission", action: #selector(promptLocation), keyEquivalent: "l"))
        menu.addItem(NSMenuItem.separator())
        menu.addItem(NSMenuItem(title: "Quit SIT-REP Sensor", action: #selector(quitApp), keyEquivalent: "q"))
        for item in menu.items { item.target = self }
        statusItem.menu = menu

        coordinator.onStatusChange = { [weak self] text in
            self?.statusItem.button?.title = "📡 \(text)"
        }
        coordinator.start()
    }

    @objc private func openDashboard() {
        if let url = URL(string: "http://127.0.0.1:4310") {
            NSWorkspace.shared.open(url)
        }
    }

    @objc private func scanNow() {
        coordinator.scanWifiAsync()
    }

    @objc private func promptLocation() {
        coordinator.requestLocationPrompt()
    }

    @objc private func quitApp() {
        NSApplication.shared.terminate(nil)
    }
}

// CLI --self-test mode for automated build verification
if CommandLine.arguments.contains("--self-test") {
    let ifaceName = CWWiFiClient.shared().interface()?.interfaceName ?? "none"
    let payload: [String: Any] = [
        "ok": true,
        "sensor": "SitRepSensor",
        "wifiInterface": ifaceName
    ]
    if let data = try? JSONSerialization.data(withJSONObject: payload),
       let text = String(data: data, encoding: .utf8) {
        print(text)
    }
    exit(0)
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let delegate = AppDelegate()
app.delegate = delegate
app.run()
