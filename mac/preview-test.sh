#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'kill "$pid" 2>/dev/null || :; wait "$pid" 2>/dev/null || :; rm -rf "$tmp"' EXIT
node -e '
  const server = require("node:http").createServer((req,res)=>{
    if (req.url === "/demo") return res.writeHead(302,{Location:"http://localhost:"+server.address().port+"/"}).end();
    res.writeHead(200,{"Content-Type":"text/html"});
    res.end("<title>Ready</title><script>document.title = window.webkit?.messageHandlers?.runPreview ? \"Unexpected bridge\" : localStorage.getItem(\"visit\") ? \"Reloaded\" : \"Local\";localStorage.setItem(\"visit\",\"1\");</script>");
  });
  server.listen(0,"127.0.0.1",()=>console.log(server.address().port));
' > "$tmp/port" &
pid=$!
cat > "$tmp/main.swift" <<'SWIFT'
import WebKit
import AppKit

@main struct PreviewTest {
    @MainActor static func wait(_ condition: () -> Bool) {
        let deadline = Date().addingTimeInterval(15)
        while !condition() {
            precondition(Date() < deadline, "Timed out waiting for WebKit")
            RunLoop.current.run(until: Date().addingTimeInterval(0.02))
        }
    }
    @MainActor static func main() {
        NSApplication.shared.setActivationPolicy(.prohibited)
        let local = "http://127.0.0.1:" + CommandLine.arguments[1]
        let port = Int(CommandLine.arguments[1])!
        func checked(_ address: String) -> URL? { RunPreview.address(address, excluding: 4317) }
        for sample in ["https://localhost:1024", "http://localhost:65535/", "http://127.0.0.1:8080/docs/zh-CN/index.html"] {
            precondition(checked(sample) != nil, sample)
        }
        let base = "http://localhost:5173"
        for suffix in ["/?", "/#", "/docs//", "//", "/docs/../", "/%64ocs", "/docs/token", "/index.html/",
                       "/app/app/app/app/app", "/foo", "/docs/?a", "/docs/#b", "@example.net", "/\n"] {
            precondition(checked(base + suffix) == nil, suffix)
        }
        for bad in ["http://127.1:5173/", "file:///etc", "http://localhost:4317", "http://localhost:1023",
                    "http://localhost:65536", "http://localhost:08080", "http://a@localhost:8080",
                    "http://localhost.example.net:9090", "https://[::1]:5173"] {
            precondition(checked(bad) == nil, bad)
        }
        precondition(RunPreview.address(local, excluding: port) == nil)
        var closed = 0
        for _ in 1...2 {
            let panel = RunPreview(checked(local + "/")!, language: .chinese) { closed += 1 }
            precondition(!panel.page.configuration.websiteDataStore.isPersistent)
            precondition(panel.page.configuration.userContentController.userScripts.isEmpty)
            wait { panel.page.title == "Local" && !panel.page.isLoading }
            panel.language = .english
            precondition(panel.window.title.contains("Live Preview"))
            panel.page.load(URLRequest(url: URL(string: local + "/demo")!))
            wait { !panel.page.isLoading }
            precondition(panel.page.url?.host != "localhost")
            panel.webViewWebContentProcessDidTerminate(panel.page)
            precondition(panel.page.isHidden)
            panel.reload()
            wait { panel.page.title == "Reloaded" && !panel.page.isLoading }
            precondition(!panel.page.isHidden)
            panel.window.close()
        }
        precondition(closed == 2)
        print("Live preview passed · loopback origin, fresh data stores, redirect, language, retry and teardown")
    }
}
SWIFT
xcrun swiftc -parse-as-library -target "$(uname -m)-apple-macosx14.0" \
    "$tmp/main.swift" Language.swift RunPreview.swift -o "$tmp/preview-check"
ulimit -c 0
"$tmp/preview-check" "$(cat "$tmp/port")"
