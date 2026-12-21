import AppKit
import UserNotifications

// Keep the app's opt-in separate from both OS authorization and the browser's
// origin storage. The loopback port can change between launches.
@MainActor
final class TaskNotifications: NSObject, UNUserNotificationCenterDelegate {
    enum State: String { case off, on, blocked, requesting, failed }
    private let defaults: UserDefaults
    private let key = "SuperATaskNotifications"
    private weak var window: NSWindow?
    private var revision = 0
    private(set) var state = State.off
    var changed: (State) -> Void = { _ in }
    var authorization = { await UNUserNotificationCenter.current().notificationSettings().authorizationStatus }
    var requestAccess = { try await UNUserNotificationCenter.current().requestAuthorization(options: [.alert]) }
    var openSettings = {
        NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=dev.younfor.SuperA")!)
    }
    var deliver: (UNNotificationRequest) -> Void = { UNUserNotificationCenter.current().add($0) }

    init(window: NSWindow, defaults: UserDefaults = .standard) {
        self.window = window
        self.defaults = defaults
    }

    private func update(_ next: State) {
        state = next
        changed(next)
    }

    // A read started before a click (or before a trip to Settings) must
    // never overwrite the result of that action.
    func refresh() async {
        guard state != .requesting else { return }
        revision += 1
        let read = revision
        let status = await authorization()
        guard read == revision else { return }
        switch status {
        case .authorized, .provisional: update(defaults.bool(forKey: key) ? .on : .off)
        case .denied: update(.blocked)
        case .notDetermined: update(.off)
        default: update(.failed)
        }
    }

    func toggle() async {
        guard state != .requesting else { return }
        revision += 1
        if state == .on {
            defaults.set(false, forKey: key)
            update(.off)
            return
        }
        if state == .blocked {
            if openSettings() { defaults.set(true, forKey: key) }
            else { update(.failed) }
            return
        }
        update(.requesting)
        do {
            if await authorization() == .notDetermined { _ = try await requestAccess() }
            defaults.set(true, forKey: key)
        } catch {
            update(.failed)
            return
        }
        state = .off
        await refresh()
    }

    private var inBackground: Bool {
        guard let window else { return false }
        return Self.shouldNotify(active: NSApp.isActive, visible: window.isVisible, minimized: window.isMiniaturized)
    }

    static func shouldNotify(active: Bool, visible: Bool, minimized: Bool) -> Bool {
        !active || !visible || minimized
    }

    // Only these two transitions may cross the bridge. Never put transcript
    // text, task titles, or browser-supplied URLs on the lock screen.
    func post(_ kind: String, language: AppLanguage) {
        guard state == .on, inBackground else { return }
        let content = UNMutableNotificationContent()
        switch kind {
        case "waiting": content.title = language("任务需要你确认", "A task needs your input")
        case "done": content.title = language("任务已完成", "Task completed")
        default: return
        }
        deliver(UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil))
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                            withCompletionHandler completion: @escaping (UNNotificationPresentationOptions) -> Void) {
        Task { @MainActor in
            completion(state == .on && inBackground ? [.banner, .list] : [])
        }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                            withCompletionHandler completion: @escaping () -> Void) {
        let open = response.actionIdentifier == UNNotificationDefaultActionIdentifier
        Task { @MainActor in
            if open {
                window?.deminiaturize(nil)
                window?.makeKeyAndOrderFront(nil)
                NSApp.activate()
            }
            completion()
        }
    }
}
