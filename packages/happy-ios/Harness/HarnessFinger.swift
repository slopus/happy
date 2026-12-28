#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import UIKit

/// Shows where the finger is, for a video of what it does (`-showFinger`),
/// and keeps how late the app's own frames came while it was down, in the
/// app's Documents/frames-late.txt: a recording drops frames of its own.
@MainActor
final class HarnessFinger: NSObject {
    private let dot = UIView(frame: CGRect(x: 0, y: 0, width: 44, height: 44))
    private weak var window: UIWindow?
    private var last: CFTimeInterval = 0
    private var frames = 0
    private var late: [String] = []

    init(window: HarnessWindow) {
        self.window = window
        super.init()
        dot.isUserInteractionEnabled = false
        dot.layer.cornerRadius = 22
        dot.backgroundColor = UIColor.black.withAlphaComponent(0.22)
        dot.layer.borderWidth = 1.5
        dot.layer.borderColor = UIColor.white.withAlphaComponent(0.9).cgColor
        dot.layer.zPosition = 10_000
        dot.alpha = 0
        window.onTouch = { [weak self] in self?.touched($0) }
        let link = CADisplayLink(target: self, selector: #selector(tick(_:)))
        link.add(to: .main, forMode: .common)
    }

    private func touched(_ touch: UITouch) {
        guard let window else { return }
        if dot.superview == nil { window.addSubview(dot) }
        dot.center = touch.location(in: window)
        let down = touch.phase != .ended && touch.phase != .cancelled
        if down == (dot.alpha == 0) { UIView.animate(withDuration: 0.15) { self.dot.alpha = down ? 1 : 0 } }
        if !down { try? "frames \(frames)\n\(late.joined(separator: "\n"))\n".write(to: URL.documentsDirectory.appendingPathComponent("frames-late.txt"), atomically: true, encoding: .utf8) }
    }

    @objc private func tick(_ link: CADisplayLink) {
        defer { last = link.timestamp }
        guard dot.alpha > 0, last > 0 else { return }
        frames += 1
        if link.timestamp - last > 0.025 { late.append(String(format: "%.3f +%.0f ms", link.timestamp, (link.timestamp - last) * 1000)) }
    }
}
#endif
