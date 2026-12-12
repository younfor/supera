import Cocoa
import CoreImage

final class Pairing: NSObject, NSWindowDelegate {
    let panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 360, height: 421),
                        styleMask: [.titled, .closable], backing: .buffered, defer: false)
    private let send: ([String: String]) -> Void
    private let network = NSPopUpButton()
    private let toggle = NSButton()
    private let android = NSButton()
    private let digest = NSTextField(labelWithString: "")
    private let icon = NSImageView()
    private let title = NSTextField(labelWithString: "")
    private let caption = NSTextField(wrappingLabelWithString: "")
    private let status = NSTextField(labelWithString: "")
    private(set) var state = "off"
    private var pending = false
    private var stopping = false
    private var downloadAddress: String?
    private var downloadURL: String?
    private var downloadExpiry: TimeInterval = 0
    private var sharingExpiry: TimeInterval = 0
    private var copySucceeded: Bool?
    private var errorMessage: String?
    var language: AppLanguage {
        didSet { refreshLabels() }
    }

    private struct APK: Equatable {
        let version: String
        let sha256: String
        let size: Int

        init?(_ event: [String: Any]) {
            guard let info = event["android"] as? [String: Any],
                  let name = info["versionName"] as? String, !name.isEmpty,
                  let hash = info["sha256"] as? String, hash.utf8.count == 64,
                  hash.allSatisfy({ $0.isASCII && $0.isHexDigit }),
                  let bytes = info["size"] as? Int, bytes > 0 else { return nil }
            version = name
            sha256 = hash
            size = bytes
        }
    }
    private var apk: APK?

    init(language: AppLanguage, send: @escaping ([String: String]) -> Void) {
        self.language = language
        self.send = send
        super.init()
        panel.isReleasedWhenClosed = false
        panel.titleVisibility = .hidden
        panel.titlebarAppearsTransparent = true
        panel.delegate = self
        let box = panel.contentView!
        icon.imageScaling = .scaleProportionallyDown
        icon.frame = NSRect(x: 70, y: 194, width: 220, height: 220)
        title.font = .systemFont(ofSize: 19, weight: .semibold)
        title.frame = NSRect(x: 12, y: 162, width: 336, height: 28)
        caption.font = .systemFont(ofSize: 13)
        caption.textColor = .secondaryLabelColor
        status.font = .monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        status.textColor = .secondaryLabelColor
        status.frame = NSRect(x: 15, y: 70, width: 330, height: 20)
        for field in [title, caption, status] { field.alignment = .center }
        network.frame = NSRect(x: 73, y: 63, width: 214, height: 32)
        digest.font = .monospacedSystemFont(ofSize: 12, weight: .regular)
        digest.alignment = .center
        digest.isSelectable = true
        digest.maximumNumberOfLines = 2
        digest.frame = NSRect(x: 20, y: 76, width: 320, height: 34)
        digest.setAccessibilityLabel("SHA-256")
        for button in [toggle, android] {
            button.bezelStyle = .rounded
            button.controlSize = .large
            button.target = self
        }
        toggle.action = #selector(change)
        android.action = #selector(androidAction)
        for item: NSView in [icon, title, caption, network, status, digest, toggle, android] { box.addSubview(item) }
        receive("off", [:])
    }

    func show(_ window: NSWindow) {
        if !panel.isVisible {
            panel.setFrameOrigin(NSPoint(x: window.frame.midX - panel.frame.width / 2,
                                         y: window.frame.midY - panel.frame.height / 2))
        }
        panel.makeKeyAndOrderFront(nil)
        if !pending { send(["action": "list"]) }
    }

    func windowWillClose(_ notification: Notification) {
        if state == "qr" || state == "download" || pending { stop() }
        icon.image = nil
    }

    func stop() {
        guard !stopping else { return }
        // Discard the link before any more button events or late status ticks.
        receive("off", [:])
        stopping = true
        toggle.isEnabled = false
        send(["action": "stop"])
    }

    @objc private func change() {
        if state == "download" {
            stop()
            send(["action": "list"])
        } else if state == "qr" || state == "paired" {
            stop()
        } else if state == "choices" && !network.isHidden {
            requestLink("start")
        } else {
            send(["action": "list"])
        }
    }

    private func requestLink(_ action: String) {
        guard state == "choices", !pending, !stopping,
              let address = network.selectedItem?.representedObject as? String else { return }
        pending = true
        network.isEnabled = false
        toggle.isEnabled = false
        android.isEnabled = false
        downloadAddress = action == "download" ? address : nil
        send(["action": action, "address": address])
    }

    @objc private func androidAction() {
        guard apk != nil, panel.isVisible else { return }
        if state == "choices" {
            requestLink("download")
        } else if state == "download", let value = downloadURL {
            guard downloadExpiry > Date().timeIntervalSince1970 else { return stop() }
            let board = NSPasteboard.general
            board.clearContents()
            copySucceeded = board.setString(value, forType: .string)
            refreshLabels()
        }
    }

    private func layout(download: Bool, twoButtons: Bool) {
        caption.frame = download ? NSRect(x: 10, y: 112, width: 340, height: 44)
                                 : NSRect(x: 26, y: 91, width: 308, height: 66)
        status.frame.origin.y = download ? 53 : 70
        digest.isHidden = !download
        android.isHidden = !twoButtons
        if twoButtons {
            android.isBordered = download
            android.imagePosition = .imageLeading
            android.image = download ? nil : NSImage(systemSymbolName: "arrow.down.circle", accessibilityDescription: nil)
        }
        toggle.frame = twoButtons ? NSRect(x: download ? 23 : 183, y: 17, width: 154, height: 38)
                                  : NSRect(x: 87, y: 17, width: 186, height: 38)
        android.frame = download ? NSRect(x: 183, y: 17, width: 154, height: 38)
                                 : NSRect(x: 23, y: 17, width: 154, height: 38)
    }

    private func showDownload(_ event: [String: Any], initial: Bool) {
        guard let apk, APK(event) == apk, let address = downloadAddress,
              let link = event["url"] as? String, let url = URL(string: link),
              url.scheme == "http", url.host == address, url.port != nil,
              url.user == nil, url.password == nil, url.lastPathComponent == "SuperA.apk",
              downloadURL == nil || downloadURL == link,
              let end = event["expiresAt"] as? Double,
              let left = Int(exactly: ceil(end / 1000 - Date().timeIntervalSince1970)), left > 0
        else { return stop() }
        downloadURL = link
        downloadExpiry = end / 1000
        guard initial else { return refreshCountdown() }
        guard let image = Self.qr(link) else { return stop() }
        layout(download: true, twoButtons: true)
        network.isHidden = true
        status.isHidden = false
        icon.contentTintColor = nil
        icon.image = image
        digest.stringValue = apk.sha256.prefix(32) + "\n" + apk.sha256.suffix(32)
        copySucceeded = nil
        refreshLabels()
        toggle.isEnabled = true
        android.isEnabled = true
    }

    func receive(_ type: String, _ event: [String: Any]) {
        if stopping && type != "off" && type != "error" { return }
        if pending && type == "choices" { return }
        stopping = false
        let downloading = type == "download"
        if (downloading || type == "qr") && !panel.isVisible { return stop() }
        if downloadAddress != nil && (type == "qr" || type == "paired") { return stop() }
        let initial = state != type || icon.image == nil
        state = type
        pending = false
        if downloading { return showDownload(event, initial: initial) }
        let sharing = type == "qr" || type == "paired"
        sharingExpiry = (event["expiresAt"] as? Double ?? 0) / 1000
        if !initial && sharing { return refreshCountdown() }
        errorMessage = type == "error" ? event["message"] as? String : nil
        downloadAddress = nil
        downloadURL = nil
        downloadExpiry = 0
        digest.stringValue = ""
        apk = type == "choices" ? APK(event) : nil
        layout(download: false, twoButtons: apk != nil)
        network.isEnabled = true
        network.isHidden = true
        status.isHidden = false
        toggle.isEnabled = true
        if type != "qr" {
            let mark = type == "paired" ? "checkmark.circle.fill" : "qrcode.viewfinder"
            let image = NSImage(systemSymbolName: mark, accessibilityDescription: nil)
            icon.image = image?.withSymbolConfiguration(.init(pointSize: 84, weight: .light))
            icon.contentTintColor = type == "paired" ? .systemGreen : .systemOrange
        }
        switch type {
        case "choices":
            let items = event["items"] as? [[String: String]] ?? []
            network.removeAllItems()
            for item in items {
                if let name = item["name"], let address = item["address"] {
                    network.addItem(withTitle: "\(name)   ·   \(address)")
                    network.lastItem?.representedObject = address
                }
            }
            android.isEnabled = network.numberOfItems > 0
            network.isHidden = network.numberOfItems == 0
            status.isHidden = !network.isHidden
        case "qr":
            guard let value = event["url"] as? String, let image = Self.qr(value) else {
                return stop()
            }
            icon.contentTintColor = nil
            icon.image = image
        default: break
        }
        refreshLabels()
    }

    private func refreshCountdown() {
        guard ["download", "qr", "paired"].contains(state) else { status.stringValue = ""; return }
        let end = state == "download" ? downloadExpiry : sharingExpiry
        let left = max(0, Int(exactly: ceil(end - Date().timeIntervalSince1970)) ?? 0)
        let time = String(format: "%02d:%02d", left / 60, left % 60)
        if state == "paired" {
            status.stringValue = language("\(time) 后自动断开", "Disconnects in \(time)")
        } else {
            let prefix = state == "download" ? apk.map { "v\($0.version)  ·  \(language.fileSize($0.size))  ·  " } ?? "" : ""
            status.stringValue = prefix + language("\(time) 后失效", "Expires in \(time)")
        }
    }

    // Relabel without replaying a connection event or retaining the pairing URL.
    // In particular, a pending start/stop must not enable either action again.
    private func refreshLabels() {
        panel.title = language.phoneLabel("off")
        refreshCountdown()
        toggle.title = language("重新检测", "Check Again")
        switch state {
        case "choices":
            title.stringValue = panel.title
            android.title = language("下载安卓端", "Get Android App")
            if network.isHidden {
                caption.stringValue = language("请将 Mac 和手机连接到同一个可信 Wi-Fi，再重新检测网络。",
                    "Connect your Mac and phone to the same trusted Wi-Fi network, then check again.")
            } else {
                caption.stringValue = language("请在同一可信网络使用，连接为明文 HTTP。\n配对后，手机可查看会话、操作终端。",
                    "Use a trusted network. HTTP is unencrypted. A paired phone can read chats and control terminals.")
                toggle.title = language("开启扫码", "Show QR Code")
            }
        case "download":
            title.stringValue = language("扫码下载安卓端", "Get SuperA for Android")
            caption.stringValue = language("仅下载 APK，不共享工作区。关窗后链接失效。\n请在同一可信网络使用，安装前核对 SHA-256。",
                "Use a trusted network and verify SHA-256.\nAPK only. Close this window to disable the link.")
            toggle.title = language("停止并返回", "Stop and Return")
            switch copySucceeded {
            case true?: android.title = language("已复制链接", "Link Copied")
            case false?: android.title = language("重试复制链接", "Try Copying Again")
            case nil: android.title = language("复制下载链接", "Copy Link")
            }
        case "qr":
            title.stringValue = language("用手机相机扫码", "Scan with Your Phone")
            caption.stringValue = language("手机和 Mac 需连接同一网络。二维码仅限一台设备使用，请勿转发。关闭此窗口将取消扫码。",
                "Keep both devices on the same network. This code is for one device only. Don’t share it. Close this window to cancel.")
            toggle.title = language("停止共享", "Stop Sharing")
        case "paired":
            title.stringValue = language("已授权一台手机", "Phone Connected")
            caption.stringValue = language("可关闭此面板继续工作。再次点击标题栏的手机图标可停止共享。关闭主窗口也会断开连接。",
                "You can close this panel. To stop sharing, click the phone icon again or close the main window.")
            toggle.title = language("停止共享", "Stop Sharing")
        case "error":
            title.stringValue = language("暂时无法连接", "Couldn’t Connect")
            caption.stringValue = language.pairingError(errorMessage)
        default:
            title.stringValue = language("未共享工作区", "Sharing Is Off")
            caption.stringValue = language("二维码和之前的连接均已失效。重新检测网络后可再次配对。",
                "The previous code and connection have expired. Check your network to pair again.")
        }
    }

    static func qr(_ text: String) -> NSImage? {
        guard let filter = CIFilter(name: "CIQRCodeGenerator") else { return nil }
        filter.setValue(Data(text.utf8), forKey: "inputMessage")
        filter.setValue("M", forKey: "inputCorrectionLevel")
        guard let code = filter.outputImage else { return nil }
        let bounds = code.extent.insetBy(dx: -4, dy: -4)
        let scale = floor(440 / bounds.width)
        let padded = code.composited(over: CIImage(color: .white)).cropped(to: bounds)
        let expanded = padded.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
        guard let bitmap = CIContext().createCGImage(expanded, from: expanded.extent) else { return nil }
        return NSImage(cgImage: bitmap, size: NSSize(width: CGFloat(bitmap.width) / 2, height: CGFloat(bitmap.height) / 2))
    }
}
