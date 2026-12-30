#if canImport(UIKit)
import HappyCore
import HappyIcons
import HappyLayout
import UIKit

/// A setup step's card in Happy Cloud's onboarding chat: a bigger bubble of
/// the agent's, on the bubbles' glass with their corners and their ink
/// (`SetupStepCardLayout`). It is one size in every phase. Its foot holds
/// the actions while the step is open and what the step came to once it is
/// over, in the same box, so a card turns into its finished state where it
/// is and nothing around it moves. The earlier card of a step offered again
/// stays as it is, its words dimmed, its foot saying it goes on below.
///
/// A step whose instructions are in the agent's own message (the computer's
/// numbered steps, `SetupStepCard.instructsInMessage`) has no card: only the
/// foot, under that message, with Scan QR code as desktop's rainbow pill.
///
/// A computer step from an earlier chat has only the phone's continue
/// action. Its reply is the same `skip` the server already understands.
///
/// The AI step lists what was found on the person's computers, a row each
/// over the foot (`Claude Max on Ann's Mac`, Use), as Desktop's AI step
/// does: a tap has the computer import it, and the row says how that went.
final class SetupStepCardView: UIView {
    /// A control was pressed.
    var onAction: ((SetupStepCard, SetupStepAction) -> Void)?
    /// A link in the agent's words was opened.
    var onLink: (() -> Void)? {
        get { markdown.onLink }
        set { markdown.onLink = newValue }
    }
    private(set) var card: SetupStepCard?

    private typealias M = SetupStepCardLayout.Metrics
    private let glass = OnboardingChatSurface()
    private let tile = UIImageView()
    /// The computer's step: the TV, held still, in the tile's place.
    private var tv: StateSceneView?
    private let title = StyledLabel(style: SetupStepCardView.titleStyle, color: Palette.startText, lines: 1)
    private let status = StyledLabel(style: SetupStepCardView.statusStyle, color: Palette.startTextSecondary, lines: 1)
    private let body = StyledLabel(style: SetupStepCardView.bodyStyle, color: Palette.startTextSecondary, lines: SetupStepCardLayout.Metrics.bodyLines)
    /// The agent's own body in its Markdown, in `body`'s place.
    private let markdown = OnboardingChatWords(link: Palette.startText)
    private let primary = RoundButton(title: "", size: .normal, display: .filled)
    private let secondary = RoundButton(title: "", size: .normal, display: .inverted)
    /// Skip beside the AI step's Other.
    private let tertiary = RoundButton(title: "", size: .normal, display: .inverted)
    private let result = UIView()
    private let resultGlyph = UIImageView()
    private let resultText = StyledLabel(style: SetupStepCardView.resultStyle, color: Palette.startText, lines: 1)
    /// A result too long for one line, in two smaller ones.
    private let resultLong = StyledLabel(style: SetupStepCardView.resultLongStyle, color: Palette.startText, lines: 2)
    private let resultSpinner = UIActivityIndicatorView(style: .medium)
    /// The AI step's finds, in `card.found`'s order; only ever more of them.
    private var rows: [FoundRow] = []

    /// A title in 17 on 22 semibold, and every line under it in 13 on 18.
    static let titleStyle = TextStyle(.semiBold, size: 17, lineHeight: SetupStepCardLayout.Metrics.titleLine, maxScale: 1.1)
    static let statusStyle = TextStyle(.regular, size: 13, lineHeight: SetupStepCardLayout.Metrics.statusLine, maxScale: 1.1)
    static let bodyStyle = statusStyle
    /// What the step came to: a control's words, in the actions' place.
    static let resultStyle = TextStyle(.regular, size: 15, lineHeight: SetupStepCardLayout.Metrics.resultLine, maxScale: 1.1)
    /// How much of an earlier card's words shows.
    static let dimmed: CGFloat = 0.55
    static let resultLongStyle = TextStyle(.regular, size: 13, lineHeight: SetupStepCardLayout.Metrics.resultLongLine, maxScale: 1)
    /// The ink, faint: a tile's ground, a row's, the foot's result.
    static func faint(_ traits: UITraitCollection) -> UIColor {
        UIColor(Palette.startText).withAlphaComponent(traits.userInterfaceStyle == .dark ? 0.14 : 0.07)
    }
    static let rowTitleStyle = TextStyle(.semiBold, size: 15, lineHeight: SetupStepCardLayout.Metrics.rowTitleLine, maxScale: 1)
    static let rowDetailStyle = TextStyle(.regular, size: 13, lineHeight: SetupStepCardLayout.Metrics.rowDetailLine, maxScale: 1)

