import Foundation

@main
struct RoleTests {
    static func main() throws {
        let suite = "mogumi-tests-\(UUID().uuidString)"
        guard let defaults = UserDefaults(suiteName: suite) else { fatalError("Missing defaults") }
        defer { defaults.removePersistentDomain(forName: suite) }
        let state = RolePreference(defaults)
        precondition(state.saved == nil)
        for role in FamilyRole.allCases {
            for suffix in ["", "/"] {
                let url = try path("https://\(role.host)/\(role.rawValue)\(suffix)")
                precondition(FamilyRole.choice(for: url) == role)
                precondition(FamilyRole.allCases.filter { $0.owns(url) } == [role])
            }
            precondition(state.saved == nil)
            state.didEnter(role)
            precondition(RolePreference(defaults).saved == role)
            state.clear()
            precondition(RolePreference(defaults).saved == nil)
        }
        let host = FamilyRole.parent.host
        for input in ["http://\(host)/parent/", "https://\(host).example.com/parent/",
                      "https://test@\(host)/parent/", "https://\(host):444/parent/",
                      "https://\(host)/child/", "https://\(host)/parent/?switch=1",
                      "https://\(host)/start/", "https://\(host)/parent/extra", "file:///parent/"] {
            let url = try path(input)
            precondition(FamilyRole.choice(for: url) == nil)
        }
        print("PASS: role selection, authenticated restoration, logout and origin isolation")
    }
    private static func path(_ raw: String) throws -> URL {
        guard let url = URL(string: raw) else { throw URLError(.badURL) }
        return url
    }
}
