#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

source ./build.sh
unset SUPERA_PREVIEW SUPERA_PREVIEW_BUILD
write_bundle_info Info.plist "$tmp/default.plist"
cmp Info.plist "$tmp/default.plist"
SUPERA_PREVIEW=1 write_bundle_info Info.plist "$tmp/preview.plist"
[[ $(plutil -extract SuperAPreview raw -o - "$tmp/preview.plist") == true ]]
SUPERA_PREVIEW=1 SUPERA_PREVIEW_BUILD=107 write_bundle_info Info.plist "$tmp/numbered.plist"
[[ $(plutil -extract SuperAPreviewBuild raw -o - "$tmp/numbered.plist") == 107 ]]
for bad in '0' '009' '-1' 'A1' '1.2' '1000000000'; do
  if SUPERA_PREVIEW=1 SUPERA_PREVIEW_BUILD=$bad write_bundle_info Info.plist "$tmp/$bad.plist" 2>/dev/null; then exit 1; fi
done
SUPERA_PREVIEW=0 SUPERA_PREVIEW_BUILD=107 write_bundle_info Info.plist "$tmp/stable.plist"
cmp Info.plist "$tmp/stable.plist"
if SUPERA_PREVIEW=unexpected write_bundle_info Info.plist "$tmp/invalid.plist" 2>/dev/null; then exit 1; fi

# Local fixtures only. Nothing is fetched or opened on the test machine.
cat > "$tmp/main.swift" <<'SWIFT'
import AppKit
import CryptoKit

// Repeated menu clicks during a scheduled request reuse its eventual result.
var scheduled = UpdateCheck.idle
precondition(scheduled.request(background: true) == .start)
precondition(scheduled.request(background: true) == .ignore && scheduled == .automatic)
precondition(scheduled.request(background: false) == .promote && scheduled == .manual)
precondition(scheduled.request(background: false) == .ignore)
precondition(scheduled.request(background: true) == .ignore && scheduled == .manual)
scheduled = .idle
precondition(scheduled.request(background: false) == .start && scheduled == .manual)
precondition(scheduled.request(background: false) == .ignore)

let payload = Data("test disk image".utf8)
let hash = SHA256.hash(data: payload).map { String(format: "%02x", $0) }.joined()
let digest = "sha256:" + hash

func fixture(_ version: String = "v0.10.0", arch: String = "arm64",
             change: [String: Any] = [:], asset: [String: Any] = [:], copies: Int = 1) -> Data {
    let name = "SuperA-\(arch).dmg"
    let item: [String: Any] = ["name": name, "state": "uploaded", "size": payload.count,
        "browser_download_url": "\(SuperARelease.repository)/download/\(version)/\(name)", "digest": digest]
    let release: [String: Any] = [
        "tag_name": version, "html_url": "\(SuperARelease.repository)/tag/\(version)",
        "draft": false, "prerelease": false,
        "assets": Array(repeating: item.merging(asset) { _, v in v }, count: copies)]
    return try! JSONSerialization.data(withJSONObject: release.merging(change) { _, v in v })
}

func rejected(_ fn: () throws -> Void) {
    do { try fn(); fatalError("Accepted invalid update") } catch {}
}
func invalid(_ data: Data) {
    rejected { _ = try SuperARelease.parse(data, current: "0.2.0", arch: "arm64") }
}

func metadata(_ code: Int, _ url: URL = SuperARelease.latest) throws {
    try SuperARelease.validateMetadataResponse(HTTPURLResponse(url: url, statusCode: code,
        httpVersion: nil, headerFields: nil)!)
}
try metadata(200)
let feed = SuperARelease.feed
let response = HTTPURLResponse(url: feed, statusCode: 200, httpVersion: nil, headerFields: nil)!
try SuperARelease.validateMetadataResponse(response, expected: feed)
rejected { try SuperARelease.validateMetadataResponse(response) }
rejected { try metadata(200, feed) }
do {
    try metadata(404)
    fatalError("A private or preview-only repository must not report that the app is up to date")
} catch UpdateFailure.noPublicRelease {}
// An Android-only release should not prompt a Mac install or suggest a network failure.
do {
    _ = try SuperARelease.parse(fixture("android-v0.2.4", asset: ["name": "SuperA.apk"]), current: "0.2.0")
    fatalError("Unexpected Mac update from an Android tag")
} catch UpdateFailure.noPublicRelease {}
for bad in [fixture("android-v0.2"), fixture("android-v0.2.4", change: ["html_url": "https://example.org"])] {
    do {
        _ = try SuperARelease.parse(bad, current: "0.2.0")
        fatalError("Accepted invalid Android release metadata")
    } catch UpdateFailure.invalidRelease {}
}
for code in [401, 403, 429, 500] {
    do { try metadata(code); fatalError("Unexpected successful status") }
    catch UpdateFailure.invalidRelease {}
}
do { try metadata(404, URL(string: "https://example.org/")!); fatalError("Unexpected origin") }
catch UpdateFailure.invalidRelease {}

