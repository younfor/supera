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

    init(send: @escaping ([String: String]) -> Void) {
        self.send = send
        super.init()
        panel.isReleasedWhenClosed = false
        panel.titleVisibility = .hidden
        panel.titlebarAppearsTransparent = true
        panel.delegate = self
        panel.title = "连接手机"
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
            android.title = board.setString(value, forType: .string) ? "已复制链接" : "重试复制链接"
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
                                 : NSRect(x: 51, y: 17, width: 98, height: 38)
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
        let size = ByteCountFormatter.string(fromByteCount: Int64(apk.size), countStyle: .file)
        status.stringValue = "v\(apk.version)  ·  \(size)  ·  " + String(format: "%01d:%02d 后失效", left / 60, left % 60)
        guard initial else { return }
        guard let image = Self.qr(link) else { return stop() }
        layout(download: true, twoButtons: true)
        network.isHidden = true
        status.isHidden = false
        icon.contentTintColor = nil
        icon.image = image
        title.stringValue = "扫码下载安卓端"
        caption.stringValue = "仅下载 APK，不共享工作区。关窗后链接失效。\n请在同一可信网络使用，安装前核对 SHA-256。"
        digest.stringValue = apk.sha256.prefix(32) + "\n" + apk.sha256.suffix(32)
        toggle.title = "停止并返回"
        android.title = "复制下载链接"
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
        if sharing {
            let end = (event["expiresAt"] as? Double ?? 0) / 1000
            let left = max(0, Int(ceil(end - Date().timeIntervalSince1970)))
            let format = type == "qr" ? "%01d:%02d 后失效" : "%02d:%02d 后自动断开"
            status.stringValue = String(format: format, left / 60, left % 60)
        } else { status.stringValue = "" }
        if !initial && sharing { return }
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
        toggle.title = sharing ? "停止共享" : "重新检测"
        if type != "qr" {
            let mark = type == "paired" ? "checkmark.circle.fill" : "qrcode.viewfinder"
            let image = NSImage(systemSymbolName: mark, accessibilityDescription: nil)
            icon.image = image?.withSymbolConfiguration(.init(pointSize: 84, weight: .light))
            icon.contentTintColor = type == "paired" ? .systemGreen : .systemOrange
        }
        switch type {
        case "choices":
            title.stringValue = "连接手机"
            let items = event["items"] as? [[String: String]] ?? []
            network.removeAllItems()
            for item in items {
                if let name = item["name"], let address = item["address"] {
                    network.addItem(withTitle: "\(name)   ·   \(address)")
                    network.lastItem?.representedObject = address
                }
            }
            android.title = "下载安卓端"
            android.isEnabled = network.numberOfItems > 0
            network.isHidden = network.numberOfItems == 0
            status.isHidden = !network.isHidden
            if network.isHidden {
                caption.stringValue = "请将 Mac 和手机连接到同一个可信 Wi-Fi，再重新检测网络。"
            } else {
                caption.stringValue = apk == nil
                    ? "仅在可信的同一局域网使用。连接为明文 HTTP，扫码的设备可查看会话、操作终端。"
                    : "请在同一可信网络使用，连接为明文 HTTP。\n配对后，手机可查看会话、操作终端。"
                toggle.title = "开启扫码"
            }
        case "qr":
            guard let value = event["url"] as? String, let image = Self.qr(value) else {
                return stop()
            }
            icon.contentTintColor = nil
            icon.image = image
            title.stringValue = "用手机相机扫码"
            caption.stringValue = "手机和 Mac 需连接同一网络。二维码仅限一台设备使用，请勿转发。关闭此窗口将取消扫码。"
        case "paired":
            title.stringValue = "已授权一台手机"
            caption.stringValue = "可关闭此面板继续工作。再次点击标题栏的手机图标可停止共享。关闭主窗口也会断开连接。"
        default:
            title.stringValue = type == "error" ? "暂时无法连接" : "未共享工作区"
            caption.stringValue = event["message"] as? String ?? "二维码和之前的连接均已失效。重新检测网络后可再次配对。"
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
