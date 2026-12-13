import AppKit
import Darwin
import MachO
import Security

// Install only this running bundle, from a checked stable release. The normal
// app and its workspace service must both exit before either app moves.
final class UpdateInstaller {
    private static let identifier = "dev.younfor.SuperA"
    private static let helperFlag = "--complete-supera-update"
    private static let executable = "Contents/MacOS/SuperA"
    private static let fm = FileManager.default
    private enum Failure: Error { case unsafe, unavailable, launchPending }

    private struct Identity: Codable, Equatable {
        let device: dev_t
        let inode: ino_t

        init(_ url: URL, directory: Bool = true, privateFolder: Bool = false) throws {
            var s = stat()
            guard url.isFileURL, url.path == url.resolvingSymlinksInPath().path,
                  lstat(url.path, &s) == 0,
                  s.st_mode & S_IFMT == (directory ? S_IFDIR : S_IFREG),
                  !privateFolder || (s.st_uid == geteuid() && s.st_mode & 0o777 == 0o700)
            else { throw Failure.unsafe }
            device = s.st_dev
            inode = s.st_ino
        }

        func openDirectory(_ url: URL) throws -> Int32 {
            let fd = open(url.path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
            guard fd >= 0 else { throw Failure.unsafe }
            var state = stat()
            guard fstat(fd, &state) == 0, state.st_dev == device, state.st_ino == inode else {
                close(fd)
                throw Failure.unsafe
            }
            return fd
        }
    }

    private struct Plan: Codable {
        let folder: UUID
        let parent, original, executable, stage, candidate: Identity
        let version, team: String
        let installedHash, hash: Data

        func directory(_ app: URL) -> URL {
            app.deletingLastPathComponent().appendingPathComponent(".SuperA-backup-" + folder.uuidString, isDirectory: true)
        }
        func other(_ app: URL) -> URL { directory(app).appendingPathComponent("SuperA.app", isDirectory: true) }

        func matches(_ app: URL, swapped: Bool = false) throws {
            let old = swapped ? other(app) : app
            let new = swapped ? app : other(app)
            guard try Identity(app.deletingLastPathComponent()) == parent,
                  try Identity(directory(app), privateFolder: true) == stage,
                  try Identity(old) == original, try Identity(new) == candidate,
                  try Identity(old.appendingPathComponent(UpdateInstaller.executable), directory: false) == executable
            else { throw Failure.unsafe }
        }
    }

    private struct Request: Codable {
        let plan: Plan
        let servicePID: pid_t?
    }

    private let app: URL
    private let plan: Plan
    private var transferred = false
    @MainActor private static var pending: (UpdateInstaller, Process, FileHandle)?
    var backupURL: URL { plan.other(app) }

    private init(app: URL, plan: Plan) {
        self.app = app
        self.plan = plan
    }

    deinit { discard() }

    func discard() {
        guard !transferred, (try? plan.matches(app)) != nil else { return }
        try? Self.fm.removeItem(at: plan.directory(app))
    }

    private static func checkLocation(_ app: URL, home: URL) throws {
        let base = app.deletingLastPathComponent()
        let user = home.appendingPathComponent("Applications")
        var folder = stat()
        guard geteuid() != 0, getuid() == geteuid(),
              app.lastPathComponent == "SuperA.app",
              base.path == "/Applications" || base.path == user.path,
              lstat(base.path, &folder) == 0, folder.st_mode & 0o002 == 0,
              folder.st_uid == 0 || folder.st_uid == geteuid(),
              folder.st_mode & 0o020 == 0 || (base.path == "/Applications" && folder.st_gid == 80),
              access(base.path, W_OK | X_OK) == 0 else { throw Failure.unsafe }
        _ = try Identity(base)
        try checkBundle(app)
    }

    private static func checkBundle(_ app: URL) throws {
        var bundle = stat()
        guard lstat(app.path, &bundle) == 0, bundle.st_uid == geteuid(), bundle.st_mode & 0o022 == 0
        else { throw Failure.unsafe }
        _ = try Identity(app)
        _ = try Identity(app.appendingPathComponent(executable), directory: false)
    }