    override init(frame: CGRect) {
        super.init(frame: frame)
        clipsToBounds = true
        addSubview(glass)
        tile.contentMode = .center
        tile.layer.cornerRadius = M.tileRadius
        tile.layer.cornerCurve = .continuous
        tile.clipsToBounds = true
        result.layer.cornerRadius = M.foot / 2
        result.layer.cornerCurve = .continuous
        resultGlyph.contentMode = .center
        for label in [title, status, body, resultText, resultLong] { label.lineBreakMode = .byTruncatingTail }
        resultSpinner.hidesWhenStopped = true
        resultSpinner.transform = CGAffineTransform(scaleX: 0.8, y: 0.8)
        for view in [tile, title, status, body, markdown, result, primary, secondary, tertiary] as [UIView] { addSubview(view) }
        for view in [resultGlyph, resultSpinner, resultText, resultLong] as [UIView] { result.addSubview(view) }
        secondary.label.color = Palette.startText
        tertiary.label.color = Palette.startText
        tertiary.accessibilityIdentifier = "setup-step-skip"
        tertiary.onTap = { [weak self] in self?.pressed(.skip) }
        primary.accessibilityIdentifier = "setup-step-primary"
        secondary.accessibilityIdentifier = "setup-step-secondary"
        title.accessibilityIdentifier = "setup-step-title"
        status.accessibilityIdentifier = "setup-step-status"
        body.accessibilityIdentifier = "setup-step-body"
        markdown.accessibilityIdentifier = "setup-step-markdown"
        result.accessibilityIdentifier = "setup-step-result"
        primary.onTap = { [weak self] in
            guard let self else { return }
            pressed(card?.kind == .computer ? .skip : .primary)
        }
        secondary.onTap = { [weak self] in
            guard let self, let card else { return }
            pressed(Strings.SetupSteps.words(card).secondaryAction)
        }
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (self: Self, _) in
            if let card = self.card { self.draw(card) }
        }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    private func pressed(_ action: SetupStepAction) {
        guard let card, card.open else { return }
        onAction?(card, action)
    }

    /// The card as `card` says. A phase that changed crosses over in the
    /// foot, where it is: nothing else of the card is drawn again.
    func apply(_ card: SetupStepCard, animated: Bool = false) {
        guard card != self.card else { return }
        let turned = self.card.map { Self.settled($0) != Self.settled(card) } ?? false
        self.card = card
        guard animated, turned, window != nil else { return draw(card) }
        UIView.transition(with: self, duration: OnboardingChatLayout.Motion.change,
                          options: [.transitionCrossDissolve, .curveEaseOut, .allowUserInteraction, .beginFromCurrentState]) { self.draw(card) }
    }

    /// The foot holds what the step came to, or waits on, in place of its actions.
    private static func settled(_ card: SetupStepCard) -> Bool { !card.open || card.phase == .waiting }

