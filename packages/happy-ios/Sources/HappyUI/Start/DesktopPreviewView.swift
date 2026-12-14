#if canImport(UIKit)
import HappyLayout
import UIKit

/// Pair self hosted agent's and Setup desktop app's small picture of Happy Desktop's welcome
/// (`DesktopPreviewLayout`): the button to click there, Self host on this
/// computer under Desktop's Local | Cloud toggle for Local, or Resume
/// mobile onboarding with the Happy Cloud mark for Happy Cloud. Always
/// Desktop's dark window, whatever the phone's appearance. A picture, not
/// a control: it takes no touch and reads out as one image.
final class DesktopPreviewView: UIView {
    enum Kind { case local, cloud }

    private enum Colors {
        static let window = UIColor(red: 12 / 255, green: 12 / 255, blue: 23 / 255, alpha: 1)
        static let line = UIColor(red: 36 / 255, green: 36 / 255, blue: 63 / 255, alpha: 1)
        static let caption = UIColor(red: 209 / 255, green: 209 / 255, blue: 232 / 255, alpha: 1)
        static let control = UIColor(white: 1, alpha: 0.055)
        static let controlLine = UIColor(white: 1, alpha: 0.19)
        static let resume = UIColor(red: 162 / 255, green: 154 / 255, blue: 1, alpha: 0.125)
        static let resumeLine = UIColor(red: 182 / 255, green: 180 / 255, blue: 1, alpha: 0.3)
        static let resumeInk = UIColor(red: 223 / 255, green: 220 / 255, blue: 1, alpha: 1)
        static let mainInk = UIColor(red: 18 / 255, green: 18 / 255, blue: 23 / 255, alpha: 1)
    }

    let kind: Kind
    private let dots = (0..<3).map { _ in UIView() }
    private let caption = UILabel()
    private let toggle = UIView()
    private let thumb = UIView()
    private let toggleLabels = [UILabel(), UILabel()]
    private let button = UIView()
    private let icon = UIImageView()
    private let label = UILabel()

    init(_ kind: Kind) {
        self.kind = kind
        super.init(frame: .zero)
        isUserInteractionEnabled = false
        overrideUserInterfaceStyle = .dark
        backgroundColor = Colors.window
        layer.cornerRadius = DesktopPreviewLayout.Metrics.radius
        layer.cornerCurve = .continuous
        layer.borderWidth = 1
        layer.borderColor = Colors.line.cgColor
        let words = Strings.PairMyComputer.self
        let shown = kind == .local ? words.selfHost : words.resume
        isAccessibilityElement = true
        accessibilityTraits = .image
        accessibilityLabel = words.previewLabel(shown)
        accessibilityIdentifier = kind == .local ? "desktop-preview-local" : "desktop-preview-cloud"
        for dot in dots {
            dot.backgroundColor = Colors.caption.withAlphaComponent(0.6)
            dot.layer.cornerRadius = DesktopPreviewLayout.Metrics.dot / 2
            addSubview(dot)
        }
        caption.text = words.previewCaption
        caption.font = .systemFont(ofSize: 10, weight: .medium)
        caption.textColor = Colors.caption
        addSubview(caption)
        if kind == .local {
            toggle.backgroundColor = Colors.control
            toggle.layer.borderWidth = 1
            toggle.layer.borderColor = Colors.controlLine.cgColor
            thumb.backgroundColor = .white
            addSubview(toggle)
            addSubview(thumb)
            for (index, (toggleLabel, text)) in zip(toggleLabels, [words.desktopLocal, words.desktopCloud]).enumerated() {
                toggleLabel.text = text
                toggleLabel.font = .systemFont(ofSize: 10, weight: index == 0 ? .bold : .medium)
                toggleLabel.textColor = index == 0 ? Colors.mainInk : Colors.caption
                addSubview(toggleLabel)
            }
        }
        let ink = kind == .local ? Colors.mainInk : Colors.resumeInk
        button.backgroundColor = kind == .local ? .white : Colors.resume
        button.layer.borderWidth = kind == .local ? 0 : 1
        button.layer.borderColor = Colors.resumeLine.cgColor
        addSubview(button)
        label.text = shown
        label.font = .systemFont(ofSize: 11, weight: kind == .local ? .bold : .semibold)
        label.textColor = ink
        button.addSubview(label)
        if kind == .cloud {
            icon.image = HappyCloudMarkImage.make(side: DesktopPreviewLayout.Metrics.icon, color: ink)
            button.addSubview(icon)
        }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func layout(width: CGFloat) -> DesktopPreviewLayout {
        let measure = { (label: UILabel) in label.sizeThatFits(CGSize(width: CGFloat.greatestFiniteMagnitude, height: .greatestFiniteMagnitude)) }
        return DesktopPreviewLayout(width: width, caption: measure(caption), toggleLabels: kind == .local ? toggleLabels.map(measure) : [],
                                    label: measure(label), icon: kind == .cloud)
    }

    override func sizeThatFits(_ size: CGSize) -> CGSize { layout(width: size.width).size }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = layout(width: bounds.width)
        for (dot, frame) in zip(dots, layout.dots) { dot.setLayoutFrame(frame) }
        caption.setLayoutFrame(layout.caption)
        toggle.setLayoutFrame(layout.toggle)
        toggle.layer.cornerRadius = layout.toggle.height / 2
        thumb.setLayoutFrame(layout.thumb)
        thumb.layer.cornerRadius = layout.thumb.height / 2
        for (toggleLabel, frame) in zip(toggleLabels, layout.toggleLabels) { toggleLabel.setLayoutFrame(frame) }
        button.setLayoutFrame(layout.button)
        button.layer.cornerRadius = layout.button.height / 2
        icon.setLayoutFrame(layout.icon)
        label.transform = .identity
        label.bounds = CGRect(origin: .zero, size: CGSize(width: layout.label.width / layout.labelScale, height: layout.label.height / layout.labelScale))
        label.center = CGPoint(x: layout.label.midX, y: layout.label.midY)
        label.transform = CGAffineTransform(scaleX: layout.labelScale, y: layout.labelScale)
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
