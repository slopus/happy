#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// Happy Cloud's onboarding chat, full screen on the gradient: the agent's
/// bubbles (a Markdown subset: paragraphs, bold, italic, links, lists) and
/// the person's, the typing indicator while the agent works, and under the
/// transcript exactly what the agent waits for: nothing at all, a text bar,
/// or options to tap. Once it is done, Complete under its last words gives
/// the server's real name to the connect flow (`chatCompleted`), which
/// connects to it as to any server; the button spins until the flow's next
/// screen takes this one's place. What didn't go through says so inline,
/// with Try again (a message is sent again under its same key).
///
/// No title and no ⋯ (Steve, 2026-12-17): the bar holds Back only where
/// the account has servers besides the chat's, and nothing otherwise, the
/// edge swipe off with it.
///
/// While the flow makes the temporary server (`creatingChat`) it shows the
/// typing indicator alone. The chat itself is `OnboardingChat`'s, read
/// while this screen is on screen and in front, and never otherwise. Laid
/// out by `OnboardingChatLayout`.
final class CloudOnboardingChatViewController: CloudFullscreenViewController, CloudFlowScreen {
    let context: AppContext
    private let api: any OnboardingChatAPI
    /// The chat's server; nil while it is being made.
    private(set) var server: CloudServer?
    private var chat: OnboardingChat?
    private(set) var state = OnboardingChatState()
    /// Complete answered and the flow connects: the button spins.
    private var handedOff = false
    /// Back shows: the account has other servers to go back to.
    private(set) var offersBack = false

