import AppKit
import WebKit
import UniformTypeIdentifiers
import UserNotifications

// Keep the normal path free of startup views. Only a slow launch or a
// failed navigation needs a native surface before WebKit can show the app.
private enum WorkspaceNotice {
    case opening, slow, loadFailed, startFailed, disconnected

    func view(_ language: AppLanguage, target: AnyObject, reconnect: Selector) -> NSStackView {
        let icon = NSImageView(image: NSApp.applicationIconImage)
        icon.imageScaling = .scaleProportionallyDown
        icon.setAccessibilityElement(false)
        icon.widthAnchor.constraint(equalToConstant: 68).isActive = true
        icon.heightAnchor.constraint(equalToConstant: 68).isActive = true
        let group = NSStackView(views: [icon])
        group.orientation = .vertical
        group.alignment = .centerX
        group.spacing = 14
        let heading: String
        let detail: String
        switch self {
        case .opening, .slow:
            let spinner = NSProgressIndicator()
            spinner.style = .spinning
            spinner.controlSize = .small
            spinner.sizeToFit()
            let label = NSTextField(labelWithString: self == .opening
                ? language("正在打开工作区…", "Opening workspace…")
                : language("仍在等待本地服务响应…", "Still waiting for the local service…"))
            label.textColor = .secondaryLabelColor
            group.addArrangedSubview(NSStackView(views: [spinner, label]))
            if self == .slow {
                let hint = NSTextField(labelWithString: language("可以继续等待，或退出后重新打开 SuperA。",
                    "You can wait or quit and reopen SuperA."))
                hint.font = .systemFont(ofSize: NSFont.smallSystemFontSize)
                hint.textColor = .secondaryLabelColor
                group.addArrangedSubview(hint)
            }
            spinner.startAnimation(nil)
            return group
        case .loadFailed:
            heading = language("无法打开工作区", "Couldn’t open the workspace")
            detail = language("重新连接不会重启正在运行的终端。", "Reconnecting won’t restart your terminal sessions.")
        case .startFailed:
            heading = language("本地服务启动失败", "The local service couldn’t start")
            detail = language("请退出并重新打开 SuperA。", "Quit and reopen SuperA to try again.")
        case .disconnected:
            heading = language("本地服务已断开", "Local service disconnected")
            detail = language("请退出并重新打开 SuperA。终端会话保留在本机。",
                              "Quit and reopen SuperA to reconnect.\nYour terminal sessions remain on this Mac.")
        }
        let title = NSTextField(labelWithString: heading)
        title.font = .systemFont(ofSize: 19, weight: .semibold)
        let note = NSTextField(wrappingLabelWithString: detail)
        note.textColor = .secondaryLabelColor
        note.alignment = .center
        note.preferredMaxLayoutWidth = 340
        let button: NSButton
        if self == .loadFailed {
            button = NSButton(title: language("重新连接", "Reconnect"), target: target, action: reconnect)
            button.keyEquivalent = "\r"
        } else {
            button = NSButton(title: language("退出 SuperA", "Quit SuperA"), target: NSApp, action: #selector(NSApplication.terminate(_:)))
        }
        button.bezelStyle = .rounded
        button.controlSize = .large
        for item: NSView in [title, note, button] { group.addArrangedSubview(item) }
        group.setCustomSpacing(6, after: title)
        group.setCustomSpacing(20, after: note)
        return group
    }
}

final class SuperA: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, NSMenuItemValidation {
    private let agentDictation = AgentDictation()
    lazy var web: WKWebView = WorkspaceWebView(frame: .zero)
    lazy var window = WorkspaceWindow(contentRect: NSRect(x: 0, y: 0, width: 1180, height: 780),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                          backing: .buffered, defer: false)
    private var language = AppLanguage(rawValue: UserDefaults.standard.string(forKey: AppLanguage.preference) ?? "") ?? .chinese
    private lazy var phone = NSMenuItem()
    @MainActor private lazy var updater = SuperAUpdater()
    private var phoneState = "off"
    private var vpnSharingActive = false
    private var sleepActivity: NSObjectProtocol?
    private static let vpnAutoStartDisabledKey = "SuperA.vpnAutoStartDisabled"
    // Closing the workspace or sleeping shouldn't create an unused panel.
    private var pairing: Pairing?
    private var preview: RunPreview?
    private var reader: SessionWindow?
    private let sharedWorkspace = Array(CommandLine.arguments.dropFirst()) == ["--shared-workspace"]
    private let process = Process()
    private let commands = Pipe()
    private let output = Pipe()
    private var origin: URL?
    private var quitting = false
    private var failed = false
    private var launched = false
    private var initialEvent: [String: Any]?
    private var opening: WKNavigation?
    private var waiting: Task<Void, Never>?
    private var notice: WorkspaceNotice?
    private var noticeView: NSStackView?
    private var headerLayout: NSKeyValueObservation?
    private var appliedHeader: NSSize?
    @MainActor private lazy var taskNotifications = TaskNotifications(window: window)

