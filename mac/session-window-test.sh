#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'kill "$pid" 2>/dev/null || :; wait "$pid" 2>/dev/null || :; rm -rf "$tmp"' EXIT

# Synthetic visible messages only. This server has neither the workspace
# application nor access to any session API.
cat > "$tmp/source.html" <<'HTML'
<!doctype html><title>Loading</title>
<style>#session-window-open{position:fixed;inset:10px auto auto 10px;width:210px;height:40px}svg{width:14px}</style>
<details open id="session-menu"><summary>Menu</summary>
  <div class="session-options"><button id="active-rename">Rename</button></div>
</details>
<section id="chat-history">
  <article><div class="chat-message-body" id="question">safe question</div></article>
  <article><div class="chat-message-body" id="answer"><p><strong>Safe reply</strong> &lt;script&gt;bad()&lt;/script&gt;</p>
    <p><a href="/private">label only</a><button>ignore-me</button></p>
    <table><tbody><tr><td>Cell</td></tr></tbody></table>
  </div><details>approval text</details></article>
</section>
<script type="module">
import { activate } from '/extensions/session-window.mjs';
const q = document.querySelector('#question'), a = document.querySelector('#answer');
const session = { chat:true, id:'t1', harness:'codex', createdAt:15, cwd:'/A', state:'done', updatedAt:33, title:'<img src=private>' };
const view = window.view = { session, checked:{...session}, rendered:new Map([['q',q.parentElement],['a',a.parentElement]]),
  snapshot:{status:'ready',threadId:'00000000-0000-0000-0000-000000000001',
    trace:[{ status:'completed', promptId:'q', answerId:'a' }],messages:[
      {id:'q',role:'user',text:q.dataset.source=q.textContent},
      {id:'a',role:'assistant',text:a.dataset.source=a.textContent}
    ]}};
const controller = window.controller = new AbortController();
activate({ current: () => view, signal:controller.signal });
window.action = document.querySelector('#session-window-open');
document.title = action.hidden ? 'hidden' : 'ready';
</script>
HTML
node - "$tmp" <<'NODE' > "$tmp/port" &
const fs = require('node:fs'), root = process.argv[2];
require('node:http').createServer((req,res) => {
  if (req.url === '/') return res.writeHead(200,{'Content-Type':'text/html'}).end(fs.readFileSync(root+'/source.html'));
  if (['/extensions/session-window.mjs','/controls.mjs','/i18n.mjs','/english.mjs'].includes(req.url))
    return res.writeHead(200,{'Content-Type':'text/javascript'}).end(fs.readFileSync('../public'+req.url));
  fs.appendFileSync(root+'/unexpected', req.method+' '+req.url+'\n');
  res.writeHead(404).end();
}).listen(0,'127.0.0.1',function(){ console.log(this.address().port); });
NODE
pid=$!
cat SessionWindow.swift > "$tmp/main.swift"
cat >> "$tmp/main.swift" <<'SWIFT'

final class Handler: NSObject, WKScriptMessageHandler {
    var receiver: SessionWindow?
    var origin: URL!
    weak var source: WKWebView?
    var messages = 0
    @MainActor func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let source, WorkspaceBridge.allows(message, web: source, origin: origin) else { return }
        messages += 1
        receiver?.receive(message.body)
    }
}

