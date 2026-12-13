import AppKit
import WebKit

// A reader, not a second workspace client. Only the existing main web view
// can supply a new snapshot; the reader has no service URL or native bridge.
final class SessionWindow: NSObject, NSWindowDelegate, WKNavigationDelegate {
    static let bridge = """
        (() => {
          const channel = window.webkit.messageHandlers.sessionWindow;
          if (!channel || location.protocol !== 'http:' || location.hostname !== '127.0.0.1') return;
          document.documentElement.dataset.sessionWindow = 'true';
          document.addEventListener('click', event => {
            if (!event.isTrusted || event.defaultPrevented || event.button) return;
            const button = event.target.closest?.('#session-menu .session-options > button#session-window-open');
            if (!button || button.disabled || button.hidden || !button.dataset.readKey) return;
            const key = button.dataset.readKey;
            delete button.dataset.readKey;
            channel.postMessage(key);
          });
          document.addEventListener('supera:session-window-off', () => channel.postMessage(null));
          window.addEventListener('pagehide', () => channel.postMessage(null));
        })();
        """

    private weak var source: WKWebView?
    private var window: NSWindow?
    private var page: WKWebView?
    private var refresh: NSButton?
    private var key: String?
    private var origin: URL?
    private var generation = 0
    private var unavailable = false
    var language: AppLanguage { didSet { labels() } }

    init(source: WKWebView, language: AppLanguage) {
        self.source = source
        self.language = language
    }

