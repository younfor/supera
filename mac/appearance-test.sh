#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# Render the shipping palettes without starting the app, making network
# requests, showing a window or using a persistent WebKit store.
cat > "$tmp/main.swift" <<'SWIFT'
import AppKit
import WebKit

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let window = WorkspaceWindow(contentRect: NSRect(x: 0, y: 0, width: 640, height: 460),
                             styleMask: [.titled, .fullSizeContentView], backing: .buffered, defer: false)
let config = WKWebViewConfiguration()
config.websiteDataStore = .nonPersistent()
let web = WKWebView(frame: .zero, configuration: config)
window.installWorkspace(web)
precondition(web.isHidden && window.appearance == nil)

func waitFor(_ done: () -> Bool) {
    let deadline = Date(timeIntervalSinceNow: 6)
    while !done() && Date() < deadline { RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.01)) }
    precondition(done(), "Window did not match the workspace")
}

func rgb(_ color: NSColor) -> String {
    let c = color.usingColorSpace(.sRGB)!
    let parts = [c.redComponent, c.greenComponent, c.blueComponent].map { String(Int(($0 * 255).rounded())) }
    return "rgb(" + parts.joined(separator: ", ") + ")"
}

let styles = try ["styles", "inbox"].map {
    try String(contentsOfFile: "../public/\($0).css", encoding: .utf8)
}.joined(separator: "\n")
web.loadHTMLString("""
<!doctype html><html data-theme="dsh"><head>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>\(styles)</style></head><body></body></html>
""", baseURL: nil)
waitFor { !web.isLoading }
window.showWorkspace(web, visible: true)

for name in ["dsh", "mint", "fjord", "dusk", "graphite", "pine", "herdr-yellow", "gallery", "dsh"] {
    var css: [String]?
    web.evaluateJavaScript("""
        document.documentElement.dataset.theme = '\(name)';
        [getComputedStyle(document.body).backgroundColor, getComputedStyle(document.documentElement).colorScheme]
        """) { result, error in
        precondition(error == nil)
        css = result as? [String]
    }
    waitFor { css != nil }
    let color = css![0]
    let mode: NSAppearance.Name = css![1] == "dark" ? .darkAqua : .aqua
    waitFor {
        rgb(web.underPageBackgroundColor) == color && rgb(window.backgroundColor) == color &&
            window.effectiveAppearance.name == mode
    }
    print(name, color, mode.rawValue)
}

// A hidden or failed page must not recolor a native failure notice.
window.showWorkspace(web, visible: false)
let native = window.backgroundColor
let old = rgb(web.underPageBackgroundColor)
web.evaluateJavaScript("document.documentElement.dataset.theme = 'mint'")
waitFor { rgb(web.underPageBackgroundColor) != old }
precondition(window.appearance == nil && window.backgroundColor == native)
window.showWorkspace(web, visible: true)
precondition(window.effectiveAppearance.name == .aqua)
precondition(rgb(window.backgroundColor) == rgb(web.underPageBackgroundColor))
print("Appearance checks passed · palettes, hidden page isolation and restore")
SWIFT

xcrun swiftc -target "$(uname -m)-apple-macosx14.0" WorkspaceWindow.swift "$tmp/main.swift" -o "$tmp/check-appearance"
ulimit -c 0
"$tmp/check-appearance"
