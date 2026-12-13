#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
cleanup() {
  for file in "$tmp/test.swift" "$tmp/test"; do
    if [[ -f "$file" ]]; then unlink "$file"; fi
  done
  rmdir "$tmp"
}
trap cleanup EXIT

# Extend only an unmodified temporary copy so the test can supply an inert
# shortcut and an off-screen menu. The production bridge and window.js run as-is.
cat WorkspaceTools.swift QuickDraft.swift > "$tmp/test.swift"
cat >> "$tmp/test.swift" <<'SWIFT'

@MainActor private final class Probe: NSObject, WKScriptMessageHandler {
    let origin = URL(string: "http://127.0.0.1:44997/")!
    let window = NSWindow(contentRect: NSRect(x: -9000, y: -9000, width: 640, height: 480),
                          styleMask: .borderless, backing: .buffered, defer: false)
    let web: WKWebView
    let defaults: UserDefaults
    var ready = true
    var messages: [String] = []
    var binds = 0, releases = 0, menus = 0, focuses = 0
    lazy var tools = WorkspaceTools(web: web, language: .chinese, defaults: defaults,
                                    ready: { [weak self] in self?.ready == true },
                                    focus: { [weak self] in self?.focuses += 1 })

    init(defaults: UserDefaults) {
        self.defaults = defaults
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        web = WKWebView(frame: .zero, configuration: config)
        super.init()
        window.isReleasedWhenClosed = false
        window.isExcludedFromWindowsMenu = true
        window.alphaValue = 0
        window.contentView = web
        window.makeFirstResponder(web)
        precondition(!window.isVisible)
    }

    func load() {
        let controller = web.configuration.userContentController
        for name in ["desktopTools", "runPreview"] { controller.add(self, contentWorld: .defaultClient, name: name) }
        let script = try! String(contentsOfFile: "window.js", encoding: .utf8)
        controller.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentEnd,
                                               forMainFrameOnly: true, in: .defaultClient))
        let page = """
        <html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"></head>
        <body><div class="rail-footer"><button id="open-settings"></button></div>
        <label><input type="checkbox" role="switch" id="extension-quick-draft"><span>Quick</span></label>
        <input type="checkbox" role="switch" id="extension-task-status">
        <input type="checkbox" role="switch" id="extension-selection-service" style="position:absolute;left:330px;top:90px">
        <label for="extension-task-status" style="position:absolute; left:50px; top:30px; padding:20px; width:120px">Show status</label>
        </body></html>
        """
        web.loadHTMLString(page, baseURL: origin)
        wait { !self.web.isLoading && self.messages.first == "ready" }
    }

    nonisolated func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        DispatchQueue.main.async { self.handle(message) }
    }

    private func handle(_ message: WKScriptMessage) {
        precondition(WorkspaceBridge.allows(message, web: web, origin: origin))
        precondition(!WorkspaceBridge.allows(message, web: web, origin: URL(string: "http://127.0.0.1:44998/")!))
        if message.name != "desktopTools" { return }
        guard let command = message.body as? String else { fatalError("Unexpected native payload") }
        messages.append(command)
        tools.fixtureMessage(command, self)
    }

    func wait(file: StaticString = #file, line: UInt = #line, _ condition: () -> Bool) {
        let deadline = Date().addingTimeInterval(8)
        while !condition() {
            precondition(Date() < deadline, "WebKit timeout after \(messages)", file: file, line: line)
            RunLoop.current.run(until: Date().addingTimeInterval(0.01))
        }
    }

    @discardableResult func js(_ script: String) -> Any? {
        js(script, in: .page)
    }

    @discardableResult func js(_ script: String, in world: WKContentWorld) -> Any? {
        var value: Any?
        var done = false
        web.evaluateJavaScript(script, in: nil, in: world) { result in
            switch result {
            case .success(let answer): value = answer
            case .failure(let error): fatalError("Fixture script failed: \(script) → \(error)")
            }
            done = true
        }
        wait { done }
        return value
    }

    // Drive native callbacks in the isolated WebKit world without generating
    // a real click, global shortcut or event in the user's desktop session.
    func send(_ command: String) {
        let before = messages.count
        js("window.webkit.messageHandlers.desktopTools.postMessage('\(command)'); true", in: .defaultClient)
        wait { self.messages.count > before }
        precondition(messages[before] == command)
    }

    // Send AppKit events directly to the off-screen web view only. Nothing
    // is posted to the operating system or another window's event queue.
    func click(_ selector: String, expect command: String) {
        let center = js("""
            (() => {
              const target = document.querySelector('\(selector)')
              const rect = target.getBoundingClientRect()
              const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2
              if (document.elementFromPoint(x, y) !== target) throw Error('Wrong click target')
              return [x, y]
            })()
            """) as! [Double]
        let point = web.convert(NSPoint(x: center[0], y: web.isFlipped ? center[1] : web.bounds.height - center[1]), to: nil)
        let before = messages.count
        for kind in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
            let event = NSEvent.mouseEvent(with: kind, location: point, modifierFlags: [],
                timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                context: nil, eventNumber: 1, clickCount: 1, pressure: 1)!
            if kind == .leftMouseDown { web.mouseDown(with: event) } else { web.mouseUp(with: event) }
        }
        wait { self.messages.count > before }
        precondition(messages[before...] == [command])
    }

    func pressSpace() {
        // Acknowledge the earlier toggle as the page does, then select it.
        js("""
            const box = document.getElementById('extension-task-status')
            if (!box.disabled || !box.checked) throw Error('Missing status acknowledgement')
            box.disabled = false
            box.focus()
            true
        """)
        for kind in [NSEvent.EventType.keyDown, .keyUp] {
            let event = NSEvent.keyEvent(with: kind, location: .zero, modifierFlags: [],
                timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                context: nil, characters: " ", charactersIgnoringModifiers: " ", isARepeat: false, keyCode: 49)!
            if kind == .keyDown { web.keyDown(with: event) } else { web.keyUp(with: event) }
        }
        wait { self.messages.last == "status:off" }
        precondition(!window.isVisible)
    }

    func flags(_ expected: String) {
        precondition(js("document.documentElement.dataset.macTools") as? String == expected)
    }

    func transfer(_ text: String, expect: Bool, selection: Bool = false) {
        let initial = focuses
        var result: Bool?
        tools.transfer(text, { accepted in
            precondition(result == nil, "Duplicate delivery receipt")
            result = accepted
        }, selection: selection)
        wait { result != nil }
        precondition(result == expect && focuses == initial + (expect ? 1 : 0))
    }

    func detach() {
        tools.shutdown()
        window.close()
        for name in ["desktopTools", "runPreview"] {
            web.configuration.userContentController.removeScriptMessageHandler(forName: name, contentWorld: .defaultClient)
        }
    }
}