    private let scroll = UIScrollView()
    private var bubbles: [String: ChatBubble] = [:]
    private let pending = ChatBubble(role: .user)
    private let typing = TypingBubble()
    private let problem = ProblemView()
    private let complete = RoundButton(title: Strings.CloudOnboardingChat.complete)
    private let footer = UIView()
    private let field = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterial))
    let text = UITextField()
    private let send = UIButton(type: .system)
    private var options: [RoundButton] = []
    private var shownOptions: [OnboardingChatInput.Option] = []
    /// Pinned to the keyboard layout guide: the keyboard's top.
    private let keyboardProbe = UIView()
    private var rowCount = 0
    /// A filled pill's width on every full-screen step.
    private static let pill: CGFloat = 280

    init(context: AppContext, api: any OnboardingChatAPI) {
        self.context = context
        self.api = api
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "cloud-onboarding-chat"
        navigationItem.hidesBackButton = !offersBack
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.alwaysBounceVertical = true
        scroll.keyboardDismissMode = .interactive
        scroll.topEdgeEffect.style = .soft
        view.insertSubview(scroll, aboveSubview: gradient)
        pending.accessibilityIdentifier = "cloud-chat-pending"
        typing.accessibilityIdentifier = "cloud-chat-typing"
        problem.accessibilityIdentifier = "cloud-chat-problem"
        problem.retry.onTap = { [weak self] in self?.retry() }
        complete.accessibilityIdentifier = "cloud-chat-complete"
        complete.onTap = { [weak self] in self?.completeTapped() }
        for subview in [pending, typing, problem, complete] as [UIView] {
            subview.isHidden = true
            scroll.addSubview(subview)
        }
        field.clipsToBounds = true
        field.layer.cornerRadius = OnboardingChatLayout.Metrics.field / 2
        field.layer.cornerCurve = .continuous
        text.font = TextStyles.startSlideBody.font
        text.textColor = UIColor(Palette.startText)
        text.returnKeyType = .send
        text.enablesReturnKeyAutomatically = true
        text.accessibilityIdentifier = "cloud-chat-text"
        text.delegate = self
        text.addTarget(self, action: #selector(edited), for: .editingChanged)
        send.setImage(UIImage(systemName: "arrow.up", withConfiguration: UIImage.SymbolConfiguration(pointSize: 16, weight: .semibold)), for: .normal)
        send.tintColor = UIColor(Palette.roundButtonText)
        send.backgroundColor = UIColor(Palette.roundButtonFill)
        send.layer.cornerRadius = OnboardingChatLayout.Metrics.send / 2
        send.accessibilityLabel = Strings.CloudOnboardingChat.send
        send.accessibilityIdentifier = "cloud-chat-send"
        send.addAction(UIAction { [weak self] _ in self?.sendTyped() }, for: .touchUpInside)
        for subview in [field, text, send] as [UIView] { footer.addSubview(subview) }
        view.addSubview(footer)
        view.keyboardLayoutGuide.followsUndockedKeyboard = false
        view.keyboardLayoutGuide.usesBottomSafeArea = false
        keyboardProbe.isHidden = true
        keyboardProbe.isUserInteractionEnabled = false
        view.addSubview(keyboardProbe)
        keyboardProbe.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            keyboardProbe.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
            keyboardProbe.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            keyboardProbe.widthAnchor.constraint(equalToConstant: 1),
            keyboardProbe.heightAnchor.constraint(equalToConstant: 1),
        ])
        NotificationCenter.default.addObserver(self, selector: #selector(foregrounded), name: UIApplication.willEnterForegroundNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(backgrounded), name: UIApplication.didEnterBackgroundNotification, object: nil)
        draw()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        placeBack()
        resume()
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        navigationController?.interactivePopGestureRecognizer?.isEnabled = true
        pause()
    }

    /// Back, and the edge swipe with it, only where there is somewhere to go.
    private func placeBack() {
        navigationItem.setHidesBackButton(!offersBack, animated: false)
        guard navigationController?.topViewController === self else { return }
        navigationController?.interactivePopGestureRecognizer?.isEnabled = offersBack
    }

    @objc private func foregrounded() { resume() }
    @objc private func backgrounded() { pause() }

    /// Read while on screen and in front: never under another screen.
    private func resume() {
        guard let chat, viewIfLoaded?.window != nil, navigationController?.topViewController === self else { return }
        Task { await chat.resume() }
    }

    private func pause() {
        guard let chat else { return }
        Task { await chat.pause() }
    }

    // MARK: What the flow says

    /// The chat of `server`, or nil while the flow makes it. A screen's
    /// chat is one server's for its life. `offersBack`: the account has
    /// other servers.
    func show(server: CloudServer?, offersBack: Bool) {
        handedOff = false
        self.offersBack = offersBack
        if isViewLoaded { placeBack() }
        guard let server, chat == nil else { return draw() }
        self.server = server
        chat = OnboardingChat(server: server.id, api: api) { [weak self] state in
            Task { @MainActor in self?.changed(state) }
        }
        resume()
        draw()
    }

    /// Complete answered: the flow connects to the named server, and the
    /// button spins until its next screen.
    func connecting() {
        handedOff = true
        offersBack = false
        if isViewLoaded { placeBack() }
        draw()
    }

    private func changed(_ state: OnboardingChatState) {
        dispatchPrecondition(condition: .onQueue(.main))
        let ended = state.signedOut && !self.state.signedOut
        self.state = state
        draw()
        if ended { driver?.send(.sessionEnded) }
    }

    // MARK: Taps

    private func sendTyped() {
        let words = (text.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty, let chat else { return }
        text.text = ""
        edited()
        Task { await chat.send(.text(words)) }
    }

    private func picked(_ option: OnboardingChatInput.Option) {
        guard let chat else { return }
        view.endEditing(true)
        Task { await chat.send(.option(option)) }
    }

    private func retry() {
        guard let chat else { return }
        if case .complete? = state.problem { return completeTapped() }
        Task { await chat.retry() }
    }

    private func completeTapped() {
        guard let chat, !complete.isLoading else { return }
        complete.isLoading = true
        Task { [weak self] in
            let named = await chat.complete()
            guard let self else { return }
            if let named {
                handedOff = true
                driver?.send(.chatCompleted(CloudFlowServer(named)))
            }
            complete.isLoading = handedOff
        }
    }

    @objc private func edited() {
        let empty = (text.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        send.isEnabled = !empty
        send.alpha = empty ? 0.4 : 1
    }

    // MARK: Drawing

    private func draw() {
        guard isViewLoaded else { return }
        let items = state.items
        let visible = Set(items.map(\.id))
        for id in Set(bubbles.keys).subtracting(visible) { bubbles.removeValue(forKey: id)?.removeFromSuperview() }
        for item in items where bubbles[item.id] == nil {
            let bubble = ChatBubble(role: item.role)
            bubble.set(item.text)
            bubble.accessibilityIdentifier = "cloud-chat-\(item.role.rawValue)-\(item.id)"
            scroll.addSubview(bubble)
            bubbles[item.id] = bubble
        }
        if let sending = state.sending {
            pending.set(sending.text)
            pending.alpha = sending.failed ? 0.55 : 1
        }
        pending.isHidden = state.sending == nil
        typing.isHidden = !state.typing
        if state.typing { typing.animate() } else { typing.stop() }
        if let shown = state.problem {
            problem.label.string = Strings.CloudOnboardingChat.problem(shown)
        }
        problem.isHidden = state.problem == nil
        complete.isHidden = !state.completable || state.problem != nil
        complete.isLoading = state.completing || handedOff

        let input = state.shownInput
        if case .text(let placeholder) = input {
            text.attributedPlaceholder = NSAttributedString(string: placeholder ?? Strings.CloudOnboardingChat.placeholder,
                                                            attributes: [.foregroundColor: UIColor(Palette.startTextSecondary).withAlphaComponent(0.5)])
        } else if text.isFirstResponder {
            text.resignFirstResponder()
        }
        let typed: Bool = if case .text = input { true } else { false }
        for subview in [field, text, send] as [UIView] { subview.isHidden = !typed }
        let offered: [OnboardingChatInput.Option] = if case .options(let list) = input { list } else { [] }
        if offered != shownOptions {
            options.forEach { $0.removeFromSuperview() }
            options = offered.enumerated().map { index, option in
                let button = RoundButton(title: option.label, size: .normal, display: .inverted)
                button.glass = .regular
                button.accessibilityIdentifier = "cloud-chat-option-\(index)"
                button.onTap = { [weak self] in self?.picked(option) }
                footer.addSubview(button)
                return button
            }
            shownOptions = offered
        }
        edited()
        view.setNeedsLayout()
    }

    /// The transcript's rows, top to bottom, with their views.
    private func rows(textWidth: CGFloat, column: CGFloat) -> [(OnboardingChatLayout.Row, UIView)] {
        var rows: [(OnboardingChatLayout.Row, UIView)] = []
        for item in state.items {
            guard let bubble = bubbles[item.id] else { continue }
            let size = bubble.textSize(width: textWidth)
            rows.append((item.role == .agent ? .agent(size) : .user(size), bubble))
        }
        if !pending.isHidden { rows.append((.user(pending.textSize(width: textWidth)), pending)) }
        if !typing.isHidden { rows.append((.typing, typing)) }
        if !problem.isHidden { rows.append((.problem(problem.size(width: column)), problem)) }
        if !complete.isHidden { rows.append((.complete(complete.sizeThatFits(CGSize(width: min(column, Self.pill), height: 50))), complete)) }
        return rows
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let size = view.bounds.size
        let safe = LayoutInsets(view.safeAreaInsets)
        let column = OnboardingChatLayout.column(width: size.width, safeArea: safe)
        let probeTop = keyboardProbe.frame.maxY
        let keyboardTop: CGFloat? = probeTop < size.height - 1 ? probeTop : nil

        // The footer: what the agent waits for, or no room at all.
        var footerHeight: CGFloat = 0
        if !field.isHidden {
            let bar = OnboardingChatLayout.textBar(column: column, field: OnboardingChatLayout.Metrics.field)
            footerHeight = bar.height
            field.setLayoutFrame(bar.field)
            send.setLayoutFrame(bar.send)
            text.setLayoutFrame(OnboardingChatLayout.typed(in: bar.field, send: bar.send))
        } else if !options.isEmpty {
            let placed = OnboardingChatLayout.options(options.map { $0.label.sizeThatFits(CGSize(width: CGFloat.greatestFiniteMagnitude, height: 50)) }, column: column)
            footerHeight = placed.height
            for (button, frame) in zip(options, placed.frames) { button.setLayoutFrame(frame) }
        }
        let screen = OnboardingChatLayout.screen(size: size, safeArea: safe, keyboardTop: keyboardTop, footer: footerHeight)
        footer.setLayoutFrame(screen.footer)
        footer.isHidden = footerHeight == 0
        scroll.setLayoutFrame(screen.transcript)
        let barBottom = navigationController.map { $0.navigationBar.frame.maxY } ?? safe.top

        let rows = rows(textWidth: OnboardingChatLayout.textWidth(column: column.width), column: column.width)
        let placed = OnboardingChatLayout.transcript(rows.map(\.0), column: column, room: max(0, screen.transcript.height - barBottom))
        for ((_, view), place) in zip(rows, placed.rows) {
            view.setLayoutFrame(place.frame)
            (view as? ChatBubble)?.place(text: place.text.offsetBy(dx: -place.frame.minX, dy: -place.frame.minY))
        }
        scroll.contentInset.top = barBottom
        scroll.verticalScrollIndicatorInsets.top = barBottom
        let content = placed.height
        scroll.contentSize = CGSize(width: size.width, height: content)
        // New rows, or room taken by the keyboard: the last one in sight.
        let bottom = max(-barBottom, content - scroll.bounds.height)
        if rows.count != rowCount || scroll.contentOffset.y > bottom {
            scroll.contentOffset.y = bottom
        }
        rowCount = rows.count
    }
}

extension CloudOnboardingChatViewController: UITextFieldDelegate {
    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        sendTyped()
        return false
    }
}

