import AppKit
import WebKit
import UniformTypeIdentifiers

// AppKit owns the actual drag. WebKit only identifies non-interactive parts
// of the top row so a click on a tab, disclosure button or text field is safe.
final class WorkspaceWindow: NSWindow {
    private var down: NSEvent?

    override func sendEvent(_ event: NSEvent) {
        if event.type == .leftMouseDown {
            down = event.locationInWindow.y >= frame.height - 90 ? event : nil
        } else if event.type == .leftMouseUp {
            down = nil
        }
        super.sendEvent(event)
    }

    func dragTitle() {
        guard let event = down, ProcessInfo.processInfo.systemUptime - event.timestamp < 0.5 else { return }
        down = nil
        if event.clickCount == 2 {
            switch UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick") {
            case "Minimize": miniaturize(nil)
            case "None": break
            default: performZoom(nil)
            }
        } else {
            performDrag(with: event)
        }
    }
}

final class SuperA: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    lazy var web = WKWebView(frame: .zero)
    lazy var window = WorkspaceWindow(contentRect: NSRect(x: 0, y: 0, width: 1180, height: 780),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                          backing: .buffered, defer: false)
    private lazy var phone = NSMenuItem()
    @MainActor private lazy var updater = SuperAUpdater()
    private var phoneState = "off"
    lazy var pairing = Pairing { [weak self] in self?.send($0) }
    private let sharedWorkspace = Array(CommandLine.arguments.dropFirst()) == ["--shared-workspace"]
    private let process = Process()
    private let commands = Pipe()
    private let output = Pipe()
    private var origin: URL?
    private var quitting = false
    private var failed = false
    private var launched = false
    private var initialEvent: [String: Any]?

    func applicationDidFinishLaunching(_ notification: Notification) {
        setupMenu()
        updater.start()
        NSWorkspace.shared.notificationCenter.addObserver(
            self, selector: #selector(stopSharingBeforeSleep), name: NSWorkspace.willSleepNotification, object: nil)
        // Launch the WebContent process while the local service is starting.
        web.loadHTMLString("<body style='background:#18181b'></body>", baseURL: nil)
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
        window.contentView = web
        window.backgroundColor = NSColor(calibratedWhite: 0.095, alpha: 1)
        web.underPageBackgroundColor = window.backgroundColor
        web.navigationDelegate = self
        web.uiDelegate = self
        web.isHidden = true
        if let file = Bundle.main.url(forResource: "window", withExtension: "js"),
           let source = try? String(contentsOf: file, encoding: .utf8) {
            let controller = web.configuration.userContentController
            controller.add(self, contentWorld: .defaultClient, name: "dragWindow")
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
    @objc private func stopSharingBeforeSleep(_ notification: Notification) {
        pairing.stop()
        updatePhone("off")
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "dragWindow", message.webView === web, message.frameInfo.isMainFrame,
              let local = origin, message.frameInfo.securityOrigin.host == local.host,
              message.frameInfo.securityOrigin.port == local.port else { return }
        window.dragTitle()
    }

    func windowDidEnterFullScreen(_ notification: Notification) { alignHeader() }
    func windowDidExitFullScreen(_ notification: Notification) { alignHeader() }

    private func alignHeader() {
        let full = window.styleMask.contains(.fullScreen)
        let edge = window.standardWindowButton(.zoomButton).map { $0.convert($0.bounds, to: nil).maxX } ?? 72
        let inset = full ? 16.0 : max(82, edge + 15) / web.pageZoom
        let height = full ? 40.0 : max(36, (window.frame.height - window.contentLayoutRect.maxY) / web.pageZoom)
        web.evaluateJavaScript("""
            document.documentElement.style.setProperty('--mac-inset', '\(inset)px')
            document.documentElement.style.setProperty('--mac-head', '\(height)px')
        """)
    }

    func windowWillClose(_ notification: Notification) {
        pairing.panel.close()
        pairing.stop()
    }

    func applicationWillTerminate(_ notification: Notification) {
        quitting = true
        web.configuration.userContentController.removeScriptMessageHandler(forName: "dragWindow", contentWorld: .defaultClient)
        NSWorkspace.shared.notificationCenter.removeObserver(self)
        if process.isRunning {
            pairing.stop()
            send(["action": "quit"])
            try? commands.fileHandleForWriting.close()
        }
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

    private func receive(_ event: [String: Any]) {
        guard !failed, !quitting, let type = event["type"] as? String else { return }
        guard launched else { initialEvent = event; return }
        if type == "ready" {
            guard origin == nil, let value = event["url"] as? String, let url = URL(string: value),
                  url.scheme == "http", url.host == "127.0.0.1", url.port != nil else { return offline() }
            origin = url
            phone.isEnabled = !sharedWorkspace
            web.load(URLRequest(url: url))
        } else if type == "focus" && sharedWorkspace {
            window.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
        } else if type == "fatal" {
            offline()
        } else {
            pairing.receive(type, event)
            updatePhone(pairing.state)
        }
    }

    private func offline() {
        guard !failed, !quitting else { return }
        guard launched else { initialEvent = ["type": "fatal"]; return }
        failed = true
        origin = nil
        phone.isEnabled = false
        pairing.panel.close()
        web.stopLoading()
        web.isHidden = true
        let alert = NSAlert()
        alert.messageText = "本地服务已断开"
        alert.informativeText = "请重新打开 SuperA。原生终端会保留在本机。"
        alert.addButton(withTitle: "退出")
        alert.beginSheetModal(for: window) { _ in NSApp.terminate(nil) }
    }

    private func updatePhone(_ state: String, force: Bool = false) {
        let next = ["paired", "qr", "download"].contains(state) ? state : "off"
        guard force || next != phoneState else { return }
        phoneState = next
        let label = ["paired": "手机已连接", "qr": "等待扫码", "download": "安卓下载链接已开启"][next] ?? "连接手机"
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

    @objc func showPhone() {
        guard phone.isEnabled else { return }
        window.makeKeyAndOrderFront(nil)
        pairing.show(window)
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
        guard let origin, webView.url?.host == origin.host, webView.url?.port == origin.port else { return }
        webView.isHidden = false
        alignHeader()
        if sharedWorkspace {
            webView.evaluateJavaScript("document.getElementById('mac-phone')?.remove()")
        } else { updatePhone(phoneState, force: true) }
        window.makeFirstResponder(webView)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if origin != nil { webView.reload() }
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let picker = NSOpenPanel()
        picker.allowedContentTypes = [.png, .jpeg, .webP]
        picker.allowsMultipleSelection = parameters.allowsMultipleSelection
        picker.beginSheetModal(for: window) { completionHandler($0 == .OK ? picker.urls : nil) }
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
        app.addItem(withTitle: "关于 SuperA", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        app.addItem(withTitle: "检查更新…", action: #selector(SuperAUpdater.checkForUpdates(_:)), keyEquivalent: "").target = updater
        let automatic = app.addItem(withTitle: "自动检查更新", action: #selector(SuperAUpdater.toggleAutomaticChecks(_:)), keyEquivalent: "")
        automatic.target = updater
        automatic.state = updater.automaticChecks ? .on : .off
        app.addItem(.separator())
        control(app, "设置…", ",", "open-settings")
        app.addItem(.separator())
        app.addItem(withTitle: "隐藏 SuperA", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        app.addItem(withTitle: "退出 SuperA", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let file = menu("工作区")
        control(file, "新建会话", "n", "new-session")
        phone.title = "连接手机…"
        phone.action = #selector(showPhone)
        phone.keyEquivalent = "m"
        phone.keyEquivalentModifierMask = [.command, .shift]
        phone.target = self
        phone.isEnabled = false
        if !sharedWorkspace { file.addItem(phone) }
        file.addItem(withTitle: "在浏览器打开当前工作区", action: #selector(openBrowser), keyEquivalent: "").target = self
        file.addItem(.separator())
        file.addItem(withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        let edit = menu("编辑")
        for (name, op, key) in [("撤销","undo:","z"),("重做","redo:","Z"),("剪切","cut:","x"),
                               ("复制","copy:","c"),("粘贴","paste:","v"),("全选","selectAll:","a")] {
            edit.addItem(withTitle: name, action: Selector(op), keyEquivalent: key)
        }
        let view = menu("显示")
        control(view, "对话", "1", "hub-detail-tab chat-tab")
        control(view, "终端", "2", "hub-terminal-tab terminal-tab")
        control(view, "在终端中查找", "f", "terminal-find")
        view.addItem(.separator())
        for (title, key, tag) in [("放大","=",1),("缩小","-",-1),("实际大小","0",0)] {
            let item = view.addItem(withTitle: title, action: #selector(zoom(_:)), keyEquivalent: key)
            item.tag = tag
            item.target = self
        }
        let windows = menu("窗口")
        windows.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windows.addItem(withTitle: "缩放", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        NSApp.windowsMenu = windows
    }
}

// No window or WebKit view is constructed until the local process has started.
let delegate = SuperA()
delegate.launchServer()
let app = NSApplication.shared
app.setActivationPolicy(.regular)
app.delegate = delegate
app.run()
