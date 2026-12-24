#if canImport(UIKit)
import HappyIcons
import HappyLayout
import UIKit
import UIKit.UIGestureRecognizerSubclass

/// One recognizer on the transcript, ahead of both the list pan and leave.
/// Resolve eligibility again at release. Never retain the message across a
/// reload or let a returning animation follow a recycled view.
final class ReplySwipe: UIGestureRecognizer {
    struct Target {
        let own: Bool
        let reply: @MainActor () -> Void
    }
    var targetAt: ((String) -> Target?)?
    private weak var row: AgentChatRowView?
    private var id = ""
    private var origin = CGPoint.zero
    private var drag = ReplyDrag(own: false)
    private let tick = UIImpactFeedbackGenerator(style: .heavy)
    private var badge: ReplyBadge?

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        guard row == nil, touches.count == 1, let touch = touches.first else { cancel(); return }
        var hit = touch.view
        while let current = hit, !(current is AgentChatRowView) {
            if current is UIControl || current is UIScrollView { state = .failed; return }
            hit = current.superview
        }
        guard let row = hit as? AgentChatRowView, !row.isLifted, !row.canvas.veiled,
              row.permitsReply(at: touch.location(in: row.canvas)),
              let target = targetAt?(row.plan.id) else { state = .failed; return }
        self.row = row
        id = row.plan.id
        origin = touch.location(in: view)
        drag = ReplyDrag(own: target.own)
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
        guard let touch = touches.first, let row, row.plan.id == id, row.window != nil, !row.isLifted else { cancel(); return }
        let point = touch.location(in: view)
        let dx = point.x - origin.x
        if state == .possible {
            switch ReplyDrag.direction(dx: dx, dy: point.y - origin.y) {
            case .pending: return
            case .yield: state = .failed; return
            case .reply: state = .began
            }
            guard state == .began else { return }
            tick.prepare()
            let icon = ReplyBadge()
            badge = icon
            let frame = row.convert(row.bounds, to: view)
            icon.center = CGPoint(x: frame.maxX, y: max(frame.minY + 16, min(frame.maxY - 16, origin.y)))
            view?.addSubview(icon)
        } else { state = .changed }
        let crossed = drag.update(left: -dx)
        row.slideReply(-drag.distance)
        badge?.show(drag, popped: crossed)
        if crossed { tick.impactOccurred() }
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
        guard state == .began || state == .changed else { state = .failed; return }
        if let last = touches.first { _ = drag.update(left: origin.x - last.location(in: view).x) }
        let valid = row?.window != nil && row?.plan.id == id && row?.isLifted == false
        let action = drag.answers(cancelled: false, sameMessage: valid) ? targetAt?(id) : nil
        state = .ended
        finish()
        action?.reply()
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { cancel() }
    private func cancel() { state = state == .possible ? .failed : .cancelled; finish() }
    func losing(_ old: AgentChatRowView) { if row === old { cancel() } }
    override func reset() { finish(); super.reset() }

    private func finish() {
        guard let icon = badge else { row = nil; return }
        let target = row
        badge = nil
        row = nil
        UIView.animate(withDuration: 0.3, delay: 0, usingSpringWithDamping: 0.8, initialSpringVelocity: 0,
                       options: [.allowUserInteraction, .beginFromCurrentState]) {
            target?.slideReply(0)
            icon.transform = CGAffineTransform(scaleX: 0.05, y: 0.05)
            icon.alpha = 0
        } completion: { _ in icon.removeFromSuperview() }
    }
}

private final class ReplyBadge: UIView {
    private let ring = CAShapeLayer()
    init() {
        super.init(frame: CGRect(x: 0, y: 0, width: 33, height: 33))
        isUserInteractionEnabled = false
        backgroundColor = .systemBlue
        layer.cornerRadius = 16.5
        let glyph = UIImageView(image: Glyphs.image("arrow-undo-outline", size: 19).withRenderingMode(.alwaysTemplate))
        glyph.tintColor = .white
        glyph.center = CGPoint(x: 16.5, y: 16.5)
        addSubview(glyph)
        ring.path = UIBezierPath(ovalIn: bounds.insetBy(dx: 2, dy: 2)).cgPath
        ring.fillColor = nil
        ring.strokeColor = UIColor.white.cgColor
        ring.lineWidth = 1.5
        layer.addSublayer(ring)
    }
    required init?(coder: NSCoder) { fatalError() }
    func show(_ drag: ReplyDrag, popped: Bool) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        ring.strokeEnd = drag.progress
        CATransaction.commit()
        let scale = max(0.01, drag.progress)
        transform = CGAffineTransform(translationX: -drag.distance * 0.5, y: 0).scaledBy(x: scale, y: scale)
        if popped {
            let pop = CAKeyframeAnimation(keyPath: "transform.scale")
            pop.values = [1, 1.2, 1]
            pop.duration = 0.22
            layer.add(pop, forKey: "pop")
        }
    }
}
#endif