    private func makeWindow() {
        let panel = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 680, height: 740),
                             styleMask: [.titled, .closable, .miniaturizable, .resizable],
                             backing: .buffered, defer: false)
        panel.isReleasedWhenClosed = false
        panel.contentMinSize = NSSize(width: 370, height: 260)
        panel.isRestorable = false
        panel.delegate = self
        panel.center()
        let control = NSButton(image: NSImage(systemSymbolName: "arrow.clockwise", accessibilityDescription: nil)!,
                               target: self, action: #selector(reload))
        control.bezelStyle = .texturedRounded
        let accessory = NSTitlebarAccessoryViewController()
        accessory.layoutAttribute = .right
        accessory.view = NSStackView(views: [control])
        accessory.view.frame.size = NSSize(width: 42, height: 28)
        panel.addTitlebarAccessoryViewController(accessory)
        window = panel
        refresh = control
        labels()
    }

    private func resetReader() {
        page?.navigationDelegate = nil
        page?.stopLoading()
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        let reader = WKWebView(frame: .zero, configuration: config)
        reader.navigationDelegate = self
        reader.allowsBackForwardNavigationGestures = false
        reader.isHidden = true
        window?.contentView = reader
        page = reader
    }

    private func labels() {
        window?.title = unavailable
            ? language("请回到原会话后刷新", "Return to this session to refresh")
            : language("SuperA · 只读快照 · 最新在前", "SuperA · Read only · Newest first")
        let hint = language("从主窗口刷新已完成的问答", "Refresh completed replies from the main window")
        refresh?.toolTip = hint
        refresh?.setAccessibilityLabel(hint)
    }

    func receive(_ body: Any) {
        if body is NSNull { close(); return }
        guard let token = body as? String, token.utf8.count == 36, UUID(uuidString: token) != nil,
              let url = source?.url, url.scheme == "http", url.host == "127.0.0.1", url.port != nil,
              url.path.isEmpty || url.path == "/" else { return }
        origin = url
        key = token
        if window == nil { makeWindow() }
        // A fresh page keeps the previous session out of WebKit history.
        resetReader()
        if source?.window?.isVisible == true { window?.makeKeyAndOrderFront(nil) }
        reload()
    }

    @objc private func reload() {
        guard let key, let origin, let source, source.url == origin, !source.isLoading else { failed(); return }
        generation += 1
        let ticket = generation
        refresh?.isEnabled = false
        source.callAsyncJavaScript("""
            return document.getElementById('session-window-open')?.readSnapshot?.(token) ?? null
            """, arguments: ["token": key], in: nil, in: .page) { [weak self] result in
            guard let self, self.generation == ticket else { return }
            guard self.source?.url == origin, self.source?.isLoading == false,
                  case .success(let value) = result, let data = value as? String,
                  let document = Self.document(data) else { self.failed(); return }
            self.unavailable = false
            self.labels()
            self.page?.loadHTMLString(document, baseURL: nil)
        }
    }

    private func failed() {
        unavailable = true
        refresh?.isEnabled = true
        if page?.isHidden == true {
            let hint = language("暂时无法读取完整问答。请在主窗口查看原文，超长问答仅在主窗口显示。",
                                "No complete exchange is available. Open the main window for the full text, including long replies.")
            page?.loadHTMLString("""
                <!doctype html><meta charset="utf-8"><meta name="color-scheme" content="light dark">
                <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
                <p style="font:15px/1.8 -apple-system,sans-serif;margin:42px;opacity:.74">\(hint)</p>
                """, baseURL: nil)
        }
        labels()
    }

    func close() { window?.close() }

    func windowWillClose(_ notification: Notification) {
        guard let window, notification.object as? NSWindow === window else { return }
        generation += 1
        page?.navigationDelegate = nil
        page?.stopLoading()
        window.contentView = nil
        self.window = nil
        page = nil
        refresh = nil
        key = nil
        origin = nil
        unavailable = false
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let blank = action.request.url?.absoluteString == "about:blank"
        decisionHandler(blank && action.targetFrame?.isMainFrame == true && !action.shouldPerformDownload ? .allow : .cancel)
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView === page else { return }
        page?.isHidden = false
        refresh?.isEnabled = true
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if webView === page { failed() }
    }

    private struct Snapshot: Decodable {
        let title: String
        let entries: [Entry]
        struct Entry: Decodable {
            let question: String
            let content: [String]
        }
    }
    private static let tags: Set<String> = [
        "p", "h1", "h2", "h3", "h4", "h5", "h6", "pre", "code", "em", "strong", "del",
        "blockquote", "ul", "ol", "li", "table", "thead", "tbody", "tr", "td", "th"
    ]

    private static func escape(_ value: String) -> String {
        value.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
    }

    // Text tokens start with one space. Every other token must match an
    // exact, attribute-free tag on the stack. Never accept arbitrary HTML.
    static func document(_ json: String) -> String? {
        guard json.utf8.count <= 256 * 1024, let snapshot = try? JSONDecoder().decode(Snapshot.self, from: Data(json.utf8)),
              snapshot.title.utf16.count <= 160, (1...8).contains(snapshot.entries.count) else { return nil }
        var rows = ""
        for entry in snapshot.entries {
            guard !entry.question.isEmpty, (1...4096).contains(entry.content.count) else { return nil }
            rows += "<article><header dir=auto>\(escape(entry.question))</header>"
            var stack: [String] = []
            for token in entry.content {
                if token.hasPrefix(" ") { rows += escape(String(token.dropFirst())); continue }
                if token == "hr" || token == "br" { rows += "<\(token)>"; continue }
                if token.hasPrefix("/") {
                    guard let last = stack.popLast(), token == "/" + last else { return nil }
                } else {
                    guard stack.count < 24, tags.contains(token) else { return nil }
                    stack.append(token)
                }
                rows += "<\(token)>"
            }
            guard stack.isEmpty else { return nil }
            rows += "</article>"
        }
        return """
            <!doctype html><meta charset="utf-8">
            <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
            <meta name="color-scheme" content="light dark"><style>
            :root{--bg:#fafafa;--ink:#202124;--rule:#dedfe2;--soft:#eeeff1;--accent:#b26524}
            @media(prefers-color-scheme:dark){:root{--bg:#18191c;--ink:#f1f2f4;--rule:#35373b;--soft:#27292d;--accent:#ffae75}}
            body{margin:auto;max-width:680px;padding:26px clamp(18px,6vw,48px) 52px;background:var(--bg);color:var(--ink);
                 font:15px/1.77 -apple-system,sans-serif;overflow-wrap:anywhere}
            h1,h2,h3,h4,h5,h6{font-size:1.1em;line-height:1.45;margin:1.4em 0 .5em}
            body>h1{font-size:1.36em;letter-spacing:-.02em;margin:0 0 24px}
            article+article{border-top:1px solid var(--rule);margin-top:32px;padding-top:32px}
            header{background:var(--soft);border-radius:14px;padding:10px 16px;white-space:pre-wrap;margin-bottom:18px}
            p{margin:0 0 .88em}ul,ol{padding-left:1.6em}li+li{margin-top:.35em}
            blockquote{border-left:2px solid var(--accent);margin:1em 0;padding-inline-start:1em}
            pre,code{background:var(--soft);font:13px/1.6 ui-monospace,monospace;border-radius:5px}
            code{padding:2px 5px}pre code{padding:0}pre{padding:14px;border-radius:10px;overflow:auto}
            table{display:block;overflow:auto;border-collapse:collapse;font-size:.92em}
            th,td{text-align:left;padding:7px 11px;border:1px solid var(--rule);min-width:4em}th{background:var(--soft)}
            hr{border:0;border-top:1px solid var(--rule)}
            </style><h1 dir=auto>\(escape(snapshot.title))</h1>\(rows)
            """
    }
}
