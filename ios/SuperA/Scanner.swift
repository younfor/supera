import AVFoundation
import SwiftUI

struct ScannerSheet: View {
    @Environment(\.dismiss) private var dismiss
    @State private var unavailable = false
    let onCode: (String) -> Void

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            if unavailable {
                VStack(spacing: 16) {
                    Image(systemName: "camera.fill").font(.largeTitle)
                    Text("无法使用相机").font(.headline)
                    Text("请在系统设置中允许相机访问，或返回粘贴配对链接。")
                        .multilineTextAlignment(.center)
                }.padding(40)
            } else {
                Camera(onCode: onCode, onFailure: { unavailable = true })
                    .ignoresSafeArea()
                VStack(spacing: 20) {
                    RoundedRectangle(cornerRadius: 24, style: .continuous)
                        .stroke(.white.opacity(0.9), lineWidth: 2)
                        .frame(width: 218, height: 218)
                    Text("对准 Mac 上的配对二维码").font(.callout.weight(.medium))
                        .padding(.horizontal, 14).padding(.vertical, 8)
                        .background(.black.opacity(0.6), in: Capsule())
                }.allowsHitTesting(false)
            }
        }
        .overlay(alignment: .topTrailing) {
            Button { dismiss() } label: {
                Image(systemName: "xmark").frame(width: 44, height: 44)
                    .background(.black.opacity(0.55), in: Circle())
            }.accessibilityLabel("取消扫码").padding(12)
        }
        .foregroundStyle(.white)
    }
}

private struct Camera: UIViewControllerRepresentable {
    let onCode: (String) -> Void
    let onFailure: () -> Void

    func makeUIViewController(context: Context) -> ScannerController {
        let controller = ScannerController()
        controller.onCode = onCode
        controller.onFailure = onFailure
        return controller
    }

    func updateUIViewController(_ uiViewController: ScannerController, context: Context) {}
    static func dismantleUIViewController(_ controller: ScannerController, coordinator: ()) {
        controller.stop()
    }
}

private final class ScannerController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
    var onCode: ((String) -> Void)?
    var onFailure: (() -> Void)?
    private let session = AVCaptureSession()
    private let queue = DispatchQueue(label: "dev.younfor.supera.camera", qos: .userInitiated)
    private lazy var preview = AVCaptureVideoPreviewLayer(session: session)
    private var stopped = false

    override func viewDidLoad() {
        super.viewDidLoad()
        preview.videoGravity = .resizeAspectFill
        view.layer.addSublayer(preview)
        AVCaptureDevice.requestAccess(for: .video) { [weak self] allowed in
            DispatchQueue.main.async {
                guard let self, !self.stopped else { return }
                guard allowed else { self.onFailure?(); return }
                self.start()
            }
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        preview.frame = view.bounds
        if let orientation = view.window?.windowScene?.interfaceOrientation,
           let rotation = AVCaptureVideoOrientation(rawValue: orientation.rawValue),
           let connection = preview.connection, connection.isVideoOrientationSupported {
            connection.videoOrientation = rotation
        }
    }

    private func start() {
        let output = AVCaptureMetadataOutput()
        output.setMetadataObjectsDelegate(self, queue: .main)
        guard let device = AVCaptureDevice.default(for: .video),
              let input = try? AVCaptureDeviceInput(device: device),
              session.canAddInput(input) else { onFailure?(); return }
        session.addInput(input)
        guard session.canAddOutput(output) else { onFailure?(); return }
        session.addOutput(output)
        guard output.availableMetadataObjectTypes.contains(.qr) else { onFailure?(); return }
        output.metadataObjectTypes = [.qr]
        queue.async { [session] in session.startRunning() }
    }

    func stop() {
        guard !stopped else { return }
        stopped = true
        queue.async { [session] in session.stopRunning() }
    }

    func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject],
                        from connection: AVCaptureConnection) {
        guard !stopped,
              let code = objects.compactMap({ ($0 as? AVMetadataMachineReadableCodeObject)?.stringValue }).first
        else { return }
        stop()
        onCode?(code)
    }
}
