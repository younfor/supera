import AppKit
import Carbon.HIToolbox

// Carbon delivers only the registered shortcut. No keyboard monitor, event
// tap, accessibility permission or pasted keystrokes.
private final class DraftShortcut {
    private var key: EventHotKeyRef?
    private var handler: EventHandlerRef?
    private let action: () -> Void
    private let identifier = EventHotKeyID(signature: 0x53554144, id: 1) // SUAD

    private init(_ action: @escaping () -> Void) { self.action = action }

    static func bind(_ action: @escaping () -> Void) -> (() -> Void)? {
        let shortcut = DraftShortcut(action)
        guard shortcut.install() else { return nil }
        return { shortcut.remove() }
    }

    private func install() -> Bool {
        let target = GetApplicationEventTarget()
        var type = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        let installed = InstallEventHandler(target, { _, event, pointer in
            guard let pointer, let event else { return OSStatus(eventNotHandledErr) }
            let owner = Unmanaged<DraftShortcut>.fromOpaque(pointer).takeUnretainedValue()
            var received = EventHotKeyID()
            let result = GetEventParameter(event, EventParamName(kEventParamDirectObject),
                                           EventParamType(typeEventHotKeyID), nil,
                                           MemoryLayout<EventHotKeyID>.size, nil, &received)
            guard result == noErr, received.signature == owner.identifier.signature,
                  received.id == owner.identifier.id else { return OSStatus(eventNotHandledErr) }
            owner.action()
            return noErr
        }, 1, &type, Unmanaged.passUnretained(self).toOpaque(), &handler)
        guard installed == noErr else { return false }
        return RegisterEventHotKey(UInt32(kVK_Space), UInt32(optionKey | shiftKey), identifier,
                                   target, OptionBits(kEventHotKeyExclusive), &key) == noErr
    }

    private func remove() {
        if let key { UnregisterEventHotKey(key); self.key = nil }
        if let handler { RemoveEventHandler(handler); self.handler = nil }
    }

    deinit { remove() }
}

private final class DraftPanel: NSPanel {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }

    let editor = NSTextView(frame: .zero)
    let titleLabel = NSTextField(labelWithString: "SuperA")
    let placeholder = NSTextField(labelWithString: "")
    let hint = NSTextField(wrappingLabelWithString: "")
    let done = NSButton(title: "", target: nil, action: nil)
    let dismiss = NSButton(image: NSImage(systemSymbolName: "xmark", accessibilityDescription: nil)!,
                           target: nil, action: nil)

    init() {
        super.init(contentRect: NSRect(x: 0, y: 0, width: 512, height: 180),
                   styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        isReleasedWhenClosed = false
        isRestorable = false
        isExcludedFromWindowsMenu = true
        isFloatingPanel = true
        level = .floating
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .transient, .ignoresCycle]
        hidesOnDeactivate = false
        becomesKeyOnlyIfNeeded = false
        isMovableByWindowBackground = true
        isOpaque = false
        backgroundColor = .clear
        hasShadow = true
        let surface = NSVisualEffectView(frame: contentView!.bounds)
        surface.material = .popover
        surface.state = .active
        surface.wantsLayer = true
        surface.layer?.cornerRadius = 17
        surface.layer?.cornerCurve = .continuous
        surface.layer?.masksToBounds = true
        contentView = surface

        let mark = NSImageView(image: NSImage(systemSymbolName: "square.and.pencil", accessibilityDescription: nil)!)
        mark.contentTintColor = .systemOrange
        titleLabel.font = .systemFont(ofSize: 13, weight: .semibold)
        titleLabel.setContentHuggingPriority(.defaultLow, for: .horizontal)
        dismiss.isBordered = false
        dismiss.contentTintColor = .secondaryLabelColor
        dismiss.target = self
        dismiss.action = #selector(hideDraft)
        let header = NSStackView(views: [mark, titleLabel, dismiss])
        header.distribution = .fill
        header.spacing = 7

        editor.isRichText = false
        editor.importsGraphics = false
        editor.allowsUndo = true
        editor.usesFontPanel = false
        editor.drawsBackground = false
        editor.isAutomaticTextReplacementEnabled = false
        editor.isAutomaticDashSubstitutionEnabled = false
        editor.isAutomaticQuoteSubstitutionEnabled = false
        editor.isAutomaticSpellingCorrectionEnabled = false
        editor.isContinuousSpellCheckingEnabled = false
        editor.isAutomaticLinkDetectionEnabled = false
        editor.isAutomaticDataDetectionEnabled = false
        editor.isHorizontallyResizable = false
        editor.isVerticallyResizable = true
        editor.autoresizingMask = [.width]
        editor.textContainer?.widthTracksTextView = true
        editor.textContainer?.lineFragmentPadding = 0
        editor.font = .systemFont(ofSize: 16)
        editor.textColor = .labelColor
        placeholder.font = editor.font
        placeholder.textColor = .placeholderTextColor
        let scroll = NSScrollView()
        scroll.drawsBackground = false
        scroll.autohidesScrollers = true
        scroll.hasVerticalScroller = true
        scroll.documentView = editor
        initialFirstResponder = editor

        hint.font = .systemFont(ofSize: 12)
        hint.setContentHuggingPriority(.defaultLow, for: .horizontal)
        hint.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        done.bezelStyle = .rounded
        done.controlSize = .large
        let footer = NSStackView(views: [hint, done])
        footer.distribution = .fill
        footer.spacing = 12
        for view in [header, placeholder, scroll, footer] as [NSView] {
            surface.addSubview(view)
            view.translatesAutoresizingMaskIntoConstraints = false
            view.leadingAnchor.constraint(equalTo: surface.leadingAnchor, constant: 18).isActive = true
            view.trailingAnchor.constraint(equalTo: surface.trailingAnchor, constant: -18).isActive = true
        }
        NSLayoutConstraint.activate([
            header.topAnchor.constraint(equalTo: surface.topAnchor, constant: 13),
            mark.widthAnchor.constraint(equalToConstant: 17),
            dismiss.widthAnchor.constraint(equalToConstant: 22),
            dismiss.heightAnchor.constraint(equalToConstant: 22),
            scroll.topAnchor.constraint(equalTo: header.bottomAnchor, constant: 13),
            placeholder.topAnchor.constraint(equalTo: scroll.topAnchor),
            footer.topAnchor.constraint(equalTo: scroll.bottomAnchor, constant: 12),
            footer.bottomAnchor.constraint(equalTo: surface.bottomAnchor, constant: -14),
        ])
    }

    @objc func hideDraft() { orderOut(nil) }

    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        let modifiers = event.modifierFlags.intersection([.command, .option, .control, .shift])
        if modifiers == .command {
            switch Int(event.keyCode) {
            case kVK_Return, kVK_ANSI_KeypadEnter:
                if !editor.hasMarkedText(), !event.isARepeat { done.performClick(nil) }
                return true
            case kVK_ANSI_W:
                hideDraft()
                return true
            default: break
            }
        }
        return super.performKeyEquivalent(with: event)
    }

    override func cancelOperation(_ sender: Any?) { hideDraft() }
}

