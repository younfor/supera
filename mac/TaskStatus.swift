import AppKit

/// A presentation of the last workspace snapshot. No timers, session identities
/// or terminal commands cross this boundary.
@MainActor
final class TaskStatus: NSObject {
    private struct Snapshot: Equatable {
        let running, waiting, failed: Int
        let attention: Bool

        var needsInput: Bool { waiting > 0 || failed > 0 }
        var symbol: String { needsInput ? "bell.badge" : running > 0 ? "play.circle" : "tray" }
        var badge: String {
            // The urgent count takes precedence. Bound the addition as well as
            // the width it can occupy alongside other items in the menu bar.
            let number = needsInput ? min(100, waiting) + min(100, failed) : running
            return number > 99 ? "99+" : number > 0 ? String(number) : ""
        }
    }

    var language: AppLanguage {
        didSet { if oldValue != language { render() } }
    }
    private let openWorkspace: () -> Void
    private let showAttention: () -> Void
    private let makeItem: @MainActor (NSMenu) -> NSStatusItem?
    private var snapshot: Snapshot?
    private var item: NSStatusItem?
    private var menu: NSMenu?

    init(language: AppLanguage, makeItem: @escaping @MainActor (NSMenu) -> NSStatusItem? = { menu in
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        item.menu = menu
        return item
    }, openWorkspace: @escaping () -> Void, showAttention: @escaping () -> Void) {
        self.language = language
        self.makeItem = makeItem
        self.openWorkspace = openWorkspace
        self.showAttention = showAttention
        super.init()
    }

    func update(running: Int, waiting: Int, failed: Int, attention: Bool) {
        guard running >= 0, waiting >= 0, failed >= 0 else { close(); return }
        let next = Snapshot(running: running, waiting: waiting, failed: failed, attention: attention)
        guard next != snapshot else { return }
        snapshot = next
        render()
    }

    func close() {
        snapshot = nil
        menu?.cancelTrackingWithoutAnimation()
        menu = nil
        if let item {
            item.menu = nil
            NSStatusBar.system.removeStatusItem(item)
            self.item = nil
        }
    }

    @objc private func open(_ sender: NSMenuItem) {
        guard snapshot != nil, sender.menu === menu else { return }
        openWorkspace()
    }

    @objc private func review(_ sender: NSMenuItem) {
        guard let snapshot, snapshot.attention, snapshot.needsInput, sender.menu === menu else { return }
        showAttention()
    }

    private func createMenu() -> NSMenu {
        let menu = NSMenu(title: "SuperA")
        menu.minimumWidth = 206
        menu.autoenablesItems = false
        for symbol in ["", "play.circle", "hourglass", "exclamationmark.circle"] {
            let row = menu.addItem(withTitle: "", action: nil, keyEquivalent: "")
            row.isEnabled = false
            if !symbol.isEmpty { row.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil) }
        }
        menu.addItem(.separator())
        menu.addItem(withTitle: "", action: #selector(open(_:)), keyEquivalent: "").target = self
        menu.addItem(withTitle: "", action: #selector(review(_:)), keyEquivalent: "").target = self
        return menu
    }

    private func render() {
        guard let snapshot else { return }
        let rows = [
            (language("运行中", "Running"), snapshot.running),
            (language("等待输入", "Waiting for input"), snapshot.waiting),
            (language("失败", "Failed"), snapshot.failed),
        ]
        let summary = (["SuperA"] + rows.map { "\($0.0) \($0.1)" }).joined(separator: " · ")
        let menu = self.menu ?? createMenu()
        let items = menu.items
        items[0].title = language("SuperA · 任务中心", "SuperA · Tasks")
        let style = NSMutableParagraphStyle()
        style.tabStops = [NSTextTab(textAlignment: .right, location: 146)]
        for (offset, (label, count)) in rows.enumerated() {
            let row = items[offset + 1]
            let text = "\(label)\t\(count)"
            row.title = text
            row.attributedTitle = NSAttributedString(string: text, attributes: [
                .paragraphStyle: style,
                .font: NSFont.monospacedDigitSystemFont(ofSize: NSFont.systemFontSize, weight: .regular)
            ])
            row.setAccessibilityLabel("\(label) \(count)")
        }
        items[5].title = language("打开工作区", "Open Workspace")
        items[6].title = language("查看待处理", "View Pending Tasks")
        items[6].isHidden = !snapshot.attention
        items[6].isEnabled = snapshot.attention && snapshot.needsInput

        if self.menu == nil {
            self.menu = menu
            self.item = makeItem(menu)
        }
        if let button = item?.button {
            button.image = NSImage(systemSymbolName: snapshot.symbol, accessibilityDescription: nil)
            button.imagePosition = snapshot.badge.isEmpty ? .imageOnly : .imageLeading
            button.title = snapshot.badge
            button.font = .monospacedDigitSystemFont(ofSize: NSFont.systemFontSize(for: .small), weight: .medium)
            button.toolTip = summary
            button.setAccessibilityLabel(summary)
        }
    }
}