private extension QuickDraft {
    func installFakeShortcut(_ probe: Probe) {
        bind = { [weak probe] _ in
            probe?.binds += 1
            return { [weak probe] in probe?.releases += 1 }
        }
        respond = { _ in fatalError("A fixture must never open an alert") }
    }
}

private extension WorkspaceTools {
    func fixtureMessage(_ command: String, _ probe: Probe) {
        if command == "quick:on" && quick == nil {
            let draft = QuickDraft(language: language) { _, _ in fatalError("Unexpected shortcut") }
            draft.installFakeShortcut(probe)
            quick = draft
        }
        if command == "ready" { precondition(quick != nil || !defaults.bool(forKey: Self.quickKey)) }
        if showCounts && Self.parse(command) != nil && status == nil {
            status = TaskStatus(language: language, makeItem: { _ in probe.menus += 1; return nil },
                                openWorkspace: { fatalError() }, showAttention: { fatalError() })
        }
        receive(command)
    }

    func checkBridge(_ p: Probe) {
        p.flags("000")
        precondition(p.js("document.documentElement.dataset.superaMac === 'true' && !!document.getElementById('mac-phone')") as? Bool == true)
        precondition(p.js("!!window.webkit?.messageHandlers?.desktopTools") as? Bool == false)
        let before = p.messages.count
        p.js("""
            for (const target of document.querySelectorAll('input, label, label span')) {
                target.dispatchEvent(new Event('change', { bubbles: true }))
                target.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
                target.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }))
                target.click()
                if (target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))) {
                    throw Error('Synthetic click was not cancelled')
                }
            }
            document.documentElement.dataset.taskCounts = 'private text'
            """)
        p.send("ready")
        precondition(p.messages[before...] == ["ready"], "Scripted changes reached the native tool switches: \(p.messages)")
        precondition(p.binds == 0 && !defaults.bool(forKey: Self.statusKey))
        precondition(p.js("!document.querySelector('input:disabled, input:checked')") as? Bool == true)
        p.flags("000")
        p.js("document.documentElement.dataset.taskCounts = '1,2,3,1'")
        p.wait { p.messages.last == "1,2,3,1" }
        precondition(status == nil && p.menus == 0)

        p.click("#extension-quick-draft", expect: "quick:on")
        p.flags("100")
        precondition(p.binds == 1 && defaults.bool(forKey: Self.quickKey))
        p.click("label[for]", expect: "status:on")
        p.flags("110")
        precondition(defaults.bool(forKey: Self.statusKey))
        p.js("document.documentElement.dataset.taskCounts = '0,3,4,0'")
        p.wait { p.menus == 1 }
        let previous = status
        language = .english
        precondition(status?.language == .english && quick?.language == .english)
        p.js("document.documentElement.dataset.taskCounts = '1,0,0,1'")
        p.wait { p.messages.last == "1,0,0,1" }
        precondition(p.menus == 1 && previous === status)
        p.js("window.dispatchEvent(new PageTransitionEvent('pagehide'))")
        p.wait { self.status == nil }
        p.js("window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))")
        p.wait { p.menus == 2 }
        precondition(status !== previous)
        p.js("delete document.documentElement.dataset.taskCounts")
        p.wait { self.status == nil }
        p.send("quick:off")
        p.flags("010")
        precondition(p.releases == 1 && !defaults.bool(forKey: Self.quickKey))
        p.pressSpace()
        p.flags("000")
        precondition(!defaults.bool(forKey: Self.statusKey))
        precondition(p.focuses == 0)
    }
}

