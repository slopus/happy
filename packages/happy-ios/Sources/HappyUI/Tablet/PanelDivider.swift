#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// How wide the person drew each panel, on this device; nil until they do,
/// and held to what the window has room for wherever it is read.
enum PanelWidth: String {
    /// Home's list, beside the main panel.
    case home = "happy.panelWidth.home"
    /// The conversation, beside its content.
    case conversation = "happy.panelWidth.conversation"

    var wanted: CGFloat? {
        get {
            let width = UserDefaults.standard.double(forKey: rawValue)
            return width.isFinite && width > 0 ? width : nil
        }
        nonmutating set {
            if let newValue { UserDefaults.standard.set(Double(newValue), forKey: rawValue) } else { UserDefaults.standard.removeObject(forKey: rawValue) }
        }
    }
}

/// The line between two panels, taken hold of (`PanelDividerLayout`): dragged,
/// tapped twice to go back to where it starts, hovered by a pointer, and
/// adjusted by VoiceOver. What it stands over stays in reach: its gestures
/// are its surface's, only sideways and only by the line, and its view is
/// touched by nothing but a pointer passing over.
///
/// A drag moves the line alone, every frame; both panels are laid out for it
/// when the finger rests or lifts (`settled`), as a conversation or a web
/// page laid out for every frame would drop them.
@MainActor
final class PanelDivider: NSObject, UIGestureRecognizerDelegate, UIPointerInteractionDelegate {
    private let surface: UIView
    private let handle = Handle()
    private let pan = UIPanGestureRecognizer()
    private let tap = UITapGestureRecognizer()
    private var resting: Timer?
    private var layout: PanelDividerLayout?
    /// A finger comes down on the surface: a last look at where the line is.
    var reached: () -> Void = {}
    /// Taken hold of, and how far from where: to the right.
    var began: () -> Void = {}
    var moved: (CGFloat) -> Void = { _ in }
    /// The finger rests or lifted: lay out for where it is.
    var settled: () -> Void = {}
    /// Let go.
    var ended: () -> Void = {}
    var reset: () -> Void = {}
    /// The panel it is named for, wider or narrower by `PanelDividerLayout.Metrics.step`.
    var stepped: (CGFloat) -> Void = { _ in }

    private(set) var isDragging = false

    init(on surface: UIView, label: String, identifier: String) {
        self.surface = surface
        super.init()
        pan.maximumNumberOfTouches = 1
        pan.allowedScrollTypesMask = []
        pan.addTarget(self, action: #selector(panned))
        tap.numberOfTapsRequired = 2
        tap.addTarget(self, action: #selector(tapped))
        for gesture in [pan, tap] {
            gesture.delegate = self
            surface.addGestureRecognizer(gesture)
        }
        handle.accessibilityLabel = label
        handle.accessibilityIdentifier = identifier
        handle.accessibilityCustomActions = [UIAccessibilityCustomAction(name: Strings.Tablet.resetWidth) { [weak self] _ in
            self?.reset()
            return true
        }]
        handle.stepped = { [weak self] in self?.stepped($0) }
        handle.addInteraction(UIPointerInteraction(delegate: self))
        handle.isHidden = true
        surface.addSubview(handle)
    }

    /// Where its line is on the surface, and how wide its panel is of the
    /// two; nil where there is nothing to move.
    func place(_ layout: PanelDividerLayout?, line: CGFloat = 0, share: CGFloat = 0) {
        self.layout = layout
        handle.isHidden = layout == nil
        guard let layout else { return }
        handle.frame = layout.touch
        handle.line = line - layout.touch.minX
        handle.accessibilityValue = Double(share).formatted(.percent.precision(.fractionLength(0)).locale(AppLocalization.locale))
        if surface.subviews.last !== handle { surface.bringSubviewToFront(handle) }
    }

    func remove() {
        resting?.invalidate()
        surface.removeGestureRecognizer(pan)
        surface.removeGestureRecognizer(tap)
        handle.removeFromSuperview()
    }

    @objc private func panned() {
        switch pan.state {
        case .began:
            isDragging = true
            handle.isHeld = true
            began()
            moved(pan.translation(in: surface).x)
            rest()
        case .changed:
            moved(pan.translation(in: surface).x)
            rest()
        case .ended, .cancelled, .failed:
            guard isDragging else { return }
            resting?.invalidate()
            isDragging = false
            handle.isHeld = false
            settled()
            ended()
        default: break
        }
    }

    /// The finger still down, and still.
    private func rest() {
        resting?.invalidate()
        let timer = Timer(timeInterval: 0.08, repeats: false) { [weak self] _ in MainActor.assumeIsolated { self?.settled() } }
        RunLoop.main.add(timer, forMode: .common)
        resting = timer
    }

    @objc private func tapped() { reset() }

    // MARK: What is the line's, and what is what stands there's

    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        if gesture === pan, !isDragging { reached() }
        guard let layout, !handle.isHidden else { return false }
        let point = touch.location(in: surface)
        // The ends of a selection are dragged too, close to the line.
        let area = gesture === tap || Self.selects(touch.view) ? layout.tap : layout.touch
        return area.contains(point)
    }

    func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
        guard gesture === pan else { return true }
        let velocity = pan.velocity(in: surface)
        return abs(velocity.x) > abs(velocity.y)
    }