@MainActor final class QuickDraft: NSObject, NSTextViewDelegate, NSWindowDelegate {
    typealias Transfer = (String, @escaping (Bool) -> Void) -> Void
    var language: AppLanguage { didSet { localize() } }
    private let transfer: Transfer
    private var panel: DraftPanel?
    private var pending: UUID?
    private static let maxLength = 60_000 // Match the WebKit transfer limit in WorkspaceTools.
    private var failed = false
    private var unbind: (() -> Void)?
    var enabled: Bool { unbind != nil }

    // Injectable boundaries let tests exercise the lifecycle without actually
    // taking a global key, ordering a window front or answering a system alert.
    private var bind = DraftShortcut.bind
    private var respond: (NSAlert) -> NSApplication.ModalResponse = { $0.runModal() }
    private func prompt(_ title: String, _ detail: String, _ discard: String?) -> Bool {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = detail
        if let discard {
            alert.addButton(withTitle: language("取消", "Cancel"))
            alert.addButton(withTitle: discard).hasDestructiveAction = true
        } else {
            alert.addButton(withTitle: language("知道了", "OK"))
        }
        return respond(alert) == .alertSecondButtonReturn
    }

    init(language: AppLanguage, transfer: @escaping Transfer) {
        self.language = language
        self.transfer = transfer
    }

    @discardableResult func setEnabled(_ value: Bool) -> Bool {
        guard enabled != value else { return true }
        if value {
            unbind = bind { [weak self] in self?.show() }
            guard enabled else {
                _ = prompt(language("快捷键不可用", "Shortcut unavailable"),
                           language("无法注册 ⌥⇧空格。请检查其他应用的快捷键后重试。",
                                    "Could not register ⌥⇧Space. Check for conflicting shortcuts and try again."), nil)
                return false
            }
            return true
        }
        if pending != nil {
            _ = prompt(language("正在传递草稿", "Transferring draft"),
                       language("请稍后再关闭。", "Try turning it off again in a moment."), nil)
            return false
        }
        if let panel, !panel.editor.string.isEmpty,
           !prompt(language("关闭快速草稿？", "Turn off Quick Draft?"),
                   language("悬浮窗里的草稿将被清除，主输入框不受影响。",
                            "This clears the floating draft. Your main composer is unaffected."),
                   language("清除并关闭", "Clear and Turn Off")) { return false }
        shutdown()
        return true
    }

