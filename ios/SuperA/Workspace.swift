import Foundation
@preconcurrency import WebKit
#if os(iOS)
import UIKit
#endif

/// One in-memory browser per connection. The workbench itself handles SSE
/// disconnects and xterm input, just as it does in the mobile browser.
final class Workspace: NSObject, WKNavigationDelegate, WKUIDelegate {
    let view: WKWebView
    let endpoint: Endpoint
    let expiry: Date
    var failed: (() -> Void)?
    private var closed = false

    @MainActor init(grant: Grant) {
        endpoint = grant.endpoint
        expiry = min(grant.cookie.expiresDate ?? .distantFuture, Date().addingTimeInterval(3600))
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        view = WKWebView(frame: .zero, configuration: config)
        super.init()
        view.navigationDelegate = self
        view.uiDelegate = self
        view.allowsBackForwardNavigationGestures = false
        view.allowsLinkPreview = false
    }

    @MainActor func load(cookie: HTTPCookie) async throws {
        // Never compile a rule containing the pairing key or the cookie.
        guard let rules = try await WKContentRuleListStore.default().compileContentRuleList(
            forIdentifier: "supera-local", encodedContentRuleList: endpoint.contentRules()
        ) else { throw PairingError.disconnected }
        view.configuration.userContentController.add(rules)
        let store = view.configuration.websiteDataStore.httpCookieStore
        await store.setCookie(cookie)
        guard !closed, !Task.isCancelled else { throw PairingError.disconnected }
        var request = URLRequest(url: endpoint.root, timeoutInterval: 15)
        request.allowsCellularAccess = false
        view.load(request)
    }

    @MainActor func close() {
        guard !closed else { return }
        closed = true
        failed = nil
        view.stopLoading()
        view.navigationDelegate = nil
        view.uiDelegate = nil
        view.configuration.websiteDataStore.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(),
                                                       modifiedSince: .distantPast, completionHandler: {})
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let root = action.request.url?.absoluteString == endpoint.root.absoluteString
        let permitted = root && action.request.httpMethod == "GET" && action.targetFrame?.isMainFrame == true
        decisionHandler(permitted && !action.shouldPerformDownload ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        guard let http = response.response as? HTTPURLResponse,
              http.statusCode == 200, http.url?.absoluteString == endpoint.root.absoluteString,
              response.isForMainFrame, response.canShowMIMEType, http.mimeType == "text/html" else {
            decisionHandler(.cancel)
            failed?()
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didReceive challenge: URLAuthenticationChallenge,
                 completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        completionHandler(.cancelAuthenticationChallenge, nil)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { failed?() }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { failed?() }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        failed?()
    }

    #if os(iOS)
    func webView(_ webView: WKWebView, contextMenuConfigurationForElement elementInfo: WKContextMenuElementInfo,
                 completionHandler: @escaping (UIContextMenuConfiguration?) -> Void) {
        completionHandler(nil)
    }
    #endif
}
