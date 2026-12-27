import Cocoa
import CoreImage

// Draw this only while the panel is visible. No bitmap files or animations.
private final class PairingDevices: NSView {
    var connected = false { didSet { needsDisplay = true } }

    override func draw(_ dirtyRect: NSRect) {
        let ink = NSColor.labelColor
        let accent = connected ? NSColor.systemGreen : .systemOrange
        func shape(_ rect: NSRect, _ radius: CGFloat, _ fill: NSColor, outline: Bool = false) {
            let path = NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius)
            fill.setFill()
            path.fill()
            if outline {
                ink.withAlphaComponent(0.45).setStroke()
                path.lineWidth = 2
                path.stroke()
            }
        }
        shape(NSRect(x: 12, y: 23, width: 121, height: 78), 8, ink.withAlphaComponent(0.045), outline: true)
        shape(NSRect(x: 2, y: 16, width: 141, height: 4), 2, ink.withAlphaComponent(0.48))
        NSApp.applicationIconImage.draw(in: NSRect(x: 49, y: 38, width: 48, height: 48))
        for index in 0..<3 {
            let x = 145 + CGFloat(index) * 10
            shape(NSRect(x: x, y: 54, width: 4, height: 4), 2, accent.withAlphaComponent(0.5 + CGFloat(index) * 0.24))
        }
        shape(NSRect(x: 181, y: 17, width: 42, height: 78), 9, accent.withAlphaComponent(0.08), outline: true)
        shape(NSRect(x: 196, y: 88, width: 12, height: 3), 1.5, ink.withAlphaComponent(0.4))
        let glyph = NSImage(systemSymbolName: connected ? "checkmark.circle" : "qrcode",
                            accessibilityDescription: nil)
        glyph?.withSymbolConfiguration(.init(paletteColors: [connected ? accent : ink.withAlphaComponent(0.63)]))?
            .draw(in: NSRect(x: 191, y: 45, width: 22, height: 22))
    }
}

