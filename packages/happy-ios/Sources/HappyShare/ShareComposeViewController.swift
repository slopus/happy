#if canImport(UIKit)
import HappyCore
import HappyDrawing
import HappyLayout
import UIKit

/// What is being shared, kept by the sheet while the person goes back and
/// picks another chat.
@MainActor
final class ShareMessage {
    var draft = ShareDraft()
    var loaded = false
    var onLoad: (() -> Void)?
}

/// The message as it will go: its attachments, what couldn't be attached,
/// and its words. Send sends it; a failure stays, with Try again.
final class ShareComposeViewController: UIViewController, UITextViewDelegate {
    typealias Send = @MainActor (_ progress: @escaping @Sendable (Double) -> Void) async throws -> Void

    private typealias M = ShareComposeLayout.Metrics
    private let rules: LegacyShare.Rules?
    private let message: ShareMessage
    private let remove: @MainActor (OutgoingAttachment) -> Void
    private let send: Send
    private let done: @MainActor () -> Void
    private let scroll = UIScrollView()
    private let strip = UIScrollView()
    private var tiles: [ShareAttachmentTile] = []
    private var notes: [UILabel] = []
    private let bar = UIProgressView(progressViewStyle: .default)
    private let failure = UILabel()
    private let retry = UIButton(configuration: .borderedProminent())
    private let card = UIView()
    private let field = UITextView()
    private let placeholder = UILabel()
    private let spinner = UIActivityIndicatorView(style: .medium)
    private var sendItem: UIBarButtonItem!
    private var sending: Task<Void, Never>?
    private var keyboard: CGRect?
    private var failed: Failure?

    enum Failure: Equatable {
        case openHappy, refused, connection

        init(_ error: any Error) {
            if error as? ShareError == .openHappy { self = .openHappy; return }
            switch (error as? AgentClientError)?.status {
            case 403?, 404?, 410?: self = .refused
            default: self = .connection
            }
        }

        var words: String {
            let text = AppLocalization.text
            return switch self {
            case .openHappy: text.native_share_openHappyBody
            case .refused: text.native_share_refused
            case .connection: text.native_share_failed
            }
        }
    }

    init(title: String, message: ShareMessage, rules: LegacyShare.Rules? = nil, remove: @escaping @MainActor (OutgoingAttachment) -> Void, send: @escaping Send, done: @escaping @MainActor () -> Void) {
        self.rules = rules
        self.message = message
        self.remove = remove
        self.send = send
        self.done = done
        super.init(nibName: nil, bundle: nil)
        self.title = title
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        let words = AppLocalization.text
        view.backgroundColor = UIColor(Palette.groupedGround)
        view.accessibilityIdentifier = "share-compose"
        sendItem = UIBarButtonItem(title: words.native_library_send, primaryAction: UIAction(title: words.native_library_send) { [weak self] _ in self?.start() })
        sendItem.style = .prominent
        sendItem.tintColor = UIColor(Palette.roundButtonFill)
        sendItem.accessibilityIdentifier = "share-send"
        navigationItem.rightBarButtonItem = sendItem
        strip.showsHorizontalScrollIndicator = false
        strip.accessibilityIdentifier = "share-strip"
        card.backgroundColor = UIColor(Palette.groupedCard)
        card.layer.cornerRadius = M.cardRadius
        card.layer.cornerCurve = .continuous
        field.backgroundColor = .clear
        field.textColor = UIColor(Palette.text)
        field.isScrollEnabled = false
        field.textContainerInset = .zero
        field.textContainer.lineFragmentPadding = 0
        field.delegate = self
        field.accessibilityIdentifier = "share-field"
        field.accessibilityLabel = words.native_share_message
        placeholder.text = words.native_share_message
        placeholder.textColor = UIColor(Palette.inputPlaceholder)
        placeholder.isAccessibilityElement = false
        card.addSubview(field)
        card.addSubview(placeholder)
        bar.progressTintColor = UIColor(Palette.tileBlue)
        bar.accessibilityLabel = words.native_messaging_sending
        bar.accessibilityIdentifier = "share-progress"
        failure.numberOfLines = 0
        failure.textColor = UIColor(Palette.textDestructive)
        failure.accessibilityIdentifier = "share-failure"
        retry.configuration?.cornerStyle = .capsule
        retry.configuration?.baseBackgroundColor = UIColor(Palette.roundButtonFill)
        retry.configuration?.baseForegroundColor = UIColor(Palette.roundButtonText)
        retry.accessibilityIdentifier = "share-retry"
        retry.addAction(UIAction { [weak self] _ in self?.start() }, for: .primaryActionTriggered)
        scroll.keyboardDismissMode = .interactive
        scroll.alwaysBounceVertical = true
        for item in [strip, bar, failure, retry, card, spinner] as [UIView] { scroll.addSubview(item) }
        view.addSubview(scroll)
        setContentScrollView(scroll, for: .top)
        applyFonts()
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (self: Self, _) in self.applyFonts() }
        for name in [UIResponder.keyboardWillChangeFrameNotification, UIResponder.keyboardWillHideNotification] {
            NotificationCenter.default.addObserver(self, selector: #selector(keyboardMoved(_:)), name: name, object: nil)
        }
        message.onLoad = { [weak self] in self?.loaded() }
        loaded()
    }

    private func applyFonts() {
        let scale = TextEnvironment(traitCollection).scale.multiplier
        field.font = Fonts.ui(.regular, size: M.fieldSize * scale)
        placeholder.font = field.font
        failure.font = Fonts.ui(.regular, size: M.noteSize * scale)
        for note in notes { note.font = failure.font }
        retry.configuration?.attributedTitle = AttributedString(AppLocalization.text.native_share_tryAgain, attributes: .init([.font: Fonts.ui(.semiBold, size: 15 * scale)]))
        view.setNeedsLayout()
    }