/// One message: the agent's on glass, the person's filled, its words
/// selectable and its links tappable.
private final class ChatBubble: UIView, UITextViewDelegate {
    private let role: OnboardingChatItem.Role
    private let glass = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterial))
    private let words = UITextView()
    private var attributed = NSAttributedString()

    init(role: OnboardingChatItem.Role) {
        self.role = role
        super.init(frame: .zero)
        layer.cornerRadius = OnboardingChatLayout.Metrics.radius
        layer.cornerCurve = .continuous
        clipsToBounds = true
        if role == .agent {
            glass.isUserInteractionEnabled = false
            addSubview(glass)
        } else {
            backgroundColor = UIColor(Palette.roundButtonFill)
        }
        words.isEditable = false
        words.isScrollEnabled = false
        words.backgroundColor = .clear
        words.textContainerInset = .zero
        words.textContainer.lineFragmentPadding = 0
        words.delegate = self
        words.linkTextAttributes = [.foregroundColor: UIColor(role == .agent ? Palette.startText : Palette.roundButtonText),
                                    .underlineStyle: NSUnderlineStyle.single.rawValue]
        addSubview(words)
        isAccessibilityElement = true
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func set(_ text: String) {
        let color = UIColor(role == .agent ? Palette.startText : Palette.roundButtonText)
        attributed = role == .agent ? OnboardingChatMarkdown.render(text, color: color)
            : TextStyles.startSlideBody.attributedString(text, color: color)
        words.attributedText = attributed
        accessibilityLabel = attributed.string
        setNeedsLayout()
    }

    /// The words' own size, no wider than `width`.
    func textSize(width: CGFloat) -> CGSize {
        let rect = attributed.boundingRect(with: CGSize(width: width, height: .greatestFiniteMagnitude), options: [.usesLineFragmentOrigin, .usesFontLeading], context: nil)
        return CGSize(width: min(width, ceil(rect.width)), height: ceil(rect.height))
    }

    func place(text: CGRect) {
        glass.frame = bounds
        words.setLayoutFrame(text)
    }

    func textView(_ textView: UITextView, primaryActionFor textItem: UITextItem, defaultAction: UIAction) -> UIAction? {
        guard case .link(let url) = textItem.content, LegacyMarkdown.isHTTPLink(url.absoluteString) else { return nil }
        return defaultAction
    }
}

