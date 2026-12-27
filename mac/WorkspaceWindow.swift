import AppKit
import WebKit

final class WorkspaceWebView: WKWebView {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

final class WorkspaceWindow: NSWindow {
    private var down: NSEvent?
    private var backdrop: NSKeyValueObservation?

    func installWorkspace(_ web: WKWebView) {
        let surface = contentView!
        web.frame = surface.bounds
        web.autoresizingMask = [.width, .height]
        surface.addSubview(web)
        showWorkspace(web, visible: false)
    }

    func showWorkspace(_ web: WKWebView, visible: Bool) {
        backdrop = nil
        web.isHidden = !visible
        guard visible else {
            // The native startup and failure views follow the Mac's appearance.
            appearance = nil
            backgroundColor = .windowBackgroundColor
            return
        }

        // Leave the bounce area to WebKit. Its resolved page color reflects
        // the actual body, which can differ from the theme-color in the head.
        backdrop = web.observe(\.underPageBackgroundColor, options: [.initial, .new]) { [weak self] page, _ in
            guard let self, page.window === self, !page.isHidden,
                  let color = page.underPageBackgroundColor.usingColorSpace(.sRGB),
                  color.alphaComponent == 1 else { return }
            let brightness = 0.2126 * color.redComponent + 0.7152 * color.greenComponent + 0.0722 * color.blueComponent
            let mode: NSAppearance.Name = brightness < 0.5 ? .darkAqua : .aqua
            if self.appearance?.name != mode { self.appearance = NSAppearance(named: mode) }
            self.backgroundColor = color
        }
    }

    // AppKit owns the actual drag. WebKit only identifies non-interactive parts
    // of the top row so a click on a tab, disclosure button or text field is safe.
    override func sendEvent(_ event: NSEvent) {
        if event.type == .leftMouseDown {
            down = event.locationInWindow.y >= frame.height - 90 ? event : nil
        } else if event.type == .leftMouseUp {
            down = nil
        }
        super.sendEvent(event)
    }

    func dragTitle() {
        guard let event = down, ProcessInfo.processInfo.systemUptime - event.timestamp < 0.5 else { return }
        down = nil
        if event.clickCount == 2 {
            switch UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick") {
            case "Minimize": miniaturize(nil)
            case "None": break
            default: performZoom(nil)
            }
        } else {
            performDrag(with: event)
        }
    }
}