    private static func currentApp() throws -> URL {
        let app = Bundle.main.bundleURL
        guard Bundle.main.bundleIdentifier == identifier,
              Bundle.main.executableURL?.path == app.appendingPathComponent(executable).path
        else { throw Failure.unsafe }
        try checkLocation(app, home: fm.homeDirectoryForCurrentUser)
        return app
    }

    // Avoid PATH, shell expansion, inherited tool options and interactive prompts.
    private static func run(_ tool: String, _ arguments: [String]) throws {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: tool == "spctl" ? "/usr/sbin/spctl" : "/usr/bin/" + tool)
        process.arguments = arguments
        process.environment = ["PATH": "/usr/bin:/bin", "LC_ALL": "C"]
        process.standardInput = FileHandle.nullDevice
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        try process.run()
        process.waitUntilExit()
        guard process.terminationReason == .exit, process.terminationStatus == 0 else { throw Failure.unavailable }
    }

    private struct Signer {
        let team: String?
        let hash: Data

        init(_ app: URL) throws {
            var code: SecStaticCode?, result: CFDictionary?
            guard SecStaticCodeCreateWithPath(app as CFURL, [], &code) == errSecSuccess, let code,
                  SecCodeCopySigningInformation(code, SecCSFlags(rawValue: kSecCSSigningInformation), &result) == errSecSuccess,
                  let info = result as? [String: Any],
                  info[kSecCodeInfoIdentifier as String] as? String == identifier,
                  let hash = info[kSecCodeInfoUnique as String] as? Data, !hash.isEmpty,
                  let flags = info[kSecCodeInfoFlags as String] as? NSNumber else { throw Failure.unsafe }
            self.hash = hash
            if let value = info[kSecCodeInfoTeamIdentifier as String] as? String {
                guard value.utf8.count == 10, value.utf8.allSatisfy({ (65...90).contains($0) || (48...57).contains($0) })
                else { throw Failure.unsafe }
                team = value
            } else {
                // Local preview builds use an ad-hoc signature. Failure to
                // inspect a real signature must never disable team pinning.
                guard flags.uint32Value & SecCodeSignatureFlags.adhoc.rawValue != 0 else { throw Failure.unsafe }
                team = nil
            }
        }
    }

    // Compare the live process with the installation on disk. A bundle at
    // the same path may have been replaced since launch or during a prompt.
    private static func installedSigner(_ app: URL) throws -> Signer {
        var me: SecCode?
        guard try currentApp() == app, SecCodeCopySelf([], &me) == errSecSuccess, let me,
              SecCodeCheckValidity(me, [], nil) == errSecSuccess else { throw Failure.unsafe }
        try run("codesign", ["--verify", "--deep", "--strict", app.path])
        return try Signer(app)
    }

    private static func developerID(_ url: URL, team: String?) throws {
        var requirement = "anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists"
        requirement += " and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and notarized"
        if let team { requirement += " and certificate leaf[subject.OU] = \"\(team)\"" }
        try run("codesign", ["--verify", "--strict", "-R=" + requirement, url.path])
    }

    private static func metadata(_ app: URL, version: String) throws {
        _ = try Identity(app)
        let binary = app.appendingPathComponent(executable)
        _ = try Identity(binary, directory: false)
        let plist = app.appendingPathComponent("Contents/Info.plist")
        _ = try Identity(plist, directory: false)
        #if arch(arm64)
        let architecture = CPU_TYPE_ARM64
        #else
        let architecture = CPU_TYPE_X86_64
        #endif
        guard let values = try PropertyListSerialization.propertyList(from: Data(contentsOf: plist), format: nil) as? [String: Any],
              values["CFBundleIdentifier"] as? String == identifier,
              values["CFBundleShortVersionString"] as? String == version,
              values["CFBundleExecutable"] as? String == "SuperA",
              values["CFBundlePackageType"] as? String == "APPL",
              values["SuperAPreview"] == nil, values["SuperAPreviewBuild"] == nil, fm.isExecutableFile(atPath: binary.path),
              Bundle(url: app)?.executableArchitectures?.contains(NSNumber(value: architecture)) == true
        else { throw Failure.unsafe }
        if let minimum = values["LSMinimumSystemVersion"] as? String {
            let os = ProcessInfo.processInfo.operatingSystemVersion
            let current = "\(os.majorVersion).\(os.minorVersion).\(os.patchVersion)"
            guard minimum.compare(current, options: .numeric) != .orderedDescending else { throw Failure.unsafe }
        }
    }

