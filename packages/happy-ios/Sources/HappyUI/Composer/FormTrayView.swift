#if canImport(UIKit)
import HappyCore
import HappyIcons
import HappyLayout
import HappyWire
import UltraView
import UIKit

/// The answer to a form from the tray: the submit element, every field's
/// value, a secret form's value; what the server made of it.
typealias FormAnswering = @MainActor (_ form: FormRequest, _ action: String, _ values: [String: JSONValue], _ secret: String?) async -> FormReply

/// How the tray moves: UIKit's spring, critically damped, for its coming,
/// going, height and pages, and the same curve for the transcript's foot
/// (UltraList's damped spring at 180 stiffness is UIKit's spring of this
/// duration with no bounce), so the rows go with the tray's top.
enum FormMotion {
    static let spring: TimeInterval = 0.4683
    static let list = ListTransition.spring(0.8, damping: 26.83)
    /// With Reduce Motion: a fade this long, nothing travels.
    static let calm: TimeInterval = 0.2
    /// How far the tray rises as it comes in.
    static let rise: CGFloat = 16
    /// How far a page slides as the next comes in.
    static let slide: CGFloat = 56
}

/// The forms waiting in a conversation, one at a time, in a tray on the
/// composer's card (`FormTrayLayout`): most urgent first, "2 of 4" with
/// arrows (and a swipe) between them. An answered form says how it went
/// for a moment, then the next one takes its place; with none left the
/// tray is empty, and the screen lets it go (`onResize`).
final class FormTrayView: UIView {
    var onAnswer: FormAnswering?
    /// The tray's height or its forms changed: the screen moves it.
    var onResize: (() -> Void)?
    /// The most the tray may take; past it, the card scrolls.
    var maxHeight: CGFloat = .greatestFiniteMagnitude {
        didSet { if maxHeight != oldValue { setNeedsLayout() } }
    }
    /// The composer's corners, which the card takes.
    var radius: CGFloat = MobileComposerMetrics.mobile.shellRadius {
        didSet { card.radius = radius }
    }

    private(set) var forms: [FormRequest] = []
    private(set) var page = 0
    private let count = UILabel()
    private let back = FormArrowButton(glyph: "chevron-back")
    private let forward = FormArrowButton(glyph: "chevron-forward")
    private let card = FormCardView()
    private var clock: Timer?
    /// The form whose answer is on its way, and the list that came while it was.
    private var sending: String?
    private var deferred: [FormRequest]?
    /// An answered form saying how it went, before the next takes its place.
    private var settling = false

