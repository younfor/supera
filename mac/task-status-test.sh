#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
cleanup() {
  for file in "$tmp/check.swift" "$tmp/test"; do
    if [[ -f "$file" ]]; then unlink "$file"; fi
  done
  rmdir "$tmp"
}
trap cleanup EXIT

# Test the real NSMenu tree and action guards off screen. The injected factory
# captures the menu without registering an NSStatusItem in the user's menu bar.
cat TaskStatus.swift > "$tmp/check.swift"
cat >> "$tmp/check.swift" <<'SWIFT'

private extension TaskStatus {
    static func check() {
        var menus = [NSMenu]()
        var opened = 0, reviewed = 0
        let center = TaskStatus(language: .chinese, makeItem: { menu in
            menus.append(menu)
            return nil
        }, openWorkspace: { opened += 1 }, showAttention: { reviewed += 1 })

        func send(_ row: NSMenuItem) {
            precondition(NSApp.sendAction(row.action!, to: row.target, from: row))
        }

        center.close()
        precondition(menus.isEmpty)
        center.update(running: 0, waiting: 0, failed: 0, attention: false)
        let menu = menus[0]
        let rows = menu.items
        precondition(rows.count == 7 && !menu.autoenablesItems)
        precondition(rows.prefix(4).allSatisfy { $0.action == nil && !$0.isEnabled })
        precondition(rows[4].isSeparatorItem && rows[5].isEnabled)
        precondition(rows[5].title == "打开工作区" && rows[6].title == "查看待处理")
        precondition(rows[6].isHidden && !rows[6].isEnabled)
        precondition(center.snapshot?.badge == "" && center.snapshot?.symbol == "tray")
        send(rows[5])
        send(rows[6])
        precondition(opened == 1 && reviewed == 0)

        center.update(running: 24, waiting: 0, failed: 0, attention: true)
        precondition(!rows[6].isHidden && !rows[6].isEnabled)
        precondition(center.snapshot?.badge == "24")
        send(rows[6])
        precondition(reviewed == 0)
        for _ in 0...3 { center.update(running: 24, waiting: 2, failed: 3, attention: true) }
        precondition(center.snapshot?.badge == "5")
        precondition(menus.count == 1 && rows[6].isEnabled)
        precondition(rows[1...3].map(\.title) == ["运行中\t24", "等待输入\t2", "失败\t3"])
        precondition(rows[1...3].allSatisfy { $0.image != nil && $0.attributedTitle?.string == $0.title })
        send(rows[6])
        precondition(reviewed == 1)

        center.language = .english
        precondition(menus.count == 1 && menu.items.elementsEqual(rows, by: { $0 === $1 }))
        precondition(rows[1...3].map(\.title) == ["Running\t24", "Waiting for input\t2", "Failed\t3"])
        precondition(rows[5].title == "Open Workspace" && rows[6].title == "View Pending Tasks")
        center.update(running: 0, waiting: 0, failed: 1, attention: false)
        precondition(center.snapshot?.badge == "1" && !rows[6].isEnabled && rows[6].isHidden)
        send(rows[6])
        precondition(reviewed == 1)
        center.update(running: 99, waiting: 0, failed: 0, attention: true)
        precondition(center.snapshot?.badge == "99")
        center.update(running: .max, waiting: .max, failed: .max, attention: true)
        precondition(center.snapshot?.badge == "99+")

        center.close()
        center.close()
        center.language = .chinese
        precondition(center.snapshot == nil && center.menu == nil && menus.count == 1)
        send(rows[5])
        send(rows[6])
        center.update(running: 0, waiting: 1, failed: 0, attention: true)
        precondition(menus.count == 2 && menus[1] !== menu)
        send(rows[5])
        send(rows[6])
        precondition(opened == 1 && reviewed == 1)
        send(menus[1].items[6])
        precondition(reviewed == 2)
        center.update(running: -1, waiting: 1, failed: 0, attention: true)
        precondition(center.menu == nil)
    }
}

@main struct Test {
    @MainActor static func main() {
        NSApplication.shared.setActivationPolicy(.prohibited)
        TaskStatus.check()
        print("Menu bar tasks passed · counts, localized rows, guarded navigation and cleanup")
    }
}
SWIFT
xcrun swiftc -parse-as-library -target "$(uname -m)-apple-macosx14.0" \
  "$tmp/check.swift" Language.swift -o "$tmp/test"
ulimit -c 0
"$tmp/test"
