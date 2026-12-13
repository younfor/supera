import AppKit
import WebKit

// Only installed on the primary Mac client. UserDefaults survives changes in
// the service's loopback port. No session identity or draft is stored here.
@MainActor
final class WorkspaceTools {
    private weak var web: WKWebView?
    private let defaults: UserDefaults
    private let ready: () -> Bool
    private let focus: () -> Void
    private var quick: QuickDraft?
    private var status: TaskStatus?
    private var showCounts: Bool
    private static let quickKey = "SuperAQuickDraft"
    private static let statusKey = "SuperATaskStatus"
    var language: AppLanguage {
        didSet { quick?.language = language; status?.language = language }
    }

    init(web: WKWebView, language: AppLanguage, defaults: UserDefaults = .standard,
         ready: @escaping () -> Bool, focus: @escaping () -> Void) {
        self.web = web
        self.language = language
        self.defaults = defaults
        self.ready = ready
        self.focus = focus
        showCounts = defaults.bool(forKey: Self.statusKey)
    }

    private func setQuick(_ enabled: Bool) {
        if enabled && quick == nil {
            quick = QuickDraft(language: language) { [weak self] text, reply in
                guard let self else { reply(false); return }
                self.transfer(text, reply)
            }
        }
        quick?.setEnabled(enabled)
        defaults.set(quick?.enabled == true, forKey: Self.quickKey)
    }

    func receive(_ body: Any) {
        guard let action = body as? String, action.utf8.count < 64 else { return }
        switch action {
        case "ready":
            if quick == nil && defaults.bool(forKey: Self.quickKey) { setQuick(true) }
        case "quick:on", "quick:off":
            setQuick(action == "quick:on")
        case "status:on", "status:off":
            showCounts = action == "status:on"
            if !showCounts { resetCounts() }
            defaults.set(showCounts, forKey: Self.statusKey)
        case "clear":
            resetCounts()
            return
        default:
            guard showCounts, let counts = Self.parse(action) else { return }
            if status == nil {
                status = TaskStatus(language: language, openWorkspace: focus) { [weak self] in
                    guard let self, self.showCounts, self.ready() else { return }
                    self.focus()
                    self.web?.evaluateJavaScript("""
                        if (!document.querySelector('dialog[open]') &&
                            document.getElementById('extension-attention')?.checked) {
                          document.getElementById('show-attention')?.click()
                        }
                    """)
                }
            }
            status?.update(running: counts[0], waiting: counts[1], failed: counts[2], attention: counts[3] == 1)
            return
        }
        let settings = (quick?.enabled == true ? "1" : "0") + (showCounts ? "1" : "0")
        web?.evaluateJavaScript("document.documentElement.dataset.macTools = '\(settings)'",
                                in: nil, in: .defaultClient, completionHandler: nil)
    }

    static func parse(_ action: String) -> [Int]? {
        let parts = action.split(separator: ",", omittingEmptySubsequences: false)
        guard parts.count == 4, parts.allSatisfy({ !$0.isEmpty && $0.utf8.count <= 6 &&
            $0.utf8.allSatisfy { (48...57).contains($0) } }), parts[3] == "0" || parts[3] == "1" else { return nil }
        return parts.compactMap { Int($0) }
    }

    func resetCounts() {
        status?.close()
        status = nil
    }

    func shutdown() {
        resetCounts()
        quick?.shutdown()
        quick = nil
    }

    func transfer(_ text: String, _ reply: @escaping (Bool) -> Void) {
        guard let web, ready(), !web.isLoading, !text.isEmpty, text.utf16.count <= 60000 else {
            reply(false)
            return
        }
        // Pass the unmodified text as a WebKit argument. Expire queued work
        // before the native timeout so a sleeping page cannot insert it later.
        let deadline = Date().timeIntervalSince1970 * 1000 + 2500
        var replied = false
        func finish(_ accepted: Bool) {
            guard !replied else { return }
            replied = true
            if accepted { focus() }
            reply(accepted)
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { finish(false) }
        web.callAsyncJavaScript("""
            return Date.now() < deadline && window.superaInsertQuickDraft?.(text) === true
            """, arguments: ["text": text, "deadline": deadline], in: nil, in: .page) { result in
            if case .success(let value) = result { finish(value as? Bool == true) }
            else { finish(false) }
        }
    }
}