    private static func verify(_ app: URL, version: String, team: String?) throws -> Signer {
        try metadata(app, version: version)
        try run("codesign", ["--verify", "--deep", "--strict", app.path])
        let signer = try Signer(app)
        guard let actual = signer.team, team == nil || team == actual else { throw Failure.unsafe }
        try developerID(app, team: actual)
        try run("spctl", ["--assess", "--type", "execute", app.path])
        return signer
    }

    private static func copyImage(_ disk: URL, to staged: URL, release: SuperARelease, team: String?) throws -> Signer {
        try developerID(disk, team: team)
        try run("spctl", ["--assess", "--type", "open", "--context", "context:primary-signature", disk.path])
        try Task.checkCancellation()
        let root = fm.temporaryDirectory.resolvingSymlinksInPath().appendingPathComponent(UUID().uuidString)
        guard mkdir(root.path, 0o700) == 0 else { throw Failure.unavailable }
        defer { rmdir(root.path) }
        _ = try Identity(root, privateFolder: true)
        let volume = root.appendingPathComponent("Volume")
        guard mkdir(volume.path, 0o700) == 0 else { throw Failure.unavailable }
        defer { rmdir(volume.path) }
        try run("hdiutil", ["attach", "-readonly", "-nobrowse", "-noautoopen", "-mountpoint", volume.path, "-quiet", disk.path])
        var attached = true
        defer { if attached { try? run("hdiutil", ["detach", "-quiet", volume.path]) } }
        let source = volume.appendingPathComponent("SuperA.app", isDirectory: true)
        let original = try verify(source, version: release.version, team: team)
        if team == nil { try developerID(disk, team: original.team) }
        try Task.checkCancellation()
        try run("ditto", ["--extattr", "--qtn", source.path, staged.path])
        try run("hdiutil", ["detach", "-quiet", volume.path])
        attached = false
        try Task.checkCancellation()
        try checkBundle(staged)
        try release.markDownload(staged)
        let copied = try verify(staged, version: release.version, team: original.team)
        guard copied.hash == original.hash else { throw Failure.unsafe }
        return copied
    }

    private static func validate(_ release: SuperARelease, disk: URL, current: String, preview: Bool) throws {
        let name = "SuperA-\(SuperARelease.architecture).dmg"
        let newer = try SuperARelease.components(current).lexicographicallyPrecedes(SuperARelease.components(release.version))
        guard newer || (preview && release.version == current),
              release.url.absoluteString == "\(SuperARelease.repository)/download/v\(release.version)/\(name)",
              release.name == name, disk.lastPathComponent == name,
              (1...536_870_912).contains(release.size), release.digest.utf8.count == 64
        else { throw Failure.unsafe }
    }

    static func prepare(release: SuperARelease, disk: URL) async throws -> UpdateInstaller {
        let app = try currentApp()
        guard let current = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String
        else { throw Failure.unsafe }
        try validate(release, disk: disk, current: current,
                     preview: Bundle.main.object(forInfoDictionaryKey: "SuperAPreview") as? Bool == true)
        let image = disk.resolvingSymlinksInPath()
        _ = try Identity(image.deletingLastPathComponent(), privateFolder: true)
        let diskID = try Identity(image, directory: false)
        try await release.verifyForOpening(disk)
        let base = app.deletingLastPathComponent()
        let parent = try Identity(base), old = try Identity(app)
        let binary = try Identity(app.appendingPathComponent(executable), directory: false)
        let owner = try installedSigner(app)
        guard disk.resolvingSymlinksInPath().path == image.path, try Identity(image, directory: false) == diskID
        else { throw Failure.unsafe }
        let folder = UUID()
        let stage = base.appendingPathComponent(".SuperA-backup-" + folder.uuidString, isDirectory: true)
        guard mkdir(stage.path, 0o700) == 0 else { throw Failure.unavailable }
        let stamp = try Identity(stage, privateFolder: true)
        do {
            let staged = stage.appendingPathComponent("SuperA.app", isDirectory: true)
            let copied = try copyImage(image, to: staged, release: release, team: owner.team)
            guard let team = copied.team else { throw Failure.unsafe }
            let plan = Plan(folder: folder, parent: parent, original: old, executable: binary,
                            stage: stamp, candidate: try Identity(staged), version: release.version, team: team,
                            installedHash: owner.hash, hash: copied.hash)
            try Task.checkCancellation()
            try plan.matches(app)
            return UpdateInstaller(app: app, plan: plan)
        } catch {
            if (try? Identity(stage, privateFolder: true)) == stamp { try? fm.removeItem(at: stage) }
            throw error
        }
    }