    private func draw(_ card: SetupStepCard) {
        let words = Strings.SetupSteps.words(card)
        accessibilityIdentifier = "setup-step-\(card.step)"
        let stacked = Self.stacks(card)
        // The app's own titles are one line; the agent's, and the computer's, show whole.
        title.numberOfLines = stacked || card.custom?.title != nil ? 0 : 1
        title.string = words.title
        status.string = words.status
        body.numberOfLines = Self.showsWhole(card) ? 0 : M.bodyLines
        body.string = words.markdown == nil ? words.body : ""
        markdown.attributedText = words.markdown.map { OnboardingChatMarkdown.render($0, color: UIColor(Palette.startTextSecondary), style: body.renderedStyle) } ?? NSAttributedString()
        let faint = Self.faint(traitCollection)
        let look = Self.picture(card.kind)
        tile.image = look.image
        tile.backgroundColor = look.fills ? .clear : faint
        tile.contentMode = look.fills ? .scaleAspectFill : .center

        // Only the foot, on nothing of its own.
        let bare = card.instructsInMessage
        for view in [glass, tile, title, status, body] as [UIView] { view.isHidden = bare }
        markdown.isHidden = bare || words.markdown == nil
        if words.markdown != nil { body.isHidden = true }
        if stacked, tv == nil {
            let tv = StateSceneView(scene: .tv, size: M.tile, play: .still, replayLabel: "", immediate: true)
            tv.isUserInteractionEnabled = false
            tv.accessibilityElementsHidden = true
            insertSubview(tv, aboveSubview: tile)
            self.tv = tv
        }
        tv?.isHidden = bare || !stacked
        if stacked { tile.isHidden = true }
        clipsToBounds = !bare
        primary.rainbow = bare

        let open = !Self.settled(card)
        primary.isHidden = !open || words.primary.isEmpty
        secondary.isHidden = !open || words.secondary == nil
        tertiary.isHidden = !open || words.tertiary == nil
        // Nothing here does the step (no connection to the server yet): its actions are there, dimmed. Skip
        // always works: it answers the chat, which needs no connection to the server.
        primary.isEnabled = card.acts
        secondary.isEnabled = card.acts || words.secondaryAction == .skip
        result.isHidden = open
        primary.wraps = stacked
        primary.title = words.primary
        // One short word beside the spinner, in the same pill.
        primary.loadingTitle = words.busy
        primary.isLoading = card.phase == .working
        primary.isUserInteractionEnabled = card.phase == .pending
        secondary.title = words.secondary ?? ""
        tertiary.title = Strings.SetupSteps.skip
        resultText.numberOfLines = stacked ? 0 : 1
        resultText.string = words.result
        resultLong.string = words.result
        result.isAccessibilityElement = !open
        result.accessibilityLabel = words.result
        result.backgroundColor = faint
        resultSpinner.color = UIColor(Palette.startTextSecondary)
        let listed = card.listed
        while rows.count < listed.count {
            let row = FoundRow()
            row.addAction(UIAction { [weak self, weak row] _ in
                guard let self, let id = row?.id else { return }
                pressed(.use(id))
            }, for: .touchUpInside)
            rows.append(row)
            addSubview(row)
        }
        for (index, row) in rows.enumerated() {
            row.isHidden = index >= listed.count || bare
            guard index < listed.count else { continue }
            row.show(listed[index], open: card.open && card.acts, ground: faint)
            row.alpha = card.phase == .continued ? Self.dimmed : 1
        }
        if card.phase == .waiting { resultSpinner.startAnimating() } else { resultSpinner.stopAnimating() }
        resultGlyph.isHidden = card.phase == .waiting
        resultLong.color = card.phase == .skipped || card.phase == .continued ? Palette.startTextSecondary : Palette.startText
        // The earlier card of two: all it says is dimmed, on the same ground.
        for view in [tile, tv, title, status, body, markdown, result].compactMap({ $0 as UIView? }) { view.alpha = card.phase == .continued ? Self.dimmed : 1 }
        if card.phase == .continued {
            resultText.color = Palette.startTextSecondary
            resultGlyph.image = UIImage.icon(.ionicons("arrow-down-circle-outline"), size: M.resultGlyph)
                .withTintColor(UIColor(Palette.startTextSecondary), renderingMode: .alwaysOriginal)
        } else if case .done = card.phase {
            resultText.color = Palette.startText
            resultGlyph.image = UIImage.icon(.ionicons("checkmark-circle"), size: M.resultGlyph).withTintColor(UIColor(Palette.success), renderingMode: .alwaysOriginal)
        } else {
            resultText.color = Palette.startTextSecondary
            resultGlyph.image = UIImage.icon(.ionicons("remove-circle-outline"), size: M.resultGlyph)
                .withTintColor(UIColor(Palette.startTextSecondary), renderingMode: .alwaysOriginal)
        }
        setNeedsLayout()
    }

