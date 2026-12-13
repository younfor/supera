#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -r "$tmp"' EXIT

# Use only synthetic GitHub metadata. No network, downloads, GUI or user defaults.
cat > "$tmp/main.swift" <<'SWIFT'
import Foundation

typealias Row = [String: Any]
let arm = "arm64", intel = "x86_64"
let hash = String(repeating: "ab", count: 32)
func row(_ tag: String, _ arch: String = arm, draft: Bool = false, preview: Bool? = nil,
         changes: Row = [:], copies: Int = 1) -> Row {
    let name = "SuperA-\(arch).dmg"
    let asset: Row = ["name": name, "state": "uploaded", "size": 1048576, "digest": "sha256:" + hash,
                      "browser_download_url": "\(SuperARelease.repository)/download/\(tag)/\(name)"]
    return ["tag_name": tag, "draft": draft, "prerelease": preview ?? tag.contains("-preview."),
            "html_url": "\(SuperARelease.repository)/tag/\(tag)",
            "assets": Array(repeating: asset.merging(changes) { _, next in next }, count: copies)]
}
func feed(_ rows: [Row]) -> Data { try! JSONSerialization.data(withJSONObject: rows) }
func check(_ rows: [Row], _ expected: String?, arch: String = arm, build: Int = 99) throws {
    let result = try SuperARelease.candidate(feed(rows), current: "0.2.0", previewBuild: build, arch: arch)
    precondition(result?.version == expected)
    if let result {
        precondition(result.name == "SuperA-\(arch).dmg" && result.digest == hash && result.size == 1048576)
        precondition(result.url.absoluteString == "https://github.com/younfor/supera/releases/download/v\(result.version)/\(result.name)")
    }
}
func invalid(_ data: Data, current: String = "0.2.0", run: Int = 99, arch: String = arm) throws {
    do {
        _ = try SuperARelease.candidate(data, current: current, previewBuild: run, arch: arch)
        fatalError("Invalid release feed was accepted")
    } catch UpdateFailure.invalidRelease {}
}

let candidate = row("v0.2.0-preview.101")
let stable = row("v0.2.0")
let mixed = [row("android-v99.9.0"), row("v9.0.0", draft: true),
             row("v0.2.0-preview.102", intel), row("v0.2.0-preview.9"), candidate, row("v0.2.0-preview.100")]
try check(mixed, "0.2.0-preview.101")
try check(mixed.reversed(), "0.2.0-preview.101")
try check(mixed, "0.2.0-preview.102", arch: intel)
try check(mixed, nil, build: 101)
// One release ships both Mac builds and the mobile installer.
var universal = candidate
let intelAsset = row("v0.2.0-preview.101", intel)["assets"] as! [Row]
let other = row("v0.2.0-preview.101", changes: ["name": "SuperA-debug.apk", "digest": NSNull()])
universal["assets"] = intelAsset + (other["assets"] as! [Row]) + (candidate["assets"] as! [Row])
try check([universal], "0.2.0-preview.101", arch: arm)
try check([universal], "0.2.0-preview.101", arch: intel)
let native = try SuperARelease.candidate(feed([universal]), current: "0.2.0", previewBuild: 99)
precondition(native?.name == "SuperA-\(SuperARelease.architecture).dmg")
try check([candidate] + Array(repeating: row("android-v2.0.0"), count: 19), "0.2.0-preview.101")
try check([row("v0.1.9"), row("v0.1.99-preview.567"), row("v0.2.0-preview.99")], nil)
try check(mixed + [stable], "0.2.0")
try check([stable, candidate], "0.2.0", build: Int.max)
try check([row("v0.10.0-preview.1"), row("v0.9.99"), stable], "0.10.0-preview.1")
try check([row("v1.0.0"), row("v0.99.99-preview.999")], "1.0.0")
let invalidTags = ["0.3.0", "v0.3", "v0.03.0", "v0.3.0-beta", "v0.3.0-preview.",
    "v0.3.0-preview.0", "v0.3.0-preview.-1", "v0.3.0-preview.+4", "v0.3.0-preview.04",
    "v0.3.0-preview.4-preview.5", "v0.3.0-preview.5+test", "v0.3.0-preview.999999999999999999999999"]
try check(invalidTags.map { row($0) } + [row("v0.3.0", preview: true),
          row("v0.4.0-preview.4", preview: false), candidate], "0.2.0-preview.101")
for missing in [[], [row("android-v1.0.0")], [row("v0.4.0", intel)], [row("v0.4.0", draft: true)]] {
    do {
        _ = try SuperARelease.candidate(feed(missing), current: "0.2.0", previewBuild: 99, arch: arm)
        fatalError("No compatible Mac build must not be reported as up to date")
    } catch UpdateFailure.noPublicRelease {}
}

let tag = "v0.2.0-preview.103"
var offsite = row(tag)
offsite["html_url"] = "https://example.org/tag/\(tag)"
try invalid(feed([candidate, offsite]))
try invalid(feed([candidate, row(tag, copies: 2)]))
let download = "\(SuperARelease.repository)/download/\(tag)/SuperA-arm64.dmg"
let badAssets: [Row] = [
    ["state": "open"], ["size": 0], ["size": 536_870_913], ["digest": NSNull()],
    ["digest": "sha256:" + hash.uppercased()], ["digest": "sha1:" + hash],
    ["browser_download_url": download + "?next=other"],
    ["browser_download_url": download.replacingOccurrences(of: "arm64", with: "x86_64")],
    ["browser_download_url": download.replacingOccurrences(of: tag, with: "v0.2.0")],
]
for change in badAssets { try invalid(feed([candidate, row(tag, changes: change)])) }
try invalid(Data("{}".utf8))
try invalid(Data(repeating: 32, count: 2_000_001))
try invalid(feed(Array(repeating: candidate, count: 21)))
try invalid(feed([candidate]), current: "0.2.0-preview.1")
try invalid(feed([candidate]), run: 0)
try invalid(feed([candidate]), run: -1)
try invalid(feed([candidate]), arch: "i386")
print("Preview feed passed · versions, promotion, channel, architecture and release metadata")
SWIFT

xcrun swiftc -target "$(uname -m)-apple-macosx14.0" Language.swift Updater.swift UpdateFeed.swift UpdateInstaller.swift \
  "$tmp/main.swift" -o "$tmp/check-feed"
"$tmp/check-feed"