    override init(frame: CGRect) {
        super.init(frame: frame)
        count.font = Fonts.tabular(Fonts.ui(.semiBold, size: 13))
        count.textColor = UIColor(Palette.textSecondary)
        addSubview(count)
        back.addAction(UIAction { [weak self] _ in self?.turn(-1) }, for: .primaryActionTriggered)
        forward.addAction(UIAction { [weak self] _ in self?.turn(1) }, for: .primaryActionTriggered)
        back.accessibilityLabel = Strings.Forms.previous
        forward.accessibilityLabel = Strings.Forms.next
        addSubview(back)
        addSubview(forward)
        card.onAnswer = { [weak self] form, action, values, secret in
            await self?.answer(form, action: action, values: values, secret: secret) ?? .failed
        }
        card.onHeight = { [weak self] in self?.resized() }
        card.radius = radius
        addSubview(card)
        for direction in [UISwipeGestureRecognizer.Direction.left, .right] {
            let swipe = UISwipeGestureRecognizer(target: self, action: #selector(swiped(_:)))
            swipe.direction = direction
            addGestureRecognizer(swipe)
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    /// Shows `forms`, the pending ones in tray order. The card stays on
    /// the form it shows while that one waits; once it is gone, the one
    /// that took its place in the order shows.
    func show(_ forms: [FormRequest]) {
        let current = self.forms.indices.contains(page) ? self.forms[page].id : nil
        // The answer on its way says how it went before the card moves on.
        if let current, current == sending || settling, !forms.contains(where: { $0.id == current }) {
            deferred = forms
            return
        }
        apply(forms, keeping: current)
    }

    private func apply(_ forms: [FormRequest], keeping current: String?) {
        let gone = current != nil && !forms.contains { $0.id == current }
        let before = self.forms.count
        // The last one goes as it is, saying how it went.
        guard !forms.isEmpty else {
            self.forms = []
            page = 0
            runClock()
            if before > 0 { resized() }
            return
        }
        let shownBefore = self.forms.indices.contains(page) ? self.forms[page].id : nil
        self.forms = forms
        if let current, let index = forms.firstIndex(where: { $0.id == current }) { page = index }
        page = min(page, max(0, forms.count - 1))
        let turning = shownBefore != nil && shownBefore != forms[page].id
        showPage(sliding: gone || turning ? 1 : 0)
        runClock()
        if forms.count != before || gone || turning { resized() }
    }

    /// The page's form on the card, the one before sliding away first
    /// (`direction`: 1 on, -1 back, 0 in place).
    private func showPage(sliding direction: Int = 0) {
        guard forms.indices.contains(page) else { return }
        let ghost = direction != 0 && window != nil ? card.snapshotView(afterScreenUpdates: false) : nil
        card.show(forms[page], now: Self.now)
        count.text = Strings.Forms.page(page + 1, of: forms.count)
        count.accessibilityLabel = count.text
        back.isEnabled = page > 0
        forward.isEnabled = page < forms.count - 1
        if let ghost { slide(direction, from: ghost) }
        setNeedsLayout()
    }

    /// The tray at `width` as it stands.
    func layout(width: CGFloat) -> FormTrayLayout {
        let cap = FormTrayLayout.cardMaxHeight(maxHeight, pages: forms.count)
        return FormTrayLayout(width: width, card: forms.isEmpty ? card.bounds.height : card.layout(width: width, maxHeight: cap).size.height,
                              pages: max(forms.count, card.form == nil ? 0 : 1),
                              countWidth: count.sizeThatFits(CGSize(width: width, height: 28)).width)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let placed = layout(width: bounds.width)
        let paged = placed.pager != nil
        for view in [count, back, forward] as [UIView] { view.isHidden = !paged }
        if let frame = placed.count { count.frame = frame }
        if let frame = placed.previous { back.frame = frame }
        if let frame = placed.next { forward.frame = frame }
        card.maxHeight = FormTrayLayout.cardMaxHeight(maxHeight, pages: forms.count)
        // Through bounds and centre: they hold while a page slides.
        card.bounds = CGRect(origin: .zero, size: placed.card.size)
        card.center = CGPoint(x: placed.card.midX, y: placed.card.midY)
    }

    /// Brings `view`, in the card, into sight.
    func reveal(_ view: UIView, above: CGFloat) {
        card.reveal(view, above: above)
    }

    // MARK: Harness

    /// For the harness: the shown handbook form's changes opened.
    func showChangesForHarness() {
        card.showChangesForHarness()
        resized()
    }

    /// For the harness: the shown form answered with its primary action, as a tap would.
    func answerForHarness() {
        guard forms.indices.contains(page) else { return }
        let form = forms[page]
        guard let action = form.actions.first(where: { $0.style == .primary }) ?? form.actions.first else { return }
        Task { _ = await answer(form, action: action.id, values: [:], secret: nil) }
    }

    /// For the harness: a page on, or back, as the arrows do.
    func turnForHarness(_ by: Int) { turn(by) }

    /// For the harness: the card scrolled to its foot and back, slowly.
    func scrollForHarness() { card.scrollForHarness() }

    /// For the harness: the card's first text field takes the keyboard.
    func focusFieldForHarness() { card.focusFieldForHarness() }

    // MARK: Pages

    /// One page on, or back.
    private func turn(_ by: Int) {
        let to = page + by
        guard !settling, forms.indices.contains(to) else { return }
        UISelectionFeedbackGenerator().selectionChanged()
        page = to
        showPage(sliding: by)
        resized()
    }

    /// For the harness: page `index`, counted from 1.
    func turn(to index: Int) {
        guard forms.indices.contains(index - 1) else { return }
        page = index - 1
        showPage()
        resized()
    }

    @objc private func swiped(_ swipe: UISwipeGestureRecognizer) {
        turn(swipe.direction == .left ? 1 : -1)
    }

    /// The card that was there (`ghost`) slides away the way the pages go
    /// and the new one comes in after it, on the tray's spring, while the
    /// screen springs the tray to the new one's height. With Reduce
    /// Motion the two only cross-fade.
    private func slide(_ direction: Int, from ghost: UIView) {
        let calm = UIAccessibility.isReduceMotionEnabled
        ghost.frame = card.frame
        insertSubview(ghost, belowSubview: card)
        let shift = calm ? 0 : CGFloat(direction) * FormMotion.slide
        card.alpha = 0
        card.transform = CGAffineTransform(translationX: shift, y: 0)
        let changes = {
            ghost.alpha = 0
            ghost.transform = CGAffineTransform(translationX: -shift, y: 0)
            self.card.alpha = 1
            self.card.transform = .identity
        }
        let done: (Bool) -> Void = { _ in ghost.removeFromSuperview() }
        if calm { UIView.animate(withDuration: FormMotion.calm, delay: 0, options: [.allowUserInteraction], animations: changes, completion: done) }
        else { UIView.animate(springDuration: FormMotion.spring, bounce: 0, initialSpringVelocity: 0, delay: 0, options: [.allowUserInteraction], animations: changes, completion: done) }
    }

    // MARK: Answering

    private func answer(_ form: FormRequest, action: String, values: [String: JSONValue], secret: String?) async -> FormReply {
        sending = form.id
        let reply = await onAnswer?(form, action, values, secret) ?? .failed
        sending = nil
        if case .taken(let now) = reply, let record = FormRecord(now) {
            // How it went, for a moment, then the next.
            settling = true
            card.settle(record)
            try? await Task.sleep(for: .milliseconds(900))
            settling = false
        }
        if let deferred {
            self.deferred = nil
            apply(deferred, keeping: form.id)
        }
        return reply
    }

    private func resized() {
        setNeedsLayout()
        onResize?()
    }

    /// One tick a second while a form counts down.
    private func runClock() {
        let counting = forms.contains { $0.expiresAt != nil }
        if !counting { clock?.invalidate(); clock = nil; return }
        guard clock == nil else { return }
        let timer = Timer(timeInterval: 1, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.card.tick(now: Self.now) }
        }
        timer.tolerance = 0.1
        RunLoop.main.add(timer, forMode: .common)
        clock = timer
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window == nil { clock?.invalidate(); clock = nil } else { runClock() }
    }

    static var now: Double { Date().timeIntervalSince1970 * 1000 }
}

/// The pager's ‹ and ›: a glyph on a quiet round fill.
fileprivate final class FormArrowButton: UIControl {
    private let glyph = UIImageView()

    init(glyph name: String) {
        super.init(frame: .zero)
        glyph.image = .icon(.ionicons(name), size: 15)
        glyph.isUserInteractionEnabled = false
        addSubview(glyph)
        backgroundColor = UIColor(Palette.composerFrostedOverlay)
        isAccessibilityElement = true
        accessibilityTraits = .button
        restyle()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override var isEnabled: Bool { didSet { restyle() } }
    override var isHighlighted: Bool { didSet { restyle() } }

    private func restyle() {
        glyph.tintColor = UIColor(isEnabled ? Palette.text : Palette.textSecondary)
        alpha = !isEnabled ? 0.45 : isHighlighted ? 0.6 : 1
        accessibilityTraits = isEnabled ? .button : [.button, .notEnabled]
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        layer.cornerRadius = bounds.height / 2
        let size = glyph.image?.size ?? .zero
        glyph.frame = CGRect(x: (bounds.width - size.width) / 2, y: (bounds.height - size.height) / 2, width: size.width, height: size.height)
    }
}

/// One form (`FormCardLayout`), in the composer's own surface and with its
/// corners: a quiet top line (the server's label and the countdown), its
/// words and its Gen UI document's fields, which scroll when the card is
/// tall, and its buttons, pinned at its foot. Happy's own security prompt
/// differs only in that line: the small shield, and the label in the
/// text's ink. No agent's form can have the shield, and no form says who
/// sent it in words.
final class FormCardView: UIView {
    var onAnswer: FormAnswering?
    var onHeight: (() -> Void)?
    var radius: CGFloat = MobileComposerMetrics.mobile.shellRadius {
        didSet {
            surface.layer.cornerRadius = radius
            setNeedsLayout()
        }
    }
    /// The most the card may take; past it, its middle scrolls.
    var maxHeight: CGFloat = .greatestFiniteMagnitude {
        didSet { if maxHeight != oldValue { setNeedsLayout() } }
    }

    private(set) var form: FormRequest?
    private let surface = UIView()
    private let material = PartialBlurView(fraction: ComposerShadow.materialFraction)
    private let frosted = UIView()
    private let glyph = UIImageView()
    private let label = UILabel()
    private let countdown = UILabel()
    private let scroll = UIScrollView()
    private let title = UILabel()
    private let body = UILabel()
    private let secure = FormSecureField()
    private let link = UIButton(type: .system)
    /// The document's words and fields, in the scroll; its buttons, pinned.
    private let block = GenUIBlockView()
    private let buttons = GenUIBlockView()
    private let fallback = FormFallbackActions()
    private let status = UILabel()
    private var genUIForm: GenUIForm?
    private var halves: (body: GenUIRenderDocument?, actions: GenUIRenderDocument?) = (nil, nil)
    private var loaded: (document: GenUIRenderDocument, width: CGFloat)?
    private var problem: String?
    private var settled: FormRecord?
    /// A handbook form's changes, opened.
    private var showsChanges = false
    private var now: Double = 0

    override init(frame: CGRect) {
        super.init(frame: frame)
        layer.shadowColor = UIColor(Palette.shadow).cgColor
        surface.clipsToBounds = true
        surface.layer.cornerRadius = radius
        surface.layer.cornerCurve = .continuous
        addSubview(surface)
        surface.addSubview(material)
        frosted.backgroundColor = UIColor(Palette.composerFrostedOverlay)
        frosted.isUserInteractionEnabled = false
        surface.addSubview(frosted)
        glyph.accessibilityLabel = Strings.Forms.securityCheck
        glyph.isAccessibilityElement = true
        surface.addSubview(glyph)
        label.font = Fonts.ui(.semiBold, size: 12)
        label.lineBreakMode = .byTruncatingTail
        surface.addSubview(label)
        countdown.font = Fonts.tabular(Fonts.ui(.medium, size: 12))
        countdown.textAlignment = .right
        surface.addSubview(countdown)
        scroll.showsHorizontalScrollIndicator = false
        scroll.alwaysBounceVertical = false
        scroll.keyboardDismissMode = .interactive
        surface.addSubview(scroll)
        title.font = Fonts.ui(.semiBold, size: 16)
        title.textColor = UIColor(Palette.text)
        title.numberOfLines = 0
        scroll.addSubview(title)
        body.numberOfLines = 0
        scroll.addSubview(body)
        scroll.addSubview(secure)
        link.titleLabel?.font = Fonts.ui(.medium, size: 14)
        link.tintColor = UIColor(Palette.radioActive)
        link.contentHorizontalAlignment = .leading
        link.addAction(UIAction { [weak self] _ in self?.toggleChanges() }, for: .primaryActionTriggered)
        scroll.addSubview(link)
        block.onHeight = { [weak self] _ in self?.onHeight?() }
        scroll.addSubview(block)
        status.font = Fonts.ui(.regular, size: 12)
        status.numberOfLines = 0
        surface.addSubview(status)
        buttons.onHeight = { [weak self] _ in self?.onHeight?() }
        surface.addSubview(buttons)
        fallback.onPick = { [weak self] action in self?.answerFallback(action) }
        surface.addSubview(fallback)
        applyAppearance()
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self]) { (self: Self, _) in self.applyAppearance() }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    func show(_ form: FormRequest, now: Double) {
        let other = form.id != self.form?.id
        let changed = form != self.form
        self.form = form
        self.now = now
        guard changed else { return tick(now: now) }
        if other {
            problem = nil
            settled = nil
            showsChanges = false
            secure.clear()
            scroll.contentOffset = .zero
        }
        let look = FormLook(form)
        let ink = UIColor(form.trusted ? Palette.text : Palette.textSecondary)
        glyph.image = look.glyph.map { .icon(.ionicons($0), size: FormCardLayout.Metrics.glyph) }
        glyph.isHidden = look.glyph == nil
        glyph.tintColor = ink
        label.text = FormLook.label(form)
        label.textColor = ink
        title.text = form.title
        body.attributedText = form.bodyMarkdown.map(Self.markdown)
        body.isHidden = form.bodyMarkdown == nil
        secure.isHidden = form.kind != .secret
        secure.placeholder = Strings.Forms.secretValue
        fallback.show(form.actions)
        halves = form.document.map(FormDocument.split) ?? (nil, nil)
        bindForm(form)
        showDocument()
        tick(now: now)
        accessibilityElements = [glyph, label, countdown, title, body, secure, link, block, status, buttons, fallback].filter { !$0.isHidden }
        setNeedsLayout()
        onHeight?()
    }

    /// A handbook form keeps its changes behind "Show changes": its
    /// buttons stand alone until they are opened.
    private var foldsChanges: Bool { form?.kind == .handbookApply && halves.body != nil }

    private func showDocument() {
        guard let form else { return }
        let folded = foldsChanges && !showsChanges
        link.isHidden = !foldsChanges
        link.setTitle(showsChanges ? Strings.Forms.hideChanges : Strings.Forms.showChanges, for: .normal)
        block.isHidden = halves.body == nil || folded
        buttons.isHidden = halves.actions == nil
        fallback.isHidden = !buttons.isHidden || form.actions.isEmpty
    }

    /// For the harness: a handbook form's changes opened.
    func showChangesForHarness() { if foldsChanges, !showsChanges { toggleChanges() } }

    /// For the harness: the scroll to its foot over two seconds, then back.
    func scrollForHarness() {
        let foot = CGPoint(x: 0, y: max(0, scroll.contentSize.height - scroll.bounds.height))
        UIView.animate(withDuration: 2.4, delay: 0, options: [.curveEaseInOut, .allowUserInteraction]) {
            self.scroll.contentOffset = foot
        } completion: { _ in
            UIView.animate(withDuration: 1.6, delay: 0.8, options: [.curveEaseInOut, .allowUserInteraction]) { self.scroll.contentOffset = .zero }
        }
    }

    /// For the harness: the first text field or area takes the keyboard.
    func focusFieldForHarness() {
        func first(in view: UIView) -> UIView? {
            if view is UITextView || (view is UITextField && !view.isDescendant(of: secure)) { return view }
            for sub in view.subviews { if let found = first(in: sub) { return found } }
            return nil
        }
        _ = first(in: block)?.becomeFirstResponder()
    }

    private func toggleChanges() {
        showsChanges.toggle()
        showDocument()
        setNeedsLayout()
        onHeight?()
    }

    /// Brings `view`, in the scrolling part, into sight, `above` over it too.
    func reveal(_ view: UIView, above: CGFloat) {
        guard view.isDescendant(of: scroll) else { return }
        layoutIfNeeded()
        let frame = view.convert(view.bounds, to: scroll).insetBy(dx: 0, dy: -8)
        scroll.scrollRectToVisible(CGRect(x: frame.minX, y: frame.minY - above, width: frame.width, height: frame.height + above), animated: true)
    }

    /// The answer was taken: how it went, until the next form shows.
    func settle(_ record: FormRecord) {
        settled = record
        for view in [block, buttons, fallback] as [UIView] { view.isUserInteractionEnabled = false }
        UIView.animate(withDuration: 0.2) {
            for view in [self.block, self.buttons, self.fallback] as [UIView] { view.alpha = 0.45 }
        }
        tick(now: now)
    }

    /// The countdown and the status line as of `now`.
    func tick(now: Double) {
        self.now = now
        guard let form else { return }
        let remaining = FormClock.remaining(form, now: now)
        countdown.isHidden = remaining == nil || settled != nil
        if let remaining {
            countdown.text = FormClock.text(seconds: remaining)
            countdown.textColor = UIColor(remaining <= FormClock.soon ? Palette.warningCritical : Palette.textSecondary)
            countdown.accessibilityLabel = Strings.Forms.timeLeft(countdown.text ?? "")
        }
        let line: String?
        if let settled { line = "✓ \(settled.line)" }
        else if let problem { line = problem }
        else if !form.canAnswer { line = Strings.Forms.cannotAnswer }
        else { line = [FormBlocked.line(form), FormClock.onTimeout(form)].compactMap { $0 }.joined(separator: "\n").nilIfEmpty }
        if line != status.text {
            status.text = line
            status.isHidden = line == nil
            status.textColor = UIColor(settled != nil ? Palette.success : problem != nil ? Palette.textDestructive : Palette.textSecondary)
            setNeedsLayout()
            onHeight?()
        }
    }

    func layout(width: CGFloat, maxHeight: CGFloat? = nil) -> FormCardLayout {
        let text = FormCardLayout.textWidth(width)
        let fits = CGSize(width: text, height: .greatestFiniteMagnitude)
        if let document = form?.document, loaded?.document != document || loaded?.width != text, text > 0 { load(document, width: text) }
        let line = CGSize(width: CGFloat.greatestFiniteMagnitude, height: 20)
        let measure: (UILabel) -> CGSize = { label in
            let size = label.sizeThatFits(line)
            return CGSize(width: ceil(size.width), height: ceil(size.height))
        }
        return FormCardLayout(.init(
            width: width, labelHeight: ceil(label.font.lineHeight), glyph: !glyph.isHidden,
            // As wide as its widest, so it doesn't move each second.
            countdown: countdown.isHidden ? nil : CGSize(width: max(measure(countdown).width, 34), height: measure(countdown).height),
            title: ceil(title.sizeThatFits(fits).height),
            body: body.isHidden ? nil : ceil(body.sizeThatFits(fits).height),
            secure: !secure.isHidden,
            link: link.isHidden ? nil : CGSize(width: ceil(link.sizeThatFits(line).width), height: 22),
            document: block.isHidden ? nil : ceil(block.sizeThatFits(fits).height),
            status: status.isHidden ? nil : ceil(status.sizeThatFits(fits).height),
            actions: !buttons.isHidden ? ceil(buttons.sizeThatFits(fits).height) : !fallback.isHidden ? FormFallbackActions.height : nil,
            maxHeight: maxHeight ?? self.maxHeight
        ))
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let placed = layout(width: bounds.width)
        surface.frame = bounds
        material.frame = bounds
        frosted.frame = bounds
        if let frame = placed.glyph { glyph.frame = frame }
        label.frame = placed.label
        if let frame = placed.countdown { countdown.frame = frame }
        scroll.frame = placed.scroll
        scroll.contentSize = placed.content
        scroll.isScrollEnabled = placed.scrolls
        scroll.showsVerticalScrollIndicator = placed.scrolls
        title.frame = placed.title
        if let frame = placed.body { body.frame = frame }
        if let frame = placed.secure { secure.frame = frame }
        if let frame = placed.link { link.frame = frame }
        if let frame = placed.document { block.frame = frame }
        if let frame = placed.status { status.frame = frame }
        if let frame = placed.actions {
            buttons.frame = frame
            fallback.frame = frame
        }
        layer.shadowPath = UIBezierPath(roundedRect: bounds, cornerRadius: radius).cgPath
    }

    // MARK: Answering

    /// The document's fields and buttons answer through the tray, the two
    /// halves bound to the one form.
    private func bindForm(_ form: FormRequest) {
        for view in [block, buttons, fallback] as [UIView] {
            view.alpha = form.canAnswer ? 1 : 0.5
            view.isUserInteractionEnabled = form.canAnswer
        }
        guard let document = form.document else {
            genUIForm = nil
            block.form = nil
            buttons.form = nil
            return
        }
        let bound = genUIForm?.identity == "form/\(form.id)" ? genUIForm! : GenUIForm(identity: "form/\(form.id)")
        bound.update(document: document, state: GenUIFormState(mode: .wait, state: form.isPending ? .open : .cancelled, expiresAt: form.expiresAt),
                     served: form.canAnswer, call: nil)
        bound.sink = { [weak self] element, values in
            guard let self, let form = self.form else { return .failed }
            return Self.genUI(await self.send(form, action: element, values: values), action: element, values: values)
        }
        genUIForm = bound
        block.form = bound
        buttons.form = bound
    }

    private func load(_ document: GenUIRenderDocument, width: CGFloat) {
        loaded = (document, width)
        var runs = GenUIRuns(host: GenUIHost(server: .cluster, origin: true, secretActions: false, plugins: false), sends: false)
        runs.submits = true
        let traits = GenUITraits(text: nil, displayScale: traitCollection.displayScale)
        if let half = halves.body { block.load(half, width: width, traits: traits, files: nil, runs: runs) }
        if let half = halves.actions { buttons.load(half, width: width, traits: traits, files: nil, runs: runs) }
    }

    private func answerFallback(_ action: FormRequest.Action) {
        guard let form, form.canAnswer else { return }
        fallback.sending = action.id
        Task {
            _ = await send(form, action: action.id, values: [:])
            fallback.sending = nil
        }
    }

    private func send(_ form: FormRequest, action: String, values: [String: JSONValue]) async -> FormReply {
        // A secret goes only with the answer that saves it.
        let saves = form.kind == .secret && !form.denies(action)
        if saves, secure.text?.isEmpty != false {
            problem = Strings.Forms.secretMissing
            tick(now: now)
            return .invalid([:])
        }
        problem = nil
        Haptics.play(.send)
        let reply = await onAnswer?(form, action, values, saves ? secure.text : nil) ?? .failed
        switch reply {
        case .failed: problem = Strings.Forms.failed
        case .refused(let message): problem = message ?? Strings.Forms.refused
        default: break
        }
        tick(now: now)
        return reply
    }

    /// The server's reply in Gen UI's words, for the document's buttons.
    static func genUI(_ reply: FormReply, action: String, values: [String: JSONValue]) -> GenUIFormReply {
        switch reply {
        case .taken(let form):
            return .taken(GenUIFormState(mode: .wait, state: .submitted, submission: .init(element: action, values: values, at: form.response?.answeredAt ?? 0)))
        case .closed: return .closed(GenUIFormState(mode: .wait, state: .expired))
        case .invalid(let fields): return .invalid(fields)
        case .refused(let message): return .refused(code: "forbidden", message: message)
        case .failed: return .failed
        }
    }

    // MARK: Look

    private func applyAppearance() {
        let dark = traitCollection.userInterfaceStyle == .dark
        layer.shadowOffset = CGSize(width: 0, height: dark ? ComposerShadow.darkOffsetY : ComposerShadow.lightOffsetY)
        layer.shadowRadius = dark ? ComposerShadow.darkRadius : ComposerShadow.lightRadius
        layer.shadowOpacity = dark ? ComposerShadow.darkOpacity : ComposerShadow.lightOpacity
        surface.layer.borderWidth = 1 / max(1, traitCollection.displayScale)
        surface.layer.borderColor = UIColor(Palette.composerRim).resolvedColor(with: traitCollection).cgColor
        body.attributedText = form?.bodyMarkdown.map(Self.markdown)
    }

    /// The body's markdown as the card draws it, in the text's own ink:
    /// `**bold**` only, the rest as written.
    static func markdown(_ text: String) -> NSAttributedString {
        let regular: [NSAttributedString.Key: Any] = [.font: Fonts.ui(.regular, size: 15), .foregroundColor: UIColor(Palette.text)]
        let bold: [NSAttributedString.Key: Any] = [.font: Fonts.ui(.semiBold, size: 15), .foregroundColor: UIColor(Palette.text)]
        let result = NSMutableAttributedString()
        for (index, part) in text.components(separatedBy: "**").enumerated() {
            result.append(NSAttributedString(string: part, attributes: index % 2 == 1 ? bold : regular))
        }
        return result
    }
}

private extension String {
    var nilIfEmpty: String? { isEmpty ? nil : self }
}

/// A secret form's value: typed here, sent once with the answer that
/// saves it, never shown again or kept.
private final class FormSecureField: UIView {
    private let field = UITextField()

    var text: String? { field.text }
    func clear() { field.text = nil }
    var placeholder: String? {
        get { field.placeholder }
        set {
            field.attributedPlaceholder = newValue.map {
                NSAttributedString(string: $0, attributes: [.font: Fonts.ui(.regular, size: 15), .foregroundColor: UIColor(Palette.textSecondary)])
            }
        }
    }

    override init(frame: CGRect) {
        super.init(frame: frame)
        layer.cornerRadius = 12
        layer.cornerCurve = .continuous
        backgroundColor = UIColor(Palette.composerControl)
        field.isSecureTextEntry = true
        field.textContentType = .password
        field.autocorrectionType = .no
        field.autocapitalizationType = .none
        field.font = Fonts.mono(bold: false, size: 15)
        field.textColor = UIColor(Palette.text)
        let key = UIImageView(image: .icon(.ionicons("key-outline"), size: 16))
        key.tintColor = UIColor(Palette.textSecondary)
        key.contentMode = .left
        key.frame = CGRect(x: 0, y: 0, width: 26, height: 20)
        field.leftView = key
        field.leftViewMode = .always
        addSubview(field)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func layoutSubviews() {
        super.layoutSubviews()
        field.frame = bounds.insetBy(dx: 12, dy: 0)
    }
}

/// The form's buttons from its `actions`, for a form with no document (a
/// join) or one this phone can't read: side by side, the primary last,
/// drawn as Gen UI draws a card's buttons.
private final class FormFallbackActions: UIView {
    static let height: CGFloat = 44
    var onPick: ((FormRequest.Action) -> Void)?
    var sending: String? { didSet { for button in buttons { button.sending = sending; button.isEnabled = sending == nil } } }
    private var actions: [FormRequest.Action] = []
    private var buttons: [FormActionButton] = []

    func show(_ actions: [FormRequest.Action]) {
        let ordered = actions.filter { $0.style != .primary } + actions.filter { $0.style == .primary }
        guard ordered != self.actions else { return }
        self.actions = ordered
        buttons.forEach { $0.removeFromSuperview() }
        buttons = ordered.map { action in
            let button = FormActionButton(action: action)
            button.addAction(UIAction { [weak self] _ in self?.onPick?(action) }, for: .primaryActionTriggered)
            addSubview(button)
            return button
        }
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard !buttons.isEmpty else { return }
        let gap: CGFloat = 8
        let each = (bounds.width - gap * CGFloat(buttons.count - 1)) / CGFloat(buttons.count)
        for (index, button) in buttons.enumerated() {
            button.frame = CGRect(x: CGFloat(index) * (each + gap), y: 0, width: each, height: Self.height)
        }
    }
}

/// One of those buttons: primary filled in the text's ink, destructive
/// ringed in red, the rest on the composer's control fill.
private final class FormActionButton: UIControl {
    let action: FormRequest.Action
    private let title = UILabel()
    private let spinner = UIActivityIndicatorView(style: .medium)
    var sending: String? { didSet { spinner.isHidden = sending != action.id; title.isHidden = sending == action.id; if sending == action.id { spinner.startAnimating() } } }

    init(action: FormRequest.Action) {
        self.action = action
        super.init(frame: .zero)
        layer.cornerRadius = GenUIMetrics.buttonRadius
        layer.cornerCurve = .continuous
        title.text = action.label
        title.font = ChatTextStyles.genuiButton.font
        title.textAlignment = .center
        title.isUserInteractionEnabled = false
        addSubview(title)
        spinner.isHidden = true
        addSubview(spinner)
        isAccessibilityElement = true
        accessibilityTraits = .button
        accessibilityLabel = action.label
        restyle()
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (self: Self, _) in self.restyle() }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override var isHighlighted: Bool { didSet { alpha = isHighlighted ? 0.7 : 1 } }

    /// Gen UI's own button colours (`GenUIPlanLeaves`' button), so these
    /// look as a document's buttons do.
    private func restyle() {
        let traits = traitCollection
        let resolve: (ColorToken) -> UIColor = { UIColor($0).resolvedColor(with: traits) }
        switch action.style {
        case .primary:
            backgroundColor = resolve(Palette.primaryButton)
            title.textColor = resolve(Palette.primaryButtonInk)
            layer.borderWidth = 0
        // Saying no is as calm as any other answer: no red frame.
        case .destructive, .secondary:
            backgroundColor = resolve(Palette.button)
            title.textColor = resolve(Palette.cardTitle)
            layer.borderWidth = 1
            layer.borderColor = resolve(Palette.divider).cgColor
        }
        spinner.color = title.textColor
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        title.frame = bounds.insetBy(dx: 10, dy: 0)
        spinner.center = CGPoint(x: bounds.midX, y: bounds.midY)
    }
}

/// This phone, as an answer names it for the audit.
enum FormDevice {
    @MainActor static var current: FormRequest.Device {
        let info = Bundle.main.infoDictionary
        let version = (info?["CFBundleShortVersionString"] as? String) ?? "0"
        return FormRequest.Device(deviceId: UIDevice.current.identifierForVendor?.uuidString ?? "unknown", platform: .ios,
                                  appVersion: version, name: UIDevice.current.name)
    }
}
#endif
