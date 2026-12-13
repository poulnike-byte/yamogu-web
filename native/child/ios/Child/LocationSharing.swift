import UIKit
import CoreLocation
import Security
import CryptoKit
import Darwin

struct Grant: Codable {
    let sessionId: String
    let kidId: String
    let credential: String
    let generation: String
    let expires: Int64
    var seq: Int64 = 0
    var resumeOnMovement: Bool? = nil
}

enum ChildSite {
    static let host = "yamogu-child-170-168-15-222.sslip.io"
    static let origin = URL(string: "https://" + host)!
    static func trusted(_ url: URL?) -> Bool {
        guard let url, let parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return false }
        return parts.scheme?.lowercased() == "https" && parts.host?.lowercased() == host &&
            (parts.port == nil || parts.port == 443) && parts.user == nil && parts.password == nil
    }
}

private enum Vault {
    static let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "com.yamogu.child.preview.location",
        kSecAttrAccount as String: "active.v1",
        kSecAttrSynchronizable as String: false
    ]
    static func read() throws -> Grant? {
        var request = query
        request[kSecReturnData as String] = true
        var item: CFTypeRef?
        let status = SecItemCopyMatching(request as CFDictionary, &item)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = item as? Data else { throw Failure.unavailable }
        return try JSONDecoder().decode(Grant.self, from: data)
    }
    static func save(_ grant: Grant) throws {
        let attributes: [String: Any] = [
            kSecValueData as String: try JSONEncoder().encode(grant),
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        ]
        let status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            guard SecItemAdd(query.merging(attributes) { _, value in value } as CFDictionary, nil) == errSecSuccess else { throw Failure.unavailable }
        } else if status != errSecSuccess { throw Failure.unavailable }
    }
    static func clear() throws {
        let status = SecItemDelete(query as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw Failure.unavailable }
    }
}

private enum ClosureMarks {
    static func scope(_ session: String,_ kid: String) -> String {
        Data(SHA256.hash(data:Data((session + "\0" + kid).utf8))).base64EncodedString()
    }
    private static let legacy: [String:Any] = [
        kSecClass as String:kSecClassGenericPassword,
        kSecAttrService as String:"com.yamogu.child.preview.unconfirmed.v1",
        kSecAttrSynchronizable as String:false
    ]
    private static let query: [String:Any] = [
        kSecClass as String:kSecClassGenericPassword,
        kSecAttrService as String:"com.yamogu.child.preview.unconfirmed.v2",
        kSecAttrAccount as String:"index", kSecAttrSynchronizable as String:false
    ]
    private static func read() throws -> ClosureIndex {
        var request = query
        request[kSecReturnData as String] = true
        var item: CFTypeRef?
        let status = SecItemCopyMatching(request as CFDictionary,&item)
        if status == errSecSuccess, let bytes = item as? Data { return try JSONDecoder().decode(ClosureIndex.self,from:bytes) }
        guard status == errSecItemNotFound else { throw Failure.unavailable }
        var previous = legacy
        previous[kSecReturnAttributes as String] = true
        previous[kSecMatchLimit as String] = kSecMatchLimitAll
        let oldStatus = SecItemCopyMatching(previous as CFDictionary,&item)
        var result = ClosureIndex()
        if oldStatus == errSecItemNotFound { return result }
        guard oldStatus == errSecSuccess, let rows = item as? [[String:Any]] else { throw Failure.unavailable }
        for row in rows {
            guard let generation = row[kSecAttrAccount as String] as? String else { throw Failure.unavailable }
            result.markers[generation] = ""
        }
        return result
    }
    private static func write(_ index: ClosureIndex) throws {
        let attributes: [String:Any] = [kSecValueData as String:try JSONEncoder().encode(index),
                                        kSecAttrAccessible as String:kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
        let status = SecItemUpdate(query as CFDictionary,attributes as CFDictionary)
        if status == errSecItemNotFound {
            guard SecItemAdd(query.merging(attributes){ _, value in value } as CFDictionary,nil) == errSecSuccess else { throw Failure.unavailable }
            SecItemDelete(legacy as CFDictionary)
        } else if status != errSecSuccess { throw Failure.unavailable }
    }
    static func arm(_ grant: Grant, migrating: Bool = false) throws {
        var index = try read()
        if migrating && index.markers[grant.generation] != nil && index.markers[grant.generation] != "" { return }
        let binding = scope(grant.sessionId,grant.kidId)
        if migrating && index.lastByScope[binding] != nil {
            index.markers[grant.generation] = binding
        } else { index.arm(grant.generation,scope:binding) }
        try write(index)
    }
    static func acknowledge(_ grant: Grant, status: Int, ended: Bool) {
        guard var index = try? read() else { return }
        let previous = index.markers
        index.acknowledge(grant.generation,scope:scope(grant.sessionId,grant.kidId),status:status,ended:ended)
        if previous != index.markers { try? write(index) }
    }
    static func unresolved(scope: String?) -> Bool {
        do { return try read().unresolved(scope:scope) } catch { return true }
    }
}

enum Failure: Error { case unavailable }

private func elapsed() -> Double {
    var scale = mach_timebase_info_data_t()
    mach_timebase_info(&scale)
    return Double(mach_continuous_time()) * Double(scale.numer) / Double(scale.denom) / 1_000_000_000
}

private final class Transport: NSObject, URLSessionTaskDelegate {
    enum Route: String { case publish, heartbeat, stop }
    // The delegate and this transport are driven on the main queue. Keep only the
    // current request alive across suspension and end the assertion on every outcome.
    private final class Delivery {
        weak var task: URLSessionDataTask?
        private var token: UIBackgroundTaskIdentifier = .invalid
        private var completion: ((Int) -> Void)?