@main struct Test {
    @MainActor static func main() {
        NSApplication.shared.setActivationPolicy(.prohibited)
        let suite = "SuperA.workspace-tools-test." + UUID().uuidString
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        let p = Probe(defaults: defaults)
        defer { p.detach() }
        precondition(WorkspaceTools.parse("0,1,999999,1") == [0, 1, 999999, 1])
        precondition(WorkspaceTools.parse("0,0,0,0") == [0, 0, 0, 0])
        for bad in ["", "1,2,3", "1,,3,1", "1,2,3,0,1", "1,2,3,01", "1,2,3,2", "-1,2,3,0",
                    "1000000,0,0,0", "０,0,0,1", "1,2,3,1\n", "1.0,0,0,1", "ready", "quick:on"] {
            precondition(WorkspaceTools.parse(bad) == nil)
        }
        p.load()
        p.tools.checkBridge(p)

        p.transfer("missing", expect: false)
        p.js("window.deliveries = []; window.superaInsertQuickDraft = text => { deliveries.push(text); return true }; true")
        p.ready = false
        p.transfer("offline", expect: false)
        p.ready = true
        p.transfer("", expect: false)
        p.transfer(String(repeating: "🙂", count: 30001), expect: false)
        p.js("window.clock = Date.now; Date.now = () => 1e15; true")
        p.transfer("expired", expect: false)
        p.js("Date.now = window.clock; true")
        precondition(p.js("deliveries.length") as? Int == 0)
        let text = "  '\"\\\n'); window.changed = true; //\r\n中文🙂\u{2028}\u{2029}</script>  "
        p.transfer(text, expect: true)
        let actual = p.js("deliveries[0]") as! String
        precondition(actual.utf16.elementsEqual(text.utf16))
        precondition(p.js("typeof window.changed === 'undefined'") as? Bool == true)
        p.transfer(String(repeating: "🙂", count: 30000), expect: true)
        precondition(p.js("deliveries[1].length") as? Int == 60000)
        for body in ["return false", "return 1", "throw Error('unavailable')"] {
            p.js("window.superaInsertQuickDraft = text => { \(body) }; true")
            p.transfer("kept", expect: false)
        }
        precondition(p.focuses == 2)
        let edit = NSMenu()
        p.tools.attach(to: edit)
        precondition(edit.items.isEmpty)
        p.click("#extension-selection-service", expect: "selection:on")
        p.flags("001")
        precondition(edit.items.count == 1)
        p.js("window.superaInsertSelectionDraft = text => { window.received = text; return true }; true")
        p.transfer(text, expect: true, selection: true)
        precondition((p.js("window.received") as! String).utf16.elementsEqual(text.utf16))
        p.send("selection:off")
        p.flags("000")
        precondition(edit.items.isEmpty)
        p.send("quick:on")
        p.tools.shutdown()
        p.tools.shutdown()
        precondition(p.binds == 2 && p.releases == 2)
        print("Workspace tools passed · isolated WebKit bridge, lifecycle, counts, exact draft receipt")
    }
}
SWIFT
xcrun swiftc -parse-as-library -target "$(uname -m)-apple-macosx14.0" \
  "$tmp/test.swift" Language.swift TaskStatus.swift SelectionService.swift -o "$tmp/test"
ulimit -c 0
"$tmp/test"
