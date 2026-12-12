import AppKit
import WebKit
import UniformTypeIdentifiers

final class SuperA: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate {
    lazy var web = WKWebView(frame: .zero)
    lazy var window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1180, height: 780),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
    lazy var phone = NSButton()
    lazy var pairing = Pairing { [weak self] in self?.send($0) }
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
        NSWorkspace.shared.notificationCenter.addObserver(
            self, selector: #selector(stopSharingBeforeSleep), name: NSWorkspace.willSleepNotification, object: nil)
        // Launch the WebContent process while the local service is starting.
        web.loadHTMLString("<body style='background:#18181b'></body>", baseURL: nil)
        window.title = "SuperA"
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
        phone.frame = NSRect(x: 0, y: 0, width: 46, height: 24)
        phone.isBordered = false
        phone.imagePosition = .imageOnly
        phone.target = self
        phone.action = #selector(showPhone)
        phone.isEnabled = false
        updatePhone("off")
        let accessory = NSTitlebarAccessoryViewController()
        accessory.layoutAttribute = .right
        accessory.view = phone
        window.addTitlebarAccessoryViewController(accessory)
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
        send(["action": "stop"])
    }

    func windowWillClose(_ notification: Notification) {
        pairing.panel.close()
        send(["action": "stop"])
    }

    func applicationWillTerminate(_ notification: Notification) {
        quitting = true
        NSWorkspace.shared.notificationCenter.removeObserver(self)
        if process.isRunning {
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
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            var buffer = Data()
            while true {
                let data = reader.availableData
                if data.isEmpty { break }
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
            phone.isEnabled = true
            web.load(URLRequest(url: url))
        } else if type == "fatal" {
            offline()
        } else {
            updatePhone(type)
            pairing.receive(type, event)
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

    private func updatePhone(_ state: String) {
        let sharing = state == "paired" || state == "qr"
        let label = state == "paired" ? "手机已连接" : sharing ? "等待扫码" : "连接手机"
        phone.image = NSImage(systemSymbolName: sharing ? "iphone.radiowaves.left.and.right" : "iphone",
                              accessibilityDescription: label)
        phone.contentTintColor = sharing ? .systemOrange : .secondaryLabelColor
        phone.toolTip = label + "  ⇧⌘M"
        phone.setAccessibilityLabel(label)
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
        if action.navigationType == .linkActivated && ["https", "http"].contains(url.scheme) {
            NSWorkspace.shared.open(url)
        }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let origin, webView.url?.host == origin.host, webView.url?.port == origin.port else { return }
        webView.isHidden = false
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
    }

    private func setupMenu() {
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
        control(app, "设置…", ",", "open-settings")
        app.addItem(.separator())
        app.addItem(withTitle: "隐藏 SuperA", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        app.addItem(withTitle: "退出 SuperA", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let file = menu("会话")
        control(file, "新建会话", "n", "new-session")
        let device = file.addItem(withTitle: "连接手机…", action: #selector(showPhone), keyEquivalent: "m")
        device.keyEquivalentModifierMask = [.command, .shift]
        device.target = self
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
