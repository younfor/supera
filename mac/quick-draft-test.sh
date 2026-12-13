#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# Extend the test copy only. The shortcut registration and alerts below are
# fakes, and the real AppKit panel stays off screen for the entire test.
cat QuickDraft.swift > "$tmp/DraftCheck.swift"
cat >> "$tmp/DraftCheck.swift" <<'SWIFT'

private extension QuickDraft {
    @MainActor static func test() async {
        var messages: [String] = []
        var replies: [(Bool) -> Void] = []
        let draft = QuickDraft(language: .chinese) { text, result in
            messages.append(text)
            replies.append(result)
        }
        var binds = 0, unbinds = 0, busy = true, alerts = [String]()
        var discard = false
        draft.bind = { _ in
            binds += 1
            if busy { return nil }
            return { unbinds += 1 }
        }
        draft.respond = { alert in
            alerts.append(alert.messageText)
            if alert.buttons.count == 2 {
                precondition(alert.buttons[1].hasDestructiveAction)
                precondition(alert.buttons[0].title == draft.language("取消", "Cancel"))
            }
            return discard ? .alertSecondButtonReturn : .alertFirstButtonReturn
        }
        precondition(!draft.enabled && draft.setEnabled(false) && binds == 0 && draft.panel == nil)
        precondition(!draft.setEnabled(true) && alerts.last == "快捷键不可用" && !draft.enabled)
        precondition(draft.panel == nil && unbinds == 0)
        busy = false
        precondition(draft.setEnabled(true) && draft.setEnabled(true) && binds == 2 && draft.enabled)
        precondition(draft.panel == nil, "Do not allocate a window until first use")
        let view = draft.prepare()
        let editor = view.editor
        precondition(view.canBecomeKey && !view.canBecomeMain && !view.isVisible && !view.isRestorable)
        precondition(view.styleMask.contains(.nonactivatingPanel))
        precondition(!editor.isRichText && editor.allowsUndo && !view.done.isEnabled && !view.placeholder.isHidden)
        for language in [AppLanguage.chinese, .english] {
            draft.language = language
            precondition(view.done.title == language("带回输入框  ⌘↩", "Add to Composer  ⌘↩"))
            for width: CGFloat in [512, 390] {
                view.setContentSize(NSSize(width: width, height: 180))
                view.contentView!.layoutSubtreeIfNeeded()
                precondition(editor.enclosingScrollView!.bounds.height > 35)
                precondition(editor.bounds.width > width - 80)
                precondition(view.done.frame.width > 90 && view.hint.frame.width > 120)
                precondition(view.titleLabel.frame.minX < 30)
                precondition(view.dismiss.frame.maxX > width - 40 && view.done.frame.maxX > width - 40)
            }
        }
        editor.string = " \n "
        draft.submit()
        precondition(messages.isEmpty)
        editor.string = ""
        editor.setMarkedText("拼", selectedRange: NSRange(location: 1, length: 0),
                             replacementRange: NSRange(location: 0, length: 0))
        precondition(editor.hasMarkedText())
        draft.submit()
        precondition(messages.isEmpty, "Never transfer an incomplete composition")
        editor.unmarkText()
        draft.clearText()
        editor.string = String(repeating: "a", count: 59_999) + "🌟"
        draft.refresh()
        draft.submit()
        precondition(!view.done.isEnabled && view.hint.stringValue.contains("too long") && messages.isEmpty)
        precondition(editor.string.utf16.count == 60_001, "Long text should never be truncated")
        draft.clearText()

        let text = "  你好 👋\n  line two\n"
        editor.insertText(text, replacementRange: NSRange(location: 0, length: 0))
        editor.breakUndoCoalescing()
        editor.undoManager?.undo()
        precondition(editor.string.isEmpty)
        editor.undoManager?.redo()
        precondition(editor.string == text)
        draft.refresh()
        precondition(view.done.isEnabled && view.placeholder.isHidden)
        precondition(draft.textView(editor, doCommandBy: #selector(NSResponder.cancelOperation(_:))))
        precondition(editor.string == text && messages.isEmpty, "Escape lost a draft or triggered a transfer")
        precondition(!draft.setEnabled(false) && draft.enabled && editor.string == text)
        precondition(alerts.last == "Turn off Quick Draft?" && unbinds == 0)

        // Deliver the key equivalent to this offscreen panel only.
        let commandReturn = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: .command,
            timestamp: 1, windowNumber: view.windowNumber, context: nil, characters: "\r",
            charactersIgnoringModifiers: "\r", isARepeat: false, keyCode: UInt16(kVK_Return))!
        precondition(view.performKeyEquivalent(with: commandReturn))
        precondition(messages == [text])
        draft.submit()
        precondition(messages == [text] && !editor.isEditable && !view.done.isEnabled)
        precondition(!draft.setEnabled(false) && alerts.last == "Transferring draft")
        replies[0](false)
        await drain()
        precondition(editor.string == text && editor.isEditable && view.done.isEnabled)
        precondition(view.hint.stringValue.contains("Draft kept"))
        draft.language = .chinese
        precondition(view.hint.stringValue.contains("草稿已保留"))
        draft.submit()
        replies[0](true)
        await drain()
        precondition(draft.pending != nil && editor.string == text, "A stale result changed the next transfer")
        replies[1](true)
        await drain()
        precondition(messages == [text, text] && editor.string.isEmpty && !view.done.isEnabled)
        precondition(editor.undoManager?.canUndo != true && !view.isVisible)

        editor.string = "before"
        draft.submit()
        editor.string = "different"
        replies[2](true)
        await drain()
        precondition(editor.string == "different", "A late acknowledgement erased edited text")
        discard = true
        precondition(draft.setEnabled(false) && !draft.enabled && unbinds == 1)
        precondition(editor.string.isEmpty && draft.panel == nil && alerts.last == "关闭快速草稿？")
        precondition(draft.setEnabled(true))
        let final = draft.prepare()
        final.editor.string = "closing"
        draft.submit()
        draft.shutdown()
        draft.shutdown()
        replies.last!(false)
        await drain()
        precondition(unbinds == 2 && !draft.enabled && final.editor.string.isEmpty && draft.panel == nil)
        precondition(!NSApp.windows.contains { $0.isVisible })
    }

    @MainActor static func drain() async {
        await withCheckedContinuation { next in
            DispatchQueue.main.async { next.resume() }
        }
    }
}

@main struct DraftCheck {
    @MainActor static func main() async {
        NSApplication.shared.setActivationPolicy(.prohibited)
        await QuickDraft.test()
        print("Quick Draft passed (mock shortcut, hidden AppKit panel)")
    }
}
SWIFT
xcrun swiftc -parse-as-library -target "$(uname -m)-apple-macosx14.0" \
    "$tmp/DraftCheck.swift" Language.swift -o "$tmp/check"
ulimit -c 0
"$tmp/check"
