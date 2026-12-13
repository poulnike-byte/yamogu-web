import Foundation
import UserNotifications

@MainActor
final class TaskReminders {
    private let center = UNUserNotificationCenter.current()
    private let prefix = "yamogu.task."
    private static let sessionKey = "yamogu.task.session"
    static var hasBinding: Bool { UserDefaults.standard.string(forKey: sessionKey) != nil }
    private var bindingKey: String { Self.sessionKey }
    private var work: Task<Void, Never>?

    func bind(_ session: String) {
        let defaults = UserDefaults.standard
        guard defaults.string(forKey: bindingKey) != session else { return }
        clear()
        defaults.set(session, forKey: bindingKey)
    }

    private func enqueue(_ operation: @escaping @MainActor () async -> Void) {
        let previous = work
        work = Task {
            await previous?.value
            await operation()
        }
    }

    private func pending() async -> [UNNotificationRequest] {
        await center.pendingNotificationRequests().filter { $0.identifier.hasPrefix(prefix) }
    }

    func clear() {
        UserDefaults.standard.removeObject(forKey: bindingKey)
        enqueue {
            self.center.removePendingNotificationRequests(withIdentifiers: await self.pending().map(\.identifier))
            let delivered = await self.center.deliveredNotifications()
            self.center.removeDeliveredNotifications(withIdentifiers: delivered.map { $0.request.identifier }.filter { $0.hasPrefix(self.prefix) })
        }
    }

    private func soundOnLockScreen(_ settings: UNNotificationSettings) -> Bool {
        settings.authorizationStatus == .authorized && settings.soundSetting == .enabled &&
            settings.lockScreenSetting == .enabled
    }

    func authorize(_ reply: @escaping (Bool, Bool) -> Void) {
        Task {
            if await center.notificationSettings().authorizationStatus == .notDetermined {
                _ = try? await center.requestAuthorization(options: [.alert, .sound])
            }
            let settings = await center.notificationSettings()
            reply(soundOnLockScreen(settings), settings.authorizationStatus == .denied || settings.authorizationStatus == .authorized)
        }
    }

    func replace(zone: TimeZone, slots: [String], reply: @escaping ([String]?, Bool) -> Void) {
        enqueue {
            let formatter = DateFormatter()
            formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.calendar = Calendar(identifier: .gregorian)
            formatter.timeZone = zone
            formatter.dateFormat = "yyyy-MM-dd'T'HH:mm"
            formatter.isLenient = false
            let now = Date()
            var dates: [(String, Date)] = []
            for slot in Set(slots) {
                guard let date = formatter.date(from: slot), formatter.string(from: date) == slot else { continue }
                if date > now { dates.append((slot, date)) }
            }
            let plan = Array(dates.sorted(by: { $0.1 < $1.1 }).prefix(64))
            let settings = await self.center.notificationSettings()
            let enabled = self.soundOnLockScreen(settings)
            let permitted = [.authorized, .provisional, .ephemeral].contains(settings.authorizationStatus)
            let pending = await self.pending()
            let desired = permitted ? Set(plan.map { self.prefix + $0.0 }) : []
            self.center.removePendingNotificationRequests(withIdentifiers: pending.map(\.identifier).filter { !desired.contains($0) })
            guard permitted else { reply([], enabled); return }

            let existing = Dictionary(uniqueKeysWithValues: pending.map { ($0.identifier, $0) })
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = TimeZone(secondsFromGMT: 0)!
            let content = UNMutableNotificationContent()
            content.title = "МОГУМИ"
            content.body = "Пора сделать дело. Открой «МОГУМИ», чтобы посмотреть."
            content.sound = .default

            do {
                for (slot, date) in plan {
                    let identifier = self.prefix + slot
                    if let request = existing[identifier],
                       let trigger = request.trigger as? UNCalendarNotificationTrigger,
                       trigger.nextTriggerDate() == date,
                       request.content.title == content.title,
                       request.content.body == content.body { continue }
                    var components = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: date)
                    components.timeZone = calendar.timeZone
                    let trigger = UNCalendarNotificationTrigger(dateMatching: components, repeats: false)
                    try await self.center.add(UNNotificationRequest(identifier: identifier, content: content, trigger: trigger))
                }
                let scheduled = Set(await self.pending().map(\.identifier))
                reply(plan.map { $0.0 }.filter { scheduled.contains(self.prefix + $0) }, enabled)
            } catch {
                reply(nil, enabled)
            }
        }
    }
}