    /// A step's picture on its tile: the plugin's own logo, else a glyph in
    /// the bubbles' ink on a faint ground.
    private static func picture(_ kind: SetupStepCard.Kind) -> (image: UIImage?, fills: Bool) {
        func glyph(_ name: String) -> (UIImage?, Bool) {
            (UIImage.icon(.ionicons(name), size: M.glyph).withTintColor(UIColor(Palette.startText), renderingMode: .alwaysOriginal), false)
        }
        switch kind {
        // The TV stands in the tile's place (`tv`).
        case .computer: return (nil, true)
        case .inference: return glyph("sparkles-outline")
        case .github: return OnboardingToolLogos.image("github").map { ($0, true) } ?? glyph("git-pull-request-outline")
        case .gitlab: return OnboardingToolLogos.image("gitlab").map { ($0, true) } ?? glyph("git-pull-request-outline")
        case .plugins: return glyph("extension-puzzle-outline")
        case .teammates: return glyph("people-outline")
        case .profile: return glyph("person-circle-outline")
        case .mobileApp: return glyph("phone-portrait-outline")
        case .notifications: return glyph("notifications-outline")
        case .paymentMethod: return glyph("card-outline")
        case .payment: return glyph("wallet-outline")
        case .other: return glyph("checkbox-outline")
        }
    }

    /// The second action's words at their widest in any phase (Later, then
    /// Cancel), so the primary beside it never changes width either.
    private var secondaryWords: CGFloat? {
        guard var card else { return nil }
        card.phase = .pending
        let titles = [Strings.SetupSteps.words(card).secondary, card.kind == .other(card.step) ? nil : Strings.SetupSteps.cancel].compactMap { $0 }
        guard !titles.isEmpty else { return nil }
        let font = TextStyles.roundButton(.normal, display: .inverted).font
        return titles.map { ceil(($0 as NSString).size(withAttributes: [.font: font]).width) }.max()
    }

    /// Skip's words where the card has it after its secondary (the AI step's), in every phase.
    private var tertiaryWords: CGFloat? {
        guard var card else { return nil }
        card.phase = .pending
        guard Strings.SetupSteps.words(card).tertiary != nil else { return nil }
        let font = TextStyles.roundButton(.normal, display: .inverted).font
        return ceil((Strings.SetupSteps.skip as NSString).size(withAttributes: [.font: font]).width)
    }

    private static func stacks(_ card: SetupStepCard) -> Bool { card.kind == .computer }

    /// The body is the agent's own: all of it shows. The app's keeps to its three lines.
    private static func showsWhole(_ card: SetupStepCard) -> Bool { stacks(card) || card.custom?.body != nil || card.custom?.bodyMarkdown != nil }

    /// A stacked foot's two actions' heights by the words they have while the step is the person's, whatever they
    /// say now: the foot never changes with the phase.
    private func stack(width: CGFloat) -> SetupStepCardLayout.Stack? {
        guard var card, Self.stacks(card) else { return nil }
        card.phase = .pending
        let words = Strings.SetupSteps.words(card)
        func height(_ button: RoundButton, _ title: String) -> CGFloat {
            let text = button.label.renderedStyle.attributedString(title, color: .black)
            let label = Measurable { width in
                let rect = text.boundingRect(with: CGSize(width: width, height: .greatestFiniteMagnitude), options: [.usesLineFragmentOrigin, .usesFontLeading], context: nil)
                return CGSize(width: ceil(rect.width), height: ceil(rect.height))
            }
            return RoundButtonLayout(.init(width: width, size: button.size, display: button.display, label: label, wraps: true)).size.height
        }
        return .init(primary: height(primary, words.primary), secondary: words.secondary.map { height(secondary, $0) })
    }