        init(completion: @escaping (Int) -> Void) {
            self.completion = completion
            token = UIApplication.shared.beginBackgroundTask(withName: "Finish location request") { [weak self] in
                self?.task?.cancel()
                self?.finish(0)
            }
        }

        func finish(_ status: Int) {
            guard let callback = completion else { return }
            completion = nil
            let assertion = token
            token = .invalid
            defer {
                if assertion != .invalid { UIApplication.shared.endBackgroundTask(assertion) }
            }
            callback(status)
        }
    }
    private lazy var session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.timeoutIntervalForRequest = 6
        config.timeoutIntervalForResource = 10
        return URLSession(configuration: config, delegate: self, delegateQueue: nil)
    }()
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
    @discardableResult
    func send(_ grant: Grant, _ route: Route, _ body: [String: Any], completion: @escaping (Int) -> Void) -> URLSessionDataTask? {
        let url = ChildSite.origin.appendingPathComponent("api/native-location/v1").appendingPathComponent(route.rawValue)
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.httpShouldHandleCookies = false
        request.setValue("Bearer " + grant.credential, forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        guard let bytes = try? JSONSerialization.data(withJSONObject: body) else { completion(400); return nil }
        request.httpBody = bytes
        let delivery = Delivery(completion: completion)
        let task = session.dataTask(with: request) { data, response, error in
            var code = (response as? HTTPURLResponse)?.statusCode ?? 0
            if error != nil { code = 0 }
            if code == 200 {
                let obj = data.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]
                if let value = obj?["ok"] as? NSNumber, CFGetTypeID(value) == CFBooleanGetTypeID(),
                   value.boolValue, obj?.count == 1 { code = 200 } else { code = 0 }
            }
            let status = code
            DispatchQueue.main.async { delivery.finish(status) }
        }
        delivery.task = task
        task.resume()
        return task
    }
}

private final class Sample {
    let location: CLLocation
    let captured: Double
    var sequence: Int64?
    init?(_ fix: CLLocation, now: Double, wall: Date) {
        let age = wall.timeIntervalSince(fix.timestamp)
        guard age >= 0, age <= 60, CLLocationCoordinate2DIsValid(fix.coordinate),
              fix.horizontalAccuracy.isFinite, (0...41000000).contains(fix.horizontalAccuracy) else { return nil }
        location = fix
        captured = now - age
    }
    func body() -> [String: Any]? {
        let age = ceil((elapsed() - captured) * 1000)
        guard (0...60000).contains(age), let sequence else { return nil }
        return ["seq":sequence,"latitude":location.coordinate.latitude,"longitude":location.coordinate.longitude,
                "accuracy":location.horizontalAccuracy,"ageMs":Int(age)]
    }
}

