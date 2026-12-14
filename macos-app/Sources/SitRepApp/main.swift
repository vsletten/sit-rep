import AppKit
import CoreBluetooth
import CoreLocation
import CoreWLAN
import Foundation
import Network
import UniformTypeIdentifiers
import WebKit

extension Data {
    var hexUpper: String {
        map { String(format: "%02X", $0) }.joined()
    }
}

// MARK: - Buffered Sensor Event Shipper

final class EventShipper {
    private let queue = DispatchQueue(label: "com.vsletten.sitrep.desktop.shipper")
    private var endpoint: URL?
    private var pending: [[String: Any]] = []
    private var flushTimer: DispatchSourceTimer?

    init() {
        let timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(deadline: .now() + .milliseconds(600), repeating: .milliseconds(600))
        timer.setEventHandler { [weak self] in
            self?.flushLocked()
        }
        timer.resume()
        self.flushTimer = timer
    }

    func setEndpoint(_ url: URL) {
        queue.async {
            self.endpoint = url
            self.flushLocked()
        }
    }

    func enqueue(_ event: [String: Any]) {
        queue.async {
            self.pending.append(event)
            if self.pending.count > 500 {
                self.pending.removeFirst(self.pending.count - 500)
            }
            if self.pending.count >= 35 {
                self.flushLocked()
            }
        }
    }

