#if canImport(UIKit)
import HappyCore
import HappyIcons
import HappyLayout
import UIKit

/// Feedback to the Happy team, as desktop's card has it: what to say, what
/// goes along with it by its real values, Send, and where to talk in
/// public. What is written is the store's, so closing the sheet, or a send
/// that failed, loses nothing; once sent, a thank-you takes the form's place.
final class FeedbackViewController: UIViewController, UITextViewDelegate {
    private let store: FeedbackStore
    /// Where the person was when they opened it, over which it stays.
    private let context: FeedbackContext
    private let scroll = UIScrollView()
    private let lead = StyledLabel(style: FeedbackTokens.lead, color: Palette.textSecondary)
    private let field = UIView()
    let input = FeedbackInput()
    private let placeholder = StyledLabel(style: FeedbackTokens.text, color: Palette.inputPlaceholder)
    let note = StyledLabel(style: FeedbackTokens.note, color: Palette.textSecondary)
    let problem = StyledLabel(style: FeedbackTokens.problem, color: Palette.textDestructive)
    let send = RoundButton(title: Strings.Feedback.send, size: .normal)
    private let scene = StateSceneView(scene: .sparkles, size: FeedbackLayout.Metrics.scene, play: .onDemand, replayLabel: "")
    let thanks = StyledLabel(style: FeedbackTokens.thanks, color: Palette.text, alignment: .center)
    private let detail = StyledLabel(style: FeedbackTokens.lead, color: Palette.textSecondary, alignment: .center)
    let another = RoundButton(title: Strings.Feedback.another, size: .normal)
    private let divider = UIView()
    let links: [FeedbackLink]
    /// Keeps a layout pass coming whenever the keyboard moves.
    private let keyboardTracker = UIView()
    private var watching: UUID?
    private var shown: FeedbackStore.State?
    /// The keyboard moved, and the field is to be seen above it.
    private var uncovers = false