// Created on the main queue and retained by AppDelegate, independent of any WKWebView.
final class LocationSharing: NSObject, CLLocationManagerDelegate {
    private let manager = CLLocationManager()
    private let transport = Transport()
    private(set) var active: Grant?
    private var sample: Sample?
    private var lastTimestamp: Date?
    private var timer: Timer?
    private var flight: URLSessionDataTask?
    private var cadence = Cadence()
    private var failures = 0
    private var boundScope: String?
    private var movementWake = false
    private var requestedAlwaysThisProcess = false
    var movementRequested: Bool { active?.resumeOnMovement == true }
    var movementEnabled: Bool {
        movementRequested && manager.authorizationStatus == .authorizedAlways
          && CLLocationManager.significantLocationChangeMonitoringAvailable()
    }
    var closureUnknown: Bool { active == nil && ClosureMarks.unresolved(scope:boundScope) }
    func bind(_ session: String,_ kid: String) {
        boundScope = ClosureMarks.scope(session,kid)
        onChanged?()
    }
    private var permission: ((Bool) -> Void)?
    var onInvalidated: (() -> Void)?
    var onChanged: (() -> Void)?
    var allowed: Bool {
        manager.authorizationStatus == .authorizedAlways || manager.authorizationStatus == .authorizedWhenInUse
    }
    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
        manager.pausesLocationUpdatesAutomatically = false
        manager.showsBackgroundLocationIndicator = true
    }
    /// Close a grant left by the child-only app. Never start the location manager
    /// or ask for a permission in a fresh parent installation.
    static func stopPreviousInstallationIfNeeded() {
        guard let previous = try? Vault.read() else { return }
        let service = LocationSharing()
        service.active = previous
        service.stop { _ in }
    }

    func reconcileColdLaunch() {
        do {
            guard let previous = try Vault.read() else { return }
            active = previous
            guard boundScope == nil || boundScope == ClosureMarks.scope(previous.sessionId, previous.kidId),
                  movementEnabled, previous.expires > Int64(Date().timeIntervalSince1970 * 1000) else {
                stop { _ in }
                return
            }
            movementWake = true
            manager.startMonitoringSignificantLocationChanges()
        } catch { try? Vault.clear() }
    }
    func flushPendingLocation() {
        if sample != nil { pump() }
    }
    func resumeForeground() {
        guard movementWake, active != nil, allowed else { return }
        movementWake = false
        manager.allowsBackgroundLocationUpdates = true
        manager.startUpdatingLocation()
        if flight == nil { schedule(1) }
    }
    func ask(_ reply: @escaping (Bool) -> Void) {
        cancelPermission()
        if allowed { reply(true); return }
        guard manager.authorizationStatus == .notDetermined else { reply(false); return }
        permission = reply
        if CLLocationManager.significantLocationChangeMonitoringAvailable() {
            // iOS may grant provisional access while it waits to show the follow-up prompt.
            manager.requestAlwaysAuthorization()
        } else {
            manager.requestWhenInUseAuthorization()
        }
    }
    func cancelPermission() {
        let reply = permission
        permission = nil
        reply?(false)
    }
    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        guard manager.authorizationStatus != .notDetermined else { return }
        let reply = permission
        permission = nil
        reply?(allowed)
        if movementEnabled { manager.startMonitoringSignificantLocationChanges() }
        else { manager.stopMonitoringSignificantLocationChanges() }
        onChanged?()
        if !allowed {
            onInvalidated?()
            if active != nil { stop { _ in } }
        }
    }
    func start(_ grant: Grant) throws {
        guard allowed && UIApplication.shared.applicationState == .active else { throw Failure.unavailable }
        var configured = grant
        configured.resumeOnMovement = true
        try ClosureMarks.arm(configured)
        try Vault.save(configured)
        if let previous = active, previous.generation != grant.generation {
            transport.send(previous,.stop,[:]) { code in
                if code == 200 || code == 401 { ClosureMarks.acknowledge(previous,status:code,ended:true) }
                self.onChanged?()
            }
        }
        resetSender()
        active = configured
        movementWake = false
        if movementEnabled { manager.startMonitoringSignificantLocationChanges() }
        manager.allowsBackgroundLocationUpdates = true
        manager.startUpdatingLocation()
        onChanged?()
        schedule(1)
    }
    private func requestAlwaysAfterFirstPoint() {
        guard UIApplication.shared.applicationState == .active,
              manager.authorizationStatus == .authorizedWhenInUse,
              CLLocationManager.significantLocationChangeMonitoringAvailable(),
              !requestedAlwaysThisProcess else { return }
        // A request can be ignored (for example after “Allow Once”). Do not
        // keep a permanent flag that prevents retry after reopening the app.
        requestedAlwaysThisProcess = true
        manager.requestAlwaysAuthorization()
    }
    private func resetSender() {
        timer?.invalidate(); timer = nil
        flight?.cancel(); flight = nil
        sample = nil; lastTimestamp = nil; failures = 0; cadence = Cadence()
    }
    private func deactivate() -> Bool {
        active = nil
        movementWake = false
        manager.stopMonitoringSignificantLocationChanges()
        manager.stopUpdatingLocation()
        manager.allowsBackgroundLocationUpdates = false
        resetSender()
        cancelPermission()
        onInvalidated?()
        onChanged?()
        do { try Vault.clear(); return true } catch { return false }
    }
    func stop(_ reply: @escaping (Bool) -> Void) {
        let grant = active
        if let grant { try? ClosureMarks.arm(grant,migrating:true) }
        let cleared = deactivate()
        guard let grant else { reply(cleared && !closureUnknown); return }
        var answered = false
        let timeout = DispatchWorkItem {
            guard !answered else { return }
            answered = true; reply(false)
        }
        DispatchQueue.main.asyncAfter(deadline:.now()+2,execute:timeout)
        transport.send(grant,.stop,[:]) { code in
            if code == 200 || code == 401 { ClosureMarks.acknowledge(grant,status:code,ended:true) }
            self.onChanged?()
            timeout.cancel()
            if !answered { answered = true; reply(cleared && (code == 200 || code == 401)) }
        }
    }
    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard active != nil else { return }
        let now = elapsed(), wall = Date()
        for fix in locations {
            guard lastTimestamp.map({ fix.timestamp > $0 }) ?? true, let fresh = Sample(fix,now:now,wall:wall) else { continue }
            sample = fresh
            lastTimestamp = fix.timestamp
        }
        if flight == nil { pump() }
    }
    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        if (error as? CLError)?.code == .denied { stop { _ in } }
    }
    private func schedule(_ delay: Double) {
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: max(0.01,delay), repeats: false) { [weak self] _ in self?.pump() }
    }
    private func pump() {
        guard var grant = active, flight == nil else { return }
        guard allowed, !movementWake || movementEnabled else { stop { _ in }; return }
        let now = elapsed()
        if let latest = sample, now - latest.captured > 60 { sample = nil }
        if movementWake && sample == nil { return }
        let remaining = cadence.delay(point:sample != nil,now:now)
        if remaining > 0 { schedule(remaining); return }
        let point = sample
        var route = Transport.Route.heartbeat
        var body: [String: Any] = [:]
        if let point {
            if point.sequence == nil {
                do {
                    guard grant.seq < 9007199254740991 else { throw Failure.unavailable }
                    grant.seq += 1
                    try Vault.save(grant); active = grant; point.sequence = grant.seq
                } catch { stop { _ in }; return }
            }
            guard let payload = point.body() else { sample = nil; schedule(0); return }
            route = .publish; body = payload
        }
        flight = transport.send(grant,route,body) { [weak self] code in
            guard let self, self.active?.generation == grant.generation else { return }
            self.flight = nil
            if code == 401 { ClosureMarks.acknowledge(grant,status:code,ended:true); _ = self.deactivate(); return }
            if code == 200 {
                ClosureMarks.acknowledge(grant,status:code,ended:false)
                if point != nil { self.requestAlwaysAfterFirstPoint() }
            }
            let transient = code == 0 || code == 429 || (500...599).contains(code)
            let now = elapsed()
            if transient && self.failures < 3 {
                self.cadence.retryAt = now + Double(5 << self.failures)
                self.failures += 1
            } else {
                if self.sample === point { self.sample = nil }
                self.failures = 0
                self.cadence.finished(point:point != nil,now:now)
            }
            self.schedule(self.cadence.delay(point:self.sample != nil,now:now))
        }
    }
}
