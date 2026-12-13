import AppKit
import CoreServices
import CryptoKit

enum UpdateFailure: Error {
    case noPublicRelease, invalidRelease, invalidDownload
}

// Validate the exact stable release and its architecture-specific asset before
// offering it. Nothing returned by the API is treated as an arbitrary URL.
struct SuperARelease: Sendable {
    static let latest = URL(string: "https://api.github.com/repos/younfor/supera/releases/latest")!
    static let repository = "https://github.com/younfor/supera/releases"
    #if arch(arm64)
    static let architecture = "arm64"
    #elseif arch(x86_64)
    static let architecture = "x86_64"
    #else
    #error("Unsupported update architecture")
    #endif

    let version: String
    let name: String
    let url: URL
    let size: Int
    let digest: String

    private struct Release: Decodable {
        let tag_name, html_url: String
        let draft, prerelease: Bool
        let assets: [Asset]
        struct Asset: Decodable {
            let name, state, browser_download_url: String
            let size: Int
            let digest: String?
        }
    }

    private static func components(_ version: String) throws -> [Int] {
        let parts = version.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 3 else { throw UpdateFailure.invalidRelease }
        return try parts.map { part in
            guard let value = Int(part), value >= 0, String(value) == part else { throw UpdateFailure.invalidRelease }
            return value
        }
    }

    static func validateMetadataResponse(_ response: URLResponse) throws {
        guard let http = response as? HTTPURLResponse, http.url == latest else { throw UpdateFailure.invalidRelease }
        // GitHub intentionally uses the same response for inaccessible private
        // releases and a repository without a published stable release.
        if http.statusCode == 404 { throw UpdateFailure.noPublicRelease }
        guard http.statusCode == 200 else { throw UpdateFailure.invalidRelease }
    }

    static func parse(_ data: Data, current: String, preview: Bool = false, arch: String = architecture) throws -> SuperARelease? {
        guard data.count <= 2_000_000, ["arm64", "x86_64"].contains(arch),
              let release = try? JSONDecoder().decode(Release.self, from: data),
              !release.draft, !release.prerelease,
              release.html_url == "\(repository)/tag/\(release.tag_name)" else { throw UpdateFailure.invalidRelease }
        // GitHub can select a standalone Android release when no stable Mac build exists.
        let android = "android-v"
        if release.tag_name.hasPrefix(android) {
            _ = try components(String(release.tag_name.dropFirst(android.count)))
            throw UpdateFailure.noPublicRelease
        }
        guard release.tag_name.first == "v" else { throw UpdateFailure.invalidRelease }
        let version = String(release.tag_name.dropFirst())
        let newer = try components(current).lexicographicallyPrecedes(components(version))
        guard newer || (preview && current == version) else { return nil }
        let name = "SuperA-\(arch).dmg"
        let link = "\(repository)/download/\(release.tag_name)/\(name)"
        let matches = release.assets.filter { $0.name == name }
        guard matches.count == 1, let asset = matches.first, asset.state == "uploaded",
              asset.browser_download_url == link, let url = URL(string: link),
              (1...536_870_912).contains(asset.size),
              let hash = asset.digest, hash.hasPrefix("sha256:"), hash.utf8.count == 71,
              hash.dropFirst(7).utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) })
        else { throw UpdateFailure.invalidRelease }
        return SuperARelease(version: version, name: name, url: url, size: asset.size, digest: String(hash.dropFirst(7)))
    }

    // GitHub serves release bytes through a signed, expiring CDN URL.
    static func isAssetHost(_ url: URL) -> Bool {
        url.scheme == "https" && url.user == nil && url.password == nil && url.port == nil && url.fragment == nil &&
        ["release-assets.githubusercontent.com", "objects.githubusercontent.com"].contains(url.host ?? "") &&
        url.path.hasPrefix("/github-production-release-asset/")
    }

    func verify(_ file: URL) throws {
        let attributes = try file.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
        guard attributes.isRegularFile == true, attributes.isSymbolicLink != true, attributes.fileSize == size
        else { throw UpdateFailure.invalidDownload }
        let handle = try FileHandle(forReadingFrom: file)
        defer { try? handle.close() }
        var hash = SHA256()
        while let chunk = try handle.read(upToCount: 1_048_576), !chunk.isEmpty {
            try Task.checkCancellation()
            hash.update(data: chunk)
        }
        guard hash.finalize().map({ String(format: "%02x", $0) }).joined() == digest
        else { throw UpdateFailure.invalidDownload }
    }

    func markDownload(_ file: URL) throws {
        var disk = file
        var flags = URLResourceValues()
        flags.quarantineProperties = [
            kLSQuarantineTypeKey as String: kLSQuarantineTypeWebDownload,
            kLSQuarantineOriginURLKey as String: URL(string: "\(Self.repository)/tag/v\(version)")!,
            kLSQuarantineDataURLKey as String: url
        ]
        try disk.setResourceValues(flags)
    }

    // The user may leave the confirmation open for a long time. Revalidate
    // off the main actor right before handing the disk image to macOS.
    func verifyForOpening(_ file: URL) async throws {
        try verify(file)
        try markDownload(file)
    }
}