    @objc private func keyboardMoved(_ note: Notification) {
        keyboard = note.name == UIResponder.keyboardWillHideNotification ? nil : note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect
        let time = note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double ?? 0.25
        view.setNeedsLayout()
        UIView.animate(withDuration: time) { self.view.layoutIfNeeded() }
    }

    // MARK: What is shared

    private func loaded() {
        guard isViewLoaded else { return }
        field.text = message.draft.text
        placeholder.isHidden = !field.text.isEmpty
        for view in tiles + notes { view.removeFromSuperview() }
        let plan = rules?.plan(message.draft)
        tiles = (plan?.accepted ?? message.draft.attachments).map { attachment in
            ShareAttachmentTile(attachment) { [weak self] in self?.takeOut(attachment) }
        }
        for tile in tiles { strip.addSubview(tile) }
        var said = message.draft.problems.map(ShareWords.problem)
        for file in plan?.rejected ?? [] {
            said.append(file.size > LegacyShare.Rules.maxBytes
                ? AppLocalization.text.native_share_fileTooLarge(maxMb: LegacyShare.Rules.maxMegabytes, name: file.name)
                : file.name + " · " + AppLocalization.text.native_share_unsupported)
        }
        if message.draft.leftOut > 0 { said.append(AppLocalization.text.native_share_leftOut(count: message.draft.leftOut, max: ShareDraft.maxAttachments)) }
        notes = said.map { words in
            let label = UILabel()
            label.text = words
            label.numberOfLines = 0
            label.textColor = UIColor(Palette.settingsSecondary)
            label.accessibilityIdentifier = "share-note"
            scroll.addSubview(label)
            return label
        }
        if message.loaded { spinner.stopAnimating() } else { spinner.startAnimating() }
        applyFonts()
        update()
    }

    private func takeOut(_ attachment: OutgoingAttachment) {
        guard sending == nil, let tile = message.draft.takeOut(attachment, from: &tiles, attachment: { $0.attachment }) else { return }
        tile.removeFromSuperview()
        remove(attachment)
        update()
    }

    func textViewDidChange(_ textView: UITextView) {
        message.draft.text = textView.text
        placeholder.isHidden = !textView.text.isEmpty
        update()
    }

    private func update() {
        let isSending = sending != nil
        let files = rules?.plan(message.draft).accepted ?? message.draft.attachments
        sendItem.isEnabled = message.loaded && (!files.isEmpty || !message.draft.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) && !isSending
        field.isEditable = message.loaded && !isSending
        for tile in tiles { tile.removable = !isSending }
        navigationItem.hidesBackButton = isSending
        bar.isHidden = !isSending
        failure.text = failed?.words
        failure.isHidden = failed == nil
        retry.isHidden = failed == nil
        view.setNeedsLayout()
    }

    // MARK: Sending

    private func start() {
        guard sending == nil, message.loaded, !message.draft.isEmpty else { return }
        view.endEditing(true)
        failed = nil
        bar.progress = 0
        let send = send, bar = bar
        sending = Task { [weak self] in
            var problem: Failure?
            do {
                try await send { share in Task { @MainActor in bar.setProgress(Float(share), animated: true) } }
            } catch { problem = Failure(error) }
            guard let self, !Task.isCancelled else { return }
            sending = nil
            if let problem {
                failed = problem
                update()
                UIAccessibility.post(notification: .announcement, argument: problem.words)
            } else {
                UINotificationFeedbackGenerator().notificationOccurred(.success)
                done()
            }
        }
        update()
    }

    func cancel() { sending?.cancel() }

    // MARK: Layout

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let covered = keyboard.map { max(0, view.bounds.maxY - view.convert($0, from: nil).minY) } ?? 0
        let bottom = max(view.safeAreaInsets.bottom, covered)
        scroll.frame = view.bounds
        scroll.contentInset.bottom = max(0, bottom - view.safeAreaInsets.bottom)
        scroll.verticalScrollIndicatorInsets.bottom = scroll.contentInset.bottom
        let width = view.bounds.width
        func height(_ label: UILabel) -> CGFloat { label.sizeThatFits(CGSize(width: ShareComposeLayout.textWidth(width), height: .greatestFiniteMagnitude)).height.rounded(.up) }
        let words = field.sizeThatFits(CGSize(width: ShareComposeLayout.fieldWidth(width), height: .greatestFiniteMagnitude)).height.rounded(.up)
        let layout = ShareComposeLayout(width: width, visible: view.bounds.height - view.safeAreaInsets.top - bottom,
                                        tiles: tiles.map { ShareAttachmentTile.kind($0.attachment) }, notes: notes.map(height), sending: sending != nil,
                                        failure: failed == nil ? nil : height(failure), retry: failed == nil ? nil : retry.sizeThatFits(.zero), field: words)
        strip.isHidden = layout.strip == nil
        if let frame = layout.strip { strip.frame = frame }
        strip.contentSize = CGSize(width: layout.stripWidth, height: layout.strip?.height ?? 0)
        for (tile, frame) in zip(tiles, layout.tiles) { tile.frame = frame }
        for (note, frame) in zip(notes, layout.notes) { note.frame = frame }
        if let frame = layout.bar { bar.frame = frame }
        if let frame = layout.failure { failure.frame = frame }
        if let frame = layout.retry { retry.frame = frame }
        card.frame = layout.card
        field.frame = layout.field
        placeholder.frame = CGRect(origin: layout.field.origin, size: CGSize(width: layout.field.width, height: placeholder.font.lineHeight.rounded(.up)))
        spinner.center = CGPoint(x: layout.card.midX, y: layout.card.midY)
        scroll.contentSize = CGSize(width: width, height: layout.height)
    }
}
#endif
