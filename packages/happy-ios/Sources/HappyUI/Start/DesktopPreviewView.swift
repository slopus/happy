#if canImport(UIKit)
import HappyLayout
import UIKit

/// The guides' picture of Happy Desktop (`DesktopPreviewLayout`): Pair
/// self hosted agent's shows the welcome, its toggle and Self host on this
/// computer; Continue on your computer's show the same welcome with Cloud
/// chosen and Setup Happy Cloud, then Continue mobile onboarding alone,
/// in Desktop's rainbow. An arrow
/// cursor is on the action; the rest is faded, so it stands out. Always
/// Desktop's dark window, whatever the phone's appearance. A picture, not
/// a control: it takes no touch and reads out as one image.
final class DesktopPreviewView: UIView {
    enum Kind {
        case selfHosted, cloudWelcome, cloud
        /// Desktop's welcome, its toggle on this half.
        var toggled: Int? { self == .selfHosted ? 0 : self == .cloudWelcome ? 1 : nil }
    }

    private enum Colors {
        static let window = UIColor(red: 8 / 255, green: 7 / 255, blue: 18 / 255, alpha: 1)
        static let bar = UIColor(white: 1, alpha: 0.06)
        static let line = UIColor(red: 36 / 255, green: 36 / 255, blue: 63 / 255, alpha: 1)
        static let caption = UIColor(red: 209 / 255, green: 209 / 255, blue: 232 / 255, alpha: 1)
        static let control = UIColor(white: 1, alpha: 0.06)
        static let controlLine = UIColor(white: 1, alpha: 0.16)
        /// Desktop's action label on its white fill.
        static let actionInk = UIColor(red: 20 / 255, green: 17 / 255, blue: 46 / 255, alpha: 1)
        static let tag = UIColor(red: 124 / 255, green: 58 / 255, blue: 237 / 255, alpha: 1)
        static let dots = [UIColor(red: 1, green: 95 / 255, blue: 87 / 255, alpha: 1),
                           UIColor(red: 254 / 255, green: 188 / 255, blue: 46 / 255, alpha: 1),
                           UIColor(red: 40 / 255, green: 200 / 255, blue: 64 / 255, alpha: 1)]
        /// The sky's glows, as Desktop's welcome has them in two corners.
        static let violet = UIColor(red: 124 / 255, green: 58 / 255, blue: 237 / 255, alpha: 0.7)
        static let blue = UIColor(red: 37 / 255, green: 64 / 255, blue: 235 / 255, alpha: 0.5)
        /// Continue mobile onboarding's rainbow, left to right.
        static let rainbow: [UInt32] = [0xE11D48, 0xEA580C, 0xB45309, 0x15803D, 0x0369A1, 0x6D28D9, 0xBE185D, 0xE11D48]
    }

    /// What isn't clicked is drawn at this opacity.
    static let fade: CGFloat = 0.55

    let kind: Kind
    /// Less sky: a guide with little room.
    var compact = false {
        didSet { if compact != oldValue { setNeedsLayout() } }
    }
    private let glows = [CAGradientLayer(), CAGradientLayer()]
    private let bar = UIView()
    private let dots = (0..<3).map { _ in UIView() }
    private let caption = UILabel()
    /// What isn't clicked, faded as one.
    private let faded = UIView()
    private let toggle = UIView()
    private let thumb = UIView()
    private let toggleLabels = [UILabel(), UILabel()]
    private let betaTag = UILabel()
    private let action = UIView()
    private let rainbow = CAGradientLayer()
    private let sheen = CAGradientLayer()
    private let actionLabel = UILabel()
    private let cursor = CAShapeLayer()