    private func flushLocked() {
        guard let endpoint = endpoint, !pending.isEmpty else { return }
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

// MARK: - Integrated macOS CoreWLAN + CoreBluetooth + CoreLocation + Bonjour Collector

final class SensorCoordinator: NSObject, CBCentralManagerDelegate, CLLocationManagerDelegate {
    private let shipper: EventShipper
    private var btManager: CBCentralManager!
    private let locManager = CLLocationManager()
    private var wifiTimer: Timer?
    private var browsers: [NWBrowser] = []
    private var locationWaiters: [(CLLocation?) -> Void] = []

    var onStatusChange: ((String) -> Void)?
    private(set) var lastWifiCount = 0
    private(set) var bleCount = 0
    private(set) var latestLocation: CLLocation?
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

        btManager = CBCentralManager(
            delegate: self,
            queue: DispatchQueue(label: "com.vsletten.sitrep.desktop.ble")
        )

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

    func requestImmediateLocation(completion: @escaping (CLLocation?) -> Void) {
        if let loc = latestLocation, abs(loc.timestamp.timeIntervalSinceNow) < 45 {
            completion(loc)
            return
        }
        locationWaiters.append(completion)
        locManager.requestWhenInUseAuthorization()
        locManager.startUpdatingLocation()

        DispatchQueue.main.asyncAfter(deadline: .now() + 6.5) { [weak self] in
            guard let self = self, !self.locationWaiters.isEmpty else { return }
            let waiters = self.locationWaiters
            self.locationWaiters.removeAll()
            for w in waiters { w(self.latestLocation) }
        }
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

    // MARK: CoreBluetooth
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

    // MARK: CoreLocation
    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let status = manager.authorizationStatus
        if status == .authorizedAlways || status == .authorized {
            manager.startUpdatingLocation()
            scanWifiAsync()
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let loc = locations.last else { return }
        latestLocation = loc
        shipper.enqueue([
            "type": "location_fix",
            "at": Int64(Date().timeIntervalSince1970 * 1000),
            "source": "corelocation",
            "lat": loc.coordinate.latitude,
            "lon": loc.coordinate.longitude,
            "accuracyM": loc.horizontalAccuracy,
            "altM": loc.altitude
        ])
        if !locationWaiters.isEmpty {
            let waiters = locationWaiters
            locationWaiters.removeAll()
            for w in waiters { w(loc) }
        }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        if !locationWaiters.isEmpty {
            let waiters = locationWaiters
            locationWaiters.removeAll()
            for w in waiters { w(latestLocation) }
        }
    }

    // MARK: Bonjour / mDNS Browser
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

// MARK: - Embedded Node Backend Process Manager

final class BackendProcessController {
    let dataDir: URL
    let logFileURL: URL
    private var process: Process?
    private var pipe: Pipe?
    private var stdoutBuffer = ""
    private(set) var baseURL: URL?

    var onReady: ((URL) -> Void)?
    var onFailure: ((String) -> Void)?

    init() {
        let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Library/Application Support")
        self.dataDir = appSupport.appendingPathComponent("SIT-REP", isDirectory: true)
        try? FileManager.default.createDirectory(at: dataDir, withIntermediateDirectories: true)
        self.logFileURL = dataDir.appendingPathComponent("server.log")
    }

    private func loadDotEnvFile(_ url: URL) -> [String: String] {
        guard let content = try? String(contentsOf: url, encoding: .utf8) else { return [:] }
        var out: [String: String] = [:]
        for rawLine in content.components(separatedBy: .newlines) {
            let line = rawLine.trimmingCharacters(in: .whitespaces)
            if line.isEmpty || line.hasPrefix("#") { continue }
            let cleaned = line.hasPrefix("export ") ? String(line.dropFirst(7)).trimmingCharacters(in: .whitespaces) : line
            guard let eq = cleaned.firstIndex(of: "=") else { continue }
            let key = String(cleaned[..<eq]).trimmingCharacters(in: .whitespaces)
            var val = String(cleaned[cleaned.index(after: eq)...]).trimmingCharacters(in: .whitespaces)
            if (val.hasPrefix("\"") && val.hasSuffix("\"")) || (val.hasPrefix("'") && val.hasSuffix("'")) {
                if val.count >= 2 {
                    val = String(val.dropFirst().dropLast())
                }
            }
            if !key.isEmpty { out[key] = val }
        }
        return out
    }

    func start() {
        guard let resURL = Bundle.main.resourceURL else {
            onFailure?("Missing application Contents/Resources bundle directory.")
            return
        }

        let nodeBin = resURL.appendingPathComponent("runtime/sitrep-node")
        let serverJs = resURL.appendingPathComponent("runtime/server.mjs")
        let pcapJs = resURL.appendingPathComponent("runtime/pcap-worker.mjs")
        let assetsDir = resURL.appendingPathComponent("assets")
        let webDir = resURL.appendingPathComponent("web")

        let fm = FileManager.default
        for required in [nodeBin, serverJs, assetsDir, webDir] {
            if !fm.fileExists(atPath: required.path) {
                onFailure?("Missing bundled resource: \(required.lastPathComponent)")
                return
            }
        }

        // Reset server.log header
        let header = "=== SIT-REP Server Launch \(ISO8601DateFormatter().string(from: Date())) ===\n"
        try? header.data(using: .utf8)?.write(to: logFileURL)

        var env = ProcessInfo.processInfo.environment
        // Merge optional ~/.sitrep.env and ~/Library/Application Support/SIT-REP/sitrep.env
        let homeEnv = URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent(".sitrep.env")
        let appEnv = dataDir.appendingPathComponent("sitrep.env")
        for (k, v) in loadDotEnvFile(homeEnv) where env[k] == nil { env[k] = v }
        for (k, v) in loadDotEnvFile(appEnv) { env[k] = v }

        let defaultPath = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
        if let curPath = env["PATH"], !curPath.isEmpty {
            env["PATH"] = "\(curPath):\(defaultPath)"
        } else {
            env["PATH"] = defaultPath
        }

        env["PORT"] = env["PORT"] ?? "4310"
        env["SITREP_ALLOW_PORT_FALLBACK"] = "1"
        env["SITREP_DESKTOP"] = "1"
        env["SITREP_PARENT_PID"] = String(ProcessInfo.processInfo.processIdentifier)
        env["SITREP_ASSETS_DIR"] = assetsDir.path
        env["SITREP_WEB_DIST_DIR"] = webDir.path
        env["SITREP_DATA_DIR"] = dataDir.path
        env["SITREP_PCAP_WORKER_PATH"] = pcapJs.path
        env["NODE_NO_WARNINGS"] = "1"

        let proc = Process()
        proc.executableURL = nodeBin
        proc.arguments = [serverJs.path]
        proc.currentDirectoryURL = dataDir
        proc.environment = env

        let outPipe = Pipe()
        proc.standardOutput = outPipe
        proc.standardError = outPipe
        self.pipe = outPipe
        self.process = proc

        outPipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            guard !data.isEmpty, let self = self else { return }
            self.appendLog(data)
            if let chunk = String(data: data, encoding: .utf8) {
                DispatchQueue.main.async {
                    self.consumeOutput(chunk)
                }
            }
        }

        proc.terminationHandler = { [weak self] p in
            outPipe.fileHandleForReading.readabilityHandler = nil
            DispatchQueue.main.async {
                guard let self = self else { return }
                if self.baseURL == nil {
                    self.onFailure?("Embedded SIT-REP backend exited prematurely (code \(p.terminationStatus)). Check \(self.logFileURL.path).")
                }
            }
        }

        do {
            try proc.run()
        } catch {
            onFailure?("Could not start embedded SIT-REP runtime: \(error.localizedDescription)")
        }
    }

    private func appendLog(_ data: Data) {
        guard let fh = try? FileHandle(forWritingTo: logFileURL) else { return }
        defer { try? fh.close() }
        _ = try? fh.seekToEnd()
        try? fh.write(contentsOf: data)
    }

    private func consumeOutput(_ text: String) {
        guard baseURL == nil else { return }
        stdoutBuffer.append(text)
        let lines = stdoutBuffer.components(separatedBy: .newlines)
        for line in lines {
            if let range = line.range(of: "[sit-rep] LISTENING ") {
                let rawUrl = String(line[range.upperBound...]).trimmingCharacters(in: .whitespacesAndNewlines)
                if let url = URL(string: rawUrl) {
                    self.baseURL = url
                    self.onReady?(url)
                    return
                }
            }
        }
    }

    func stop() {
        pipe?.fileHandleForReading.readabilityHandler = nil
        if let proc = process, proc.isRunning {
            proc.terminate()
        }
        process = nil
    }
}

// MARK: - Main Desktop App Delegate (NSWindow + WKWebView + Menu Bar + Sensors)

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private var window: NSWindow!
    private var webView: WKWebView!
    private var statusItem: NSStatusItem!
    private let shipper = EventShipper()
    private var sensorCoordinator: SensorCoordinator!
    private let backend = BackendProcessController()

    func applicationDidFinishLaunching(_ notification: Notification) {
        sensorCoordinator = SensorCoordinator(shipper: shipper)

        setupMainMenu()
        setupStatusBarItem()
        setupMainWindow()

        sensorCoordinator.onStatusChange = { [weak self] text in
            self?.statusItem.button?.title = "📡 \(text)"
        }
        sensorCoordinator.start()

        backend.onReady = { [weak self] baseURL in
            guard let self = self else { return }
            let ingestURL = baseURL.appendingPathComponent("api/ingest")
            self.shipper.setEndpoint(ingestURL)
            self.webView.load(URLRequest(url: baseURL))
        }
        backend.onFailure = { [weak self] message in
            self?.renderBootError(message)
        }
        backend.start()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        showMainWindow()
        return true
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        // Keep passive RF/LAN sensors running in the menu bar when window is closed with Cmd+W
        return false
    }

    func applicationWillTerminate(_ notification: Notification) {
        backend.stop()
    }

    // Intercept window red close button so sensors keep running cleanly and Dock click restores instantly
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        sender.orderOut(nil)
        return false
    }

    // MARK: UI Setup

    private func setupMainWindow() {
        let contentController = WKUserContentController()
        let bridgeScriptSource = """
        window.__SITREP_DESKTOP__ = true;
        (function() {
          let seq = 1;
          const pending = new Map();
          window.__sitrepResolveGeo = function(id, ok, payload) {
            const entry = pending.get(id);
            if (!entry) return;
            pending.delete(id);
            if (ok && entry.success) {
              entry.success({
                coords: {
                  latitude: payload.lat,
                  longitude: payload.lon,
                  accuracy: payload.accuracy || 25,
                  altitude: payload.alt || null,
                  altitudeAccuracy: null,
                  heading: null,
                  speed: null
                },
                timestamp: Date.now()
              });
            } else if (!ok && entry.error) {
              entry.error({ code: 1, message: payload && payload.message || 'Location unavailable' });
            }
          };
          if (navigator.geolocation) {
            navigator.geolocation.getCurrentPosition = function(success, error) {
              const id = seq++;
              pending.set(id, { success, error });
              window.webkit.messageHandlers.sitrepGeo.postMessage({ id });
            };
          }
        })();
        """
        let userScript = WKUserScript(
            source: bridgeScriptSource,
            injectionTime: .atDocumentStart,
            forMainFrameOnly: false
        )
        contentController.addUserScript(userScript)
        contentController.add(self, name: "sitrepGeo")

        let wkConfig = WKWebViewConfiguration()
        wkConfig.userContentController = contentController
        wkConfig.preferences.setValue(true, forKey: "developerExtrasEnabled")

        let screenFrame = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        let w = min(max(1280, screenFrame.width * 0.86), 1720)
        let h = min(max(820, screenFrame.height * 0.86), 1120)
        let initialRect = NSRect(
            x: screenFrame.midX - w / 2,
            y: screenFrame.midY - h / 2,
            width: w,
            height: h
        )

        window = NSWindow(
            contentRect: initialRect,
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "SIT-REP — RF & Local Network Situational Awareness"
        window.appearance = NSAppearance(named: .darkAqua)
        window.titlebarAppearsTransparent = true
        window.backgroundColor = NSColor(srgbRed: 7.0 / 255.0, green: 11.0 / 255.0, blue: 16.0 / 255.0, alpha: 1.0)
        window.minSize = NSSize(width: 960, height: 640)
        window.collectionBehavior = [.fullScreenPrimary]
        window.delegate = self
        window.setFrameAutosaveName("SitRepDesktopMainWindow")

        webView = WKWebView(frame: window.contentView?.bounds ?? initialRect, configuration: wkConfig)
        webView.autoresizingMask = [.width, .height]
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.setValue(false, forKey: "drawsBackground")

        window.contentView = webView
        renderBootSplash()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    private func renderBootSplash() {
        let html = """
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8" />
          <style>
            html, body {
              margin: 0; height: 100%; background: #070b10; color: #d4d4d8;
              font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
              display: flex; align-items: center; justify-content: center;
              -webkit-user-select: none;
            }
            .box { display: flex; align-items: center; gap: 12px; font-size: 13px; letter-spacing: 0.02em; }
            .dot {
              width: 10px; height: 10px; border-radius: 50%; background: #34d399;
              box-shadow: 0 0 14px rgba(52, 211, 153, 0.75);
              animation: pulse 1.2s ease-in-out infinite;
            }
            @keyframes pulse { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: 0.35; transform: scale(0.85); } }
          </style>
        </head>
        <body>
          <div class="box"><span class="dot"></span><span>Starting SIT-REP local RF engine &amp; macOS sensors…</span></div>
        </body>
        </html>
        """
        webView.loadHTMLString(html, baseURL: nil)
    }

    private func renderBootError(_ message: String) {
        let escaped = message
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
        let html = """
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8" />
          <style>
            html, body {
              margin: 0; height: 100%; background: #070b10; color: #f4f4f5;
              font-family: -apple-system, BlinkMacSystemFont, sans-serif;
              display: flex; align-items: center; justify-content: center; padding: 24px;
            }
            .card {
              max-width: 540px; padding: 20px 24px; border-radius: 16px;
              background: #111827; border: 1px solid rgba(248, 113, 113, 0.35);
            }
            h3 { margin: 0 0 8px 0; color: #fca5a5; font-size: 15px; }
            p { margin: 0; color: #d4d4d8; font-size: 13px; line-height: 1.5; word-break: break-word; }
          </style>
        </head>
        <body>
          <div class="card">
            <h3>SIT-REP Startup Error</h3>
            <p>\(escaped)</p>
          </div>
        </body>
        </html>
        """
        webView.loadHTMLString(html, baseURL: nil)
    }

    private func setupStatusBarItem() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        statusItem.button?.title = "📡 SIT-REP"

        let menu = NSMenu()
        menu.addItem(NSMenuItem(title: "Show SIT-REP Command Center", action: #selector(showMainWindow), keyEquivalent: "o"))
        menu.addItem(NSMenuItem(title: "Scan Wi-Fi Now", action: #selector(scanWifiNow), keyEquivalent: "r"))
        menu.addItem(NSMenuItem(title: "Run 12s Deep 802.11 Sweep…", action: #selector(runDeepSweep), keyEquivalent: ""))
        menu.addItem(NSMenuItem(title: "Prompt Location Permission", action: #selector(promptLocation), keyEquivalent: "l"))
        menu.addItem(NSMenuItem.separator())
        menu.addItem(NSMenuItem(title: "Open Application Data Folder", action: #selector(openDataFolder), keyEquivalent: ""))
        menu.addItem(NSMenuItem(title: "Open in Default Browser", action: #selector(openInBrowser), keyEquivalent: ""))
        menu.addItem(NSMenuItem.separator())
        menu.addItem(NSMenuItem(title: "Quit SIT-REP", action: #selector(quitApp), keyEquivalent: "q"))
        for item in menu.items { item.target = self }
        statusItem.menu = menu
    }

    private func setupMainMenu() {
        let mainMenu = NSMenu()

        // App Menu
        let appMenuItem = NSMenuItem()
        mainMenu.addItem(appMenuItem)
        let appMenu = NSMenu()
        appMenu.addItem(NSMenuItem(title: "About SIT-REP", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: ""))
        appMenu.addItem(NSMenuItem.separator())
        let dataItem = NSMenuItem(title: "Reveal Data & Logs in Finder…", action: #selector(openDataFolder), keyEquivalent: "")
        dataItem.target = self
        appMenu.addItem(dataItem)
        let browserItem = NSMenuItem(title: "Open Dashboard in Browser", action: #selector(openInBrowser), keyEquivalent: "b")
        browserItem.keyEquivalentModifierMask = [.command, .shift]
        browserItem.target = self
        appMenu.addItem(browserItem)
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(NSMenuItem(title: "Hide SIT-REP", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h"))
        let hideOthers = NSMenuItem(title: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(hideOthers)
        appMenu.addItem(NSMenuItem(title: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: ""))
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(NSMenuItem(title: "Quit SIT-REP", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"))
        appMenuItem.submenu = appMenu

        // Edit Menu (enables Cmd+X/C/V/A/Z in WKWebView inputs)
        let editMenuItem = NSMenuItem()
        mainMenu.addItem(editMenuItem)
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(NSMenuItem(title: "Undo", action: Selector(("undo:")), keyEquivalent: "z"))
        let redo = NSMenuItem(title: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        editMenu.addItem(redo)
        editMenu.addItem(NSMenuItem.separator())
        editMenu.addItem(NSMenuItem(title: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x"))
        editMenu.addItem(NSMenuItem(title: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c"))
        editMenu.addItem(NSMenuItem(title: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v"))
        editMenu.addItem(NSMenuItem(title: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a"))
        editMenuItem.submenu = editMenu

        // View Menu
        let viewMenuItem = NSMenuItem()
        mainMenu.addItem(viewMenuItem)
        let viewMenu = NSMenu(title: "View")
        let reloadItem = NSMenuItem(title: "Reload Command Center", action: #selector(reloadWebView), keyEquivalent: "R")
        reloadItem.keyEquivalentModifierMask = [.command, .shift]
        reloadItem.target = self
        viewMenu.addItem(reloadItem)
        viewMenu.addItem(NSMenuItem.separator())
        let zoomReset = NSMenuItem(title: "Actual Size", action: #selector(resetZoom), keyEquivalent: "0")
        zoomReset.target = self
        viewMenu.addItem(zoomReset)
        let zoomInItem = NSMenuItem(title: "Zoom In", action: #selector(zoomIn), keyEquivalent: "=")
        zoomInItem.target = self
        viewMenu.addItem(zoomInItem)
        let zoomOutItem = NSMenuItem(title: "Zoom Out", action: #selector(zoomOut), keyEquivalent: "-")
        zoomOutItem.target = self
        viewMenu.addItem(zoomOutItem)
        viewMenu.addItem(NSMenuItem.separator())
        let fsItem = NSMenuItem(title: "Toggle Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        fsItem.keyEquivalentModifierMask = [.command, .control]
        viewMenu.addItem(fsItem)
        viewMenuItem.submenu = viewMenu

        // Sensors Menu
        let sensorsMenuItem = NSMenuItem()
        mainMenu.addItem(sensorsMenuItem)
        let sensorsMenu = NSMenu(title: "Sensors")
        let scanItem = NSMenuItem(title: "Scan Wi-Fi Now", action: #selector(scanWifiNow), keyEquivalent: "r")
        scanItem.target = self
        sensorsMenu.addItem(scanItem)
        let sweepItem = NSMenuItem(title: "Run 12-Second Deep 802.11 Sweep…", action: #selector(runDeepSweep), keyEquivalent: "S")
        sweepItem.keyEquivalentModifierMask = [.command, .shift]
        sweepItem.target = self
        sensorsMenu.addItem(sweepItem)
        sensorsMenu.addItem(NSMenuItem.separator())
        let locPrompt = NSMenuItem(title: "Request Location Permission", action: #selector(promptLocation), keyEquivalent: "l")
        locPrompt.target = self
        sensorsMenu.addItem(locPrompt)
        let locSettings = NSMenuItem(title: "Open macOS Location Services Settings…", action: #selector(openLocationSettings), keyEquivalent: "")
        locSettings.target = self
        sensorsMenu.addItem(locSettings)
        sensorsMenuItem.submenu = sensorsMenu

        // Window Menu
        let windowMenuItem = NSMenuItem()
        mainMenu.addItem(windowMenuItem)
        let windowMenu = NSMenu(title: "Window")
        let showItem = NSMenuItem(title: "Show Command Center", action: #selector(showMainWindow), keyEquivalent: "1")
        showItem.target = self
        windowMenu.addItem(showItem)
        windowMenu.addItem(NSMenuItem(title: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m"))
        windowMenu.addItem(NSMenuItem(title: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: ""))
        windowMenu.addItem(NSMenuItem(title: "Close Window", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w"))
        windowMenuItem.submenu = windowMenu
        NSApp.windowsMenu = windowMenu

        NSApp.mainMenu = mainMenu
    }

    // MARK: Menu & Toolbar Actions

    @objc private func showMainWindow() {
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    @objc private func reloadWebView() {
        if let baseURL = backend.baseURL {
            webView.load(URLRequest(url: baseURL))
        }
    }

    @objc private func resetZoom() {
        webView.pageZoom = 1.0
    }

    @objc private func zoomIn() {
        webView.pageZoom = min(2.0, webView.pageZoom + 0.1)
    }

    @objc private func zoomOut() {
        webView.pageZoom = max(0.7, webView.pageZoom - 0.1)
    }

    @objc private func scanWifiNow() {
        sensorCoordinator.scanWifiAsync()
    }

    @objc private func runDeepSweep() {
        guard let baseURL = backend.baseURL else { return }
        var req = URLRequest(url: baseURL.appendingPathComponent("api/pcap/sweep"))
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["iface": "en0", "durationSec": 12])
        URLSession.shared.dataTask(with: req) { _, _, _ in }.resume()
    }

    @objc private func promptLocation() {
        sensorCoordinator.requestLocationPrompt()
    }

    @objc private func openLocationSettings() {
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_LocationServices") {
            NSWorkspace.shared.open(url)
        }
    }

    @objc private func openDataFolder() {
        NSWorkspace.shared.open(backend.dataDir)
    }

    @objc private func openInBrowser() {
        if let baseURL = backend.baseURL {
            NSWorkspace.shared.open(baseURL)
        }
    }

    @objc private func quitApp() {
        NSApplication.shared.terminate(nil)
    }

    // MARK: WKScriptMessageHandler (Native CoreLocation Bridge)

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "sitrepGeo",
              let dict = message.body as? [String: Any],
              let id = dict["id"] as? Int else { return }

        sensorCoordinator.requestImmediateLocation { [weak self] loc in
            guard let self = self else { return }
            if let loc = loc {
                let js = "window.__sitrepResolveGeo(\(id), true, { lat: \(loc.coordinate.latitude), lon: \(loc.coordinate.longitude), accuracy: \(max(loc.horizontalAccuracy, 5.0)), alt: \(loc.altitude) });"
                self.webView.evaluateJavaScript(js, completionHandler: nil)
            } else {
                let js = "window.__sitrepResolveGeo(\(id), false, { message: 'Grant Location Services to SIT-REP in System Settings' });"
                self.webView.evaluateJavaScript(js, completionHandler: nil)
            }
        }
    }

    // MARK: WKNavigationDelegate & WKUIDelegate (External Links, Exports & File Uploads)

    private func isLocalBackendURL(_ url: URL) -> Bool {
        guard let base = backend.baseURL else { return false }
        return url.host == base.host && url.port == base.port
    }

    private func downloadAndSaveExport(_ url: URL) {
        URLSession.shared.dataTask(with: url) { [weak self] data, response, error in
            guard let data = data, error == nil else { return }
            let suggested = response?.suggestedFilename ?? "\(url.lastPathComponent).md"
            DispatchQueue.main.async {
                guard let self = self else { return }
                let panel = NSSavePanel()
                panel.nameFieldStringValue = suggested
                panel.canCreateDirectories = true
                panel.beginSheetModal(for: self.window) { result in
                    guard result == .OK, let dest = panel.url else { return }
                    try? data.write(to: dest)
                }
            }
        }.resume()
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.allow)
            return
        }

        if url.scheme == "about" || url.scheme == "data" || url.scheme == "blob" {
            decisionHandler(.allow)
            return
        }

        if isLocalBackendURL(url) {
            if url.path.hasPrefix("/api/sits/export/") {
                downloadAndSaveExport(url)
                decisionHandler(.cancel)
                return
            }
            decisionHandler(.allow)
            return
        }

        // Open external web URLs (OpenMHz, Broadcastify, HLS streams, official incident feeds) in default browser
        if url.scheme == "http" || url.scheme == "https" {
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
            return
        }

        decisionHandler(.allow)
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = navigationAction.request.url {
            if isLocalBackendURL(url) && url.path.hasPrefix("/api/sits/export/") {
                downloadAndSaveExport(url)
            } else {
                NSWorkspace.shared.open(url)
            }
        }
        return nil
    }

    func webView(
        _ webView: WKWebView,
        runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping ([URL]?) -> Void
    ) {
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.beginSheetModal(for: window) { result in
            completionHandler(result == .OK ? panel.urls : nil)
        }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping () -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = "SIT-REP"
        alert.informativeText = message
        alert.addButton(withTitle: "OK")
        alert.beginSheetModal(for: window) { _ in completionHandler() }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (Bool) -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = "SIT-REP"
        alert.informativeText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        alert.beginSheetModal(for: window) { resp in
            completionHandler(resp == .alertFirstButtonReturn)
        }
    }
}

// MARK: - CLI --self-test mode for automated standalone bundle verification

if CommandLine.arguments.contains("--self-test") {
    let resURL = Bundle.main.resourceURL
    let fm = FileManager.default
    let checks: [String: Bool] = [
        "nodeRuntime": resURL.map { fm.isExecutableFile(atPath: $0.appendingPathComponent("runtime/sitrep-node").path) } ?? false,
        "serverBundle": resURL.map { fm.fileExists(atPath: $0.appendingPathComponent("runtime/server.mjs").path) } ?? false,
        "pcapWorker": resURL.map { fm.fileExists(atPath: $0.appendingPathComponent("runtime/pcap-worker.mjs").path) } ?? false,
        "webIndex": resURL.map { fm.fileExists(atPath: $0.appendingPathComponent("web/index.html").path) } ?? false,
        "radioDb": resURL.map { fm.fileExists(atPath: $0.appendingPathComponent("assets/radiodb.bin").path) } ?? false,
        "appIcon": resURL.map { fm.fileExists(atPath: $0.appendingPathComponent("AppIcon.icns").path) } ?? false,
    ]
    let allOk = checks.values.allSatisfy { $0 }
    let ifaceName = CWWiFiClient.shared().interface()?.interfaceName ?? "none"
    let payload: [String: Any] = [
        "ok": allOk,
        "app": "SIT-REP.app",
        "bundleId": Bundle.main.bundleIdentifier ?? "unknown",
        "wifiInterface": ifaceName,
        "checks": checks
    ]
    if let data = try? JSONSerialization.data(withJSONObject: payload),
       let text = String(data: data, encoding: .utf8) {
        print(text)
    }
    exit(allOk ? 0 : 1)
}

// Activate existing running instance if SIT-REP.app is already running
if let bundleId = Bundle.main.bundleIdentifier {
    let others = NSRunningApplication.runningApplications(withBundleIdentifier: bundleId)
        .filter { $0.processIdentifier != ProcessInfo.processInfo.processIdentifier }
    if let existing = others.first {
        existing.activate()
        exit(0)
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = AppDelegate()
app.delegate = delegate
app.run()