final class Pairing: NSObject, NSWindowDelegate {
    let panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 388, height: 456),
                        styleMask: [.titled, .closable], backing: .buffered, defer: false)
    private let send: ([String: String]) -> Void
    private let network = NSPopUpButton()
    private let toggle = NSButton()
    private let android = NSButton()
    private let vpn = NSButton(checkboxWithTitle: "", target: nil, action: nil)
    private let link = NSTextField(labelWithString: "")
    private let copyButton = NSButton(title: "", target: nil, action: nil)
    private let openButton = NSButton(title: "", target: nil, action: nil)
    private var sharingURL: String?
    private var isVpnSharing = false
    private var linkCopied = false
    private var linkCopyReset: DispatchWorkItem?
    private let digest = NSTextField(labelWithString: "")
    private let devices = PairingDevices(frame: NSRect(x: 81, y: 233, width: 226, height: 116))
    private let icon = NSImageView()
    private let title = NSTextField(labelWithString: "")
    private let caption = NSTextField(wrappingLabelWithString: "")
    private let status = NSTextField(labelWithString: "")
    private(set) var state = "off"
    private var pending = false
    private var stopping = false
    private var previousNetwork: String?
    private var downloadAddress: String?
    private var downloadURL: String?
    private var downloadExpiry: TimeInterval = 0
    private var sharingExpiry: TimeInterval = 0
    private var copySucceeded: Bool?
    private var errorMessage: String?
    var onManualVpnToggle: ((Bool) -> Void)?
    var language: AppLanguage {
        didSet { refreshLabels() }
    }
    var vpnActive: Bool {
        state == "paired" && isVpnSharing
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
        devices.setAccessibilityElement(false)
        icon.imageScaling = .scaleProportionallyDown
        icon.frame = NSRect(x: 84, y: 128, width: 220, height: 220)
        icon.wantsLayer = true
        icon.layer?.cornerRadius = 13
        icon.layer?.cornerCurve = .continuous
        icon.layer?.masksToBounds = true
        icon.setAccessibilityElement(false)
        title.font = .systemFont(ofSize: 19, weight: .semibold)
        caption.font = .systemFont(ofSize: 13)
        caption.textColor = .secondaryLabelColor
        status.font = .monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        status.textColor = .secondaryLabelColor
        for field in [title, caption, status] { field.alignment = .center }
        network.frame = NSRect(x: 70, y: 80, width: 248, height: 32)
        network.target = self
        network.action = #selector(networkChanged)
        network.autoenablesItems = false
        digest.font = .monospacedSystemFont(ofSize: 11, weight: .regular)
        digest.alignment = .center
        digest.isSelectable = true
        digest.maximumNumberOfLines = 2
        digest.frame = NSRect(x: 24, y: 55, width: 340, height: 30)
        digest.setAccessibilityLabel("SHA-256")
        for button in [toggle, android] {
            button.bezelStyle = .rounded
            button.controlSize = .large
            button.target = self
        }
        toggle.action = #selector(change)
        android.action = #selector(androidAction)
        vpn.target = self
        vpn.action = #selector(vpnChanged)
        vpn.frame = NSRect(x: 24, y: 52, width: 340, height: 20)
        link.font = .monospacedSystemFont(ofSize: 12, weight: .regular)
        link.textColor = .linkColor
        link.alignment = .center
        link.lineBreakMode = .byTruncatingMiddle
        link.isSelectable = true
        link.frame = NSRect(x: 20, y: 80, width: 348, height: 18)
        for button in [copyButton, openButton] {
            button.bezelStyle = .rounded
            button.controlSize = .small
            button.target = self
            button.isHidden = true
        }
        copyButton.action = #selector(copyLink)
        openButton.action = #selector(openLink)
        copyButton.frame = NSRect(x: 96, y: 55, width: 92, height: 22)
        openButton.frame = NSRect(x: 196, y: 55, width: 96, height: 22)
        for item: NSView in [devices, icon, title, caption, network, status, digest, toggle, android, vpn, link, copyButton, openButton] { box.addSubview(item) }
        receive("off", [:])
    }

    func show(_ window: NSWindow) {
        // Raising the existing panel must not replace the user's selection.
        if panel.isVisible { return panel.makeKeyAndOrderFront(nil) }
        panel.setFrameOrigin(NSPoint(x: window.frame.midX - panel.frame.width / 2,
                                     y: window.frame.midY - panel.frame.height / 2))
        if state == "paired" {
            refreshCountdown()
        } else if !pending && !stopping && ["choices", "off", "error"].contains(state) {
            receive("checking", [:])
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
            if isVpnSharing { onManualVpnToggle?(false) }
            stop()
        } else if state == "choices" && (vpn.state == .on || !network.isHidden) {
            if vpn.state == .on { onManualVpnToggle?(true) }
            requestLink("start")
        } else {
            receive("checking", [:])
            send(["action": "list"])
        }
    }

    @objc private func vpnChanged() {
        // VPN mode needs a password that is only set from the desktop settings.
        networkChanged()
        refreshLabels()
    }

    @objc private func copyLink() {
        guard let value = sharingURL, panel.isVisible else { return }
        let board = NSPasteboard.general
        board.clearContents()
        linkCopied = board.setString(value, forType: .string)
        refreshLinkButtons()
        linkCopyReset?.cancel()
        if linkCopied {
            let work = DispatchWorkItem { [weak self] in
                guard let self else { return }
                self.linkCopied = false
                self.refreshLinkButtons()
            }
            linkCopyReset = work
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.8, execute: work)
        }
    }

    @objc private func openLink() {
        guard let value = sharingURL, panel.isVisible,
              let url = URL(string: value),
              let scheme = url.scheme, ["http", "https"].contains(scheme),
              url.host != nil else { return }
        NSWorkspace.shared.open(url)
    }

    private func refreshLinkButtons() {
        copyButton.title = linkCopied ? language("已复制", "Copied") : language("复制网址", "Copy URL")
        openButton.title = language("打开浏览器", "Open Browser")
        link.toolTip = language("可选中复制，或点击下方按钮复制/打开", "Select to copy, or use the buttons below")
    }

    @objc private func networkChanged() {
        guard state == "choices", !pending, !stopping else { return }
        network.isHidden = vpn.state == .on || network.numberOfItems == 0
        status.isHidden = !network.isHidden
        let selected = network.selectedItem?.representedObject is String
        android.isEnabled = selected && vpn.state == .off
        toggle.isEnabled = network.isHidden || selected
    }

    private func requestLink(_ action: String) {
        guard state == "choices", !pending, !stopping else { return }
        let address = network.selectedItem?.representedObject as? String
        var command = ["action": action]
        if vpn.state == .on {
            guard action == "start" else { return }
            command["vpn"] = "1"
        } else {
            guard let address else { return }
            command["address"] = address
        }
        pending = true
        network.isEnabled = false
        vpn.isEnabled = false
        toggle.isEnabled = false
        android.isEnabled = false
        downloadAddress = action == "download" ? address : nil
        refreshLabels()
        send(command)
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
        let scanning = download || state == "qr"
        devices.isHidden = scanning || state == "error"
        devices.connected = state == "paired"
        icon.isHidden = !devices.isHidden
        icon.layer?.backgroundColor = scanning ? NSColor.white.cgColor : nil
        icon.frame.origin.y = scanning ? 162 : 181
        title.frame = NSRect(x: 14, y: scanning ? 413 : 191, width: 360, height: 27)
        let hasLink = sharingURL != nil
        status.frame = NSRect(x: 14, y: scanning ? 390 : hasLink ? 102 : 85, width: 360, height: 19)
        caption.frame = NSRect(x: 24, y: download ? 84 : scanning ? 104 : hasLink ? 124 : 116,
                               width: 340, height: download ? 37 : scanning ? 54 : 63)
        digest.isHidden = !download
        android.isHidden = !twoButtons
        android.isBordered = download
        toggle.frame = twoButtons ? NSRect(x: download ? 22 : 198, y: 14, width: 168, height: 38)
                                  : NSRect(x: 101, y: 14, width: 186, height: 38)
        android.frame = NSRect(x: download ? 198 : 22, y: 14, width: 168, height: 38)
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
        let eventVpn = (event["vpn"] as? Bool) ?? ((event["vpn"] as? Int) == 1)
        let initial = state != type || ((downloading || type == "qr") && icon.image == nil)
            || (type == "paired" && (sharingURL != (event["url"] as? String) || isVpnSharing != eventVpn))
        state = type
        pending = false
        if downloading { return showDownload(event, initial: initial) }
        let sharing = type == "qr" || type == "paired"
        let expiry = (event["expiresAt"] as? Double ?? 0) / 1000
        // Closing a paired panel keeps sharing active. Ignore unchanged
        // one-second ticks until it is reopened, but always accept a new state.
        if !initial && type == "paired" && !panel.isVisible && expiry == sharingExpiry { return }
        sharingExpiry = expiry
        if !initial && sharing { return refreshCountdown() }
        errorMessage = type == "error" ? event["message"] as? String : nil
        downloadAddress = nil
        downloadURL = nil
        downloadExpiry = 0
        sharingURL = (type == "qr" || type == "paired") ? event["url"] as? String : nil
        isVpnSharing = type == "paired" && (eventVpn || vpn.state == .on)
        if isVpnSharing { vpn.state = .on }
        linkCopyReset?.cancel()
        linkCopied = false
        link.stringValue = sharingURL ?? ""
        link.isHidden = sharingURL == nil
        copyButton.isHidden = sharingURL == nil
        openButton.isHidden = sharingURL == nil
        copyButton.isEnabled = sharingURL != nil
        openButton.isEnabled = sharingURL != nil
        refreshLinkButtons()
        digest.stringValue = ""
        apk = type == "choices" ? APK(event) : nil
        layout(download: false, twoButtons: apk != nil)
        network.isEnabled = type == "choices"
        vpn.isEnabled = type == "choices"
        network.isHidden = true
        status.isHidden = false
        android.isEnabled = false
        toggle.isEnabled = type != "checking"
        if type == "error" {
            icon.image = NSImage(systemSymbolName: "wifi.exclamationmark", accessibilityDescription: nil)?
                .withSymbolConfiguration(.init(pointSize: 56, weight: .light))
            icon.contentTintColor = .secondaryLabelColor
        } else if type != "qr" {
            icon.image = nil
        }
        switch type {
        case "choices":
            let items = event["items"] as? [[String: String]] ?? []
            if let item = network.selectedItem, item.representedObject is String {
                previousNetwork = item.title
            }
            network.removeAllItems()
            for item in items {
                if let name = item["name"], let address = item["address"] {
                    network.addItem(withTitle: "\(name)   ·   \(address)")
                    network.lastItem?.representedObject = address
                }
            }
            network.isHidden = network.numberOfItems == 0
            if let previousNetwork, !network.isHidden {
                if let match = network.item(withTitle: previousNetwork) {
                    network.select(match)
                } else {
                    // A different LAN must be chosen explicitly after a wake
                    // or a network change. Never fall back to the first row.
                    network.insertItem(withTitle: "", at: 0)
                    network.item(at: 0)?.isEnabled = false
                    network.selectItem(at: 0)
                }
            }
            networkChanged()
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
        if state == "paired" && isVpnSharing {
            let hours = (left + 3599) / 3600
            status.stringValue = language("共享剩余约 \(hours) 小时", "About \(hours) hours of sharing left")
        } else if state == "paired" {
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
        network.setAccessibilityLabel(language("本机网络地址", "Mac network address"))
        refreshCountdown()
        refreshLinkButtons()
        toggle.title = language("重新检测", "Check Again")
        vpn.title = language("允许 VPN 访问（需在设置中设置密码）", "Allow VPN access (set a password in Settings)")
        vpn.isHidden = state != "choices"
        switch state {
        case "checking":
            title.stringValue = language("正在检查本机网络…", "Checking Local Network…")
            caption.stringValue = ""
        case "choices":
            title.stringValue = panel.title
            if let first = network.itemArray.first, first.representedObject == nil {
                first.title = language("请选择网络地址", "Choose a network address")
            }
            android.title = language("下载安卓端", "Get Android App")
            if vpn.state == .on {
                caption.stringValue = language("同一 VPN 内的设备可凭密码登录，登录有效期 7 天。\n请只在可信的 VPN 中开启。",
                    "Devices on the same VPN can sign in with the password for 7 days.\nOnly enable this on a trusted VPN.")
                toggle.title = language("开启 VPN 访问", "Start VPN Access")
            } else if network.isHidden {
                caption.stringValue = language("请将 Mac 和手机连接到同一个可信 Wi-Fi，再重新检测网络。",
                    "Connect your Mac and phone to the same trusted Wi-Fi network, then check again.")
            } else {
                caption.stringValue = language("手机可查看会话并操作终端。\nHTTP 连接未加密，请使用同一可信网络。",
                    "Your phone can read chats and control terminals. HTTP is unencrypted. Use a trusted network.")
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
            caption.stringValue = language("两台设备需在同一网络。配对码仅限一台设备，\n请勿转发。关掉窗口即可取消。",
                "Keep both devices on the same network. This code is for one device only. Don’t share it. Close this window to cancel.")
            toggle.title = language("停止共享", "Stop Sharing")
        case "paired" where isVpnSharing:
            title.stringValue = language("VPN 访问已开启", "VPN Access On")
            caption.stringValue = language("在浏览器输入下方地址并输入密码即可登录。\n关窗仍保持开启，息屏不断连，按 ⇧⌘M 可停止。",
                "Open the address below in a browser and enter the password.\nStays on with screen off. Press ⇧⌘M to stop.")
            toggle.title = language("停止共享", "Stop Sharing")
        case "paired":
            title.stringValue = language("手机已连接", "Phone Connected")
            caption.stringValue = language("iPhone 可在 Safari 分享菜单中添加到主屏幕。\n关窗仍保持连接，按 ⇧⌘M 可停止共享。",
                "iPhone · Safari → Share → Add to Home Screen.\nClosing keeps sharing on. Press ⇧⌘M to stop.")
            toggle.title = language("停止共享", "Stop Sharing")
        case "error":
            title.stringValue = language("暂时无法连接", "Couldn’t Connect")
            caption.stringValue = language.pairingError(errorMessage)
        default:
            title.stringValue = language("未共享工作区", "Sharing Is Off")
            caption.stringValue = language("二维码和之前的连接均已失效。重新检测网络后可再次配对。",
                "The previous code and connection have expired. Check your network to pair again.")
        }
        if pending {
            title.stringValue = downloadAddress == nil ? language("正在创建配对码…", "Preparing Pairing Code…")
                                                      : language("正在生成下载链接…", "Preparing Download…")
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
