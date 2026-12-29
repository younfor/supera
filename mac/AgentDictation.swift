import AppKit
import AVFoundation
import Speech

/// One hold, one locally transcribed message. Only a user release can commit.
final class AgentDictation {
    private var engine: AVAudioEngine?
    private var recognizer: SFSpeechRecognizer?
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var token: String?
    private var released = false
    private var finalText: String?
    var report: (String, String, String) -> Void = { _, _, _ in }

    func receive(_ action: String, _ id: String) {
        guard !id.isEmpty, id.count <= 64 else { return }
        switch action {
        case "start":
            cancel()
            token = id
            report(id, "progress", "正在准备本机听写…")
            SFSpeechRecognizer.requestAuthorization { [weak self] status in
                DispatchQueue.main.async {
                    guard let self, self.token == id else { return }
                    guard status == .authorized else { return self.cancel("请允许 SuperA 使用语音识别") }
                    AVCaptureDevice.requestAccess(for: .audio) { [weak self] granted in
                        DispatchQueue.main.async {
                            guard let self, self.token == id else { return }
                            guard granted else { return self.cancel("请允许 SuperA 使用麦克风") }
                            self.begin(id)
                        }
                    }
                }
            }
            DispatchQueue.main.asyncAfter(deadline: .now()+55) { [weak self] in
                if self?.token == id { self?.cancel("按住时间过长，已取消") }
            }
        case "release":
            guard token == id, !released else { return }
            guard request != nil else { return cancel("听写未启动，请授权后重新按住") }
            released = true
            stopInput()
            report(id, "progress", "正在确认原文…")
            if let text = finalText { commit(text); return }
            request?.endAudio()
            DispatchQueue.main.asyncAfter(deadline: .now()+5) { [weak self] in
                if self?.token == id { self?.cancel("听写超时，未发送") }
            }
        case "cancel":
            if token == id { cancel() }
        default: break
        }
    }

    private func begin(_ id: String) {
        guard let local = SFSpeechRecognizer(locale: Locale(identifier: "zh-CN")),
              local.supportsOnDeviceRecognition, local.isAvailable else {
            cancel("本机中文听写不可用"); return
        }
        let audio = AVAudioEngine()
        let input = audio.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.channelCount > 0, format.sampleRate > 0 else { cancel("没有可用麦克风"); return }
        let buffer = SFSpeechAudioBufferRecognitionRequest()
        buffer.requiresOnDeviceRecognition = true
        buffer.shouldReportPartialResults = true
        buffer.taskHint = .dictation
        recognizer = local
        engine = audio
        request = buffer
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { samples, _ in buffer.append(samples) }
        do { try audio.start() } catch { cancel("无法启动麦克风"); return }
        report(id, "progress", "正在听 · 松手发送 · Esc 取消")
        task = local.recognitionTask(with: buffer) { [weak self] result, error in
            DispatchQueue.main.async {
                guard let self, self.token == id else { return }
                if let result {
                    let text = result.bestTranscription.formattedString
                    if result.isFinal {
                        self.stopInput()
                        if self.released { self.commit(text) }
                        else { self.finalText = text; self.report(id, "progress", "听写已结束，松手发送 · " + text) }
                    } else if !self.released {
                        self.report(id, "progress", "松手发送 · " + text)
                    }
                } else if error != nil { self.cancel("未识别到完整语音，没有发送") }
            }
        }
    }

    private func stopInput() {
        guard let audio = engine else { return }
        audio.stop()
        audio.inputNode.removeTap(onBus: 0)
        engine = nil
    }

    private func commit(_ text: String) {
        guard let id = token, released else { return }
        let value = text.trimmingCharacters(in: .whitespacesAndNewlines)
        reset()
        report(id, value.isEmpty ? "cancel" : "send", value.isEmpty ? "没有听清，未发送" : value)
    }

    func cancel(_ message: String = "已取消") {
        guard let id = token else { return }
        reset()
        report(id, "cancel", message)
    }

    private func reset() {
        token = nil
        stopInput()
        task?.cancel()
        task = nil
        request = nil
        recognizer = nil
        released = false
        finalText = nil
    }
}