    private static func trustedParent(_ pid: pid_t) -> Bool {
        var guest: SecCode?, me: SecCode?
        let attrs = [kSecGuestAttributePid as String: pid] as CFDictionary
        guard pid > 1, SecCodeCopyGuestWithAttributes(nil, attrs, [], &guest) == errSecSuccess, let guest,
              SecCodeCopySelf([], &me) == errSecSuccess, let me else { return false }
        func path(_ code: SecCode) -> URL? {
            var file: SecStaticCode?, path: CFURL?
            guard SecCodeCheckValidity(code, [], nil) == errSecSuccess,
                  SecCodeCopyStaticCode(code, [], &file) == errSecSuccess, let file,
                  SecCodeCopyPath(file, [], &path) == errSecSuccess, let path else { return nil }
            return path as URL
        }
        guard let mine = path(me) else { return false }
        return path(guest) == mine && getppid() == pid
    }

    private static func ready(_ fd: Int32, seconds: Int32) -> Bool {
        var descriptor = pollfd(fd: fd, events: Int16(POLLIN), revents: 0)
        return poll(&descriptor, 1, seconds * 1000) == 1 && descriptor.revents & Int16(POLLIN) != 0
    }

    // The child accepts no paths through argv. A private pipe remains empty
    // until applicationWillTerminate, so cancelling quit never installs a build.
    @MainActor func scheduleRelaunch() async throws {
        guard Self.pending == nil, !transferred else { throw Failure.unavailable }
        let child = Process(), ready = Pipe(), request = Pipe()
        child.executableURL = app.appendingPathComponent(Self.executable)
        child.arguments = [Self.helperFlag]
        child.standardInput = request
        child.standardOutput = ready
        child.standardError = FileHandle.nullDevice
        child.environment = ["PATH": "/usr/bin:/bin"]
        child.terminationHandler = { ended in
            let identity = ObjectIdentifier(ended)
            Task { @MainActor in
                if let child = Self.pending?.1, ObjectIdentifier(child) == identity { Self.cancelRelaunch() }
            }
        }
        let writer = request.fileHandleForWriting
        do {
            let current = app
            let installed = try await Task.detached { try Self.installedSigner(current) }.value
            try Task.checkCancellation()
            guard installed.hash == plan.installedHash, Self.pending == nil else { throw Failure.unsafe }
            try plan.matches(app)
            guard fcntl(writer.fileDescriptor, F_SETNOSIGPIPE, 1) == 0 else { throw Failure.unavailable }
            try child.run()
            let response = await Task.detached {
                let reader = ready.fileHandleForReading
                return Self.ready(reader.fileDescriptor, seconds: 5) && (try? reader.read(upToCount: 1)) == Data([1])
            }.value
            try Task.checkCancellation()
            guard response, child.isRunning, Self.pending == nil else { throw Failure.unsafe }
            Self.pending = (self, child, writer)
        } catch {
            try? writer.close()
            throw error
        }
    }

    @MainActor static func cancelRelaunch() {
        guard let (prepared, _, writer) = pending else { return }
        pending = nil
        try? writer.close()
        prepared.discard()
    }

    @MainActor static func confirmTermination(servicePID: pid_t?) {
        guard let (prepared, child, writer) = pending else { return }
        defer { try? writer.close(); pending = nil }
        guard child.isRunning, let data = try? JSONEncoder().encode(Request(plan: prepared.plan, servicePID: servicePID)),
              data.count < 4096,
              (try? writer.write(contentsOf: data)) != nil else { return }
        prepared.transferred = true
    }