    func applicationWillFinishLaunching(_ notification: Notification) {
        UNUserNotificationCenter.current().delegate = taskNotifications
        bindTaskNotifications()
    }

    @MainActor private func bindTaskNotifications() {
        let initialPolicy = web.configuration.preferences.inactiveSchedulingPolicy
        taskNotifications.changed = { [weak self] state in
            guard let self, !self.quitting, !self.failed, self.origin != nil else { return }
            self.web.configuration.preferences.inactiveSchedulingPolicy = state == .on ? .throttle : initialPolicy
            self.web.callAsyncJavaScript("""
                document.documentElement.dataset.macNotifications = state
                document.dispatchEvent(new Event('supera:notifications'))
                """, arguments: ["state": state.rawValue], in: nil, in: .defaultClient, completionHandler: nil)
        }
    }

    func applicationDidBecomeActive(_ notification: Notification) {
        guard origin != nil else { return }
        Task { await taskNotifications.refresh() }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        setupMenu()
        updater.language = language
        if !sharedWorkspace { updater.start() }
        NSWorkspace.shared.notificationCenter.addObserver(
            self, selector: #selector(stopSharingBeforeSleep), name: NSWorkspace.willSleepNotification, object: nil)
        // Launch the WebContent process while the local service is starting.
        web.loadHTMLString("<meta name='color-scheme' content='light dark'>", baseURL: nil)
        window.title = "SuperA"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.titlebarSeparatorStyle = .none
        window.toolbarStyle = .unifiedCompact
        let toolbar = NSToolbar(identifier: "SuperA")
        toolbar.showsBaselineSeparator = false
        toolbar.allowsUserCustomization = false
        window.toolbar = toolbar
        window.standardWindowButton(.toolbarButton)?.isHidden = true
        window.delegate = self
        window.isReleasedWhenClosed = false
        window.contentMinSize = NSSize(width: 640, height: 460)
        window.center()
        window.setFrameAutosaveName("SuperA")
        window.installWorkspace(web)
        web.navigationDelegate = self
        web.uiDelegate = self
        waitForWorkspace()
        if let file = Bundle.main.url(forResource: "window", withExtension: "js"),
           let source = try? String(contentsOf: file, encoding: .utf8) {
            let controller = web.configuration.userContentController
            controller.add(self, contentWorld: .defaultClient, name: "agentDictation")
            agentDictation.report = { [weak self] id, phase, text in
                guard let self, !self.quitting, !self.failed, !self.web.isLoading,
                      self.web.url?.host == self.origin?.host, self.web.url?.port == self.origin?.port else { return }
                self.web.callAsyncJavaScript(
                    "document.dispatchEvent(new CustomEvent('supera:dictation', {detail:{id,phase,text}}))",
                    arguments: ["id": id, "phase": phase, "text": text], in: nil, in: .page, completionHandler: nil)
            }
            controller.add(self, contentWorld: .defaultClient, name: "dragWindow")
            controller.add(self, contentWorld: .defaultClient, name: "terminalLink")
            controller.add(self, contentWorld: .defaultClient, name: "runPreview")
            controller.add(self, contentWorld: .defaultClient, name: "taskNotifications")
            if !sharedWorkspace {
                controller.add(self, contentWorld: .defaultClient, name: "sessionWindow")
                controller.addUserScript(WKUserScript(source: SessionWindow.bridge, injectionTime: .atDocumentEnd,
                                                      forMainFrameOnly: true, in: .defaultClient))
            }
            controller.addUserScript(WKUserScript(source: source, injectionTime: .atDocumentEnd,
                                                  forMainFrameOnly: true, in: .defaultClient))
        }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        launched = true
        if let event = initialEvent {
            initialEvent = nil
            receive(event)
        }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        window.makeKeyAndOrderFront(nil)
        return true
    }

    // Wake may reconnect to a different LAN with the same private address.
    // Password-protected VPN sharing stays alive so the Mac remains reachable.
    @objc private func stopSharingBeforeSleep(_ notification: Notification) {
        if vpnSharingActive || pairing?.vpnActive == true { return }
        pairing?.stop()
        updatePhone("off")
    }

    private func updateSleepAssertion(active: Bool) {
        if active {
            if sleepActivity == nil {
                // Allow display sleep (screen off), prevent idle system sleep so
                // VPN/remote access keeps serving while the screen is dark.
                sleepActivity = ProcessInfo.processInfo.beginActivity(
                    options: [.idleSystemSleepDisabled, .suddenTerminationDisabled],
                    reason: "SuperA VPN sharing active"
                )
            }
        } else if let token = sleepActivity {
            ProcessInfo.processInfo.endActivity(token)
            sleepActivity = nil
        }
    }

    private func maybeAutoStartVpn() {
        guard canPair, !UserDefaults.standard.bool(forKey: Self.vpnAutoStartDisabledKey) else { return }
        send(["action": "start", "vpn": "1", "auto": "1"])
    }

    @MainActor func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard WorkspaceBridge.allows(message, web: web, origin: origin) else { return }
        switch message.name {
        case "agentDictation":
            guard let payload = message.body as? [String: String], let id = payload["id"],
                  let action = payload["action"], !quitting, !failed,
                  action == "cancel" || (window.isKeyWindow && NSApp.isActive) else { return }
            agentDictation.receive(action, id)
        case "taskNotifications":
            guard !quitting, !failed, let action = message.body as? String else { return }
            if action == "toggle" { Task { await taskNotifications.toggle() } }
            else { taskNotifications.post(action, language: language) }
        case "sessionWindow":
            guard !sharedWorkspace, !quitting, !failed, !web.isLoading, process.isRunning else { return }
            if reader == nil && !(message.body is NSNull) { reader = SessionWindow(source: web, language: language) }
            reader?.receive(message.body)
        case "dragWindow": window.dragTitle()
        case "terminalLink":
            guard let raw = message.body as? String,
                  !raw.contains("\\"), raw.rangeOfCharacter(from: .controlCharacters) == nil,
                  raw.rangeOfCharacter(from: .whitespacesAndNewlines) == nil,
                  let url = URL(string: raw), let scheme = url.scheme, ["http", "https"].contains(scheme),
                  raw.hasPrefix("\(scheme)://"), let host = url.host, !host.isEmpty,
                  url.user == nil, url.password == nil else { return }
            NSWorkspace.shared.open(url)
        case "runPreview":
            if message.body is NSNull { preview?.window.close(); return }
            guard let raw = message.body as? String, let port = origin?.port,
                  let url = RunPreview.address(raw, excluding: port) else { return }
            if preview?.address != url {
                preview?.window.close()
                preview = RunPreview(url, language: language) { [weak self] in self?.preview = nil }
            }
            preview?.window.makeKeyAndOrderFront(nil)
        case "language":
            guard let raw = message.body as? String, let next = AppLanguage(rawValue: raw),
                  next != language else { return }
            language = next
            if let notice { showNotice(notice) }
            UserDefaults.standard.set(next.rawValue, forKey: AppLanguage.preference)
            updater.language = next
            pairing?.language = next
            preview?.language = next
            reader?.language = next
            setupMenu()
            if !sharedWorkspace { updatePhone(phoneState, force: true) }
        default: break
        }
    }

