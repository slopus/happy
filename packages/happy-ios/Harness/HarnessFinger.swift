#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import HappyLayout
@testable import HappyUI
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
        dot.backgroundColor = UIColor.black.withAlphaComponent(0.16)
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

    // MARK: A drag with no finger

    /// `-dragTour`: the sidebar's drags one after another at a hand's pace,
    /// through the list's own hold and carry, for a recording without a UI
    /// test, whose own work drops frames.
    func tour() async {
        guard let window else { return }
        func find(_ view: UIView) -> SidebarList? { (view as? SidebarList) ?? view.subviews.lazy.compactMap(find).first }
        guard let list = find(window) else { return }
        if dot.superview == nil { window.addSubview(dot) }
        func box(_ label: String) -> CGRect {
            if let view = list.mountedViews.first(where: { $0.row.label == label }) { return view.convert(view.box, to: list) }
            for view in list.tilesViews {
                if let index = view.rows.firstIndex(where: { $0.label == label }), let tile = view.tile(at: index, in: list) { return tile.frame }
            }
            return .zero
        }
        func at(_ box: CGRect, _ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: box.minX + box.width * x, y: box.minY + box.height * y) }
        func pause(_ seconds: Double) async { try? await Task.sleep(for: .seconds(seconds)) }
        /// Down, held, along `legs` and up; `label` nil: a widget's handle.
        func drag(_ label: String?, from start: CGPoint, _ legs: [(CGPoint, Double)]) async {
            dot.center = list.convert(start, to: window)
            UIView.animate(withDuration: 0.12) { self.dot.alpha = 1 }
            let row = list.mountedViews.first { $0.row.label == label }
            let tiles = list.tilesViews.first { $0.rows.contains { $0.label == label } }
            let index = tiles?.rows.firstIndex { $0.label == label }
            if label == nil {
                await pause(0.2)
                list.arranger.followHandle(.began, at: start)
            } else if let row {
                row.pressed = true
                await pause(0.5)
                list.openHold(row, at: start)
            } else if let tiles, let index {
                tiles.tile(at: index, in: list)?.view.pressed = true
                await pause(0.5)
                tiles.tile(at: index, in: list)?.view.unpress()
                list.openTileHold(tiles, index: index, at: start)
            }
            await pause(0.3)
            func send(_ state: UIGestureRecognizer.State, _ point: CGPoint) {
                dot.center = list.convert(point, to: window)
                if label == nil { list.arranger.followHandle(state, at: point) } else { list.arranger.follow(state, at: point) }
            }
            var from = start
            for (to, takes) in legs {
                let began = CACurrentMediaTime()
                await FrameSteps.each { now in
                    let part = min(1, max(0, (now - began) / takes)), eased = part * part * part * (part * (part * 6 - 15) + 10)
                    send(.changed, CGPoint(x: from.x + (to.x - from.x) * eased, y: from.y + (to.y - from.y) * eased))
                    return part < 1
                }
                from = to
            }
            send(.ended, from)
            UIView.animate(withDuration: 0.15) { self.dot.alpha = 0 }
            await pause(1.3)
        }
        await pause(3)
        let right = list.bounds.width - 45, landing = "Landing page copy", crash = "Fix login crash"
        // Pinned at the line, as a normal row.
        var line = at(box(crash), 0.3, 0.05)
        await drag(landing, from: at(box(landing), 0.3, 0.5), [(line, 1.1), (line, 0.9)])
        // Along the line to the "+": small icons of its own.
        line = CGPoint(x: line.x, y: box(crash).minY - 8)
        await drag(landing, from: at(box(landing), 0.3, 0.5), [(line, 0.7), (line, 0.6), (CGPoint(x: right, y: line.y), 1.0), (CGPoint(x: right, y: line.y), 0.6)])
        // A large avatar among the small icons.
        let beside = at(box(landing), 0.85, 0.5)
        await drag("Release Bot", from: at(box("Release Bot"), 0.5, 0.5), [(beside, 0.9), (beside, 0.6)])
        // The whole section to the top, by its handle.
        let tile = box(landing), handle = CGPoint(x: list.bounds.midX, y: tile.minY - 5)
        let top = CGPoint(x: handle.x, y: box("Happy").minY - 22)
        await drag(nil, from: handle, [(top, 1.0), (top, 0.5)])
        // Down into the list: unpinned.
        let low = CGPoint(x: list.bounds.width * 0.35, y: list.bounds.height * 0.72)
        await drag(landing, from: at(box(landing), 0.5, 0.5), [(low, 1.3), (low, 0.6)])
        try? "done".write(to: URL.documentsDirectory.appendingPathComponent("tour-done.txt"), atomically: true, encoding: .utf8)
    }

    @objc private func tick(_ link: CADisplayLink) {
        defer { last = link.timestamp }
        guard dot.alpha > 0, last > 0 else { return }
        frames += 1
        if link.timestamp - last > 0.025 { late.append(String(format: "%.3f +%.0f ms", link.timestamp, (link.timestamp - last) * 1000)) }
    }
}

/// Runs once a display frame until it says it is done.
@MainActor
private final class FrameSteps: NSObject {
    private let step: (CFTimeInterval) -> Bool
    private var done: CheckedContinuation<Void, Never>?

    private init(_ step: @escaping (CFTimeInterval) -> Bool) { self.step = step }

    static func each(_ step: @escaping (CFTimeInterval) -> Bool) async {
        let steps = FrameSteps(step)
        await withCheckedContinuation { done in
            steps.done = done
            CADisplayLink(target: steps, selector: #selector(tick(_:))).add(to: .main, forMode: .common)
        }
    }

    @objc private func tick(_ link: CADisplayLink) {
        guard !step(CACurrentMediaTime()) else { return }
        link.invalidate()
        done?.resume()
        done = nil
    }
}
#endif