    private static func swap(_ app: URL, _ plan: Plan, rollback: Bool = false) throws {
        let base = try plan.parent.openDirectory(app.deletingLastPathComponent())
        defer { close(base) }
        let stage = try plan.stage.openDirectory(plan.directory(app))
        defer { close(stage) }
        try checkBundle(rollback ? plan.other(app) : app)
        if !rollback { try checkBundle(plan.other(app)) }
        try plan.matches(app, swapped: rollback)
        guard renameatx_np(base, "SuperA.app", stage, "SuperA.app", UInt32(RENAME_SWAP | RENAME_NOFOLLOW_ANY)) == 0
        else { throw Failure.unavailable }
    }

    private static func alreadyRunning(_ app: URL) -> Bool {
        let others = NSRunningApplication.runningApplications(withBundleIdentifier: identifier)
        return others.contains { $0.processIdentifier != getpid() && $0.bundleURL?.path == app.path }
    }

    // Only the helper reaches this method. LaunchServices may wait for a
    // Gatekeeper prompt. Never roll back under a running or pending launch.
    private static func launch(_ app: URL) throws {
        let config = NSWorkspace.OpenConfiguration()
        config.createsNewApplicationInstance = true
        var opened: Bool?
        NSWorkspace.shared.openApplication(at: app, configuration: config) { instance, error in
            let ok = error == nil && instance?.bundleURL?.path == app.path &&
                     instance?.bundleIdentifier == identifier && instance?.isTerminated == false
            DispatchQueue.main.async { opened = ok }
        }
        let deadline = ProcessInfo.processInfo.systemUptime + 120
        while opened == nil && ProcessInfo.processInfo.systemUptime < deadline {
            RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.1))
        }
        guard let opened else { throw Failure.launchPending }
        guard opened else { throw Failure.unavailable }
    }

    private static func activate(_ app: URL, _ plan: Plan, running: (URL) -> Bool = alreadyRunning,
                                 start: (URL) throws -> Void) throws {
        try swap(app, plan)
        do {
            try plan.matches(app, swapped: true)
            try checkBundle(app)
            try run("codesign", ["--verify", "--deep", "--strict", app.path])
            guard try Signer(app).hash == plan.hash else { throw Failure.unsafe }
            try start(app)
        } catch Failure.launchPending {
            throw Failure.launchPending
        } catch {
            guard !running(app) else { throw Failure.launchPending }
            try swap(app, plan, rollback: true)
            throw error
        }
    }

    private static func finish(_ request: Request, parent: pid_t, app: URL) throws {
        let plan = request.plan
        let deadline = ProcessInfo.processInfo.systemUptime + 25
        let processes = [parent, request.servicePID].compactMap { $0 }
        while processes.contains(where: { $0 <= 1 || kill($0, 0) == 0 || errno != ESRCH }) {
            guard ProcessInfo.processInfo.systemUptime < deadline else { throw Failure.unavailable }
            usleep(100_000)
        }
        try plan.matches(app)
        let installed = try installedSigner(app)
        guard installed.hash == plan.installedHash, installed.team == nil || installed.team == plan.team,
              try verify(plan.other(app), version: plan.version, team: plan.team).hash == plan.hash,
              !alreadyRunning(app) else { throw Failure.unsafe }
        try activate(app, plan, start: launch)
    }

    static func runHelperIfNeeded() {
        guard CommandLine.arguments.dropFirst().contains(helperFlag) else { return }
        let parent = getppid()
        guard CommandLine.arguments.count == 2, trustedParent(parent),
              let app = try? currentApp(), (try? FileHandle.standardOutput.write(contentsOf: Data([1]))) != nil,
              ready(STDIN_FILENO, seconds: 60),
              let data = try? FileHandle.standardInput.read(upToCount: 4096),
              let request = try? JSONDecoder().decode(Request.self, from: data) else { exit(1) }
        do {
            try finish(request, parent: parent, app: app)
            exit(0)
        } catch {
            // Never discard a backup or launch a replaced bundle. A service
            // that did not terminate also rules out a second workspace.
            let plan = request.plan
            if (try? plan.matches(app)) != nil {
                UpdateInstaller(app: app, plan: plan).discard()
                let stopped = [parent, request.servicePID].compactMap { $0 }.allSatisfy {
                    $0 > 1 && kill($0, 0) != 0 && errno == ESRCH
                }
                if stopped, !alreadyRunning(app), (try? installedSigner(app))?.hash == plan.installedHash,
                   (try? launch(app)) != nil { exit(1) }
                try? run("open", ["-R", app.path])
            }
            exit(1)
        }
    }
}
