#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# Omit the executable entry point. The test owns an isolated NSApplication,
# uses synthetic network events and never launches a service or opens a port.
sed '/^let delegate = SuperA()$/,$d' main.swift > "$tmp/main.swift"
cat >> "$tmp/main.swift" <<'SWIFT'
private extension SuperA {
    @MainActor func checkHeader() throws {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.addUserScript(WKUserScript(
            source: try String(contentsOfFile: "window.js", encoding: .utf8),
            injectionTime: .atDocumentEnd, forMainFrameOnly: true, in: .defaultClient))
        web = WKWebView(frame: .zero, configuration: config)
        window.installWorkspace(web)
        let html = try String(contentsOfFile: "../public/index.html", encoding: .utf8)
        let navigation = html[html.range(of: #"<div class="hub-navigation">[\s\S]*?id="open-personal-model"[\s\S]*?</button>"#, options: .regularExpression)!]
        let footer = html[html.range(of: #"<footer class="rail-footer">[\s\S]*?</footer>"#, options: .regularExpression)!]
        let inbox = try String(contentsOfFile: "../public/inbox.css", encoding: .utf8)
        let personal = try String(contentsOfFile: "../public/personal-model.css", encoding: .utf8)
        web.loadHTMLString("""
            <!doctype html><style>\(inbox)\(personal)</style><body style="margin:0">
            <aside class="rail" style="display:flex;flex-direction:column"><header class="sidebar-brand">
              <div class="brand">SuperA</div><button class="drawer-close"></button>
            </header>\(navigation)\(footer)</aside>
            <div id="session-bar"><div class="title-row"></div></div>
            """, baseURL: nil)
        func wait(_ done: () -> Bool) {
            let deadline = Date(timeIntervalSinceNow: 8)
            while !done() && Date() < deadline { RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.01)) }
            precondition(done(), "Timed out waiting for the workspace header")
        }
        wait { !self.web.isLoading }
        finishOpening(nil)
        func check(_ expected: CGFloat) {
            var values: [CGFloat]?
            web.evaluateJavaScript("""
                (() => {
                    const bounds = selector => document.querySelector(selector).getBoundingClientRect()
                    const close = bounds('.drawer-close')
                    // Phone pairing stays in the footer when training moves below Smart chat.
                    document.querySelector('#open-personal-model').hidden = false
                    const phone = bounds('.rail-footer #mac-phone')
                    const hub = bounds('.hub-navigation')
                    const personal = bounds('.hub-navigation + #open-personal-model')
                    const settings = bounds('#mac-phone + #open-settings')
                    const footer = document.querySelector('.rail-footer')
                    const edge = footer.getBoundingClientRect().right - parseFloat(getComputedStyle(footer).paddingRight)
                    return [bounds('.title-row').height, bounds('.sidebar-brand').height, close.y + close.height / 2,
                            personal.top - hub.bottom, settings.left - phone.right, edge - settings.right]
                })()
                """) { result, error in
                    precondition(error == nil)
                    values = result as? [CGFloat]
                }
            wait { values != nil }
            // Page zoom rounds rectangles to fractional CSS pixels.
            let target = [expected, expected + 50, expected / 2, 4, 4, 0]
            precondition(values!.count == target.count && zip(values!, target).allSatisfy { abs($0 - $1) < 0.1 },
                         "Unexpected header \(values!)")
        }
        for top in [window.frame.height, 350, -150, 0, .nan] {
            applyHeader(top: top, edge: .infinity, fullScreen: false)
            check(40)
            precondition(appliedHeader?.width == 87)
        }
        web.pageZoom = 0.8
        applyHeader(top: 44, edge: 72, fullScreen: false)
        check(55)
        applyHeader(top: 0, edge: 0, fullScreen: true)
        check(40)
        precondition(appliedHeader?.width == 16)
        web.pageZoom = 1.6
        applyHeader(top: 40, edge: 72, fullScreen: false)
        check(36)
        web.pageZoom = 1
        window.setContentSize(NSSize(width: 950, height: 650))
        wait { self.appliedHeader?.width ?? 0 >= 82 }
        check(appliedHeader!.height)
        print("Header checks passed · frame restore, toolbar, zoom, full screen and resize")
    }

    @MainActor func checkWindows() {
        setupMenu()
        precondition(!imagePicker(multiple: false).allowsMultipleSelection)
        let images = imagePicker(multiple: true)
        precondition(images.allowsMultipleSelection && images.allowedContentTypes == [.png, .jpeg, .webP])
        let menu = phone.menu!
        menu.update()
        let edit = NSApp.mainMenu!.item(withTitle: language("编辑", "Edit"))!.submenu!
        for (action, key) in [("cut:", "x"), ("copy:", "c"), ("paste:", "v"), ("selectAll:", "a")] {
            let item = edit.items.first { $0.action == Selector(action) }
            precondition(item?.keyEquivalent == key && item?.target == nil, "Missing native editor command")
        }
        precondition(!phone.isEnabled)
        showPhone()
        let sleep = Notification(name: NSWorkspace.willSleepNotification)
        let close = Notification(name: NSWindow.willCloseNotification, object: window)
        stopSharingBeforeSleep(sleep)
        windowWillClose(close)
        precondition(pairing == nil, "An unused panel was created")

        var actions: [[String: String]] = []
        let link = Pairing(language: .english) { actions.append($0) }
        pairing = link
        let panel = link.panel
        panel.alphaValue = 0
        panel.ignoresMouseEvents = true
        panel.isExcludedFromWindowsMenu = true
        let views = panel.contentView!.subviews
        let network = views.compactMap { $0 as? NSPopUpButton }.first!
        let buttons = views.compactMap { $0 as? NSButton }.filter { $0 !== network && !$0.isHidden && $0.isBordered }
        let labels = views.compactMap { $0 as? NSTextField }
        let wifi = ["name": "en0", "address": "192.168.1.2"]
        let cable = ["name": "en1", "address": "10.0.0.2"]
        let apk: [String: Any] = ["versionName": "1.0", "sha256": String(repeating: "a", count: 64), "size": 42]
        let choices: [String: Any] = ["items": [wifi, cable], "android": apk]
        link.show(window)
        link.receive("choices", choices)
        network.selectItem(at: 1)
        link.show(window)
        precondition(actions == [["action":"list"]], "Focusing an open panel refreshed the connection")
        panel.close()
        link.show(window)
        precondition(network.isHidden && buttons.allSatisfy { !$0.isEnabled })
        link.receive("choices", choices)
        precondition(network.selectedItem?.representedObject as? String == cable["address"])
        let start = buttons.first { $0.title == "Show QR Code" }!
        start.performClick(nil)
        precondition(actions.last == ["action":"start", "address":"10.0.0.2"])
        stopSharingBeforeSleep(sleep)
        precondition(actions.last == ["action":"stop"] && link.state == "off")
        link.receive("paired", [:]) // Late acknowledgement of the previous request.
        precondition(link.state == "off")
        link.receive("off", [:])

        // On wake the selected interface disappeared. No automatic reconnect
        // or implicit fallback to a different network, even after an empty list.
        let stopped = actions.count
        link.receive("choices", ["items": [[String: String]]()])
        link.receive("choices", ["items": [wifi], "android": apk])
        precondition(network.selectedItem?.representedObject == nil && buttons.allSatisfy { !$0.isEnabled })
        link.language = .chinese
        precondition(network.title == "请选择网络地址")
        link.language = .english
        network.selectItem(at: 1)
        network.sendAction(network.action, to: network.target)
        precondition(start.isEnabled && actions.count == stopped)
        start.performClick(nil)
        precondition(actions.last == ["action":"start", "address":"192.168.1.2"])

        let paired = ["expiresAt": (Date().timeIntervalSince1970 + 600) * 1000]
        link.receive("paired", paired)
        let timer = labels.first { $0.stringValue.hasPrefix("Disconnects in ") }!
        panel.close()
        let count = actions.count
        let initial = timer.stringValue
        RunLoop.main.run(until: Date(timeIntervalSinceNow: 1.1))
        link.receive("paired", paired)
        precondition(actions.count == count && link.state == "paired" && timer.stringValue == initial)
        link.show(window)
        precondition(timer.stringValue != initial && actions.last == ["action":"list"])
        windowWillClose(Notification(name: NSWindow.willCloseNotification, object: panel))
        precondition(link.state == "paired")
        windowWillClose(close)
        precondition(!panel.isVisible && link.state == "off" && actions.last == ["action":"stop"])

        // VPN sharing keeps running across sleep and window close, and exposes copy/open controls.
        var manualVpnStates: [Bool] = []
        link.onManualVpnToggle = { manualVpnStates.append($0) }
        link.receive("off", [:])
        link.receive("paired", ["vpn": true, "url": "http://10.2.3.4:47632/", "expiresAt": (Date().timeIntervalSince1970 + 3600 * 168) * 1000])
        vpnSharingActive = true
        precondition(link.vpnActive)
        let copyBtn = views.compactMap { $0 as? NSButton }.first { $0.title == "Copy URL" }!
        let openBtn = views.compactMap { $0 as? NSButton }.first { $0.title == "Open Browser" }!
        precondition(!copyBtn.isHidden && copyBtn.isEnabled && !openBtn.isHidden && openBtn.isEnabled)
        let beforeSleep = actions.count
        stopSharingBeforeSleep(sleep)
        windowWillClose(close)
        precondition(link.state == "paired" && actions.count == beforeSleep)
        let stopBtn = views.compactMap { $0 as? NSButton }.first { $0.title == "Stop Sharing" }!
        stopBtn.performClick(nil)
        precondition(manualVpnStates == [false] && link.state == "off" && actions.last == ["action": "stop"])
        print("Window checks passed · offline menu, panel focus, reopen, sleep, hidden ticks and teardown")
    }
}
@main struct WindowTest {
    @MainActor static func checkTaskNotifications(_ window: NSWindow) async {
        let name = "SuperA.NotificationTest." + UUID().uuidString
        let preferences = UserDefaults(suiteName: name)!
        defer { preferences.removePersistentDomain(forName: name) }
        let notices = TaskNotifications(window: window, defaults: preferences)
        var permission = UNAuthorizationStatus.notDetermined
        var prompts = 0, settings = 0
        var delivered: [String] = []
        notices.authorization = { permission }
        notices.requestAccess = {
            prompts += 1
            permission = .denied
            return false
        }
        notices.openSettings = { settings += 1; return true }
        notices.deliver = { delivered.append($0.content.title) }
        await notices.refresh()
        precondition(prompts == 0 && notices.state == .off)
        await notices.toggle()
        precondition(prompts == 1 && notices.state == .blocked)
        await notices.toggle()
        notices.post("done", language: .english)
        precondition(prompts == 1 && settings == 1 && delivered.isEmpty)
        permission = .authorized
        await notices.refresh()
        precondition(notices.state == .on)
        precondition(!TaskNotifications.shouldNotify(active: true, visible: true, minimized: false))
        precondition(TaskNotifications.shouldNotify(active: false, visible: true, minimized: false))
        precondition(TaskNotifications.shouldNotify(active: true, visible: true, minimized: true))
        notices.post("done", language: .english)
        notices.post("waiting", language: .chinese)
        notices.post("invalid", language: .english)
        precondition(delivered == ["Task completed", "任务需要你确认"])
        await notices.toggle()
        await notices.refresh()
        notices.post("done", language: .english)
        precondition(notices.state == .off && delivered.count == 2)
        await notices.toggle()
        precondition(notices.state == .on && prompts == 1)
        permission = .denied
        await notices.refresh()
        precondition(notices.state == .blocked)
        print("Notification checks passed · opt-in, denial, settings, foreground, delivery and revocation")
    }

    @MainActor static func main() async throws {
        NSApplication.shared.setActivationPolicy(.prohibited)
        try SuperA().checkHeader()
        let owner = SuperA()
        owner.checkWindows()
        await checkTaskNotifications(owner.window)
    }
}
SWIFT
xcrun swiftc -parse-as-library -target "$(uname -m)-apple-macosx14.0" \
    "$tmp/main.swift" WorkspaceWindow.swift Language.swift Pairing.swift Updater.swift UpdateFeed.swift UpdateInstaller.swift RunPreview.swift SessionWindow.swift TaskNotifications.swift -o "$tmp/window-check"
ulimit -c 0
"$tmp/window-check"
