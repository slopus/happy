#if canImport(UIKit)
import HappyCore
import HappyLayout
import QuartzCore
import UIKit

/// The computer's page, drawn from its frames, and the finger on it. Its
/// frame is the picture's (`PersonalBrowserLayout.page`), so a point in it
/// maps to the frame's 0–1 coordinates by its bounds. A tap is a click, a
/// drag scrolls (and keeps gliding after a fling, as scrolls), a long press
/// is a right click with the edit menu over it: Copy, and in a field Cut,
/// Paste and Select All, carried by the daemon's clipboard messages.
@MainActor
final class PersonalBrowserPageView: UIView, UIGestureRecognizerDelegate, @preconcurrency UIEditMenuInteractionDelegate {
    struct Point: Equatable { var x: Double; var y: Double }

    var tapped: ((Point) -> Void)?
    var longPressed: ((Point) -> Void)?
    /// A scroll at a point, by CSS pixels.
    var scrolled: ((Point, Double, Double) -> Void)?
    var copy: ((_ cut: Bool) -> Void)?
    var paste: ((String) -> Void)?
    var selectAll: (() -> Void)?
    /// Whether a field takes typing now: its edit menu offers more.
    var editable = false
    /// The page's size in CSS pixels, from the last frame.
    private(set) var pageSize: CGSize?

    private let picture = CALayer()
    let tap = UITapGestureRecognizer()
    let pan = UIPanGestureRecognizer()
    let press = UILongPressGestureRecognizer()
    private lazy var editMenu = UIEditMenuInteraction(delegate: self)
    private var panPoint: Point?
    private var momentum: PersonalBrowserMomentum?
    private var glide: CADisplayLink?
    private var glideTime: CFTimeInterval = 0

    override init(frame: CGRect) {
        super.init(frame: frame)
        accessibilityIdentifier = "personal-browser-page"
        isAccessibilityElement = true
        accessibilityTraits = .allowsDirectInteraction
        accessibilityLabel = Strings.PersonalBrowser.title
        backgroundColor = .white
        picture.contentsGravity = .resize
        picture.magnificationFilter = .linear
        picture.minificationFilter = .trilinear
        layer.addSublayer(picture)
        tap.addTarget(self, action: #selector(didTap(_:)))
        pan.addTarget(self, action: #selector(didPan(_:)))
        pan.maximumNumberOfTouches = 1
        press.addTarget(self, action: #selector(didPress(_:)))
        press.delegate = self
        tap.require(toFail: press)
        for recognizer in [tap, pan, press] as [UIGestureRecognizer] { addGestureRecognizer(recognizer) }
        addInteraction(editMenu)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// Shows a decoded frame.
    func show(_ image: CGImage, page: CGSize) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        picture.contents = image
        CATransaction.commit()
        pageSize = page
    }

    var hasPicture: Bool { picture.contents != nil }

    /// A frame from another stream won't come: the picture goes.
    func clear() {
        picture.contents = nil
        pageSize = nil
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        picture.frame = bounds
        CATransaction.commit()
    }

    private func point(_ location: CGPoint, clamped: Bool = false) -> Point? {
        PersonalBrowserLayout.framePoint(location, page: bounds, clamped: clamped).map { Point(x: $0.x, y: $0.y) }
    }

    // MARK: Gestures

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        // A finger down stops a glide, as on a scroll view.
        stopGlide()
        super.touchesBegan(touches, with: event)
    }

    @objc private func didTap(_ recognizer: UITapGestureRecognizer) {
        guard let point = point(recognizer.location(in: self)) else { return }
        tapped?(point)
    }

    @objc private func didPress(_ recognizer: UILongPressGestureRecognizer) {
        guard recognizer.state == .began, let point = point(recognizer.location(in: self)) else { return }
        longPressed?(point)
        editMenu.presentEditMenu(with: UIEditMenuConfiguration(identifier: nil, sourcePoint: recognizer.location(in: self)))
    }

    @objc private func didPan(_ recognizer: UIPanGestureRecognizer) {
        switch recognizer.state {
        case .began:
            stopGlide()
            panPoint = point(recognizer.location(in: self), clamped: true)
            scroll(by: recognizer.translation(in: self))
            recognizer.setTranslation(.zero, in: self)
        case .changed:
            scroll(by: recognizer.translation(in: self))
            recognizer.setTranslation(.zero, in: self)
        case .ended:
            startGlide(recognizer.velocity(in: self))
        default:
            panPoint = nil
        }
    }

    private func scroll(by translation: CGPoint) {
        guard let panPoint, let pageSize, translation != .zero else { return }
        let delta = PersonalBrowserLayout.scrollDelta(translation, page: bounds, pageSize: pageSize)
        scrolled?(panPoint, delta.x, delta.y)
    }

    private func startGlide(_ velocity: CGPoint) {
        let momentum = PersonalBrowserMomentum(velocity: velocity)
        guard momentum.moving, !UIAccessibility.isReduceMotionEnabled else { panPoint = nil; return }
        self.momentum = momentum
        glideTime = CACurrentMediaTime()
        let link = CADisplayLink(target: self, selector: #selector(glideStep(_:)))
        link.add(to: .main, forMode: .common)
        glide = link
    }

    @objc private func glideStep(_ link: CADisplayLink) {
        let now = link.targetTimestamp
        let elapsed = now - glideTime
        glideTime = now
        guard var momentum, let moved = momentum.step(elapsed) else { stopGlide(); return }
        self.momentum = momentum
        scroll(by: moved)
    }

    private func stopGlide() {
        glide?.invalidate()
        glide = nil
        momentum = nil
    }

    override func willMove(toWindow newWindow: UIWindow?) {
        super.willMove(toWindow: newWindow)
        if newWindow == nil { stopGlide() }
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { false }

    // MARK: The edit menu

    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
        switch action {
        case #selector(UIResponderStandardEditActions.copy(_:)): return true
        case #selector(UIResponderStandardEditActions.cut(_:)), #selector(UIResponderStandardEditActions.selectAll(_:)): return editable
        case #selector(UIResponderStandardEditActions.paste(_:)): return editable && UIPasteboard.general.hasStrings
        default: return false
        }
    }

    override func copy(_ sender: Any?) { copy?(false) }
    override func cut(_ sender: Any?) { copy?(true) }
    override func selectAll(_ sender: Any?) { selectAll?() }

    override func paste(_ sender: Any?) {
        guard let text = UIPasteboard.general.string, !text.isEmpty else { return }
        paste?(text)
    }

    func editMenuInteraction(_ interaction: UIEditMenuInteraction, menuFor configuration: UIEditMenuConfiguration, suggestedActions: [UIMenuElement]) -> UIMenu? {
        UIMenu(children: suggestedActions)
    }
}
#endif