    /// Taken sideways there, it is the line's before a swipe back's, a
    /// list's or a web page's.
    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
        gesture === pan && other is UIPanGestureRecognizer
    }

    /// What is under the line may answer the first of two taps.
    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { gesture === tap }

    private static func selects(_ view: UIView?) -> Bool {
        var view = view
        while let current = view {
            if let text = current as? UITextView { return text.isFirstResponder && text.selectedRange.length > 0 }
            view = current.superview
        }
        return false
    }

    // MARK: Pointer

    func pointerInteraction(_ interaction: UIPointerInteraction, styleFor region: UIPointerRegion) -> UIPointerStyle? {
        let style = UIPointerStyle(shape: .verticalBeam(length: 20))
        style.accessories = [.arrow(.left), .arrow(.right)]
        return style
    }

    func pointerInteraction(_ interaction: UIPointerInteraction, willEnter region: UIPointerRegion, animator: any UIPointerInteractionAnimating) { handle.isHovered = true }
    func pointerInteraction(_ interaction: UIPointerInteraction, willExit region: UIPointerRegion, animator: any UIPointerInteractionAnimating) { handle.isHovered = false }

    /// Its touch target: a grip on the line while it is held or hovered.
    private final class Handle: UIView {
        private let grip = UIView()
        var stepped: (CGFloat) -> Void = { _ in }
        var line: CGFloat = 0 { didSet { if line != oldValue { setNeedsLayout() } } }
        var isHeld = false { didSet { show() } }
        var isHovered = false { didSet { show() } }

        init() {
            super.init(frame: .zero)
            grip.alpha = 0
            grip.backgroundColor = UIColor(Palette.textSecondary)
            grip.layer.cornerRadius = PanelDividerLayout.Metrics.grip.width / 2
            grip.isUserInteractionEnabled = false
            addSubview(grip)
            isAccessibilityElement = true
            accessibilityTraits = .adjustable
        }

        @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

        override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
            event?.type == .hover && super.point(inside: point, with: event)
        }

        override func layoutSubviews() {
            super.layoutSubviews()
            let size = PanelDividerLayout.Metrics.grip
            let x = min(max(0, line - size.width / 2), bounds.width - size.width)
            grip.setLayoutFrame(CGRect(x: x, y: (bounds.height - size.height) / 2, width: size.width, height: size.height))
        }

        override func accessibilityIncrement() { stepped(PanelDividerLayout.Metrics.step) }
        override func accessibilityDecrement() { stepped(-PanelDividerLayout.Metrics.step) }

        private func show() {
            let alpha: CGFloat = isHeld || isHovered ? 1 : 0
            UIView.animate(withDuration: 0.15, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction]) { self.grip.alpha = alpha }
        }
    }
}
#endif
