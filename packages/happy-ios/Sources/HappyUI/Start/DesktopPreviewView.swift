#if canImport(UIKit)
import HappyLayout
import UIKit

/// Pair self hosted agent's and Setup desktop app's picture of Happy
/// Desktop's welcome (`DesktopPreviewLayout`): its window, sky, toggle and
/// both buttons, an arrow cursor on the one to click, Self host on this
/// computer for Self Hosted or Resume mobile onboarding for Happy Cloud.
/// The rest is faded, so the button to click stands out. Always Desktop's dark window, whatever the phone's
/// appearance. A picture, not a control: it takes no touch and reads out
/// as one image.
final class DesktopPreviewView: UIView {
    enum Kind { case local, cloud }

    private enum Colors {
        static let window = UIColor(red: 8 / 255, green: 8 / 255, blue: 16 / 255, alpha: 1)
        static let bar = UIColor(white: 1, alpha: 0.06)
        static let line = UIColor(red: 36 / 255, green: 36 / 255, blue: 63 / 255, alpha: 1)
        static let caption = UIColor(red: 209 / 255, green: 209 / 255, blue: 232 / 255, alpha: 1)
        static let control = UIColor(white: 1, alpha: 0.07)
        static let controlLine = UIColor(white: 1, alpha: 0.16)
        static let resumeInk = UIColor(white: 0.86, alpha: 1)
        static let mainInk = UIColor(red: 18 / 255, green: 18 / 255, blue: 23 / 255, alpha: 1)
        /// The sky's glows, as Desktop's welcome has them in two corners.
        static let violet = UIColor(red: 124 / 255, green: 58 / 255, blue: 237 / 255, alpha: 0.75)
        static let blue = UIColor(red: 37 / 255, green: 64 / 255, blue: 235 / 255, alpha: 0.55)
    }

    let kind: Kind
    private let glows = [CAGradientLayer(), CAGradientLayer()]
    private let bar = UIView()
    private let dots = (0..<3).map { _ in UIView() }
    private let caption = UILabel()
    private let toggle = UIView()
    private let thumb = UIView()
    private let toggleLabels = [UILabel(), UILabel()]
    private let selfHost = UIView()
    private let selfHostLabel = UILabel()
    private let or = UILabel()
    private let resume = UIView()
    private let resumeLabel = UILabel()
    private let cursor = CAShapeLayer()
    /// What isn't clicked: the toggle, "or" and the other button.
    private let faded = UIView()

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
        let words = Strings.PairMyComputer.self
        isAccessibilityElement = true
        accessibilityTraits = .image
        accessibilityLabel = words.previewLabel(kind == .local ? words.selfHost : words.resume)
        accessibilityIdentifier = kind == .local ? "desktop-preview-local" : "desktop-preview-cloud"
        for (glow, color) in zip(glows, [Colors.violet, Colors.blue]) {
            glow.type = .radial
            glow.colors = [color.cgColor, color.withAlphaComponent(0).cgColor]
            glow.startPoint = CGPoint(x: 0.5, y: 0.5)
            glow.endPoint = CGPoint(x: 1, y: 1)
            layer.addSublayer(glow)
        }
        bar.backgroundColor = Colors.bar
        addSubview(bar)
        for dot in dots {
            dot.backgroundColor = Colors.caption.withAlphaComponent(0.6)
            dot.layer.cornerRadius = DesktopPreviewLayout.Metrics.dot / 2
            addSubview(dot)
        }
        caption.text = words.previewCaption
        caption.font = .systemFont(ofSize: 10, weight: .medium)
        caption.textColor = Colors.caption
        addSubview(caption)
        toggle.backgroundColor = Colors.control
        toggle.layer.borderWidth = 1
        toggle.layer.borderColor = Colors.controlLine.cgColor
        thumb.backgroundColor = .white
        addSubview(toggle)
        addSubview(thumb)
        for (index, (toggleLabel, text)) in zip(toggleLabels, [words.desktopLocal, words.desktopCloud]).enumerated() {
            toggleLabel.text = text
            toggleLabel.font = .systemFont(ofSize: 10, weight: .semibold)
            toggleLabel.textColor = index == 0 ? Colors.mainInk : .white
            addSubview(toggleLabel)
        }
        selfHost.backgroundColor = .white
        addSubview(selfHost)
        selfHostLabel.text = words.selfHost
        selfHostLabel.font = .systemFont(ofSize: 10.5, weight: .semibold)
        selfHostLabel.textColor = Colors.mainInk
        selfHost.addSubview(selfHostLabel)
        or.text = Strings.Start.or
        or.font = .systemFont(ofSize: 9, weight: .regular)
        or.textColor = Colors.caption.withAlphaComponent(0.6)
        addSubview(or)
        resume.backgroundColor = Colors.control
        resume.layer.borderWidth = 1
        resume.layer.borderColor = Colors.controlLine.cgColor
        addSubview(resume)
        resumeLabel.text = words.resume
        resumeLabel.font = .systemFont(ofSize: 10.5, weight: .semibold)
        resumeLabel.textColor = Colors.resumeInk
        resume.addSubview(resumeLabel)
        // What isn't clicked, faded: the toggle, "or" and the other button.
        // Faded as one, so the toggle's words keep their contrast on its thumb.
        faded.alpha = Self.fade
        faded.isUserInteractionEnabled = false
        insertSubview(faded, belowSubview: kind == .local ? selfHost : resume)
        for view in [toggle, thumb] + toggleLabels + [or, kind == .local ? resume : selfHost] as [UIView] { faded.addSubview(view) }
        // A desktop arrow: black, outlined in white, over everything.
        cursor.path = Self.arrow.cgPath
        cursor.fillColor = UIColor.black.cgColor
        cursor.strokeColor = UIColor.white.cgColor
        cursor.lineWidth = 1.2
        cursor.lineJoin = .round
        layer.addSublayer(cursor)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// What isn't clicked is drawn at this opacity.
    static let fade: CGFloat = 0.55