    private func layout(width: CGFloat) -> SetupStepCardLayout {
        if card?.instructsInMessage == true { return .foot(width: width, secondary: secondaryWords) }
        let inner = SetupStepCardLayout.bodyWidth(width)
        let height = markdown.isHidden ? body.measurable.height(fitting: inner) : markdown.textSize(width: inner).height
        let whole = card.map(Self.showsWhole) ?? false
        let titled = title.numberOfLines == 0 ? title.measurable.height(fitting: SetupStepCardLayout.titleWidth(width)) : M.titleLine
        if let stack = stack(width: inner) { return SetupStepCardLayout(width: width, title: titled, body: height, whole: whole, stack: stack) }
        return SetupStepCardLayout(width: width, title: titled, body: height, whole: whole, secondary: secondaryWords, tertiary: tertiaryWords, found: card?.listed.count ?? 0)
    }

    /// Its corners: what is over it in its run is always there, the message; what is under it, `below`.
    func join(above: Bool, below: Bool) {
        guard card?.instructsInMessage != true else { return }
        joinCorners(above: above, below: below)
    }

    /// The card's size at `width`: its words' alone, the same in every phase.
    func size(width: CGFloat) -> CGSize { layout(width: width).size }

    override func sizeThatFits(_ size: CGSize) -> CGSize { self.size(width: size.width) }

    override func layoutSubviews() {
        super.layoutSubviews()
        glass.frame = bounds
        let layout = layout(width: bounds.width)
        tile.setLayoutFrame(layout.tile)
        tv?.setLayoutFrame(layout.tile)
        title.setLayoutFrame(layout.title)
        status.setLayoutFrame(layout.status)
        body.setLayoutFrame(layout.body)
        markdown.setLayoutFrame(layout.body)
        // A step with nothing to do here has its one action across the foot.
        primary.setLayoutFrame(layout.primary)
        if let frame = layout.secondary { secondary.setLayoutFrame(primary.isHidden ? layout.foot : frame) }
        if let frame = layout.tertiary { tertiary.setLayoutFrame(frame) }
        result.setLayoutFrame(layout.foot)
        if let card, Self.stacks(card) {
            // The pill keeps to its words' height while it works; the result is a step's usual box, in the middle of their room.
            let height = min(layout.primary.height, primary.layout(width: layout.primary.width).size.height)
            primary.setLayoutFrame(layout.primary.insetBy(dx: 0, dy: (layout.primary.height - height) / 2))
            let frames = layout.stackedResult(resultText.measurable)
            result.setLayoutFrame(frames.box)
            resultGlyph.setLayoutFrame(frames.glyph)
            resultSpinner.center = CGPoint(x: frames.glyph.midX, y: frames.glyph.midY)
            resultText.setLayoutFrame(frames.text)
            resultText.isHidden = false
            resultLong.isHidden = true
            return
        }
        resultGlyph.setLayoutFrame(layout.resultGlyph)
        resultSpinner.center = CGPoint(x: layout.resultGlyph.midX, y: layout.resultGlyph.midY)
        resultText.setLayoutFrame(layout.resultText)
        resultLong.setLayoutFrame(layout.resultLong)
        // One line where it fits; else two smaller ones, in the same box.
        let fits = (resultText.string as NSString).size(withAttributes: [.font: Self.resultStyle.font]).width <= layout.resultText.width
        resultText.isHidden = !fits
        resultLong.isHidden = fits
        for (index, row) in rows.enumerated() where index < layout.rows.count {
            row.setLayoutFrame(layout.rows[index])
            row.place(layout)
        }
    }
}