    init(store: FeedbackStore, context: FeedbackContext, open: @escaping (URL) -> Void = { UIApplication.shared.open($0) }) {
        self.store = store
        self.context = context
        typealias Words = Strings.Feedback
        links = [
            // Sized by eye to read alike: the X is a tall, solid glyph.
            FeedbackLink(.ionicons("logo-discord"), size: 20, name: Words.discord.name, purpose: Words.discordPurpose, identifier: "feedback-discord") { open(Words.discord.url) },
            FeedbackLink(.ionicons("logo-x"), size: 17, name: Words.x.name, purpose: Words.xPurpose, identifier: "feedback-x") { open(Words.x.url) },
        ]
        super.init(nibName: nil, bundle: nil)
        title = Words.title
        followsTextSize()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    /// In its own bar: the whole sheet on a phone, where the keyboard is up
    /// with it, and a form's on an iPad.
    func sheet() -> UINavigationController {
        let navigation = UINavigationController(rootViewController: self)
        HeaderBar.apply(to: navigation.navigationBar)
        navigation.modalPresentationStyle = .formSheet
        navigation.sheetPresentationController?.prefersGrabberVisible = true
        return navigation
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(Palette.surface)
        view.accessibilityIdentifier = "feedback"
        navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak self] _ in self?.dismiss(animated: true) })
        navigationItem.rightBarButtonItem?.accessibilityIdentifier = "feedback-close"
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.keyboardDismissMode = .interactive
        view.addSubview(scroll)
        HeaderBar.edge(scroll, in: self)

        lead.string = Strings.Feedback.lead
        field.backgroundColor = UIColor(Palette.surfaceHigh)
        field.layer.cornerRadius = FeedbackLayout.Metrics.fieldRadius
        field.layer.cornerCurve = .continuous
        input.backgroundColor = .clear
        let padding = FeedbackLayout.Metrics.fieldPadding
        input.textContainerInset = UIEdgeInsets(top: padding, left: padding, bottom: padding, right: padding)
        input.textContainer.lineFragmentPadding = 0
        input.delegate = self
        input.accessibilityLabel = Strings.Feedback.title
        input.accessibilityHint = Strings.Feedback.placeholder
        input.accessibilityIdentifier = "feedback-text"
        input.onSend = { [weak self] in self?.submit() }
        placeholder.string = Strings.Feedback.placeholder
        placeholder.isUserInteractionEnabled = false
        // The input's hint says it.
        placeholder.isAccessibilityElement = false
        note.accessibilityIdentifier = "feedback-note"
        problem.accessibilityIdentifier = "feedback-problem"
        send.accessibilityIdentifier = "feedback-send"
        send.onTap = { [weak self] in self?.submit() }

        scene.isUserInteractionEnabled = false
        scene.accessibilityElementsHidden = true
        thanks.string = Strings.Feedback.thanks
        thanks.accessibilityTraits = .header
        thanks.accessibilityIdentifier = "feedback-thanks"
        detail.string = Strings.Feedback.thanksDetail
        another.isOutlined = true
        another.accessibilityIdentifier = "feedback-another"
        another.onTap = { [weak self] in
            self?.store.restart()
            self?.input.becomeFirstResponder()
        }
        divider.backgroundColor = UIColor(Palette.divider)
        let parts: [UIView] = [lead, field, input, placeholder, note, problem, send, scene, thanks, detail, another, divider] + links
        for part in parts { scroll.addSubview(part) }
        styleInput()
        registerForTraitChanges(UIView.textSizeTraits) { (self: Self, _) in
            self.styleInput()
            self.view.setNeedsLayout()
        }

        view.keyboardLayoutGuide.usesBottomSafeArea = false
        keyboardTracker.isHidden = true
        keyboardTracker.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(keyboardTracker)
        NSLayoutConstraint.activate([
            keyboardTracker.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
            keyboardTracker.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            keyboardTracker.widthAnchor.constraint(equalToConstant: 1),
            keyboardTracker.heightAnchor.constraint(equalToConstant: 1),
        ])
        watching = store.watch { [weak self] in self?.show($0) }
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        // A draft come back to is gone on with, at its end.
        if store.state.phase != .sent { input.becomeFirstResponder() }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        guard navigationController?.isBeingDismissed != false else { return }
        if let watching { store.stop(watching) }
        watching = nil
        // A thank-you that was seen is over once the sheet closes.
        store.restart()
    }

    // MARK: State

    private func show(_ state: FeedbackStore.State) {
        let before = shown
        shown = state
        if input.text != state.text { styleInput(state.text) }
        placeholder.isHidden = !state.text.isEmpty
        // What goes along was taken at the first send, and is kept while
        // the same words are tried again.
        note.string = Strings.Feedback.sentAlong(appVersion: store.appVersion, os: store.os, context: state.context ?? context)
        let words = Strings.Feedback.problem(state)
        problem.string = words ?? ""
        send.isLoading = state.phase == .sending
        send.isEnabled = state.sendable || state.phase == .sending
        send.accessibilityTraits = state.sendable ? .button : [.button, .notEnabled]
        let sent = state.phase == .sent
        for part in [lead, field, input, note, send] { part.isHidden = sent }
        placeholder.isHidden = placeholder.isHidden || sent
        problem.isHidden = sent || words == nil
        for part in [scene, thanks, detail, another] { part.isHidden = !sent }
        view.setNeedsLayout()
        guard let before else { return }
        if sent, before.phase != .sent {
            input.resignFirstResponder()
            scroll.contentOffset.y = -scroll.adjustedContentInset.top
            scene.replay()
            UIAccessibility.post(notification: .screenChanged, argument: thanks)
        } else if let words, words != Strings.Feedback.problem(before) {
            // At a large text size it can be under the keyboard.
            view.layoutIfNeeded()
            reveal(problem.frame.union(send.frame))
            UIAccessibility.post(notification: .announcement, argument: words)
        }
    }

    private func submit() {
        guard store.state.sendable else { return }
        // What an input method still composes is sent as it stands.
        input.unmarkText()
        store.submit(context)
    }

    func textViewDidChange(_ textView: UITextView) {
        store.write(textView.text)
        // Refused while it is being sent: what is sent stays.
        if let shown, textView.text != shown.text { styleInput(shown.text) }
    }

    func textView(_ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
        store.state.phase == .writing
    }

    // MARK: Layout

    private var inputStyle: TextStyle { traitCollection.textEnvironment.map { FeedbackTokens.text.scaled($0.scale) } ?? FeedbackTokens.text }

    /// The input's text, or `text` in its place, at the person's text size.
    private func styleInput(_ text: String? = nil) {
        let attributes = inputStyle.attributes(color: UIColor(Palette.inputText))
        let selection = text == nil ? input.selectedRange : nil
        if text != nil || !input.text.isEmpty {
            input.attributedText = NSAttributedString(string: text ?? input.text, attributes: attributes)
            input.selectedRange = selection ?? NSRange(location: input.attributedText.length, length: 0)
        }
        input.typingAttributes = attributes
    }

    /// A button as wide as its words, as desktop's are.
    private static func pill(_ button: RoundButton) -> Measurable {
        Measurable { CGSize(width: min($0, button.pillWidth), height: button.sizeThatFits(CGSize(width: min($0, button.pillWidth), height: 0)).height) }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let size = view.bounds.size, safe = LayoutInsets(view.safeAreaInsets)
        let covered = max(safe.bottom, view.bounds.maxY - view.keyboardLayoutGuide.layoutFrame.minY)
        scroll.setLayoutFrame(view.bounds)
        let insets = UIEdgeInsets(top: safe.top, left: 0, bottom: covered, right: 0)
        if scroll.contentInset != insets {
            let atTop = scroll.contentOffset.y <= -scroll.contentInset.top
            scroll.contentInset = insets
            scroll.verticalScrollIndicatorInsets = insets
            if atTop { scroll.contentOffset.y = -insets.top }
            uncovers = true
        }
        let words = links.map(\.words)
        let layout = shown?.phase == .sent
            ? FeedbackLayout(width: size.width, safeArea: safe, title: thanks.measurable, detail: detail.measurable, another: Self.pill(another), links: words)
            : FeedbackLayout(width: size.width, safeArea: safe, visible: size.height - insets.top - insets.bottom,
                             scale: traitCollection.textEnvironment?.scale.multiplier ?? 1, lead: lead.measurable,
                             line: inputStyle.lineHeight ?? 22, note: note.measurable, problem: problem.isHidden ? nil : problem.measurable,
                             send: Self.pill(send), links: words)
        scroll.contentSize = CGSize(width: size.width, height: layout.contentHeight)
        if let form = layout.form {
            lead.setLayoutFrame(form.lead)
            field.setLayoutFrame(form.field)
            input.setLayoutFrame(form.field)
            let inside = form.field.insetBy(dx: FeedbackLayout.Metrics.fieldPadding, dy: FeedbackLayout.Metrics.fieldPadding)
            placeholder.setLayoutFrame(CGRect(origin: inside.origin, size: CGSize(width: inside.width, height: min(inside.height, placeholder.measurable.height(fitting: inside.width)))))
            note.setLayoutFrame(form.note)
            if let frame = form.problem { problem.setLayoutFrame(frame) }
            send.setLayoutFrame(form.send)
        }
        if let after = layout.thanks {
            scene.setLayoutFrame(after.scene)
            thanks.setLayoutFrame(after.title)
            detail.setLayoutFrame(after.detail)
            another.setLayoutFrame(after.another)
        }
        divider.setLayoutFrame(layout.divider)
        for (link, frame) in zip(links, layout.links) { link.setLayoutFrame(frame) }
        // The keyboard came up over the field, at a large text size.
        if uncovers, input.isFirstResponder, let form = layout.form {
            uncovers = false
            reveal(form.field)
        }
    }

    /// Scrolls until `rect` is above the keyboard, its top first where it
    /// is taller than the room there.
    private func reveal(_ rect: CGRect) {
        let room = scroll.bounds.height - scroll.contentInset.top - scroll.contentInset.bottom
        guard room > 0 else { return }
        let top = scroll.contentOffset.y + scroll.contentInset.top
        let wanted = min(rect.minY, max(top, rect.maxY - room))
        guard wanted != top else { return }
        scroll.setContentOffset(CGPoint(x: 0, y: wanted - scroll.contentInset.top), animated: viewIfLoaded?.window != nil)
    }
}

