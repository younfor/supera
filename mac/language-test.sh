#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
target="$(uname -m)-apple-macosx14.0"
xcrun swiftc -target "$target" -typecheck main.swift WorkspaceWindow.swift Language.swift Pairing.swift Updater.swift UpdateFeed.swift UpdateInstaller.swift RunPreview.swift SessionWindow.swift TaskNotifications.swift

# Run the real WKUserScript on a synthetic document, without loading a server,
# touching a user profile, opening a window or starting a LAN connection.
cat > "$tmp/main.swift" <<'SWIFT'
import AppKit
import WebKit

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let local = URL(string: "http://127.0.0.1:44777/")!
let pairing = Pairing(language: .chinese) { _ in fatalError("A locale change sent a native command") }
let network = pairing.panel.contentView!.subviews.compactMap { $0 as? NSPopUpButton }.first!
pairing.receive("choices", ["items": [["name": "en0", "address": "192.168.1.2"],
                                    ["name": "en1", "address": "192.168.2.2"]]])
network.selectItem(at: 1)
precondition(pairing.panel.title == "连接手机")
precondition(AppLanguage(rawValue: "EN") == nil && AppLanguage(rawValue: "stop") == nil)

let config = WKWebViewConfiguration()
config.websiteDataStore = .nonPersistent()
let web = WKWebView(frame: .zero, configuration: config)
func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data("\(message)\n".utf8))
    exit(1)
}
final class Listener: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
    var received: [AppLanguage] = []
    var deliveries = 0
    var finished: WKNavigation?

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        finished = navigation
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        fail("WebKit navigation failed: \(error)")
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        fail("WebKit provisional navigation failed: \(error)")
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        fail("WebKit content process terminated")
    }

    @MainActor func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        precondition(!WorkspaceBridge.allows(message, web: web, origin: nil))
        for origin in ["http://127.0.0.1:44778/", "https://127.0.0.1:44777/", "http://localhost:44777/"] {
            precondition(!WorkspaceBridge.allows(message, web: web, origin: URL(string: origin)))
        }
        guard WorkspaceBridge.allows(message, web: web, origin: local),
              let raw = message.body as? String, let value = AppLanguage(rawValue: raw) else {
            fatalError("Unexpected bridge message")
        }
        deliveries += 1
        if received.last != value { received.append(value) }
        pairing.language = value
    }
}
let handler = Listener()
web.navigationDelegate = handler
func waitFor(_ stage: String, timeout: TimeInterval = 10, _ done: () -> Bool) {
    let deadline = ProcessInfo.processInfo.systemUptime + timeout
    while !done() {
        if ProcessInfo.processInfo.systemUptime >= deadline {
            fail("Language sync timed out during \(stage) after \(timeout)s: loading=\(web.isLoading), " +
                 "messages=\(handler.deliveries), languages=\(handler.received.map { $0.rawValue })")
        }
        RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.02))
    }
}
func evaluate(_ stage: String, _ script: String) {
    var complete = false
    web.evaluateJavaScript(script) { _, error in
        if let error { fail("\(stage) failed: \(error)") }
        complete = true
    }
    waitFor(stage) { complete }
}
func checkPage(_ expected: AppLanguage) {
    evaluate("page isolation and stored language", """
    if (window.webkit?.messageHandlers?.language) throw new Error('handler leaked')
    if (localStorage.getItem('supera.language') !== '\(expected.rawValue)') throw new Error('wrong stored language')
    """)
}
let page = """
<html lang="zh-CN"><body>
<script>
if (window.webkit?.messageHandlers?.language) throw new Error('handler leaked')
document.documentElement.lang = localStorage.getItem('supera.language') || 'zh-CN'
</script>
</body></html>
"""
DispatchQueue.main.async {
    WorkspaceBridge.observeLanguage(on: web.configuration.userContentController, handler: handler, preferred: .english)
    web.loadHTMLString(page, baseURL: local)
}
// Allow for a cold WebKit process on hosted Intel runners.
waitFor("initial load", timeout: 30) { handler.finished != nil && handler.received == [.english] }
checkPage(.english)
precondition(pairing.panel.title == "Connect Phone")
precondition(network.indexOfSelectedItem == 1)
// Use separate JavaScript turns instead of a timer in an offscreen web view.
evaluate("invalid language", "document.documentElement.lang = 'stop'")
evaluate("language change", """
localStorage.setItem('supera.language', 'zh-CN')
document.documentElement.lang = 'zh-CN'
""")
waitFor("Chinese callback") { handler.received == [.english, .chinese] }
precondition(pairing.panel.title == "连接手机")
precondition(network.indexOfSelectedItem == 1)
pairing.receive("paired", ["expiresAt": (Date().timeIntervalSince1970 + 600) * 1000])
pairing.language = .english
let labels = pairing.panel.contentView!.subviews.compactMap { $0 as? NSTextField }
precondition(labels.contains { !$0.isHidden && $0.stringValue.hasPrefix("Disconnects in ") })
let artwork = pairing.panel.contentView!.subviews.compactMap { $0 as? NSImageView }.first!
precondition(artwork.isHidden && artwork.image == nil && network.isHidden)
let pairedStatus = labels.first { $0.stringValue.hasPrefix("Disconnects in ") }!
pairing.receive("paired", ["expiresAt": (Date().timeIntervalSince1970 + 300) * 1000])
precondition(pairedStatus.stringValue.hasPrefix("Disconnects in 05:00") ||
             pairedStatus.stringValue.hasPrefix("Disconnects in 04:59"))
pairing.receive("error", ["message": "网络地址已变化，请重新选择。"])
precondition(labels.contains { !$0.isHidden && $0.stringValue.hasPrefix("The network address changed") })
precondition(!artwork.isHidden && pairedStatus.stringValue.isEmpty)
pairing.receive("choices", ["items": [["name": "en0", "address": "192.168.1.2"]]])
precondition(artwork.isHidden && artwork.image == nil && !network.isHidden)
let beforeReload = handler.deliveries
guard let reload = web.loadHTMLString(page, baseURL: local) else { fail("Reload did not start") }
waitFor("reload") { handler.finished === reload && handler.deliveries > beforeReload }
checkPage(.chinese)
precondition(handler.received == [.english, .chinese])
print("Language checks passed · isolated WebKit, origin, persistence and pairing state")
SWIFT

xcrun swiftc -target "$target" Language.swift Pairing.swift "$tmp/main.swift" -o "$tmp/check-language"
"$tmp/check-language"
