import UIKit
import os
// TEMPORARY: how each list's drag ended.
@MainActor final class ZZPanLog: NSObject {
    static let shared = ZZPanLog()
    private var seen = Set<ObjectIdentifier>(), last: [(Double, CGFloat, CGFloat)] = [], began = 0.0, startAt: CGFloat = 0, startMove: CGFloat = 0
    private let file = ProcessInfo.processInfo.environment["PAN_LOG"]
    func start() {
        Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { _ in MainActor.assumeIsolated { ZZPanLog.shared.look() } }
    }
    private func look() {
        for scene in UIApplication.shared.connectedScenes { for window in (scene as? UIWindowScene)?.windows ?? [] { walk(window) } }
    }
    private func walk(_ view: UIView) {
        for g in view.gestureRecognizers ?? [] where g is UIPanGestureRecognizer && seen.insert(ObjectIdentifier(g)).inserted { g.addTarget(self, action: #selector(panned(_:))) }
        view.subviews.forEach(walk)
    }
    @objc private func panned(_ pan: UIPanGestureRecognizer) {
        let now = CACurrentMediaTime(), y = pan.translation(in: nil).y, v = pan.velocity(in: nil).y
        switch pan.state {
        case .began: last = []; began = now; startAt = pan.location(in: nil).y; startMove = y; last.append((now, y, v))
        case .changed: last.append((now, y, v))
        case .ended, .cancelled:
            let tail = last.suffix(6).map { String(format: "%.0f:%.1f:%.0f", ($0.0 - now) * 1000, $0.1, $0.2) }.joined(separator: " ")
            let host = pan.view!, at = host.bounds.origin.y
            let name = "\(type(of: pan))"
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.9) { MainActor.assumeIsolated { self.write("\(name) after \(host.bounds.origin.y - at)") } }
            write("\(type(of: pan)) on \(type(of: pan.view!)) state \(pan.state.rawValue) took \(Int((now - began) * 1000)) moves \(last.count) beganAt \(startAt) move \(startMove) endAt \(pan.location(in: nil).y) first \(last.dropFirst().first.map { "\($0.1):\(Int($0.2))" } ?? "-") end y \(y) v \(v) tail \(tail)")
        default: break
        }
    }
    private func write(_ line: String) { Logger(subsystem: "zz", category: "pan").notice("PANLOG \(line, privacy: .public)") }
}

/// `-plainScroll`: UIKit's own scroll view, for the same drags.
@MainActor final class ZZPlain: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad(); view.backgroundColor = .white
        let scroll = UIScrollView(frame: view.bounds); scroll.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        scroll.contentSize = CGSize(width: 300, height: 3240); scroll.contentInsetAdjustmentBehavior = .never; view.addSubview(scroll)
        for i in 0..<40 { let l = UILabel(frame: CGRect(x: 20, y: i * 81, width: 400, height: 81)); l.text = "Row \(i)"; scroll.addSubview(l) }
        scroll.accessibilityIdentifier = "plain"
    }
}
