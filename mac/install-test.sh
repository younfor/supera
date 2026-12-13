#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
umask 077

# Everything below lives in a disposable fake home. No disk image is
# mounted, no update is fetched, and neither application is launched.
app="$tmp/Applications/SuperA.app"
mkdir -p "$app/Contents/MacOS"
cp Info.plist "$app/Contents/Info.plist"
plutil -replace CFBundleShortVersionString -string 0.1.0 "$app/Contents/Info.plist"
echo 'int main(void) {return 0;}' | xcrun clang -x c - -o "$app/Contents/MacOS/SuperA"
codesign --force --sign - "$app"
cp -R "$app" "$tmp/candidate.app"
plutil -replace CFBundleShortVersionString -string 0.2.0 "$tmp/candidate.app/Contents/Info.plist"
codesign --force --sign - "$tmp/candidate.app"

# Exercise private helpers without adding test flags to the shipping binary.
cat UpdateInstaller.swift > "$tmp/main.swift"
cat >> "$tmp/main.swift" <<'SWIFT'

extension UpdateInstaller {
    @MainActor static func test(_ root: URL) throws {
        func reject(_ label: String, _ operation: () throws -> Void) {
            do { try operation(); fatalError("accepted invalid \(label)") } catch {}
        }
        let app = root.appendingPathComponent("Applications/SuperA.app")
        let base = app.deletingLastPathComponent()
        let folder = UUID()
        let stage = base.appendingPathComponent(".SuperA-backup-" + folder.uuidString)
        let next = stage.appendingPathComponent("SuperA.app")
        try fm.createDirectory(at: stage, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        try fm.moveItem(at: root.appendingPathComponent("candidate.app"), to: next)
        try checkLocation(app, home: root)
        reject("arbitrary application directory") { try checkLocation(next, home: root) }
        guard chmod(base.path, 0o777) == 0 else { throw Failure.unavailable }
        reject("unsafe install directory") { try checkLocation(app, home: root) }
        guard chmod(base.path, 0o700) == 0 else { throw Failure.unavailable }
        let name = "SuperA-\(SuperARelease.architecture).dmg"
        let disk = root.appendingPathComponent(name)
        func release(_ version: String, _ repository: String = SuperARelease.repository) -> SuperARelease {
            let url = URL(string: "\(repository)/download/v\(version)/\(name)")!
            return SuperARelease(version: version, name: name, url: url, size: 1, digest: String(repeating: "0", count: 64))
        }
        let stable = release("0.2.0")
        try validate(stable, disk: disk, current: "0.1.0", preview: false)
        try validate(stable, disk: disk, current: "0.2.0", preview: true)
        reject("repeat stable") { try validate(stable, disk: disk, current: "0.2.0", preview: false) }
        reject("downgrade") { try validate(stable, disk: disk, current: "0.3.0", preview: true) }
        reject("prerelease") { try validate(release("0.2.1-rc"), disk: disk, current: "0.1.0", preview: false) }
        reject("different asset") { try validate(stable, disk: app, current: "0.1.0", preview: false) }
        reject("different repo") { try validate(release("0.2.0", "https://example.invalid"), disk: disk, current: "0.1.0", preview: false) }
        try Data([0]).write(to: disk)
        reject("wrong digest") { try stable.verify(disk) }
        print("PASS source, location and version guards")

        try metadata(next, version: "0.2.0")
        reject("different version") { try metadata(next, version: "0.3.0") }
        let original = try Signer(app), candidate = try Signer(next)
        guard original.team == nil, candidate.team == nil, original.hash != candidate.hash else { throw Failure.unsafe }
        reject("ad-hoc upgrade") { _ = try verify(next, version: stable.version, team: nil) }
        let plist = next.appendingPathComponent("Contents/Info.plist")
        let bytes = try Data(contentsOf: plist)
        for (key, value) in ["SuperAPreview": "yes", "SuperAPreviewBuild": "2", "CFBundleIdentifier": "invalid", "CFBundleExecutable": "other", "LSMinimumSystemVersion": "900.0"] {
            var dict = try PropertyListSerialization.propertyList(from: bytes, format: nil) as! [String: Any]
            dict[key] = value
            try PropertyListSerialization.data(fromPropertyList: dict, format: .xml, options: 0).write(to: plist)
            reject(key) { try metadata(next, version: "0.2.0") }
            reject("changed signature") { try run("codesign", ["--verify", "--deep", "--strict", next.path]) }
        }
        try bytes.write(to: plist)
        try run("codesign", ["--verify", "--deep", "--strict", next.path])
        print("PASS strict ad-hoc fixtures, invalid metadata and signature rejection")

        let plan = Plan(folder: folder, parent: try Identity(base), original: try Identity(app),
                        executable: try Identity(app.appendingPathComponent(executable), directory: false),
                        stage: try Identity(stage, privateFolder: true), candidate: try Identity(next),
                        version: "0.2.0", team: "AAAAAAAAAA", installedHash: original.hash, hash: candidate.hash)
        try plan.matches(app)
        let update = UpdateInstaller(app: app, plan: plan)
        let temp = root.appendingPathComponent("saved")
        for target in [next, app, app.appendingPathComponent(executable)] {
            try fm.moveItem(at: target, to: temp)
            try fm.createSymbolicLink(at: target, withDestinationURL: temp)
            reject("link substitution") { try swap(app, plan) }
            try fm.removeItem(at: target)
            try fm.copyItem(at: temp, to: target)
            reject("replacement inode") { try swap(app, plan) }
            update.discard()
            guard fm.fileExists(atPath: stage.path) else { throw Failure.unsafe }
            try fm.removeItem(at: target)
            try fm.moveItem(at: temp, to: target)
        }
        guard chmod(stage.path, 0o755) == 0 else { throw Failure.unavailable }
        reject("open stage") { try swap(app, plan) }
        guard chmod(stage.path, 0o700) == 0 else { throw Failure.unavailable }
        guard chmod(next.path, 0o777) == 0 else { throw Failure.unavailable }
        reject("unsafe staged app") { try swap(app, plan) }
        guard chmod(next.path, 0o700) == 0 else { throw Failure.unavailable }
        var launched = false
        reject("failed launch") {
            try activate(app, plan, running: { _ in false }) { url in
                try plan.matches(app, swapped: true)
                update.discard() // Never clean up a directory that holds the old app.
                guard try Signer(url).hash == candidate.hash, try Signer(update.backupURL).hash == original.hash
                else { throw Failure.unsafe }
                launched = true
                throw Failure.unavailable
            }
        }
        guard launched else { throw Failure.unsafe }
        try plan.matches(app)
        reject("uncertain launch") {
            try activate(app, plan, running: { _ in false }) { _ in throw Failure.launchPending }
        }
        try plan.matches(app, swapped: true)
        try swap(app, plan, rollback: true)
        try plan.matches(app)
        let abort = Pipe()
        pending = (update, Process(), abort.fileHandleForWriting)
        cancelRelaunch()
        cancelRelaunch()
        confirmTermination(servicePID: nil)
        guard pending == nil, abort.fileHandleForReading.readDataToEndOfFile().isEmpty else { throw Failure.unsafe }
        guard !fm.fileExists(atPath: stage.path), try Signer(app).hash == original.hash else { throw Failure.unsafe }
        print("PASS replacement guards, atomic swap, backup, rollback, pending launch and cancelled termination")

        let request = try JSONEncoder().encode(Request(plan: plan, servicePID: nil))
        guard request.count < 4096 else { throw Failure.unsafe }
        let child = Process(), signal = Pipe(), reply = Pipe()
        child.executableURL = Bundle.main.executableURL
        child.arguments = ["--test-child"]
        child.standardOutput = signal
        child.standardInput = reply
        child.environment = ["PATH": "/usr/bin:/bin"]
        let writer = reply.fileHandleForWriting
        guard fcntl(writer.fileDescriptor, F_SETNOSIGPIPE, 1) == 0 else { throw Failure.unavailable }
        try child.run()
        let reader = signal.fileHandleForReading
        guard ready(reader.fileDescriptor, seconds: 5), try reader.read(upToCount: 1) == Data([1]) else {
            try writer.close()
            throw Failure.unsafe
        }
        try writer.write(contentsOf: request)
        try writer.close()
        child.waitUntilExit()
        guard child.terminationStatus == 0 else { throw Failure.unsafe }
        print("PASS same-executable parent verification and private pipe handshake")
    }

    static func probe() throws {
        guard trustedParent(getppid()) else { throw Failure.unsafe }
        try FileHandle.standardOutput.write(contentsOf: Data([1]))
        guard ready(STDIN_FILENO, seconds: 5), let data = try FileHandle.standardInput.read(upToCount: 4096)
        else { throw Failure.unsafe }
        _ = try JSONDecoder().decode(Request.self, from: data)
    }
}
Task { @MainActor in
    do {
        if CommandLine.arguments[1] == "--test-child" { try UpdateInstaller.probe() }
        else { try UpdateInstaller.test(URL(fileURLWithPath: CommandLine.arguments[1]).resolvingSymlinksInPath()) }
        exit(0)
    } catch {
        fputs("Install test failed: \(error)\n", stderr)
        exit(1)
    }
}
dispatchMain()
SWIFT
xcrun swiftc -target "$(uname -m)-apple-macosx14.0" Language.swift UpdateFeed.swift Updater.swift \
    "$tmp/main.swift" -o "$tmp/check"
codesign --force --sign - --identifier dev.younfor.SuperA "$tmp/check"
"$tmp/check" "$tmp"
