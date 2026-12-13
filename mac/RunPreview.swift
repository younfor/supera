import AppKit
import WebKit

// A project gets a new, ephemeral WebKit data store. Never reuse the workspace's
// WKWebView configuration, bridge, scripts, file picker or navigation delegate.
final class RunPreview: NSObject, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate {
    private static let paths: Set<String> = [
        "docs", "doc", "guide", "app", "demo", "preview", "examples", "playground",
        "storybook", "dist", "public", "web", "site", "en", "zh", "zh-CN"
    ]
    static func address(_ raw: String, excluding workspace: Int) -> URL? {
        guard raw.utf8.count <= 180, let url = URL(string: raw),
              let scheme = url.scheme, ["http", "https"].contains(scheme),
              let host = url.host, ["127.0.0.1", "localhost"].contains(host),
              let port = url.port, (1024...65535).contains(port), port != workspace else { return nil }
        let base = "\(scheme)://\(host):\(port)"
        let path = url.path(percentEncoded: true)
        guard base + path == raw else { return nil }
        var parts = path.split(separator: "/", omittingEmptySubsequences: false)
        guard parts.first == "" else { return nil }
        parts.removeFirst()
        if parts.last == "" { parts.removeLast() }
        guard parts.count <= 4 else { return nil }
        if !path.hasSuffix("/") && parts.last == "index.html" { parts.removeLast() }
        guard parts.allSatisfy({ paths.contains(String($0)) }) else { return nil }
        return url
    }

    let address: URL
    let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 940, height: 660),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
    let page: WKWebView
    private let closed: () -> Void
    private let retry = NSButton()
    private let reason = NSTextField(labelWithString: "")
    private let notice = NSStackView()
    private let refresh = NSButton()
    private let resize = NSButton()
    private var wideFrame: NSRect?
    private var loading: WKNavigation?
    var language: AppLanguage { didSet { labels() } }

    init(_ address: URL, language: AppLanguage, closed: @escaping () -> Void) {
        self.address = address
        self.language = language
        self.closed = closed
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        page = WKWebView(frame: .zero, configuration: config)
        super.init()
        window.delegate = self
        window.isReleasedWhenClosed = false
        window.contentMinSize = NSSize(width: 340, height: 280)
        window.center()
        let titlebar = NSTitlebarAccessoryViewController()
        titlebar.layoutAttribute = .right
        let controls = NSStackView(views: [resize, refresh])
        controls.spacing = 6
        controls.edgeInsets = NSEdgeInsets(top: 0, left: 4, bottom: 0, right: 10)
        for button in [resize, refresh] {
            button.bezelStyle = .texturedRounded
            button.imagePosition = .imageOnly
            button.target = self
            button.setButtonType(.momentaryPushIn)
        }
        resize.action = #selector(toggleWidth)
        refresh.action = #selector(reload)
        refresh.image = NSImage(systemSymbolName: "arrow.clockwise", accessibilityDescription: nil)
        labels()
        controls.frame.size = controls.fittingSize
        titlebar.view = controls
        window.addTitlebarAccessoryViewController(titlebar)

        retry.target = self
        retry.action = #selector(reload)
        retry.bezelStyle = .rounded
        reason.textColor = .secondaryLabelColor
        reason.font = .systemFont(ofSize: 14, weight: .medium)
        notice.orientation = .vertical
        notice.spacing = 12
        notice.addArrangedSubview(reason)
        notice.addArrangedSubview(retry)
        let content = window.contentView!
        page.navigationDelegate = self
        page.uiDelegate = self
        page.allowsBackForwardNavigationGestures = true
        page.translatesAutoresizingMaskIntoConstraints = false
        notice.translatesAutoresizingMaskIntoConstraints = false
        content.addSubview(page)
        content.addSubview(notice)
        NSLayoutConstraint.activate([
            page.topAnchor.constraint(equalTo: content.topAnchor), page.bottomAnchor.constraint(equalTo: content.bottomAnchor),
            page.leadingAnchor.constraint(equalTo: content.leadingAnchor), page.trailingAnchor.constraint(equalTo: content.trailingAnchor),
            notice.centerXAnchor.constraint(equalTo: content.centerXAnchor), notice.centerYAnchor.constraint(equalTo: content.centerYAnchor)
        ])
        reload()
    }

    private func labels() {
        window.title = "\(address.host!):\(address.port!)  ·  " + language("运行预览", "Live Preview")
        retry.title = language("重新连接", "Retry")
        reason.stringValue = language("无法打开预览，请检查本地服务", "Check that the local server is running")
        refresh.toolTip = language("重新打开预览地址", "Reload preview address")
        resize.toolTip = wideFrame == nil ? language("窄屏预览", "Narrow preview") : language("还原宽度", "Restore width")
        resize.image = NSImage(systemSymbolName: wideFrame == nil ? "iphone" : "macwindow", accessibilityDescription: nil)
        refresh.setAccessibilityLabel(refresh.toolTip)
        resize.setAccessibilityLabel(resize.toolTip)
    }

    @objc private func toggleWidth() {
        guard !window.styleMask.contains(.fullScreen) else { return }
        var next = window.frame
        if let wideFrame {
            next = wideFrame
            self.wideFrame = nil
        } else {
            wideFrame = next
            next.origin.x = next.midX - 195
            next.size.width = 390
        }
        labels()
        window.setFrame(window.constrainFrameRect(next, to: window.screen), display: true,
                        animate: !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion)
    }

    @objc func reload() {
        notice.isHidden = true
        page.isHidden = false
        loading = page.load(URLRequest(url: address, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 12))
    }

    func windowWillClose(_ notification: Notification) {
        page.navigationDelegate = nil
        page.uiDelegate = nil
        page.stopLoading()
        closed()
    }

    private func matches(_ url: URL?) -> Bool {
        guard let url else { return false }
        return url.scheme == address.scheme && url.host == address.host && url.port == address.port &&
               url.user == nil && url.password == nil
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let allow = action.targetFrame != nil && !action.shouldPerformDownload && matches(action.request.url)
        if !allow && loading != nil && action.targetFrame?.isMainFrame == true { unavailable() }
        decisionHandler(allow ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        let allow = response.canShowMIMEType && matches(response.response.url)
        if !allow && response.isForMainFrame { unavailable() }
        decisionHandler(allow ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        completionHandler(nil)
    }

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(.deny)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if loading === navigation { loading = nil }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        self.webView(webView, didFail: navigation, withError: error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        guard (error as NSError).code != NSURLErrorCancelled, loading == nil || loading === navigation else { return }
        unavailable()
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { unavailable() }

    private func unavailable() {
        loading = nil
        page.isHidden = true
        notice.isHidden = false
    }
}
