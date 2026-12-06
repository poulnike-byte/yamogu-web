struct Cadence {
    private var publishAt = 0.0
    private var heartbeatAt = 0.0
    var retryAt = 0.0

    func delay(point: Bool, now: Double) -> Double {
        max(0, max(point ? publishAt : heartbeatAt, retryAt) - now)
    }

    mutating func finished(point: Bool, now: Double) {
        retryAt = 0
        heartbeatAt = now + 60
        if point { publishAt = now + 30 }
    }
}