private final class UpdateRequest: NSObject, URLSessionTaskDelegate {
    private let asset: SuperARelease?
    init(asset: SuperARelease? = nil) { self.asset = asset }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        guard let asset, response.url == asset.url, let destination = request.url,
              SuperARelease.isAssetHost(destination) else { return completionHandler(nil) }
        completionHandler(request)
    }

    private func session() -> URLSession {
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.urlCredentialStorage = nil
        config.httpCookieStorage = nil
        config.timeoutIntervalForRequest = 20
        config.timeoutIntervalForResource = asset == nil ? 30 : 600
        config.httpAdditionalHeaders = ["User-Agent": "SuperA-macOS"]
        return URLSession(configuration: config, delegate: self, delegateQueue: nil)
    }

    func latest(current: String, preview: Bool) async throws -> SuperARelease? {
        let client = session()
        defer { client.invalidateAndCancel() }
        var request = URLRequest(url: SuperARelease.latest)
        request.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        let (data, response) = try await client.data(for: request)
        try SuperARelease.validateMetadataResponse(response)
        return try SuperARelease.parse(data, current: current, preview: preview)
    }

    func download(to directory: URL) async throws -> URL {
        guard let asset else { throw UpdateFailure.invalidDownload }
        let client = session()
        defer { client.invalidateAndCancel() }
        let (temp, response) = try await client.download(from: asset.url)
        defer { try? FileManager.default.removeItem(at: temp) }
        guard let http = response as? HTTPURLResponse, http.statusCode == 200, let source = http.url,
              source == asset.url || SuperARelease.isAssetHost(source) else { throw UpdateFailure.invalidDownload }
        let disk = directory.appendingPathComponent(asset.name)
        try FileManager.default.moveItem(at: temp, to: disk)
        try asset.verify(disk)
        try asset.markDownload(disk)
        return disk
    }
}

// A manual check can take over a scheduled request, including its errors
// and "up to date" result. Only the first request starts network work.
enum UpdateCheck {
    enum Action { case start, promote, ignore }
    case idle, automatic, manual

    mutating func request(background: Bool) -> Action {
        switch (self, background) {
        case (.idle, _):
            self = background ? .automatic : .manual
            return .start
        case (.automatic, false):
            self = .manual
            return .promote
        default:
            return .ignore
        }
    }
}

@MainActor
final class SuperAUpdater: NSObject {
    var language = AppLanguage.chinese
    private let enabledKey = "SuperAAutomaticUpdateChecks"
    private let checkedKey = "SuperALastUpdateCheck"
    private let day: TimeInterval = 86_400
    private var timer: Timer?
    private var running: Task<Void, Never>?
    private var checkState = UpdateCheck.idle
    private var dismissProgress: (() -> Void)?
    var automaticChecks: Bool { UserDefaults.standard.bool(forKey: enabledKey) }

