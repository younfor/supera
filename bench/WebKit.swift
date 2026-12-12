import AppKit
import WebKit

// A fresh browser store for every run. Only the isolated fixture URL is allowed.
@main
struct Bench {
    static func main() {
        guard CommandLine.arguments.count == 2, let url = URL(string: CommandLine.arguments[1]),
              url.scheme == "http", url.host == "127.0.0.1", url.port != nil else { exit(2) }
        let app = NSApplication.shared
        app.setActivationPolicy(.regular)
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1180, height: 780),
                              styleMask: [.titled, .closable, .resizable],
                              backing: .buffered, defer: false)
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let web = WKWebView(frame: window.contentView!.bounds, configuration: config)
        window.contentView = web
        window.title = "SuperA · Benchmark"
        window.center()
        DispatchQueue.main.async {
            window.level = .floating
            window.makeKeyAndOrderFront(nil)
            app.activate(ignoringOtherApps: true)
        }
        web.load(URLRequest(url: url))
        var busy = false
        var tick = 0
        let start = ProcessInfo.processInfo.systemUptime
        Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { _ in
            if ProcessInfo.processInfo.systemUptime - start > 60 { print("Timed out"); exit(1) }
            guard !busy else { return }
            busy = true
            tick += 1
            if tick == 20 {
                web.evaluateJavaScript("JSON.stringify([document.readyState, innerWidth,innerHeight,document.hidden, document.querySelectorAll('.hub-turn').length, location.origin, document.body.innerText.slice(0,120)])") { value, error in
                    fputs("Waiting for benchmark \(value ?? error?.localizedDescription ?? "-")\n", stderr)
                }
            }
            web.evaluateJavaScript("JSON.stringify(window.__superaBench)") { value, _ in
                busy = false
                if let result = value as? String {
                    print(result)
                    exit(0)
                }
            }
        }
        withExtendedLifetime(window) { app.run() }
    }
}