    func windowDidEnterFullScreen(_ notification: Notification) { alignHeader() }
    func windowDidExitFullScreen(_ notification: Notification) { alignHeader() }

    private func alignHeader() {
        guard !web.isHidden else { return }
        let edge = window.standardWindowButton(.zoomButton).map { $0.convert($0.bounds, to: nil).maxX } ?? 72
        applyHeader(top: window.frame.height - window.contentLayoutRect.maxY, edge: edge,
                    fullScreen: window.styleMask.contains(.fullScreen))
    }

    private func applyHeader(top: CGFloat, edge: CGFloat, fullScreen: Bool) {
        // During frame restoration the content rect can still be empty or
        // belong to the previous frame. Validate in points before page zoom.
        let toolbar = (28...64).contains(top) ? top : 40
        let buttons = (40...140).contains(edge) ? edge : 72
        let inset = fullScreen ? 16.0 : max(82, buttons + 15) / web.pageZoom
        let height = fullScreen ? 40.0 : max(36, toolbar / web.pageZoom)
        let size = NSSize(width: inset, height: height)
        guard appliedHeader != size else { return }
        appliedHeader = size
        web.evaluateJavaScript("""
            document.documentElement.style.setProperty('--mac-inset', '\(inset)px')
            document.documentElement.style.setProperty('--mac-head', '\(height)px')
        """)
    }