/// The words, which ⌘Return sends from a keyboard.
final class FeedbackInput: UITextView {
    var onSend: (() -> Void)?

    override var keyCommands: [UIKeyCommand]? {
        let send = UIKeyCommand(title: Strings.Feedback.send, action: #selector(sendNow), input: "\r", modifierFlags: .command)
        send.wantsPriorityOverSystemBehavior = true
        return (super.keyCommands ?? []) + [send]
    }

    @objc private func sendNow() { onSend?() }
}

/// A place to talk in public: its mark, its name and what it is for.
final class FeedbackLink: UIControl {
    private let mark = UIImageView()
    private let label = StyledLabel(style: FeedbackTokens.link, color: Palette.textSecondary)
    private let action: () -> Void

    init(_ icon: Icon, size: CGFloat, name: String, purpose: String, identifier: String, action: @escaping () -> Void) {
        self.action = action
        super.init(frame: .zero)
        mark.image = .icon(icon, size: size)
        mark.contentMode = .center
        mark.tintColor = UIColor(Palette.text)
        label.string = name + "  " + purpose
        // The name in the text's own colour, as desktop has it.
        label.decoration = { text in
            text.addAttribute(.foregroundColor, value: UIColor(Palette.text), range: NSRange(location: 0, length: (name as NSString).length))
        }
        label.isUserInteractionEnabled = false
        addSubview(mark)
        addSubview(label)
        isAccessibilityElement = true
        accessibilityTraits = .link
        accessibilityLabel = name + ", " + purpose
        accessibilityIdentifier = identifier
        addAction(UIAction { [weak self] _ in self?.action() }, for: .primaryActionTriggered)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    var words: Measurable { label.measurable }

    override var isHighlighted: Bool { didSet { alpha = isHighlighted ? 0.5 : 1 } }

    override func layoutSubviews() {
        super.layoutSubviews()
        let column = FeedbackLayout.Metrics.linkMark
        mark.frame = CGRect(x: 0, y: 0, width: column, height: bounds.height)
        label.setLayoutFrame(CGRect(x: column, y: 0, width: max(0, bounds.width - column), height: bounds.height))
    }
}
#endif
