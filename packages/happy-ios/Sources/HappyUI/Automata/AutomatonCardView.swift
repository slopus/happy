#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// A status pill as an activity's: its words (the agent's, else the
/// state's), its glyph when it named one, in its state's tone.
final class AutomatonPillView: UIView {
    private let icon = UIImageView()
    private let label = UILabel()
    private var tone = GenUITone.accent

    override init(frame: CGRect) {
        super.init(frame: frame)
        label.font = Fonts.ui(.semiBold, size: 12)
        icon.contentMode = .scaleAspectFit
        addSubview(icon)
        addSubview(label)
        layer.cornerCurve = .continuous
        isAccessibilityElement = true
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (self: Self, _) in self.applyTone() }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func show(state: String, outcome: String?, pill: AutomataWire.Status.Pill?) {
        let words = pill?.label.flatMap { $0.isEmpty ? nil : $0 } ?? Strings.Automata.state(state, outcome: outcome)
        label.text = words
        accessibilityLabel = words
        icon.image = pill?.icon.flatMap(GenUIIcons.image)
        icon.isHidden = icon.image == nil
        tone = Self.tone(state: state, outcome: outcome)
        applyTone()
        setNeedsLayout()
    }

    /// An activity's colours: working blue, paused amber, blocked and
    /// failed red, done green, canceled grey.
    static func tone(state: String, outcome: String?) -> GenUITone {
        switch (state, outcome) {
        case ("completed", "success"): .success
        case ("completed", "failure"): .danger
        case ("completed", _): .muted
        case ("paused", _): .warning
        case ("blocked", _): .danger
        default: .accent
        }
    }

    private func applyTone() {
        backgroundColor = UIColor(tone.fill)
        label.textColor = UIColor(tone.text)
        icon.tintColor = UIColor(tone.ink)
    }

    private var pill: AutomatonPillLayout {
        AutomatonPillLayout(label: label.sizeThatFits(CGSize(width: CGFloat.greatestFiniteMagnitude, height: .greatestFiniteMagnitude)), icon: !icon.isHidden)
    }

    override func sizeThatFits(_ size: CGSize) -> CGSize { pill.size }

    override func layoutSubviews() {
        super.layoutSubviews()
        let pill = pill
        layer.cornerRadius = bounds.height / 2
        icon.frame = pill.icon ?? .zero
        label.frame = pill.label
    }
}

/// The automaton's own card on its canvas: its face and name, its status
/// pill, the title and summary its agent last wrote, and the newest lines
/// of its log (`AutomatonCardLayout`).
final class AutomatonCardView: UIView {
    struct Content: Equatable {
        var name: String
        var mark: Row.Mark
        var status: AutomataWire.Status
        var log: [AutomatonLogLine]
    }

    var images: Images?
    private var content: Content?
    private let face = UIView()
    private var drawnFace: (mark: Row.Mark, view: FeedFaceView)?
    private let name = UILabel()
    private let pill = AutomatonPillView()
    private let title = UILabel()
    private let summary = UILabel()
    private let divider = UIView()
    private let heading = UILabel()
    private var lines: [UILabel] = []

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = UIColor(Palette.cardFill)
        layer.cornerRadius = AutomatonCardLayout.Metrics.radius
        layer.cornerCurve = .continuous
        layer.borderWidth = 1
        applyBorder()
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (self: Self, _) in self.applyBorder() }
        name.font = Fonts.ui(.semiBold, size: 17)
        name.textColor = UIColor(Palette.text)
        title.font = Fonts.ui(.semiBold, size: 15)
        title.textColor = UIColor(Palette.text)
        title.numberOfLines = 2
        summary.font = Fonts.ui(.regular, size: 14)
        summary.textColor = UIColor(Palette.textSecondary)
        summary.numberOfLines = 4
        divider.backgroundColor = UIColor(Palette.divider)
        heading.font = Fonts.ui(.semiBold, size: 12)
        heading.textColor = UIColor(Palette.textSecondary)
        heading.text = Strings.Automata.log.uppercased()
        for view in [face, name, pill, title, summary, divider, heading] { addSubview(view) }
        accessibilityIdentifier = "automaton-card"
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    private func applyBorder() {
        layer.borderColor = UIColor(Palette.divider).resolvedColor(with: traitCollection).cgColor
    }

    func show(_ content: Content) {
        guard content != self.content else { return }
        self.content = content
        name.text = content.name
        pill.show(state: content.status.state, outcome: content.status.outcome, pill: content.status.status)
        title.text = content.status.title
        summary.text = content.status.summary
        while lines.count < content.log.count {
            let line = UILabel()
            line.font = Fonts.ui(.regular, size: 13)
            line.textColor = UIColor(Palette.text)
            line.numberOfLines = 2
            addSubview(line)
            lines.append(line)
        }
        while lines.count > content.log.count { lines.removeLast().removeFromSuperview() }
        for (line, entry) in zip(lines, content.log) { line.text = "· " + entry.text }
        isAccessibilityElement = true
        accessibilityLabel = [content.name, content.status.title, content.status.summary].filter { !$0.isEmpty }.joined(separator: ". ")
        setNeedsLayout()
    }

    private static func measuring(_ label: UILabel) -> Measurable {
        Measurable { width in label.text?.isEmpty == false ? label.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)) : .zero }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = AutomatonCardLayout(size: bounds.size, name: Self.measuring(name), pill: pill.sizeThatFits(.zero), title: Self.measuring(title),
                                         summary: Self.measuring(summary), heading: Self.measuring(heading), log: lines.map(Self.measuring))
        face.frame = layout.avatar
        name.frame = layout.name
        pill.frame = layout.pill
        title.frame = layout.title
        summary.frame = layout.summary
        divider.isHidden = layout.divider == nil
        divider.frame = layout.divider ?? .zero
        heading.isHidden = layout.heading == nil
        heading.frame = layout.heading ?? .zero
        for (line, frame) in zip(lines, layout.log) {
            line.isHidden = frame == nil
            line.frame = frame ?? .zero
        }
        showFace()
    }

    /// Its face at the card's size, made again only when the mark changed.
    private func showFace() {
        guard let mark = content?.mark, face.bounds.width > 0 else { return }
        if let drawnFace, drawnFace.mark == mark { drawnFace.view.frame = face.bounds; return }
        drawnFace?.view.removeFromSuperview()
        let view = FeedFaceView(face: .mark(mark, round: true), radius: face.bounds.width / 2, ringed: false, side: face.bounds.width, images: images)
        view.frame = face.bounds
        face.addSubview(view)
        drawnFace = (mark, view)
    }
}
#endif
