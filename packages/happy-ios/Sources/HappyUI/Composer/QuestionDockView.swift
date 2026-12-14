#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// The question the agent waits on, docked above the composer's card
/// (`QuestionDockLayout`): its header, what the agent wrote above it
/// (planned off the main thread, `contextPlan`), its words, and an option
/// per button. A tap answers it; typing in the composer still does too.
final class QuestionDockView: UIView {
    /// The option tapped, by its index in the prompt's options.
    var onPick: ((Int) -> Void)?

    private let surface = UIView()
    private let material = PartialBlurView(fraction: ComposerShadow.materialFraction)
    private let frosted = UIView()
    private let label = UILabel()
    private let context = ChatPlanView()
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
        context.isUserInteractionEnabled = false
        context.isHidden = true
        surface.addSubview(context)
        question.font = ChatTextStyles.questionPrompt.font
        question.textColor = UIColor(Palette.text)
        question.numberOfLines = 0
        surface.addSubview(question)
        applyAppearance()
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (self: Self, _) in self.applyAppearance() }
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
            // A UIControl of our own sends no primary action on a tap
            // (only UIButton and the system's controls do): touch up it is.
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
        accessibilityElements = [label] + (context.isHidden ? [] : [context]) + [question] + buttons
        setNeedsLayout()
    }

    /// What the agent wrote above the question, planned at
    /// `QuestionDockLayout.questionWidth` (`contextPlan`); nil without any.
    func showContext(_ plan: ChatRowPlan?) {
        if let plan {
            context.apply(plan)
            context.accessibilityLabel = plan.accessibilityLabel
        }
        context.isAccessibilityElement = plan != nil
        context.isHidden = plan == nil
        accessibilityElements = [label] + (plan == nil ? [] : [context]) + [question] + buttons
        setNeedsLayout()
    }

    /// The agent's words above a docked question at the dock's `width`, as
    /// its replies read, a size down: plan off the main thread.
    nonisolated static func contextPlan(_ markdown: String, width: CGFloat, environment: TextEnvironment?, syntax: CodeSyntaxService) -> ChatRowPlan {
        let id = "question-context"
        let piece = MarkdownPiece(
            markdown, color: Palette.text, selectable: false, diagrams: ChatMermaidHeights(row: id), syntax: syntax, in: environment,
            body: ChatTextStyles.questionOption, header: ChatTextStyles.header
        )
        let layout = MarkdownLayout(width: QuestionDockLayout.questionWidth(width), blocks: piece.blocks, gap: QuestionLayout.Metrics.contextBlockGap)
        let drawn = piece.draw(layout, origin: .zero)
        return ChatRowPlan(id: id, size: layout.size, items: drawn.items, hits: drawn.hits, accessibilityLabel: markdown)
    }

    func layout(width: CGFloat) -> QuestionDockLayout {
        let questionHeight = question.sizeThatFits(CGSize(width: QuestionDockLayout.questionWidth(width), height: .greatestFiniteMagnitude)).height
        let contextHeight = context.isHidden ? 0 : ceil(context.plan?.size.height ?? 0)
        return QuestionDockLayout(width: width, labelHeight: ceil(label.font.lineHeight), contextHeight: contextHeight, questionHeight: ceil(questionHeight), buttons: kind)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let placed = layout(width: bounds.width)
        surface.frame = bounds
        material.frame = bounds
        frosted.frame = bounds
        label.frame = placed.label
        if let frame = placed.context { context.frame = frame }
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
