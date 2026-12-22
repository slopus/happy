#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// The question the agent waits on, docked above the composer's card
/// (`QuestionDockLayout`): its header, its words, and an option per
/// button. A tap answers it; typing in the composer still does too.
final class QuestionDockView: UIView {
    /// The option tapped, by its index in the prompt's options.
    var onPick: ((Int) -> Void)?

    private let surface = UIView()
    private let material = PartialBlurView(fraction: ComposerShadow.materialFraction)
    private let frosted = UIView()
    private let label = UILabel()
    private let question = UILabel()
    private var buttons: [OptionButton] = []
    private var kind: QuestionDockLayout.Buttons = .row(2)

    override init(frame: CGRect) {
        super.init(frame: frame)
        layer.shadowColor = UIColor(Palette.shadow).cgColor
        surface.clipsToBounds = true
        surface.layer.cornerRadius = QuestionDockLayout.Metrics.radius
        surface.layer.cornerCurve = .continuous
        addSubview(surface)
        surface.addSubview(material)
        frosted.backgroundColor = UIColor(Palette.composerFrostedOverlay)
        frosted.isUserInteractionEnabled = false
        surface.addSubview(frosted)
        label.font = ChatTextStyles.questionHeader.font
        label.textColor = UIColor(Palette.radioActive)
        surface.addSubview(label)
        question.font = ChatTextStyles.questionPrompt.font
        question.textColor = UIColor(Palette.text)
        question.numberOfLines = 0
        surface.addSubview(question)
        applyAppearance()
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self]) { (self: Self, _) in self.applyAppearance() }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    /// Shows `ask`, whose one prompt `kind` says can be docked.
    func show(_ ask: ChatItem.Ask, kind: QuestionDockLayout.Buttons) {
        guard let prompt = ask.question.questions.first else { return }
        self.kind = kind
        label.text = (prompt.header.flatMap { $0.isEmpty ? nil : $0 } ?? Strings.Turns.question).uppercased()
        question.text = prompt.question
        let options = prompt.options ?? []
        while buttons.count > options.count { buttons.removeLast().removeFromSuperview() }
        while buttons.count < options.count {
            let button = OptionButton()
            let index = buttons.count
            // A plain UIControl never sends `.primaryActionTriggered` on a tap; only UIButton does.
            button.addAction(UIAction { [weak self] _ in self?.onPick?(index) }, for: .touchUpInside)
            surface.addSubview(button)
            buttons.append(button)
        }
        let picked = ask.picked[prompt.id] ?? []
        let sending = ask.phase == .submitting
        for (button, option) in zip(buttons, options) {
            button.title.text = option.label
            button.accessibilityLabel = option.label
            button.picked = picked.contains(option.label)
            button.isEnabled = !sending
            button.alpha = sending ? Palette.questionPendingAlpha : 1
        }
        accessibilityElements = [label, question] + buttons
        setNeedsLayout()
    }

    func layout(width: CGFloat) -> QuestionDockLayout {
        let questionHeight = question.sizeThatFits(CGSize(width: QuestionDockLayout.questionWidth(width), height: .greatestFiniteMagnitude)).height
        return QuestionDockLayout(width: width, labelHeight: ceil(label.font.lineHeight), questionHeight: ceil(questionHeight), buttons: kind)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let placed = layout(width: bounds.width)
        surface.frame = bounds
        material.frame = bounds
        frosted.frame = bounds
        label.frame = placed.label
        question.frame = placed.question
        for (button, frame) in zip(buttons, placed.buttons) { button.frame = frame }
        layer.shadowPath = UIBezierPath(roundedRect: bounds, cornerRadius: QuestionDockLayout.Metrics.radius).cgPath
    }

    private func applyAppearance() {
        let dark = traitCollection.userInterfaceStyle == .dark
        layer.shadowOffset = CGSize(width: 0, height: dark ? ComposerShadow.darkOffsetY : ComposerShadow.lightOffsetY)
        layer.shadowRadius = dark ? ComposerShadow.darkRadius : ComposerShadow.lightRadius
        layer.shadowOpacity = dark ? ComposerShadow.darkOpacity : ComposerShadow.lightOpacity
        surface.layer.borderWidth = hairline
        surface.layer.borderColor = UIColor(Palette.composerRim).resolvedColor(with: traitCollection).cgColor
    }
}

/// One of the dock's options: a rounded tile, filled once ticked.
private final class OptionButton: UIControl {
    let title = UILabel()

    var picked = false { didSet { restyle() } }

    override var isHighlighted: Bool { didSet { restyle() } }

    override init(frame: CGRect) {
        super.init(frame: frame)
        isAccessibilityElement = true
        accessibilityTraits = .button
        layer.cornerRadius = QuestionDockLayout.Metrics.buttonRadius
        layer.cornerCurve = .continuous
        title.font = ChatTextStyles.questionPrompt.font
        title.textAlignment = .center
        title.lineBreakMode = .byTruncatingTail
        title.isUserInteractionEnabled = false
        addSubview(title)
        restyle()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func layoutSubviews() {
        super.layoutSubviews()
        title.frame = bounds.insetBy(dx: 12, dy: 0)
    }

    private func restyle() {
        backgroundColor = UIColor(picked ? Palette.radioActive : isHighlighted ? Palette.composerControlPressed : Palette.composerControl)
        title.textColor = picked ? .white : UIColor(Palette.text)
        accessibilityTraits = picked ? [.button, .selected] : .button
    }
}
#endif
