import Foundation

/// A launch preference, never a substitute for the server session in WebKit.
enum FamilyRole: String, CaseIterable {
    case parent, child

    var host: String { "yamogu-\(rawValue)-170-168-15-222.sslip.io" }

    func owns(_ url: URL?) -> Bool {
        guard let url else { return false }
        return url.scheme?.lowercased() == "https" && url.host?.lowercased() == host &&
            (url.port == nil || url.port == 443) && url.user == nil && url.password == nil
    }

    static func choice(for url: URL) -> FamilyRole? {
        guard url.query == nil && url.fragment == nil else { return nil }
        return allCases.first { role in
            let path = "/" + role.rawValue
            return role.owns(url) && (url.path == path || url.path == path + "/")
        }
    }
}

struct RolePreference {
    private let defaults: UserDefaults
    private let key = "mogumi.family.lastAuthenticatedRole"

    init(_ defaults: UserDefaults = .standard) { self.defaults = defaults }
    var saved: FamilyRole? {
        guard let value = defaults.string(forKey: key) else { return nil }
        return FamilyRole(rawValue: value)
    }
    func didEnter(_ role: FamilyRole) { defaults.set(role.rawValue, forKey: key) }
    func clear() { defaults.removeObject(forKey: key) }
}
