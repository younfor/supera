#!/bin/bash
# Feed native NSEvents through WebKit and the isolated client. Capture the last
# step instead of launching a real browser or contacting any external URL.
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'kill "$pid" 2>/dev/null || :; wait "$pid" 2>/dev/null || :; rm -rf "$tmp"' EXIT
node - > "$tmp/port" <<'NODE' &
const fs = require('node:fs');
const files = new Map([
  ['/xterm.js', '../node_modules/@xterm/xterm/lib/xterm.js'],
  ['/xterm.css', '../node_modules/@xterm/xterm/css/xterm.css'],
  ['/terminal-links.mjs', '../public/terminal-links.mjs'],
]);
require('node:http').createServer((req,res) => {
  if (req.url === '/') return res.writeHead(200,{'Content-Type':'text/html'}).end(`<!doctype html>
    <link rel="stylesheet" href="/xterm.css"><style>body {margin:0}</style>
    <div class="terminal-surface" id="terminal-surface"></div><div class="rail-footer"></div>
    <script src="/xterm.js"></script><script type="module">
    import {attachTerminalLinks} from '/terminal-links.mjs';
    const term = new Terminal({cols:64, rows:6, fontSize:16});
    term.open(document.querySelector('.terminal-surface'));
    attachTerminalLinks(term);
    term.write('https://example.invalid/path\\r\\n\\x1b]8;;https://example.invalid/pr/4\\x07PR #4\\x1b]8;;\\x07',
      () => {document.title='ready'});
    </script>`);
  if (!files.has(req.url)) return res.writeHead(404).end();
  res.writeHead(200,{'Content-Type':req.url.endsWith('.css')?'text/css':'text/javascript'}).end(fs.readFileSync(files.get(req.url)));
}).listen(0,'127.0.0.1',function(){ console.log(this.address().port); });
NODE
pid=$!
sed -e '/^let delegate = SuperA()$/,$d' -e 's/NSWorkspace.shared.open(url)/opened.append(url.absoluteString)/' main.swift > "$tmp/main.swift"
cat >> "$tmp/main.swift" <<'SWIFT'
@MainActor private var opened: [String] = []
@main struct LinkTest {
    @MainActor static func main() throws {
        NSApplication.shared.setActivationPolicy(.prohibited)
        let host = SuperA()
        try host.checkLinks()
    }
}
private extension SuperA {
    @MainActor func checkLinks() throws {
        let box = NSWindow(contentRect:NSRect(x:0,y:0,width:800,height:400),styleMask:.borderless,backing:.buffered,defer:false)
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        web = WKWebView(frame:box.contentView!.bounds, configuration:config)
        box.contentView = web
        origin = URL(string:"http://127.0.0.1:" + CommandLine.arguments[1] + "/")!
        let controller = web.configuration.userContentController
        controller.add(self, contentWorld:.defaultClient, name:"terminalLink")
        controller.addUserScript(WKUserScript(source:try String(contentsOfFile:"window.js",encoding:.utf8),
            injectionTime:.atDocumentEnd,forMainFrameOnly:true,in:.defaultClient))
        func wait(_ label: String, _ condition: () -> Bool) {
            let end = Date(timeIntervalSinceNow:8)
            while !condition() {
                precondition(Date() < end, "WebKit timeout: " + label)
                RunLoop.current.run(until:Date(timeIntervalSinceNow:0.02))
            }
        }
        func js(_ source: String) -> String {
            var result: String?
            web.evaluateJavaScript(source) { value, error in
                precondition(error == nil, String(describing:error))
                result = value as? String ?? ""
            }
            wait("javascript") { result != nil }
            return result!
        }
        web.load(URLRequest(url:origin!))
        wait("fixture") { !self.web.isLoading && self.web.title == "ready" }
        precondition(js("typeof window.webkit?.messageHandlers?.terminalLink") == "undefined")
        for (row, url) in ["https://example.invalid/path", "https://example.invalid/pr/4"].enumerated() {
            let y = Double(js("String(document.querySelector('.xterm-screen').getBoundingClientRect().height / 6)"))! * (Double(row) + 0.5)
            // An offscreen window receives button events but not mouse tracking.
            // Position the hover only; synthetic clicks must never open a URL.
            let hover = js("""
            (() => {
              const screen = document.querySelector('.xterm-screen');
              for (const type of ['mousemove', 'mousedown', 'mouseup'])
                screen.dispatchEvent(new MouseEvent(type, {bubbles:true, clientX:18, clientY:\(y)}));
              return document.querySelector('.xterm').title;
            })()
            """)
            precondition(hover == url, "Row \(row), y=\(y), title=\(hover)")
            func send(_ type: NSEvent.EventType) {
                let event = NSEvent.mouseEvent(with:type,location:NSPoint(x:18,y:400-y),modifierFlags:[],
                    timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:box.windowNumber,
                    context:nil,eventNumber:1,clickCount:1,pressure:1)!
                if type == .leftMouseDown { web.mouseDown(with:event) } else { web.mouseUp(with:event) }
            }
            precondition(opened.count == row)
            send(.leftMouseDown)
            send(.leftMouseUp)
            wait("activation row \(row)") { opened.count > row }
            precondition(opened.count == row + 1 && opened.last == url)
        }
        controller.removeScriptMessageHandler(forName:"terminalLink",contentWorld:.defaultClient)
        print("PASS isolated WebKit terminal links: trusted bare and OSC 8 clicks, correct external targets")
    }
}
SWIFT
xcrun swiftc -parse-as-library -target "$(uname -m)-apple-macosx14.0" "$tmp/main.swift" \
  WorkspaceWindow.swift Language.swift Pairing.swift Updater.swift UpdateFeed.swift UpdateInstaller.swift RunPreview.swift SessionWindow.swift TaskNotifications.swift -o "$tmp/links"
ulimit -c 0
"$tmp/links" "$(cat "$tmp/port")"