    init(_ kind: Kind) {
        self.kind = kind
        super.init(frame: .zero)
        isUserInteractionEnabled = false
        overrideUserInterfaceStyle = .dark
        backgroundColor = Colors.window
        clipsToBounds = true
        layer.cornerRadius = DesktopPreviewLayout.Metrics.radius
        layer.cornerCurve = .continuous
        layer.borderWidth = 1
        layer.borderColor = Colors.line.cgColor
        let words = Strings.DesktopPreview.self
        let actionWords = switch kind {
        case .selfHosted: words.selfHost
        case .cloudWelcome: Strings.Start.cloudAction
        case .cloud: words.resume
        }
        isAccessibilityElement = true
        accessibilityTraits = .image
        accessibilityLabel = words.label(actionWords)
        accessibilityIdentifier = switch kind {
        case .selfHosted: "desktop-preview-self-hosted"
        case .cloudWelcome: "desktop-preview-cloud-welcome"
        case .cloud: "desktop-preview-cloud"
        }
        for (glow, color) in zip(glows, [Colors.violet, Colors.blue]) {
            glow.type = .radial
            glow.colors = [color.cgColor, color.withAlphaComponent(0).cgColor]
            glow.startPoint = CGPoint(x: 0.5, y: 0.5)
            glow.endPoint = CGPoint(x: 1, y: 1)
            layer.addSublayer(glow)
        }
        bar.backgroundColor = Colors.bar
        addSubview(bar)
        for (dot, color) in zip(dots, Colors.dots) {
            dot.backgroundColor = color
            dot.layer.cornerRadius = DesktopPreviewLayout.Metrics.dot / 2
            addSubview(dot)
        }
        caption.text = words.caption
        caption.font = .systemFont(ofSize: 10, weight: .medium)
        caption.textColor = Colors.caption
        addSubview(caption)

        faded.alpha = Self.fade
        addSubview(faded)
        if let toggled = kind.toggled {
            toggle.backgroundColor = Colors.control
            toggle.layer.borderWidth = 1
            toggle.layer.borderColor = Colors.controlLine.cgColor
            thumb.backgroundColor = .white
            faded.addSubview(toggle)
            faded.addSubview(thumb)
            for (index, (label, text)) in zip(toggleLabels, [Strings.Start.toggleSelfHosted, Strings.Start.toggleCloud]).enumerated() {
                label.text = text
                label.font = .systemFont(ofSize: 10, weight: .semibold)
                label.textColor = index == toggled ? Colors.actionInk : .white
                faded.addSubview(label)
            }
            betaTag.text = Strings.Start.cloudTag
            betaTag.font = .systemFont(ofSize: 7.5, weight: .bold)
            betaTag.textColor = .white
            betaTag.textAlignment = .center
            betaTag.backgroundColor = Colors.tag
            betaTag.clipsToBounds = true
            faded.addSubview(betaTag)
        }
        addSubview(action)
        actionLabel.text = actionWords
        actionLabel.font = .systemFont(ofSize: 10.5, weight: .bold)
        if kind != .cloud {
            action.backgroundColor = .white
            actionLabel.textColor = Colors.actionInk
        } else {
            action.clipsToBounds = true
            rainbow.colors = Colors.rainbow.map { Self.rgb($0).cgColor }
            // 100°, twice the button's width: its first half shows, still.
            rainbow.startPoint = CGPoint(x: 0, y: 0.45)
            rainbow.endPoint = CGPoint(x: 1, y: 0.55)
            action.layer.addSublayer(rainbow)
            sheen.type = .radial
            sheen.colors = [UIColor(white: 1, alpha: 0.28).cgColor, UIColor(white: 1, alpha: 0).cgColor]
            sheen.locations = [0, 0.6]
            sheen.startPoint = CGPoint(x: 0.5, y: 0)
            sheen.endPoint = CGPoint(x: 1.1, y: 1)
            action.layer.addSublayer(sheen)
            actionLabel.textColor = .white
            actionLabel.shadowColor = UIColor(white: 0, alpha: 0.45)
            actionLabel.shadowOffset = CGSize(width: 0, height: 1)
        }
        action.addSubview(actionLabel)
        // A desktop arrow: black, outlined in white, over everything.
        cursor.path = Self.arrow.cgPath
        cursor.fillColor = UIColor.black.cgColor
        cursor.strokeColor = UIColor.white.cgColor
        cursor.lineWidth = 1.2
        cursor.lineJoin = .round
        layer.addSublayer(cursor)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    private static func rgb(_ value: UInt32) -> UIColor {
        UIColor(red: CGFloat((value >> 16) & 0xFF) / 255, green: CGFloat((value >> 8) & 0xFF) / 255, blue: CGFloat(value & 0xFF) / 255, alpha: 1)
    }

    /// The arrow in `DesktopPreviewLayout.Metrics.cursor`'s box, its tip at the origin.
    private static let arrow: UIBezierPath = {
        let path = UIBezierPath()
        path.move(to: .zero)
        for point in [(0, 15.5), (3.7, 12.2), (6.3, 18), (8.8, 17), (6.3, 11.3), (11.2, 11.3)] { path.addLine(to: CGPoint(x: point.0, y: point.1)) }
        path.close()
        return path
    }()

    private static func measure(_ label: UILabel) -> CGSize {
        label.sizeThatFits(CGSize(width: CGFloat.greatestFiniteMagnitude, height: .greatestFiniteMagnitude))
    }

    func layout(width: CGFloat, compact: Bool? = nil) -> DesktopPreviewLayout {
        let tagSize = Self.measure(betaTag)
        return DesktopPreviewLayout(
            width: width, caption: Self.measure(caption),
            toggleLabels: kind.toggled == nil ? [] : toggleLabels.map(Self.measure),
            tag: kind.toggled == nil ? .zero : CGSize(width: ceil(tagSize.width) + 8, height: ceil(tagSize.height) + 2),
            selected: kind.toggled ?? 0,
            action: Self.measure(actionLabel), compact: compact ?? self.compact
        )
    }

    override func sizeThatFits(_ size: CGSize) -> CGSize { layout(width: size.width).size }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = layout(width: bounds.width)
        let side = bounds.width * 0.8
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        glows[0].frame = CGRect(x: bounds.width - side / 2, y: -side / 2, width: side, height: side)
        glows[1].frame = CGRect(x: -side / 2, y: bounds.height - side / 2, width: side, height: side)
        cursor.frame = layout.cursor
        let action = layout.action.frame
        rainbow.frame = CGRect(x: 0, y: 0, width: action.width * 2, height: action.height)
        sheen.frame = CGRect(x: -action.width * 0.1, y: -action.height * 0.2, width: action.width * 1.2, height: action.height * 0.9)
        CATransaction.commit()
        faded.frame = bounds
        bar.setLayoutFrame(layout.bar)
        for (dot, frame) in zip(dots, layout.dots) { dot.setLayoutFrame(frame) }
        caption.setLayoutFrame(layout.caption)
        toggle.setLayoutFrame(layout.toggle)
        toggle.layer.cornerRadius = layout.toggle.height / 2
        thumb.setLayoutFrame(layout.thumb)
        thumb.layer.cornerRadius = layout.thumb.height / 2
        for (label, frame) in zip(toggleLabels, layout.toggleLabels) { label.setLayoutFrame(frame) }
        betaTag.setLayoutFrame(layout.tag)
        betaTag.layer.cornerRadius = layout.tag.height / 2
        Self.place(self.action, actionLabel, layout.action)
    }

    private static func place(_ control: UIView, _ label: UILabel, _ frame: DesktopPreviewLayout.Control) {
        control.setLayoutFrame(frame.frame)
        control.layer.cornerRadius = frame.frame.height / 2
        label.transform = .identity
        label.bounds = CGRect(origin: .zero, size: CGSize(width: frame.label.width / frame.labelScale, height: frame.label.height / frame.labelScale))
        label.center = CGPoint(x: frame.label.midX, y: frame.label.midY)
        label.transform = CGAffineTransform(scaleX: frame.labelScale, y: frame.labelScale)
    }
}
#endif
