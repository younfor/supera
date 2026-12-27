import Foundation
import WebKit

enum AppLanguage: String {
    case chinese = "zh-CN"
    case english = "en"

    static let preference = "SuperAInterfaceLanguage"

    func callAsFunction(_ chinese: String, _ english: String) -> String {
        self == .english ? english : chinese
    }

    func fileSize(_ bytes: Int) -> String {
        Int64(bytes).formatted(.byteCount(style: .file).locale(Locale(identifier: rawValue)))
    }

    func phoneLabel(_ state: String) -> String {
        switch state {
        case "paired": return self("手机已连接", "Phone Connected")
        case "qr": return self("等待扫码", "Waiting for Scan")
        case "download": return self("安卓下载链接已开启", "Android Download Active")
        default: return self("连接手机", "Connect Phone")
        }
    }

    func pairingError(_ message: String?) -> String {
        switch message {
        case "网络地址已变化，请重新选择。":
            return self("网络地址已变化，请重新选择。", "The network address changed. Choose a network again.")
        case "请先在设置中设置访问密码。":
            return self("请先在「设置 → 外观与偏好」中保存 VPN 访问密码。", "Save a VPN password in Settings → Appearance & Preferences first.")
        case "当前版本未附带安卓安装包。":
            return self("当前版本未附带安卓安装包。", "This version doesn't include the Android app.")
        default:
            return self("无法开启局域网连接，请检查本地网络权限后重试。",
                        "Check that SuperA has local network access in System Settings, then try again.")
        }
    }
}

enum WorkspaceBridge {
    static func allows(_ message: WKScriptMessage, web: WKWebView, origin: URL?) -> Bool {
        guard let origin, origin.scheme == "http", origin.host == "127.0.0.1", let port = origin.port else { return false }
        let source = message.frameInfo.securityOrigin
        return message.webView === web && message.frameInfo.isMainFrame && message.world == .defaultClient &&
            source.protocol == origin.scheme && source.host == origin.host && source.port == port
    }

    @MainActor static func observeLanguage(on controller: WKUserContentController,
                                           handler: WKScriptMessageHandler, preferred: AppLanguage?) {
        controller.add(handler, contentWorld: .defaultClient, name: "language")
        if let preferred {
            controller.addUserScript(WKUserScript(source: seedScript(preferred), injectionTime: .atDocumentStart,
                                                  forMainFrameOnly: true, in: .defaultClient))
        }
        controller.addUserScript(WKUserScript(source: observeScript, injectionTime: .atDocumentEnd,
                                              forMainFrameOnly: true, in: .defaultClient))
    }

    // A launch may have a new loopback port and therefore new origin storage.
    // Seed only an empty preference, before the web interface reads it.
    private static func seedScript(_ language: AppLanguage) -> String {
        """
        try {
          if (!localStorage.getItem('supera.language')) localStorage.setItem('supera.language', '\(language.rawValue)')
        } catch {}
        """
    }

    // In WebKit's isolated client world. The page has no access to the handler.
    private static let observeScript = """
    (() => {
      const root = document.documentElement
      const sync = () => {
        if (root.lang === 'zh-CN' || root.lang === 'en') {
          window.webkit.messageHandlers.language.postMessage(root.lang)
        }
      }
      new MutationObserver(sync).observe(root, {attributes: true, attributeFilter: ['lang']})
      if (document.readyState === 'complete') sync()
      else window.addEventListener('load', sync, {once: true})
    })()
    """
}