    /// The arrow in `DesktopPreviewLayout.Metrics.cursor`'s box, its tip at the origin.
    private static let arrow: UIBezierPath = {
        let path = UIBezierPath()
        path.move(to: .zero)
        for point in [(0, 15.5), (3.7, 12.2), (6.3, 18), (8.8, 17), (6.3, 11.3), (11.2, 11.3)] { path.addLine(to: CGPoint(x: point.0, y: point.1)) }
        path.close()
        return path
    }()

    /// Less sky, for a short phone (`InstallDesktopLayout.compactPreview`).
    var compact = false {
        didSet { if compact != oldValue { setNeedsLayout() } }
    }

    func layout(width: CGFloat, compact: Bool? = nil) -> DesktopPreviewLayout {
        let measure = { (label: UILabel) in label.sizeThatFits(CGSize(width: CGFloat.greatestFiniteMagnitude, height: .greatestFiniteMagnitude)) }
        return DesktopPreviewLayout(width: width, caption: measure(caption), toggleLabels: toggleLabels.map(measure), selfHost: measure(selfHostLabel),
                                    or: measure(or), resume: measure(resumeLabel), target: kind == .local ? .selfHost : .resume,
                                    compact: compact ?? self.compact)
    }

    override func sizeThatFits(_ size: CGSize) -> CGSize { layout(width: size.width).size }

    /// The picture's size at a width, in either form.
    func measurable(compact: Bool) -> Measurable {
        Measurable { [weak self] width in MainActor.assumeIsolated { self?.layout(width: width, compact: compact).size ?? .zero } }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = layout(width: bounds.width)
        let side = bounds.width * 0.8
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        glows[0].frame = CGRect(x: bounds.width - side / 2, y: -side / 2, width: side, height: side)
        glows[1].frame = CGRect(x: -side / 2, y: bounds.height - side / 2, width: side, height: side)
        cursor.frame = layout.cursor
        CATransaction.commit()
        faded.frame = bounds
        bar.setLayoutFrame(layout.bar)
        for (dot, frame) in zip(dots, layout.dots) { dot.setLayoutFrame(frame) }
        caption.setLayoutFrame(layout.caption)
        toggle.setLayoutFrame(layout.toggle)
        toggle.layer.cornerRadius = layout.toggle.height / 2
        thumb.setLayoutFrame(layout.thumb)
        thumb.layer.cornerRadius = layout.thumb.height / 2
        for (toggleLabel, frame) in zip(toggleLabels, layout.toggleLabels) { toggleLabel.setLayoutFrame(frame) }
        Self.place(selfHost, selfHostLabel, layout.selfHost)
        or.setLayoutFrame(layout.or)
        Self.place(resume, resumeLabel, layout.resume)
    }

    private static func place(_ button: UIView, _ label: UILabel, _ frame: DesktopPreviewLayout.Button) {
        button.setLayoutFrame(frame.frame)
        button.layer.cornerRadius = frame.frame.height / 2
        label.transform = .identity
        label.bounds = CGRect(origin: .zero, size: CGSize(width: frame.label.width / frame.labelScale, height: frame.label.height / frame.labelScale))
        label.center = CGPoint(x: frame.label.midX, y: frame.label.midY)
        label.transform = CGAffineTransform(scaleX: frame.labelScale, y: frame.labelScale)
    }
}

/// Happy Cloud's mark (`HappyCloudMark`) as an image in one colour.
enum HappyCloudMarkImage {
    static func make(side: CGFloat, color: UIColor) -> UIImage {
        UIGraphicsImageRenderer(size: CGSize(width: side, height: side)).image { context in
            let graphic = VectorGraphic(viewBox: HappyCloudMark.viewBox, layers: [.init(path: HappyCloudMark.path, color: Palette.startText)])
            for layer in graphic.fitted(into: CGRect(x: 0, y: 0, width: side, height: side)) {
                context.cgContext.addPath(layer.path.cgPath)
                context.cgContext.setFillColor(color.cgColor)
                context.cgContext.fillPath(using: .evenOdd)
            }
        }
    }

    /// The mark before a button's words, in their colour and size, while
    /// `when` says so: Setup Happy Cloud on the first screen.
    static func lead(_ button: RoundButton, when: @escaping () -> Bool = { true }) {
        button.label.decoration = { text in
            guard when(), text.length > 0, let font = text.attribute(.font, at: 0, effectiveRange: nil) as? UIFont else { return }
            let color = text.attribute(.foregroundColor, at: 0, effectiveRange: nil) as? UIColor ?? .label
            let side = (font.capHeight * 1.7).rounded()
            let attachment = NSTextAttachment(image: make(side: side, color: color))
            attachment.bounds = CGRect(x: 0, y: ((font.capHeight - side) / 2).rounded(), width: side, height: side)
            let mark = NSMutableAttributedString(attachment: attachment)
            mark.append(NSAttributedString(string: "\u{2009}\u{2009}", attributes: text.attributes(at: 0, effectiveRange: nil)))
            text.insert(mark, at: 0)
        }
    }
}
#endif
