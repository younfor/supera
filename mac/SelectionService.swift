import AppKit

// An app-local Edit command can be removed completely. A service advertised
// through NSServices would stay listed in other apps even when disabled.
@MainActor
final class SelectionService: NSObject, NSMenuItemValidation {
    typealias Transfer = (String, @escaping (Bool) -> Void) -> Void
    private let transfer: Transfer
    private weak var menu: NSMenu?
    private var item: NSMenuItem?
    private var pending = false
    private var read = { NSPasteboard.general.pasteboardItems }
    private var respond: (NSAlert) -> NSApplication.ModalResponse = { $0.runModal() }
    var language: AppLanguage { didSet { item?.title = title } }
    var enabled = false { didSet { if oldValue != enabled { syncItem() } } }

    init(language: AppLanguage, transfer: @escaping Transfer) {
        self.language = language
        self.transfer = transfer
    }

    func attach(to menu: NSMenu) {
        self.menu = menu
        syncItem()
    }

    private var title: String {
        language("从剪贴板带入草稿…", "Draft from Clipboard…")
    }

    private func syncItem() {
        if let item { item.menu?.removeItem(item) }
        item = nil
        guard enabled, let menu else { return }
        let entry = NSMenuItem(title: title, action: #selector(preview(_:)), keyEquivalent: "")
        entry.target = self
        menu.addItem(entry)
        item = entry
    }

    func validateMenuItem(_ menuItem: NSMenuItem) -> Bool {
        enabled && !pending && menuItem === item && menuItem.menu === menu && NSApp.modalWindow == nil
    }

    private func text() -> String? {
        // Inspect advertised types only after the user invokes the menu.
        // Never ask for file contents, concealed values, HTML or rich text.
        guard let items = read(), items.count == 1, let source = items.first,
              !source.types.contains(.fileURL),
              !source.types.contains(.init("org.nspasteboard.ConcealedType")),
              !source.types.contains(.init("org.nspasteboard.TransientType")),
              source.types.contains(.string) else { return nil }
        return source.string(forType: .string)
    }

    private func notice(_ detail: String) {
        let alert = NSAlert()
        alert.messageText = language("未带入草稿", "Draft Not Added")
        alert.informativeText = detail
        alert.addButton(withTitle: language("好", "OK"))
        _ = respond(alert)
    }

    private func confirm(_ text: String) -> Bool {
        let alert = NSAlert()
        alert.messageText = language("带入主输入框？", "Add to the Main Composer?")
        alert.informativeText = language("只填入空白草稿。请在主窗口核对会话后手动发送。",
            "Only an empty draft can accept this text. Review the conversation before sending it yourself.")
        let box = NSScrollView(frame: NSRect(x: 0, y: 0, width: 360, height: 134))
        box.borderType = .bezelBorder
        box.hasVerticalScroller = true
        box.autohidesScrollers = true
        let view = NSTextView(frame: NSRect(origin: .zero, size: box.contentSize))
        view.isEditable = false
        view.isRichText = false
        view.importsGraphics = false
        view.isVerticallyResizable = true
        view.isHorizontallyResizable = false
        view.autoresizingMask = .width
        view.textContainer?.widthTracksTextView = true
        view.textContainerInset = NSSize(width: 6, height: 9)
        view.font = .systemFont(ofSize: 13)
        view.textColor = .textColor
        view.string = text
        view.setAccessibilityLabel(language("草稿预览", "Draft Preview"))
        box.documentView = view
        alert.accessoryView = box
        alert.addButton(withTitle: language("带入草稿", "Add to Draft"))
        alert.addButton(withTitle: language("取消", "Cancel")).keyEquivalent = "\u{1b}"
        return respond(alert) == .alertFirstButtonReturn
    }

    @objc private func preview(_ sender: NSMenuItem) {
        guard validateMenuItem(sender) else { return }
        guard let raw = text(), raw.rangeOfCharacter(from: .whitespacesAndNewlines.inverted) != nil else {
            return notice(language("请先复制一段普通文本。", "Copy some plain text first."))
        }
        guard raw.utf16.count <= 60_000 else {
            return notice(language("文本过长，请选取较短的内容。", "Copy a shorter selection."))
        }
        let value = raw.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
        guard !value.unicodeScalars.contains(where: {
            ($0.value < 32 && $0.value != 9 && $0.value != 10) || (127...159).contains($0.value)
        }) else {
            return notice(language("文本含有无法显示的控制字符。", "The text contains hidden control characters."))
        }
        guard confirm(value), validateMenuItem(sender) else { return }
        pending = true
        transfer(value) { [weak self, weak sender] accepted in
            guard let self else { return }
            self.pending = false
            if !accepted, self.enabled, self.item === sender {
                self.notice(self.language("请检查主窗口。输入框需为空，并且当前会话可用。",
                                          "Check that the main composer is empty and the conversation is available."))
            }
        }
    }
}