    func windowDidResignKey(_ notification: Notification) {
        if notification.object as? NSWindow === window { agentDictation.cancel() }
    }

    func windowWillClose(_ notification: Notification) {
        agentDictation.cancel()
        guard notification.object as? NSWindow === window else { return }
        preview?.window.close()
        reader?.close()
        pairing?.panel.close()
        if !(vpnSharingActive || pairing?.vpnActive == true) {
            pairing?.stop()
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        quitting = true
        agentDictation.cancel()
        waiting?.cancel()
        updateSleepAssertion(active: false)
        preview?.window.close()
        reader?.close()
        for name in ["agentDictation", "dragWindow", "language", "runPreview", "sessionWindow", "terminalLink", "taskNotifications"] {
            web.configuration.userContentController.removeScriptMessageHandler(forName: name, contentWorld: .defaultClient)
        }
        NSWorkspace.shared.notificationCenter.removeObserver(self)
        if process.isRunning {
            pairing?.stop()
            send(["action": "quit"])
            try? commands.fileHandleForWriting.close()
        }
        UpdateInstaller.confirmTermination(servicePID: process.isRunning ? process.processIdentifier : nil)
    }

    func send(_ command: [String: String]) {
        guard process.isRunning, var data = try? JSONSerialization.data(withJSONObject: command) else { return }
        data.append(10)
        try? commands.fileHandleForWriting.write(contentsOf: data)
    }

    func launchServer() {
        if sharedWorkspace {
            listen(FileHandle.standardInput)
            return
        }
        guard let resources = Bundle.main.resourceURL else { return offline() }
        let helpers = resources.deletingLastPathComponent().appendingPathComponent("Helpers")
        let home = FileManager.default.homeDirectoryForCurrentUser
        process.executableURL = helpers.appendingPathComponent("node")
        process.currentDirectoryURL = home
        process.arguments = [resources.appendingPathComponent("app/mac/desktop.mjs").path]
        var env = ProcessInfo.processInfo.environment
        for key in ["NODE_OPTIONS", "NODE_PATH", "NODE_EXTRA_CA_CERTS", "ELECTRON_RUN_AS_NODE"] {
            env.removeValue(forKey: key)
        }
        env["SUPERA_HC"] = helpers.appendingPathComponent("Herdr Core.app/Contents/MacOS/herdr-core").path
        env["PATH"] = [helpers.path, home.path + "/.local/bin", "/opt/homebrew/bin", "/usr/local/bin",
                       env["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin"].joined(separator: ":")
        for key in ["SUPERA_HOME", "SUPERA_WORKDIR", "SUPERA_ROUTE_PROVIDER"] {
            if env[key] == nil, let value = UserDefaults.standard.string(forKey: key) { env[key] = value }
        }
        process.environment = env
        process.standardInput = commands
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        let reader = output.fileHandleForReading
        process.terminationHandler = { [weak self] _ in
            DispatchQueue.main.async { self?.offline() }
        }
        do { try process.run() } catch { return offline() }
        listen(reader)
    }

    private func listen(_ reader: FileHandle) {
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            var buffer = Data()
            while true {
                let data = reader.availableData
                if data.isEmpty {
                    DispatchQueue.main.async {
                        if self?.sharedWorkspace == true { NSApp.terminate(nil) }
                    }
                    break
                }
                buffer.append(data)
                while let end = buffer.firstIndex(of: 10) {
                    let line = buffer.prefix(upTo: end)
                    buffer.removeSubrange(...end)
                    if let event = try? JSONSerialization.jsonObject(with: line) as? [String: Any] {
                        DispatchQueue.main.async { self?.receive(event) }
                    }
                }
                if buffer.count > 16384 { buffer.removeAll() }
            }
        }
    }

    @MainActor private func receive(_ event: [String: Any]) {
        guard !failed, !quitting, let type = event["type"] as? String else { return }
        guard launched else { initialEvent = event; return }
        if type == "ready" {
            guard origin == nil, let value = event["url"] as? String, let url = URL(string: value),
                  url.scheme == "http", url.host == "127.0.0.1", url.port != nil else { return offline() }
            origin = url
            let saved = UserDefaults.standard.string(forKey: AppLanguage.preference)
            WorkspaceBridge.observeLanguage(on: web.configuration.userContentController, handler: self,
                                             preferred: saved.flatMap(AppLanguage.init(rawValue:)))
            phone.isEnabled = canPair
            loadWorkspace()
            maybeAutoStartVpn()
        } else if type == "focus" && sharedWorkspace {
            window.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
        } else if type == "fatal" {
            offline()
        } else {
            let isVpn = type == "paired" && ((event["vpn"] as? Bool) == true || (event["vpn"] as? Int) == 1)
            if type == "paired" || type == "off" || type == "error" || type == "qr" || type == "download" || type == "choices" {
                vpnSharingActive = isVpn
                updateSleepAssertion(active: vpnSharingActive)
            }
            if let pairing {
                pairing.receive(type, event)
                updatePhone(pairing.state)
            } else if ["paired", "qr", "download", "off"].contains(type) {
                updatePhone(type)
            }
        }
    }

    private func showNotice(_ state: WorkspaceNotice?) {
        noticeView?.removeFromSuperview()
        noticeView = nil
        notice = state
        guard let state, let surface = window.contentView else { return }
        let view = state.view(language, target: self, reconnect: #selector(reconnect))
        view.translatesAutoresizingMaskIntoConstraints = false
        surface.addSubview(view)
        NSLayoutConstraint.activate([
            view.centerXAnchor.constraint(equalTo: surface.centerXAnchor),
            view.centerYAnchor.constraint(equalTo: surface.centerYAnchor),
        ])
        noticeView = view
    }

    private func waitForWorkspace() {
        web.isHidden = true
        waiting?.cancel()
        if notice != nil { showNotice(.opening) }
        waiting = Task { @MainActor [weak self] in
            do {
                try await Task.sleep(nanoseconds: 350_000_000)
                if !Task.isCancelled && self?.notice == nil { self?.showNotice(.opening) }
                try await Task.sleep(nanoseconds: 12_000_000_000)
                if !Task.isCancelled { self?.showNotice(.slow) }
            } catch { /* The workspace finished loading or the service stopped. */ }
        }
    }

    private func finishOpening(_ state: WorkspaceNotice?) {
        headerLayout = nil
        appliedHeader = nil
        waiting?.cancel()
        waiting = nil
        opening = nil
        showNotice(state)
        window.showWorkspace(web, visible: state == nil)
        guard state == nil else { return }
        // WebKit can finish before AppKit restores the saved window geometry.
        headerLayout = window.observe(\.contentLayoutRect, options: [.initial, .new]) { [weak self] _, _ in
            self?.alignHeader()
        }
    }

    @objc private func reconnect() {
        guard notice == .loadFailed else { return }
        waitForWorkspace()
        loadWorkspace()
    }

    private func loadWorkspace() {
        // Reuse only the endpoint received over the original private pipe.
        // A dead service must never be retried against a recycled port.
        guard !quitting, !failed, let origin else { return }
        guard sharedWorkspace || process.isRunning else { return offline() }
        reader?.close()
        opening = web.load(URLRequest(url: origin, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15))
        if opening == nil { finishOpening(.loadFailed) }
    }

    private func offline() {
        guard !failed, !quitting else { return }
        guard launched else { initialEvent = ["type": "fatal"]; return }
        failed = true
        reader?.close()
        preview?.window.close()
        let disconnected = origin != nil
        origin = nil
        phone.isEnabled = false
        vpnSharingActive = false
        updateSleepAssertion(active: false)
        pairing?.panel.close()
        pairing = nil
        web.stopLoading()
        finishOpening(disconnected ? .disconnected : .startFailed)
    }

    private func updatePhone(_ state: String, force: Bool = false) {
        let next = ["paired", "qr", "download"].contains(state) ? state : "off"
        guard force || next != phoneState else { return }
        phoneState = next
        let label = language.phoneLabel(next)
        phone.title = label + "…"
        web.evaluateJavaScript("""
           (() => {
             const link = document.getElementById('mac-phone')
             if (!link) return
             link.dataset.state = '\(next)'
             link.title = '\(label)  ⇧⌘M'
             link.setAttribute('aria-label', '\(label)')
           })()
        """)
    }

    @objc private func openBrowser() {
        if let origin { NSWorkspace.shared.open(origin) }
    }

    private var canPair: Bool {
        !sharedWorkspace && !failed && !quitting && origin != nil && process.isRunning
    }

    // AppKit validates menu targets again whenever a menu opens, overriding a
    // one-off isEnabled assignment made when the local service disconnected.
    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        switch item.action {
        case #selector(showPhone): return canPair
        case #selector(openBrowser): return origin != nil
        case #selector(clickControl(_:)), #selector(zoom(_:)): return origin != nil && !web.isHidden
        default: return true
        }
    }

    @objc func showPhone() {
        guard canPair else { return }
        if pairing == nil {
            let panel = Pairing(language: language) { [weak self] in self?.send($0) }
            panel.onManualVpnToggle = { enabled in
                UserDefaults.standard.set(!enabled, forKey: Self.vpnAutoStartDisabledKey)
            }
            pairing = panel
        }
        window.makeKeyAndOrderFront(nil)
        pairing?.show(window)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if origin == nil && action.request.url?.absoluteString == "about:blank" {
            return decisionHandler(.allow)
        }
        guard let url = action.request.url, let local = origin else { return decisionHandler(.cancel) }
        if action.targetFrame?.isMainFrame == true && url.scheme == local.scheme &&
           url.host == local.host && url.port == local.port && (url.path.isEmpty || url.path == "/") {
            return decisionHandler(.allow)
        }
        if action.navigationType == .linkActivated && url.absoluteString == "supera://phone" &&
           action.sourceFrame.isMainFrame && action.sourceFrame.securityOrigin.host == local.host &&
           action.sourceFrame.securityOrigin.port == local.port {
            showPhone()
        }
        if action.navigationType == .linkActivated && ["https", "http"].contains(url.scheme) {
            NSWorkspace.shared.open(url)
        }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard !quitting, let origin, webView.url?.scheme == origin.scheme, webView.url?.host == origin.host,
              webView.url?.port == origin.port else { return }
        if webView.isHidden {
            guard let opening, navigation === opening else { return }
        }
        finishOpening(nil)
        Task { await taskNotifications.refresh() }
        if sharedWorkspace {
            webView.evaluateJavaScript("document.getElementById('mac-phone')?.remove()")
        } else { updatePhone(phoneState, force: true) }
        window.makeFirstResponder(webView)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        self.webView(webView, didFail: navigation, withError: error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        // Ignore the warm-up document and callbacks from superseded requests.
        guard !quitting, !failed, let opening, navigation === opening else { return }
        finishOpening(.loadFailed)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        agentDictation.cancel()
        guard origin != nil, !failed, !quitting, notice != .loadFailed else { return }
        waitForWorkspace()
        loadWorkspace()
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard webView === web, frame.isMainFrame, let origin, frame.securityOrigin.protocol == origin.scheme,
              frame.securityOrigin.host == origin.host, frame.securityOrigin.port == origin.port else {
            return completionHandler(nil)
        }
        guard window.isVisible else { return completionHandler(nil) }
        let picker = imagePicker(multiple: parameters.allowsMultipleSelection)
        picker.beginSheetModal(for: window) { completionHandler($0 == .OK ? picker.urls : nil) }
    }

    func imagePicker(multiple: Bool) -> NSOpenPanel {
        let picker = NSOpenPanel()
        picker.title = language("选择图片", "Choose Images")
        picker.prompt = language("打开", "Open")
        picker.allowedContentTypes = [.png, .jpeg, .webP]
        picker.allowsMultipleSelection = multiple
        return picker
    }

    @objc func clickControl(_ item: NSMenuItem) {
        guard let id = item.representedObject as? String, origin != nil, !web.isHidden else { return }
        window.makeKeyAndOrderFront(nil)
        web.evaluateJavaScript("""
          if (!document.querySelector('dialog[open]')) {
            const buttons = '\(id)'.split(' ').map(id => document.getElementById(id))
            buttons.find(el => el?.getClientRects().length && !el.disabled)?.click()
          }
        """)
    }

    @objc func zoom(_ item: NSMenuItem) {
        web.pageZoom = item.tag == 0 ? 1 : min(1.6, max(0.8, web.pageZoom + CGFloat(item.tag) / 10))
        alignHeader()
    }

    @MainActor private func setupMenu() {
        let bar = NSMenu()
        phone.menu?.removeItem(phone)
        NSApp.mainMenu = bar
        func menu(_ name: String) -> NSMenu {
            let submenu = NSMenu(title: name)
            let item = bar.addItem(withTitle: name, action: nil, keyEquivalent: "")
            item.submenu = submenu
            return submenu
        }
        func control(_ menu: NSMenu, _ title: String, _ key: String, _ ids: String) {
            let item = menu.addItem(withTitle: title, action: #selector(clickControl(_:)), keyEquivalent: key)
            item.target = self
            item.representedObject = ids
        }
        let app = menu("SuperA")
        app.addItem(withTitle: language("关于 SuperA", "About SuperA"), action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        if !sharedWorkspace {
            app.addItem(withTitle: language("检查更新…", "Check for Updates…"), action: #selector(SuperAUpdater.checkForUpdates(_:)), keyEquivalent: "").target = updater
            let automatic = app.addItem(withTitle: language("自动检查更新", "Check for Updates Automatically"), action: #selector(SuperAUpdater.toggleAutomaticChecks(_:)), keyEquivalent: "")
            automatic.target = updater
            automatic.state = updater.automaticChecks ? .on : .off
        }
        app.addItem(.separator())
        control(app, language("设置…", "Settings…"), ",", "open-settings")
        app.addItem(.separator())
        app.addItem(withTitle: language("隐藏 SuperA", "Hide SuperA"), action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        app.addItem(withTitle: language("退出 SuperA", "Quit SuperA"), action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let file = menu(language("工作区", "Workspace"))
        control(file, language("新建会话", "New Session"), "n", "new-session")
        phone.title = language.phoneLabel(phoneState) + "…"
        phone.action = #selector(showPhone)
        phone.keyEquivalent = "m"
        phone.keyEquivalentModifierMask = [.command, .shift]
        phone.target = self
        phone.isEnabled = canPair
        if !sharedWorkspace { file.addItem(phone) }
        file.addItem(withTitle: language("在浏览器打开当前工作区", "Open Workspace in Browser"), action: #selector(openBrowser), keyEquivalent: "").target = self
        file.addItem(.separator())
        file.addItem(withTitle: language("关闭窗口", "Close Window"), action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        let edit = menu(language("编辑", "Edit"))
        for (name, op, key) in [(language("撤销", "Undo"),"undo:","z"),(language("重做", "Redo"),"redo:","Z"),(language("剪切", "Cut"),"cut:","x"),
                               (language("复制", "Copy"),"copy:","c"),(language("粘贴", "Paste"),"paste:","v"),(language("全选", "Select All"),"selectAll:","a")] {
            edit.addItem(withTitle: name, action: Selector(op), keyEquivalent: key)
        }
        let view = menu(language("显示", "View"))
        control(view, language("对话", "Chat"), "1", "hub-detail-tab chat-tab")
        control(view, language("终端", "Terminal"), "2", "hub-terminal-tab terminal-tab")
        control(view, language("在终端中查找", "Find in Terminal"), "f", "terminal-find")
        view.addItem(.separator())
        for (title, key, tag) in [(language("放大", "Zoom In"),"=",1),(language("缩小", "Zoom Out"),"-",-1),(language("实际大小", "Actual Size"),"0",0)] {
            let item = view.addItem(withTitle: title, action: #selector(zoom(_:)), keyEquivalent: key)
            item.tag = tag
            item.target = self
        }
        let windows = menu(language("窗口", "Window"))
        windows.addItem(withTitle: language("最小化", "Minimize"), action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windows.addItem(withTitle: language("缩放", "Zoom"), action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        NSApp.windowsMenu = windows
    }
}

// No window or WebKit view is constructed until the local process has started.
let delegate = SuperA()
UpdateInstaller.runHelperIfNeeded()
delegate.launchServer()
let app = NSApplication.shared
app.setActivationPolicy(.regular)
app.delegate = delegate
app.run()
