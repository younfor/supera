#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
cleanup() {
  for file in "$tmp/service.swift" "$tmp/check"; do
    if [[ -f "$file" ]]; then unlink "$file"; fi
  done
  rmdir "$tmp"
}
trap cleanup EXIT

# Extend a temporary copy. Never install a menu, register Services, display a
# dialog or read from the system pasteboard. All test items stay in memory.
cat SelectionService.swift > "$tmp/service.swift"
cat >> "$tmp/service.swift" <<'SWIFT'

private extension SelectionService {
    @MainActor static func check() {
        let edit = NSMenu()
        var reads = 0, confirmations = 0, warnings = 0
        var approve = false
        var fixture: [NSPasteboardItem]?
        var transfers: [String] = []
        var reply: ((Bool) -> Void)?
        var expected = ""
        let service = SelectionService(language: .chinese) { text, response in
            transfers.append(text)
            reply = response
        }
        service.read = { reads += 1; return fixture }
        service.respond = { alert in
            if let box = alert.accessoryView as? NSScrollView {
                let preview = box.documentView as! NSTextView
                precondition(!preview.isEditable && !preview.isRichText && preview.string == expected)
                precondition(box.hasVerticalScroller && alert.buttons.count == 2)
                precondition(alert.buttons.last?.keyEquivalent == "\u{1b}")
                confirmations += 1
                return approve ? .alertFirstButtonReturn : .alertSecondButtonReturn
            }
            precondition(alert.buttons.count == 1)
            warnings += 1
            return .alertFirstButtonReturn
        }
        func sample(_ text: String, _ extra: String? = nil) -> NSPasteboardItem {
            let value = NSPasteboardItem()
            precondition(value.setString(text, forType: .string))
            if let extra { precondition(value.setString("marker", forType: .init(extra))) }
            return value
        }
        service.attach(to: edit)
        precondition(!service.enabled && edit.items.isEmpty && reads == 0)
        service.enabled = true
        service.enabled = true
        let first = edit.items.first!
        precondition(first.title == "从剪贴板带入草稿…" && edit.items.count == 1)
        precondition(first.target === service && first.keyEquivalent.isEmpty && service.validateMenuItem(first))
        service.language = .english
        precondition(first.title == "Draft from Clipboard…")
        let next = NSMenu()
        service.attach(to: next)
        let entry = next.items.first!
        next.update()
        service.preview(first)
        precondition(edit.items.isEmpty && !service.validateMenuItem(first) && reads == 0)
        for items in [[], [sample("  \n")], [sample("a"), sample("b")], [sample("file", "public.file-url")],
                      [sample("protected", "org.nspasteboard.ConcealedType")],
                      [sample("transient", "org.nspasteboard.TransientType")],
                      [sample("control\u{1b}")], [sample(String(repeating: "x", count: 59_999) + "👋")]] {
            fixture = items
            service.preview(entry)
        }
        precondition(reads == 8 && warnings == 8 && confirmations == 0 && transfers.isEmpty)
        expected = "  第一行\n\tSecond « > <script> »\n"
        fixture = [sample("  第一行\r\n\tSecond « > <script> »\r")]
        service.preview(entry)
        precondition(confirmations == 1 && transfers.isEmpty, "Cancel must not transfer")
        approve = true
        service.preview(entry)
        service.preview(entry)
        precondition(transfers == [expected] && reads == 10 && !service.validateMenuItem(entry))
        reply?(false)
        precondition(warnings == 9 && service.validateMenuItem(entry))
        expected = String(repeating: "ab\n", count: 20_000)
        fixture = [sample(expected)]
        service.preview(entry)
        reply?(true)
        precondition(transfers.last == expected && warnings == 9 && confirmations == 3)
        service.enabled = false
        service.preview(entry)
        precondition(next.items.isEmpty && reads == 11 && transfers.count == 2)
    }
}

@main struct Check {
    @MainActor static func main() {
        NSApplication.shared.setActivationPolicy(.prohibited)
        SelectionService.check()
        print("Clipboard draft passed · menu lifecycle, plain text, preview and explicit transfer")
    }
}
SWIFT
xcrun swiftc -target "$(uname -m)-apple-macosx14.0" Language.swift "$tmp/service.swift" -o "$tmp/check"
"$tmp/check"

node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import { activate } from '../public/extensions/selection-service.mjs';
const controller = new AbortController();
let ready = false, modal = false;
const input = {
  value: '', maxLength: 60000, getClientRects: () => [{}],
  setRangeText(value) { this.value = value; },
  dispatchEvent(e) { assert.equal(e.type, 'input'); this.edits++; },
  focus() {}, edits: 0,
};
globalThis.window = {};
window.top = window;
globalThis.location = { hostname: 'example.invalid' };
globalThis.document = {
  getElementById(id) { assert.equal(id, 'route-draft'); return input; },
  querySelector(selector) { return modal && selector === 'dialog[open]'; },
};
const context = { signal: controller.signal, editor: () => ready };
activate(context);
assert.equal(window.superaInsertSelectionDraft, undefined);
location.hostname = '127.0.0.1';
activate(context);
const insert = window.superaInsertSelectionDraft;
assert.equal(insert('no recipient'), false);
ready = true;
modal = true;
assert.equal(insert('blocked by modal'), false);
modal = false;
for (const text of [null, {}, '  ', 'x'.repeat(60001), 'x\x1b']) assert.equal(insert(text), false);
assert.equal(insert('  text\r\n<em>👋</em>'), true);
assert.equal(insert('do not overwrite'), false);
assert.equal(input.value, '  text\n<em>👋</em>');
controller.abort();
input.value = '';
assert.equal(window.superaInsertSelectionDraft, undefined);
assert.equal(insert('stale'), false);
assert.equal(input.edits, 1);
console.log('Clipboard draft page passed · local, empty, one edit, no send');
JS