    func start() {
        NotificationCenter.default.removeObserver(self, name: NSApplication.didBecomeActiveNotification, object: nil)
        timer?.invalidate()
        timer = nil
        guard automaticChecks else { return }
        let last = UserDefaults.standard.object(forKey: checkedKey) as? Date
        let delay = last.map { day + $0.timeIntervalSinceNow } ?? 0
        let next = Timer(timeInterval: day, target: self, selector: #selector(checkAutomatically(_:)),
                         userInfo: nil, repeats: true)
        next.fireDate = Date(timeIntervalSinceNow: delay > 0 && delay <= day ? delay : 10)
        next.tolerance = 300
        timer = next
        RunLoop.main.add(next, forMode: .default)
    }

    @objc func toggleAutomaticChecks(_ sender: NSMenuItem) {
        UserDefaults.standard.set(!automaticChecks, forKey: enabledKey)
        sender.state = automaticChecks ? .on : .off
        if !automaticChecks && checkState == .automatic { running?.cancel() }
        start()
    }

    @objc private func checkAutomatically(_ sender: Any) {
        let event = NSApplication.didBecomeActiveNotification
        NotificationCenter.default.removeObserver(self, name: event, object: nil)
        guard automaticChecks else { return }
        if !NSApp.isActive {
            NotificationCenter.default.addObserver(self, selector: #selector(checkAutomatically(_:)), name: event, object: nil)
        } else {
            check(background: true)
        }
    }

    @objc func checkForUpdates(_ sender: NSMenuItem) {
        check(background: false)
    }

    private func check(background: Bool) {
        guard let current = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String
        else { return }
        let title = language("正在检查更新", "Checking for Updates")
        let note = language("核对 GitHub 上的最新稳定版本。", "Looking for the latest stable release on GitHub.")
        switch checkState.request(background: background) {
        case .ignore: return
        case .promote:
            showProgress(title, note: note)
            return
        case .start: break
        }
        let preview = Bundle.main.object(forInfoDictionaryKey: "SuperAPreview") as? Bool == true
        var label: String { preview ? language("\(current) 预览版", "\(current) Preview") : current }
        running = Task {
            defer { running = nil; checkState = .idle }
            do {
                let release = try await withProgress(background ? nil : title, note: note) {
                    try await UpdateRequest().latest(current: current, preview: preview)
                }
                try Task.checkCancellation()
                if automaticChecks { UserDefaults.standard.set(Date(), forKey: checkedKey) }
                guard let release else {
                    if checkState == .manual {
                        prompt(preview ? language("暂无适用的稳定版", "No Compatible Stable Release")
                                       : language("已是最新版本", "SuperA Is Up to Date"),
                               language("当前版本为 SuperA \(label)。", "You’re running SuperA \(label)."))
                    }
                    return
                }
                if checkState == .automatic && (!automaticChecks || !NSApp.isActive || NSApp.keyWindow == nil) { return }
                checkState = .manual
                let amount = language.fileSize(release.size)
                let note = language("当前版本为 \(label)。从 GitHub 下载 \(release.name)（\(amount)）并校验 SHA-256。",
                    "You’re running SuperA \(label). Download \(release.name) (\(amount)) from GitHub and verify its SHA-256 checksum?")
                if prompt(language("发现稳定版 SuperA \(release.version)", "SuperA \(release.version) Is Available"),
                          note, action: language("下载", "Download")) {
                    await install(release)
                }
            } catch UpdateFailure.noPublicRelease {
                guard checkState == .manual, !Task.isCancelled else { return }
                let note = language("当前版本为 SuperA \(label)。目前没有可供这台 Mac 更新的公开稳定版。你可以在发布页查看各平台的下载。",
                    "You’re running SuperA \(label). No public stable Mac update is available. Open the releases page to see downloads for each platform.")
                if prompt(language("暂无公开的 Mac 稳定版", "No Public Stable Mac Release Found"),
                          note, action: language("查看发布页", "View Releases")) {
                    NSWorkspace.shared.open(URL(string: SuperARelease.repository)!)
                }
            } catch {
                if checkState == .manual && !Task.isCancelled {
                    prompt(language("暂时无法检查更新", "Couldn’t Check for Updates"),
                           language("请检查网络，或稍后重试。仅接受 SuperA 官方仓库中带校验值的稳定版本。",
                                    "Check your connection and try again. Only stable releases with a checksum from the official SuperA repository are accepted."))
                }
            }
        }
    }

    private func withProgress<T>(_ title: String?, note: String, perform: () async throws -> T) async throws -> T {
        if let title { showProgress(title, note: note) }
        defer {
            dismissProgress?()
            dismissProgress = nil
        }
        return try await perform()
    }

    private func showProgress(_ title: String, note: String) {
        guard dismissProgress == nil, let parent = NSApp.keyWindow, parent.attachedSheet == nil else { return }
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = note
        let bar = NSProgressIndicator(frame: NSRect(x: 0, y: 0, width: 270, height: 16))
        bar.style = .bar
        bar.isIndeterminate = true
        bar.startAnimation(nil)
        alert.accessoryView = bar
        alert.addButton(withTitle: language("取消", "Cancel")).keyEquivalent = "\u{1b}"
        let task = running
        alert.beginSheetModal(for: parent) { result in
            if result == .alertFirstButtonReturn { task?.cancel() }
        }
        dismissProgress = {
            bar.stopAnimation(nil)
            if alert.window.sheetParent != nil { parent.endSheet(alert.window, returnCode: .abort) }
        }
    }

    @discardableResult
    private func prompt(_ title: String, _ note: String, action: String? = nil) -> Bool {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = note
        alert.addButton(withTitle: action ?? language("好", "OK"))
        if action != nil { alert.addButton(withTitle: language("取消", "Cancel")).keyEquivalent = "\u{1b}" }
        return alert.runModal() == .alertFirstButtonReturn
    }

    private func install(_ release: SuperARelease) async {
        let fm = FileManager.default
        let directory = fm.temporaryDirectory.appendingPathComponent("SuperA-\(UUID().uuidString)", isDirectory: true)
        var keep = false
        defer { if !keep { try? fm.removeItem(at: directory) } }
        do {
            try fm.createDirectory(at: directory, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
            let disk = try await withProgress(language("正在下载 SuperA \(release.version)", "Downloading SuperA \(release.version)"),
                                              note: language("下载后会校验文件，再由你决定是否打开。",
                                                             "SuperA will verify the file before asking you to open it.")) {
                try await UpdateRequest(asset: release).download(to: directory)
            }
            try Task.checkCancellation()
            guard prompt(language("SuperA \(release.version) 校验通过", "SuperA \(release.version) Verified"),
                         language("打开磁盘映像后，将 SuperA 拖入「应用程序」完成安装。不会自动替换或重启当前应用。",
                                  "Open the disk image and drag SuperA into Applications. The current app won’t be replaced or restarted automatically."),
                         action: language("打开磁盘映像", "Open Disk Image"))
            else { return }
            try await release.verifyForOpening(disk)
            try Task.checkCancellation()
            guard NSWorkspace.shared.open(disk) else { throw UpdateFailure.invalidDownload }
            keep = true
        } catch {
            if !Task.isCancelled {
                prompt(language("未打开更新", "Couldn’t Open Update"),
                       language("下载或校验未完成，请稍后重试。当前版本未更改。",
                                "The download or verification didn’t finish. Try again later. Your current version is unchanged."))
            }
        }
    }
}
