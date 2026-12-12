import Cocoa
import CoreImage

final class Pairing: NSObject, NSWindowDelegate {
    let panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 360, height: 421),
                        styleMask: [.titled, .closable], backing: .buffered, defer: false)
    private let send: ([String: String]) -> Void
    private let network = NSPopUpButton()
    private let toggle = NSButton()
    private let icon = NSImageView()
    private let title = NSTextField(labelWithString: "")
    private let caption = NSTextField(wrappingLabelWithString: "")
    private let status = NSTextField(labelWithString: "")
    private var state = "off"
    private var pending = false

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
        caption.frame = NSRect(x: 26, y: 91, width: 308, height: 66)
        caption.font = .systemFont(ofSize: 13)
        caption.textColor = .secondaryLabelColor
        status.font = .monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        status.textColor = .secondaryLabelColor
        status.frame = NSRect(x: 15, y: 70, width: 330, height: 20)
        for field in [title, caption, status] { field.alignment = .center }
        network.frame = NSRect(x: 73, y: 63, width: 214, height: 32)
        toggle.frame = NSRect(x: 87, y: 17, width: 186, height: 38)
        toggle.bezelStyle = .rounded
        toggle.controlSize = .large
        toggle.target = self
        toggle.action = #selector(change)
        for item: NSView in [icon, title, caption, network, status, toggle] { box.addSubview(item) }
        receive("off", [:])
    }

    func show(_ window: NSWindow) {
        if !panel.isVisible {
            panel.setFrameOrigin(NSPoint(x: window.frame.midX - panel.frame.width / 2,
                                         y: window.frame.midY - panel.frame.height / 2))
        }
        panel.makeKeyAndOrderFront(nil)
        send(["action": "list"])
    }

    func windowWillClose(_ notification: Notification) {
        if state == "qr" || pending { send(["action": "stop"]) }
        icon.image = nil
    }

    @objc private func change() {
        if state == "qr" || state == "paired" {
            send(["action": "stop"])
        } else if state == "choices", let address = network.selectedItem?.representedObject as? String {
            toggle.isEnabled = false
            pending = true
            send(["action": "start", "address": address])
        } else {
            send(["action": "list"])
        }
    }

    func receive(_ type: String, _ event: [String: Any]) {
        let initial = state != type || icon.image == nil
        state = type
        pending = false
        if type == "qr" && !panel.isVisible { send(["action": "stop"]); return }
        let sharing = type == "qr" || type == "paired"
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
        if sharing {
            let end = (event["expiresAt"] as? Double ?? 0) / 1000
            let left = max(0, Int(ceil(end - Date().timeIntervalSince1970)))
            let format = type == "qr" ? "%01d:%02d 后失效" : "%02d:%02d 后自动断开"
            status.stringValue = String(format: format, left / 60, left % 60)
        } else { status.stringValue = "" }
        if !initial && sharing { return }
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
            network.isHidden = items.isEmpty
            status.isHidden = !items.isEmpty
            if items.isEmpty {
                caption.stringValue = "请将 Mac 和手机连接到同一个可信 Wi-Fi，再重新检测网络。"
            } else {
                caption.stringValue = "仅在可信的同一局域网使用。连接为明文 HTTP，扫码的设备可查看会话、操作终端。"
                toggle.title = "开启扫码"
            }
        case "qr":
            guard let value = event["url"] as? String, let image = Self.qr(value) else {
                send(["action": "stop"])
                return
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
