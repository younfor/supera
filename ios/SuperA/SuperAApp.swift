import SwiftUI
import WebKit

@main
@MainActor
struct SuperAApp: App {
    var body: some Scene {
        WindowGroup { Companion() }
    }
}

@MainActor
private final class Connection: ObservableObject {
    @Published var scanning = false
    @Published private(set) var busy = false
    @Published private(set) var message: String?
    @Published private(set) var workspace: Workspace?
    private var pending: Task<Void, Never>?
    private var expiration: Task<Void, Never>?

    func connect(_ text: String?) {
        guard workspace == nil, !busy else { return }
        scanning = false
        guard let raw = text, let invitation = Invitation(raw) else {
            message = "没有识别到局域网配对链接，请使用 Mac 上的 SuperA 二维码。"
            return
        }
        message = nil
        busy = true
        pending = Task {
            defer { busy = false; pending = nil }
            do {
                let grant = try await invitation.exchange()
                try Task.checkCancellation()
                let page = Workspace(grant: grant)
                page.failed = { [weak self, weak page] in
                    guard let self, let page, self.workspace === page else { return }
                    self.disconnect("工作台已断开，请在 Mac 上重新配对。")
                }
                try await page.load(cookie: grant.cookie)
                workspace = page
                expiration = Task { [weak self] in
                    let delay = max(0, page.expiry.timeIntervalSinceNow)
                    do { try await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000)) }
                    catch { return }
                    self?.disconnect("连接已到期，请重新扫码。")
                }
            } catch {
                if Task.isCancelled { return }
                if error is PairingError { message = "配对码已失效，请在 Mac 上重新生成。" }
                else { message = "无法连接。请检查 Wi-Fi 和本地网络权限，确认 Mac 仍在共享。" }
            }
        }
    }

    func disconnect(_ notice: String? = nil) {
        pending?.cancel()
        expiration?.cancel()
        expiration = nil
        workspace?.close()
        workspace = nil
        message = notice
    }
}

private struct WorkbenchView: UIViewRepresentable {
    let page: Workspace

    func makeUIView(context: Context) -> WKWebView {
        page.view.scrollView.contentInsetAdjustmentBehavior = .never
        return page.view
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}
}

@MainActor
private struct Companion: View {
    @StateObject private var link = Connection()
    @Environment(\.scenePhase) private var phase
    private let gold = Color(red: 1, green: 0.76, blue: 0.22)

    var body: some View {
        Group {
            if let page = link.workspace {
                VStack(spacing: 0) {
                    HStack(spacing: 9) {
                        Image(systemName: "desktopcomputer")
                        Text(page.endpoint.authority).font(.footnote.monospacedDigit()).lineLimit(1)
                        Spacer()
                        Menu {
                            Button("断开并重新扫码") { link.disconnect(); link.scanning = true }
                            Button("断开连接", role: .destructive) { link.disconnect() }
                        } label: {
                            Image(systemName: "ellipsis.circle").frame(width: 44, height: 44)
                        }
                        .accessibilityLabel("连接选项")
                    }
                    .foregroundStyle(.secondary)
                    .padding(.leading, 16).padding(.trailing, 6)
                    Divider()
                    WorkbenchView(page: page).id(ObjectIdentifier(page))
                }
            } else {
                landing
            }
        }
        .overlay {
            if phase != .active {
                Color(uiColor: .systemBackground).ignoresSafeArea()
                    .overlay(Image("icon-512").resizable().frame(width: 54, height: 54)
                        .clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous)))
            }
        }
        .onChange(of: phase) { state in
            if state == .active, let expiry = link.workspace?.expiry, Date() >= expiry {
                link.disconnect("连接已到期，请重新扫码。")
            }
        }
        .fullScreenCover(isPresented: $link.scanning) {
            ScannerSheet { link.connect($0) }
        }
    }

    private var landing: some View {
        GeometryReader { geometry in
            ScrollView {
                VStack(spacing: 0) {
                    Spacer(minLength: 32)
                    Image("icon-512").resizable().frame(width: 74, height: 74)
                        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                        .shadow(color: .black.opacity(0.08), radius: 12, y: 4)
                        .accessibilityHidden(true)
                    Text("SuperA").font(.title.bold()).padding(.top, 14)
                    Text("连接你的 Mac").font(.title3.weight(.medium)).padding(.top, 36)
                    Text("在 Mac 的 SuperA 中按 ⇧⌘M，\n打开配对二维码。")
                        .foregroundStyle(.secondary).padding(.top, 10)
                    if let message = link.message {
                        Text(message).font(.callout).foregroundStyle(.secondary)
                            .padding(.top, 20).accessibilityLabel("连接提醒，\(message)")
                    }
                    Spacer(minLength: 48)
                    if link.busy {
                        ProgressView("正在连接 Mac…")
                        Button("取消") { link.disconnect() }.padding(.vertical, 18)
                    } else {
                        Button { link.scanning = true } label: {
                            Label("扫描二维码", systemImage: "qrcode.viewfinder")
                                .font(.headline).foregroundStyle(.black)
                                .frame(maxWidth: .infinity, minHeight: 52)
                                .background(gold, in: RoundedRectangle(cornerRadius: 15, style: .continuous))
                        }
                        Button {
                            link.connect(UIPasteboard.general.string)
                        } label: {
                            Text("粘贴配对链接").frame(maxWidth: .infinity, minHeight: 50)
                        }
                        .foregroundStyle(.primary)
                    }
                    Text("仅在可信的同一局域网使用。连接为明文 HTTP，可访问 Mac 上的会话和终端。")
                        .font(.footnote).foregroundStyle(.secondary).padding(.vertical, 18)
                }
                .multilineTextAlignment(.center)
                .frame(maxWidth: 390, minHeight: max(0, geometry.size.height - 12))
                .padding(.horizontal, 26).frame(maxWidth: .infinity)
            }
        }
    }
}