    func shutdown() {
        unbind?()
        unbind = nil
        pending = nil
        failed = false
        panel?.delegate = nil
        panel?.editor.delegate = nil
        panel?.hideDraft()
        clearText()
        panel = nil
    }

    private func prepare() -> DraftPanel {
        if let panel { return panel }
        let view = DraftPanel()
        view.delegate = self
        view.editor.delegate = self
        view.done.target = self
        view.done.action = #selector(submit)
        panel = view
        localize()
        return view
    }

    func show() {
        guard enabled, NSApp.modalWindow == nil else { return }
        let view = prepare()
        if !view.isVisible, let screen = NSScreen.screens.first(where: { $0.frame.contains(NSEvent.mouseLocation) }) ?? NSScreen.main {
            let area = screen.visibleFrame
            let width = min(512, max(320, area.width - 36))
            view.setFrame(NSRect(x: area.midX - width / 2, y: area.midY - 52, width: width, height: 180).integral, display: false)
        }
        view.makeKeyAndOrderFront(nil)
        view.makeFirstResponder(view.editor)
    }

    private func localize() {
        guard let view = panel else { return }
        view.title = language("SuperA 快速草稿", "SuperA Quick Draft")
        view.titleLabel.stringValue = view.title
        view.placeholder.stringValue = language("先记下想说的内容…", "Start a draft…")
        view.editor.setAccessibilityLabel(view.title)
        view.dismiss.toolTip = language("隐藏并保留草稿 (Esc)", "Hide and keep draft (Esc)")
        view.dismiss.setAccessibilityLabel(view.dismiss.toolTip)
        view.done.title = language("带回输入框  ⌘↩", "Add to Composer  ⌘↩")
        refresh()
    }

    private func refresh() {
        guard let view = panel else { return }
        view.placeholder.isHidden = !view.editor.string.isEmpty
        let tooLong = view.editor.string.utf16.count > Self.maxLength
        view.done.isEnabled = pending == nil && !tooLong && view.editor.string.rangeOfCharacter(from: .whitespacesAndNewlines.inverted) != nil
        view.hint.textColor = (failed || tooLong) ? .systemOrange : .secondaryLabelColor
        if pending != nil {
            view.hint.stringValue = language("正在带回主窗口…", "Returning to the main window…")
        } else if tooLong {
            view.hint.stringValue = language("草稿过长，请缩短后再试。", "Draft too long. Shorten it to continue.")
        } else if failed {
            view.hint.stringValue = language("草稿已保留。请检查主窗口，输入框需为空。",
                                             "Draft kept. Check that the main composer is empty.")
        } else {
            view.hint.stringValue = language("保留为草稿，不会发送。Esc 隐藏。", "Draft only. Esc hides and keeps it.")
        }
    }

    private func clearText() {
        guard let editor = panel?.editor else { return }
        editor.breakUndoCoalescing()
        editor.string = ""
        editor.undoManager?.removeAllActions()
    }

    @objc private func submit() {
        guard enabled, pending == nil, let view = panel, !view.editor.hasMarkedText() else { return }
        let original = view.editor.string
        guard original.utf16.count <= Self.maxLength,
              !original.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        let ticket = UUID()
        pending = ticket
        failed = false
        view.editor.isEditable = false
        refresh()
        transfer(original) { [weak self] accepted in
            DispatchQueue.main.async {
                guard let self, self.pending == ticket, let view = self.panel else { return }
                self.pending = nil
                view.editor.isEditable = true
                self.failed = !accepted
                if accepted && view.editor.string == original {
                    self.clearText()
                    view.hideDraft()
                } else if view.isKeyWindow {
                    view.makeFirstResponder(view.editor)
                }
                self.refresh()
            }
        }
    }

    func textDidChange(_ notification: Notification) {
        failed = false
        refresh()
    }

    func textView(_ textView: NSTextView, doCommandBy selector: Selector) -> Bool {
        if selector == #selector(NSResponder.cancelOperation(_:)), !textView.hasMarkedText() {
            panel?.hideDraft()
            return true
        }
        return false
    }

    func windowDidResignKey(_ notification: Notification) {
        if pending == nil && panel?.isVisible == true { panel?.hideDraft() }
    }
}