let promoted = try SuperARelease.parse(fixture("v0.2.0"), current: "0.2.0", preview: true, arch: "arm64")
precondition(promoted?.version == "0.2.0" && promoted?.digest == hash)
let older = try SuperARelease.parse(fixture("v0.1.9"), current: "0.2.0", preview: true, arch: "arm64")
precondition(older == nil)
for bad in [fixture("v0.2.0", change: ["prerelease": true]), fixture("v0.2.0-preview.1"),
            fixture("v0.2.0", asset: ["digest": NSNull()]), fixture("v0.2.0", arch: "x86_64")] {
    rejected { _ = try SuperARelease.parse(bad, current: "0.2.0", preview: true, arch: "arm64") }
}
let release = try SuperARelease.parse(fixture(), current: "0.2.0", arch: "arm64")!
precondition(release.version == "0.10.0" && release.digest == hash)
let intel = try SuperARelease.parse(fixture(arch: "x86_64"), current: "0.2.0", arch: "x86_64")
precondition(intel?.name == "SuperA-x86_64.dmg")
for v in ["v0.2.0", "v0.1.99"] {
    let result = try SuperARelease.parse(fixture(v), current: "0.2.0", arch: "arm64")
    precondition(result == nil)
}
for v in ["1.0.0", "v0.10.00", "v1", "v1.2", "v1.2.3.4", "v1.2.-1", "v2.2.3-beta", "v1.2.3+4"] {
    invalid(fixture(v))
}
invalid(fixture(change: ["prerelease": true]))
invalid(fixture(change: ["draft": true]))
invalid(fixture(change: ["html_url": "https://github.com/fork/supera/releases/tag/v0.10.0"]))
invalid(fixture(arch: "x86_64"))
invalid(fixture(copies: 2))
invalid(fixture(copies: 0))
for bad in ["", "sha1:" + hash, digest + "0", "sha256:" + String(repeating: "g", count: 64)] {
    invalid(fixture(asset: ["digest": bad]))
}
invalid(fixture(asset: ["digest": NSNull()]))
invalid(fixture(asset: ["size": 0]))
invalid(fixture(asset: ["size": Int.max]))
invalid(fixture(asset: ["state": "open"]))
invalid(fixture(asset: ["browser_download_url": release.url.absoluteString + "?ref=other"]))
invalid(fixture(asset: ["browser_download_url": "https://evil.example/file.dmg"]))
let suffix = "/github-production-release-asset/1/abc?signature=value"
precondition(SuperARelease.isAssetHost(URL(string: "https://release-assets.githubusercontent.com" + suffix)!))
for base in ["http://objects.githubusercontent.com", "https://objects.githubusercontent.com.evil.test",
             "https://objects.githubusercontent.com:999", "https://user@objects.githubusercontent.com",
             "https://api.github.com", "https://objects.githubusercontent.com/untrusted"] {
    precondition(!SuperARelease.isAssetHost(URL(string: base + suffix)!))
}

let disk = URL(fileURLWithPath: CommandLine.arguments[1]).appendingPathComponent(release.name)
try payload.write(to: disk)
try release.verify(disk)
try release.markDownload(disk)
let marked = try disk.resourceValues(forKeys: [.quarantinePropertiesKey]).quarantineProperties
precondition(marked != nil)
try Data(repeating: 0, count: payload.count).write(to: disk)
rejected { try release.verify(disk) }
try Data().write(to: disk)
rejected { try release.verify(disk) }
// Exercise native buttons off screen. A composing Return cannot approve.
Task { @MainActor in
    _ = NSApplication.shared
    let updater = SuperAUpdater()
    for en in [false, true] {
        updater.language = en ? .english : .chinese
        for action in ["Download", "Install and Relaunch", "Open Disk Image"] {
            let alert = updater.confirmation("SuperA", "Download", action: action, later: true)
            precondition(!alert.window.isVisible && alert.buttons.map(\.title) == [action, en ? "Later" : "稍后"])
            precondition(alert.buttons[1].keyEquivalent == "\u{1b}" && alert.buttons[0].keyEquivalent.isEmpty)
            precondition(alert.window.defaultButtonCell == nil)
        }
    }
    print("Update checks passed · native prompts, availability, preview promotion, version, release, architecture, redirects, hash and quarantine")
    exit(0)
}
RunLoop.main.run()
exit(1)
SWIFT

xcrun swiftc -target "$(uname -m)-apple-macosx14.0" Updater.swift UpdateFeed.swift UpdateInstaller.swift Language.swift "$tmp/main.swift" -o "$tmp/check-updates"
"$tmp/check-updates" "$tmp"