/// The agent writing: three dots that pulse in turn, on its glass.
private final class TypingBubble: UIView {
    private let glass = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterial))
    private let dots = (0..<3).map { _ in UIView() }

    init() {
        super.init(frame: .zero)
        layer.cornerRadius = OnboardingChatLayout.Metrics.radius
        layer.cornerCurve = .continuous
        clipsToBounds = true
        addSubview(glass)
        for dot in dots {
            dot.backgroundColor = UIColor(Palette.startTextSecondary)
            dot.layer.cornerRadius = OnboardingChatLayout.Metrics.dot / 2
            addSubview(dot)
        }
        isAccessibilityElement = true
        accessibilityLabel = Strings.CloudOnboardingChat.typing
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func layoutSubviews() {
        super.layoutSubviews()
        glass.frame = bounds
        for (dot, frame) in zip(dots, OnboardingChatLayout.dots(in: bounds.size)) { dot.frame = frame }
    }

    func animate() {
        guard dots[0].layer.animation(forKey: "pulse") == nil, !UIAccessibility.isReduceMotionEnabled else { return }
        for (index, dot) in dots.enumerated() {
            let pulse = CABasicAnimation(keyPath: "opacity")
            pulse.fromValue = 1
            pulse.toValue = 0.3
            pulse.duration = 0.5
            pulse.autoreverses = true
            pulse.repeatCount = .infinity
            pulse.beginTime = CACurrentMediaTime() + Double(index) * 0.18
            dot.layer.add(pulse, forKey: "pulse")
        }
    }

    func stop() { dots.forEach { $0.layer.removeAnimation(forKey: "pulse") } }
}

/// Something that didn't go through: why, and Try again under it.
private final class ProblemView: UIView {
    let label = StyledLabel(style: TextStyles.startSeparator, color: Palette.startTextSecondary, alignment: .center)
    let retry = RoundButton(title: Strings.CloudOnboardingChat.tryAgain, size: .normal, display: .inverted)