/// One found sign-in on the AI step's card: its vendor's mark, its name over where it was
/// found, and at its end Use, a spinner while the computer imports it,
/// a check once it has, or Retry. The whole row is the button.
private final class FoundRow: UIControl {
    private(set) var id: String?
    private let title = StyledLabel(style: SetupStepCardView.rowTitleStyle, color: Palette.startText, lines: 1)
    private let detail = StyledLabel(style: SetupStepCardView.rowDetailStyle, color: Palette.startTextSecondary, lines: 1)
    private let action = StyledLabel(style: SetupStepCardView.rowTitleStyle, color: Palette.startText, lines: 1, alignment: .center)
    private let glyph = UIImageView()
    private let spinner = UIActivityIndicatorView(style: .medium)
    private var tappable = false
    private let mark = UIImageView()

    override init(frame: CGRect) {
        super.init(frame: frame)
        layer.cornerRadius = SetupStepCardLayout.Metrics.rowRadius
        layer.cornerCurve = .continuous
        mark.layer.cornerRadius = SetupStepCardLayout.Metrics.rowMarkRadius
        mark.layer.cornerCurve = .continuous
        mark.clipsToBounds = true
        for label in [title, detail, action] { label.lineBreakMode = .byTruncatingTail; label.isUserInteractionEnabled = false }
        glyph.contentMode = .center
        spinner.hidesWhenStopped = true
        spinner.transform = CGAffineTransform(scaleX: 0.8, y: 0.8)
        for view in [mark, title, detail, action, glyph, spinner] as [UIView] { view.isUserInteractionEnabled = false; addSubview(view) }
        isAccessibilityElement = true
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func show(_ row: FoundSignIn, open: Bool, ground: UIColor) {
        typealias Text = Strings.SetupSteps
        id = row.id
        accessibilityIdentifier = "setup-step-found-\(row.found.itemId)"
        mark.image = OnboardingProviderMark.tile(Self.vendor(row.found.provider), side: SetupStepCardLayout.Metrics.rowMark)
        title.string = Text.found(row.found)
        detail.string = Text.foundOn(row.found)
        backgroundColor = ground
        tappable = open && (row.state == .available || row.state == .failed)
        accessibilityLabel = Text.foundAccessibility(row)
        accessibilityTraits = tappable ? .button : .staticText
        action.string = row.state == .failed ? Text.retry : Text.use
        action.isHidden = !(row.state == .available || row.state == .failed) || !open
        action.color = row.state == .failed ? Palette.startTextSecondary : Palette.startText
        if row.state == .importing { spinner.startAnimating() } else { spinner.stopAnimating() }
        spinner.color = UIColor(Palette.startTextSecondary)
        glyph.isHidden = row.state != .imported
        glyph.image = UIImage.icon(.ionicons("checkmark-circle"), size: SetupStepCardLayout.Metrics.resultGlyph)
            .withTintColor(UIColor(Palette.success), renderingMode: .alwaysOriginal)
        setNeedsLayout()
    }

    /// Whose mark the row shows.
    private static func vendor(_ provider: String) -> ProviderRow.Provider {
        switch provider {
        case "codex", "openai": .chatGPT
        case "claude", "claude-code", "anthropic": .claude
        case "grok", "xai": .xai
        case "bedrock": .bedrock
        default: .custom
        }
    }

    func place(_ layout: SetupStepCardLayout) {
        mark.setLayoutFrame(layout.rowMark)
        title.setLayoutFrame(layout.rowTitle)
        detail.setLayoutFrame(layout.rowDetail)
        let end = layout.rowAction
        action.setLayoutFrame(CGRect(x: end.minX, y: (end.height - SetupStepCardLayout.Metrics.rowTitleLine) / 2, width: end.width, height: SetupStepCardLayout.Metrics.rowTitleLine))
        let side = SetupStepCardLayout.Metrics.resultGlyph
        glyph.setLayoutFrame(CGRect(x: end.midX - side / 2, y: (end.height - side) / 2, width: side, height: side))
        spinner.center = CGPoint(x: end.midX, y: end.midY)
    }

    override var isHighlighted: Bool {
        didSet {
            guard isHighlighted != oldValue else { return }
            OnboardingChatMotion.change { self.alpha = self.isHighlighted && self.tappable ? 0.6 : 1 }
        }
    }

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool { tappable && super.point(inside: point, with: event) }
}
#endif