extension SessionWindow {
    @MainActor static func check() {
        NSApplication.shared.setActivationPolicy(.prohibited)
        let handler = Handler()
        handler.origin = URL(string:"http://127.0.0.1:" + CommandLine.arguments[1] + "/")!
        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = .nonPersistent()
        cfg.userContentController.add(handler, contentWorld:.defaultClient, name:"sessionWindow")
        cfg.userContentController.addUserScript(WKUserScript(source:bridge,injectionTime:.atDocumentEnd,
                                                            forMainFrameOnly:true,in:.defaultClient))
        let box = NSWindow(contentRect:NSRect(x:0,y:0,width:640,height:480),styleMask:.borderless,backing:.buffered,defer:false)
        let main = WKWebView(frame:box.contentView!.bounds, configuration:cfg)
        box.contentView = main
        handler.source = main
        let panel = SessionWindow(source:main,language:.chinese)
        handler.receiver = panel
        func wait(_ label: String, _ predicate: () -> Bool) {
            let end = Date(timeIntervalSinceNow:8)
            while !predicate() {
                precondition(Date() < end, "WebKit timeout: " + label)
                RunLoop.current.run(until: Date(timeIntervalSinceNow:0.025))
            }
        }
        func js(_ web: WKWebView, _ snippet: String) -> String {
            var text: String?
            web.evaluateJavaScript(snippet) { value, error in
                precondition(error == nil, String(describing:error))
                text = value as? String ?? ""
            }
            wait("javascript") { text != nil }
            return text!
        }
        main.load(URLRequest(url:handler.origin))
        wait("fixture") { !main.isLoading && main.title == "ready" }
        precondition(js(main, "action.click();String(action.dataset.readKey || 'none')") == "none")
        precondition(handler.messages == 0)
        for type in [NSEvent.EventType.leftMouseDown,.leftMouseUp] {
            let click = NSEvent.mouseEvent(with:type,location:NSPoint(x:48,y:450),modifierFlags:[],
                timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:box.windowNumber,
                context:nil,eventNumber:1,clickCount:1,pressure:1)!
            if type == .leftMouseDown { main.mouseDown(with:click) } else { main.mouseUp(with:click) }
        }
        wait("trusted click") { handler.messages == 1 && panel.page?.isHidden == false && panel.page?.isLoading == false }
        guard let page = panel.page else { fatalError() }
        precondition(!page.configuration.websiteDataStore.isPersistent)
        precondition(!page.configuration.defaultWebpagePreferences.allowsContentJavaScript)
        precondition(page.configuration.userContentController.userScripts.isEmpty)
        precondition(page.url?.absoluteString == "about:blank")
        let valid = "String(document.querySelector('strong')?.textContent)+'|'+document.querySelector('td')?.textContent"
        precondition(js(page, valid) == "Safe reply|Cell")
        precondition(js(page, "String(document.querySelectorAll('button,script,a,img,iframe').length)") == "0")
        precondition(js(page, "String(document.body.textContent.includes('ignore-me')||document.body.textContent.includes('approval text'))") == "false")
        print("PASS real WKWebView gesture, isolated read-only Markdown, no UI / script / URL forwarding")
        panel.language = .english
        precondition(panel.window?.title.contains("Read only") == true)
        func refresh(_ valid: Bool) {
            panel.reload()
            wait("refresh") { panel.refresh?.isEnabled == true }
            precondition(panel.unavailable != valid)
        }
        for change in ["id:'t2'", "createdAt:16", "cwd:'/B'", "temporary:true", "revision:'different'", "archived:true"] {
            _ = js(main,"window.original = view.session;view.session={...original,\(change)};view.checked={...view.session};true")
            refresh(false)
            _ = js(main,"view.session=original;view.checked={...original};true")
        }
        _ = js(main, "view.snapshot.trace[0].status='inProgress';true")
        refresh(false)
        _ = js(main, "view.snapshot.trace[0].status='completed';view.snapshot.threadId='00000000-0000-0000-0000-000000000002';true")
        refresh(false)
        precondition(js(page, valid) == "Safe reply|Cell")
        _ = js(main, """
          view.snapshot.threadId='00000000-0000-0000-0000-000000000001';
          document.querySelector('strong').textContent='Updated';
          view.snapshot.messages[1].text=answer.dataset.source=answer.textContent;true
          """)
        refresh(true)
        precondition(js(page, valid) == "Updated|Cell")
        // A second explicit open must not reveal stale chat history when
        // the current answer is too large to transfer to the reader.
        _ = js(main,"view.snapshot.messages[1].text=answer.dataset.source='x'.repeat(270000);true")
        panel.receive(panel.key!)
        wait("empty reader") { panel.unavailable && panel.page?.isHidden == false }
        precondition(panel.page !== page && panel.page?.canGoBack == false)
        precondition(js(panel.page!, "String(document.body.textContent.includes('main window'))") == "true")
        _ = js(main, "controller.abort();true")
        wait("extension disabled") { panel.window == nil && panel.page == nil }
        precondition(js(main,"String(document.querySelector('#session-window-open')===null)") == "true")
        precondition(handler.messages == 2)
        panel.close()
        print("PASS stale identity, temporary/archive/handoff, same-ID reuse, refresh, language and teardown")
    }
}
@main struct Smoke {
    @MainActor static func main() { SessionWindow.check() }
}
SWIFT
xcrun swiftc -target "$(uname -m)-apple-macosx14.0" -parse-as-library Language.swift "$tmp/main.swift" -o "$tmp/check"
ulimit -c 0
"$tmp/check" "$(cat "$tmp/port")"
[[ ! -s "$tmp/unexpected" ]] || { cat "$tmp/unexpected"; exit 1; }