    init() {
        super.init(frame: .zero)
        retry.accessibilityIdentifier = "cloud-chat-retry"
        retry.label.color = Palette.startText
        addSubview(label)
        addSubview(retry)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    private func stack(width: CGFloat) -> (frames: [CGRect], height: CGFloat) {
        CloudColumnLayout.stack([
            .init(height: label.measurable.height(fitting: width)),
            .init(size: retry.sizeThatFits(CGSize(width: width, height: 44)), gap: 4, centred: true),
        ], width: width)
    }

    func size(width: CGFloat) -> CGSize { CGSize(width: width, height: stack(width: width).height) }

    override func layoutSubviews() {
        super.layoutSubviews()
        let frames = stack(width: bounds.width).frames
        label.setLayoutFrame(frames[0])
        retry.setLayoutFrame(frames[1])
    }
}

/// The agent's Markdown, the subset the chat speaks: paragraphs, bold,
/// italic, code, links and lists. Anything else reads as its plain text.
enum OnboardingChatMarkdown {
    static func render(_ markdown: String, color: UIColor) -> NSAttributedString {
        let style = TextStyles.startSlideBody
        let out = NSMutableAttributedString()
        // A paragraph's room under it; a list item's less, so a list reads as one.
        func spans(_ spans: [MarkdownSpan], indent: CGFloat = 0, bold: Bool = false, spacing: CGFloat = 10) -> NSAttributedString {
            let line = NSMutableAttributedString()
            for span in spans {
                var attributes = style.attributes(color: color)
                let face: FontFace = span.styles.contains(.code) ? .mono
                    : bold || span.styles.contains(.bold) || span.styles.contains(.semibold) ? .semiBold
                    : span.styles.contains(.italic) ? .italic : .regular
                attributes[.font] = LegacyFonts.font(face, size: style.size)
                if let url = span.url.flatMap(URL.init(string:)), LegacyMarkdown.isHTTPLink(url.absoluteString) { attributes[.link] = url }
                line.append(NSAttributedString(string: span.text, attributes: attributes))
            }
            if let paragraph = (style.attributes(color: color)[.paragraphStyle] as? NSParagraphStyle)?.mutableCopy() as? NSMutableParagraphStyle {
                paragraph.headIndent = indent
                paragraph.paragraphSpacing = spacing
                line.addAttribute(.paragraphStyle, value: paragraph, range: NSRange(location: 0, length: line.length))
            }
            return line
        }
        func block(_ text: NSAttributedString) {
            if out.length > 0 { out.append(NSAttributedString(string: "\n", attributes: style.attributes(color: color))) }
            out.append(text)
        }
        func widen(_ text: NSMutableAttributedString) {
            let last = (text.string as NSString).paragraphRange(for: NSRange(location: text.length - 1, length: 0))
            guard let paragraph = (text.attribute(.paragraphStyle, at: last.location, effectiveRange: nil) as? NSParagraphStyle)?.mutableCopy() as? NSMutableParagraphStyle else { return }
            paragraph.paragraphSpacing = 10
            text.addAttribute(.paragraphStyle, value: paragraph, range: last)
        }
        func plain(_ text: String) -> [MarkdownSpan] { [MarkdownSpan(text: text)] }
        let blocks = ChatMarkdown.parse(markdown)
        for (index, item) in blocks.enumerated() {
            // A list's last item keeps a paragraph's room before what follows.
            if index > 0, out.length > 0, case .list = blocks[index - 1] { widen(out) }
            if index > 0, out.length > 0, case .numberedList = blocks[index - 1] { widen(out) }
            switch item {
            case .text(let s): block(spans(s))
            case .header(_, let s): block(spans(s, bold: true))
            case .list(let items):
                for item in items { block(spans(plain(String(repeating: "   ", count: item.depth) + "•  ") + item.spans, indent: 18 + CGFloat(item.depth) * 14, spacing: 4)) }
            case .numberedList(let items):
                for item in items { block(spans(plain(String(repeating: "   ", count: item.depth) + "\(item.number).  ") + item.spans, indent: 22 + CGFloat(item.depth) * 14, spacing: 4)) }
            case .codeBlock(_, let content), .mermaid(let content): block(spans([MarkdownSpan(styles: [.code], text: content)]))
            case .quote(_, let text): block(spans(plain(text)))
            case .options(let labels): block(spans(plain(labels.joined(separator: "\n"))))
            case .buttons(let s): block(spans(s))
            case .table, .image, .horizontalRule: continue
            }
        }
        return out
    }
}
#endif
