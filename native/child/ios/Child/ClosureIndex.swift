struct ClosureIndex: Codable {
    var latest: String?
    var lastByScope: [String:String] = [:]
    var markers: [String:String] = [:]

    mutating func arm(_ generation: String, scope: String) {
        latest = generation
        lastByScope[scope] = generation
        markers[generation] = scope
    }

    func unresolved(scope: String?) -> Bool {
        let last: String?
        if let scope { last = lastByScope[scope] } else { last = latest }
        if let last { return markers[last] != nil }
        return scope == nil ? !markers.isEmpty : markers.values.contains("")
    }

    mutating func acknowledge(_ generation: String, scope: String, status: Int, ended: Bool) {
        if status == 200 && lastByScope[scope] == generation {
            markers = markers.filter { $0.key == generation || $0.value != scope }
        }
        if ended && (status == 200 || status == 401) { markers.removeValue(forKey:generation) }
        if markers.isEmpty { latest = nil; lastByScope.removeAll() }
    }
}