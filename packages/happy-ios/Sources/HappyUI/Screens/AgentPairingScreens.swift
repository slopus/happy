#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// Where a pairing is, as the screen shows it.
enum PairingStage: Equatable {
    case connecting
    /// The emoji are up and the person is asked.
    case asking(emoji: [String])
    /// Emoji match was tapped, the person's one answer: the pairing
    /// finishes (an older computer asks there too, and is waited for), the
    /// computer's account is added, and it opens. Nothing more is asked or
    /// said here: this stays until home takes its place.
    case pairing(emoji: [String])
    /// Failed, expired or cancelled from the computer: why.
    case ended(String)
}

/// The pairing screen's content (`AgentPairingLayout`) on the first
/// screen's Grain Gradient, read as the screen before it (Open Happy on
/// your computer): its still TV in the same square, Link your computer
/// where that one's title is and in its type, the computer's name right
/// under it, then the question over the emoji, one quiet status line, and the
/// two answers as equal pills on the bottom line.
final class AgentPairingView: UIView {
    static var title: String { L.native_pairing_title }
    static var question: String { L.native_pairing_question }
    /// After Emoji match, until the computer's home takes this screen's
    /// place: true of a computer that asks nothing more, and of an older
    /// one that is still to be answered on.
    static var waiting: String { L.native_pairing_waiting }

    private let gradient = GrainGradientView(palette: StartViewController.Colors.grain)
    let scrollView = UIScrollView()
    /// The screen before's TV, still; its title says what it stands for.
    let art: StateSceneView = {
        let art = StateSceneView(scene: .tv, size: StartLayout.Metrics.art, play: .still, replayLabel: "")
        art.isUserInteractionEnabled = false
        art.isAccessibilityElement = false
        art.accessibilityElementsHidden = true
        return art
    }()
    let titleLabel = StartGalleryView.titleLabel(AgentPairingView.title)
    /// Where Open Happy on your computer has its TV and title.
    private let anchor = StartViewController.Reference()
    /// The bar over this screen, as over that one.
    var bar: () -> UINavigationBar? = { nil }
    /// The computer's name.
    let heading = StyledLabel(style: TextStyles.restorePath, color: Palette.startTextSecondary, alignment: .center)
    let question = StyledLabel(style: TextStyles.startSlideBody, color: Palette.startText, alignment: .center)
    let emoji = PairingEmojiLabel()
    /// The answers look alike: neither is the filled primary.
    let decline = RoundButton(title: L.native_pairing_dontMatch)
    let accept = RoundButton(title: L.native_pairing_emojiMatch)
    private var statusLabels: [StyledLabel] = []
    private var checks: [IconView] = []
    private var spinners: [UIActivityIndicatorView] = []
    /// Measured for kept room; never shown.
    private let questionRoom = StyledLabel(style: TextStyles.startSlideBody, color: Palette.startText, alignment: .center)
    private let emojiRoom = PairingEmojiLabel()
    private let statusRoom = StyledLabel(style: TextStyles.restorePath, color: Palette.startTextSecondary)
    /// Each line's mark: nil none, true a checkmark, false a spinner.
    private var shownStatus: [(done: Bool?, text: String)] = []
    /// Back takes the answers' place once pairing has ended.
    private var ended = false

    override init(frame: CGRect) {
        super.init(frame: frame)
        addSubview(gradient)
        scrollView.contentInsetAdjustmentBehavior = .never
        scrollView.alwaysBounceVertical = false
        addSubview(scrollView)
        questionRoom.string = Self.question
        emojiRoom.string = "🙂"
        statusRoom.string = L.native_pairing_waitingShort
        for room in [questionRoom, emojiRoom, statusRoom] as [UIView] { room.isHidden = true; addSubview(room) }
        for button in [decline, accept] {
            button.glass = .regular
            // One width for Back too, which takes their place.
            button.titles = [L.native_pairing_dontMatch, L.native_agents_back]
        }
        anchor.install(in: self)
        titleLabel.decoration = StartGalleryView.noOrphan
        for child in [art, titleLabel, heading, question, emoji, decline, accept] as [UIView] { scrollView.addSubview(child) }
        for _ in 0..<2 {
            let label = StyledLabel(style: TextStyles.restorePath, color: Palette.startTextSecondary)
            let check = IconView(.ionicons("checkmark-circle"), size: AgentPairingLayout.Metrics.mark, tint: Palette.success)
            let spinner = UIActivityIndicatorView(style: .medium)
            spinner.color = UIColor(Palette.startTextSecondary)
            spinner.hidesWhenStopped = true
            for child in [label, check, spinner] as [UIView] { scrollView.addSubview(child) }
            statusLabels.append(label); checks.append(check); spinners.append(spinner)
        }
    }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func show(_ stage: PairingStage, name: String) {
        heading.string = name
        let faded: Bool
        switch stage {
        case .connecting:
            question.string = ""; emoji.string = ""; faded = false
            shownStatus = [(false, L.native_pairing_connecting)]
        case .asking(let words):
            question.string = Self.question; show(words); faded = false
            shownStatus = [(nil, L.native_pairing_onlyIfMatch)]
        case .pairing(let words):
            question.string = Self.question; show(words); faded = true
            shownStatus = [(false, Self.waiting)]
        case .ended(let reason):
            question.string = reason; emoji.string = ""; faded = false
            shownStatus = []
        }
        switch stage {
        case .connecting:
            ended = false
            accept.isHidden = true; decline.isHidden = true
        case .asking:
            ended = false
            accept.isHidden = false; decline.isHidden = false
            accept.isOutlined = false
            accept.isEnabled = true; decline.isEnabled = true
        case .pairing:
            ended = false
            accept.isHidden = false; decline.isHidden = false
            // The chosen answer keeps only its outline; both wait, faded.
            accept.isOutlined = true
            accept.isEnabled = false; decline.isEnabled = false
        case .ended:
            ended = true
            accept.isHidden = true; decline.isHidden = false
            decline.isEnabled = true
        }
        decline.title = ended ? L.native_agents_back : L.native_pairing_dontMatch
        // On the gradient in its ink; an outline change sets the theme's.
        for button in [decline, accept] { button.label.color = Palette.startText }
        if faded { accept.alpha = 0.55; decline.alpha = 0.55 }
        for (index, label) in statusLabels.enumerated() {
            let line = index < shownStatus.count ? shownStatus[index] : nil
            label.string = line?.text ?? ""
            label.isHidden = line == nil
            checks[index].isHidden = line?.done != true
            if line?.done == false { spinners[index].startAnimating() } else { spinners[index].stopAnimating() }
        }
        setNeedsLayout()
    }

    private func show(_ words: [String]) {
        emoji.string = words.joined(separator: " ")
        emoji.accessibilityLabel = L.native_pairing_emojiLabel(emoji: words.joined(separator: ", "))
    }

    func layout() -> AgentPairingLayout {
        AgentPairingLayout(.init(
            size: bounds.size, safeArea: LayoutInsets(safeAreaInsets),
            name: heading.measurable, question: question.measurable, questionRoom: questionRoom.measurable,
            emoji: emoji.measurable, emojiRoom: emojiRoom.measurable,
            decline: .fixed(CGSize(width: decline.wordsWidth, height: decline.label.lineHeight)), accept: .fixed(CGSize(width: accept.wordsWidth, height: accept.label.lineHeight)),
            status: statusLabels.prefix(shownStatus.count).map(\.measurable), statusRoom: statusRoom.measurable,
            statusMarked: shownStatus.contains { $0.done != nil }, asks: !accept.isHidden || ended,
            hero: { () -> AgentPairingLayout.Hero in
                let place = anchor.hero(in: self, bar: bar())
                return .init(art: place.art, titleTop: place.title, title: titleLabel.measurable)
            }()
        ))
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = layout()
        gradient.setLayoutFrame(bounds)
        scrollView.setLayoutFrame(bounds)
        if scrollView.contentSize != layout.contentSize { scrollView.contentSize = layout.contentSize }
        // The gradient runs clear under the bar, as on the first screen's
        // steps; only content that scrolls under it gets the bar's edge.
        if #available(iOS 26.0, *) { scrollView.topEdgeEffect.isHidden = layout.contentSize.height <= bounds.height }
        art.setLayoutFrame(layout.art); titleLabel.setLayoutFrame(layout.title)
        heading.setLayoutFrame(layout.name); question.setLayoutFrame(layout.question); emoji.setLayoutFrame(layout.emoji)
        accept.setLayoutFrame(layout.accept)
        decline.setLayoutFrame(ended ? layout.single : layout.decline)
        for (index, line) in layout.status.enumerated() {
            statusLabels[index].setLayoutFrame(line.label)
            checks[index].setLayoutFrame(line.mark)
            spinners[index].setLayoutFrame(line.mark)
        }
    }
}

/// Render the comparison with the platform color emoji face at a readable
/// size, independently of the app's bundled text styles.
final class PairingEmojiLabel: UILabel {
    var string: String = "" { didSet { text = string } }
    override init(frame: CGRect) {
        super.init(frame: frame)
        numberOfLines = 0; textAlignment = .center
        font = UIFont(name: "AppleColorEmoji", size: 36) ?? .systemFont(ofSize: 36)
        adjustsFontForContentSizeCategory = true
        textColor = UIColor(Palette.text)
    }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

@MainActor
enum PairingFlow {
    @discardableResult
    /// `start`: how the link came, for the pairing's events.
    static func openIfAgentPairing(_ text: String, context: AppContext, on controller: UIViewController, start: PairingStart = .openedLink) -> Bool {
        guard PairingLink.isAgentConnection(text) else { return false }
        do {
            let link = try PairingLink(text)
            let pairing = AgentPairingViewController(context: context, link: link, start: start)
            controller.navigationController?.pushViewController(pairing, animated: true)
        } catch {
            Analytics.shared.directPairingFailed(error, start: start)
            Alerts.show(L.native_pairing_couldNotPair, error.localizedDescription, on: controller)
        }
        return true
    }

}

/// An `AccountAddingFlow`: paired, it dissolves into the computer's home
/// (or its wait for the computer's setup, `SetupWait`) where it stands.
final class AgentPairingViewController: UIViewController, AccountAddingFlow, AnalyticsPlaced {
    var analyticsScreen: AnalyticsEvent.Screen? { .pairingConfirm }
    private let context: AppContext
    private let link: PairingLink
    private let service: PairingService
    private let screen = AgentPairingView()
    private var job: Task<Void, Never>?
    private var expiry: Task<Void, Never>?
    private var ready = false
    private var finished = false
    private var emoji: [String] = []
    private let start: PairingStart
    /// Its ending, once logged.
    private var reported = false
    #if DEBUG
    /// Shown as it is, with nothing started: the harness's screenshots.
    var previewStage: PairingStage?
    #endif

    /// `service`: the handshake, a test's own.
    init(context: AppContext, link: PairingLink, start: PairingStart = .openedLink, service: PairingService? = nil) {
        self.context = context; self.link = link; self.start = start; self.service = service ?? PairingService(link: link)
        super.init(nibName: nil, bundle: nil)
        followsTextSize()
    }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
    override func loadView() { view = screen }
    override func viewDidLoad() {
        super.viewDidLoad()
        // Link your computer is the screen's own title, where the screen before had its own.
        screen.bar = { [weak self] in self?.navigationController?.navigationBar }
        // The gradient shows through the bar, as on the first screen's steps.
        let bar = UINavigationBarAppearance()
        bar.configureWithTransparentBackground()
        navigationItem.standardAppearance = bar
        navigationItem.scrollEdgeAppearance = bar
        navigationItem.compactAppearance = bar
        #if DEBUG
        if let previewStage { screen.show(previewStage, name: link.name); return }
        #endif
        screen.show(.connecting, name: link.name)
        screen.accept.onTap = { [weak self] in
            guard let self else { return }
            Analytics.shared.controlUsed(.pairEmojiMatch, on: .pairingConfirm)
            job = Task { [weak self] in await self?.confirm() }
        }
        screen.decline.onTap = { [weak self] in
            guard let self else { return }
            // Don’t match while the emoji are up, Back once it has ended.
            Analytics.shared.controlUsed(finished ? .back : ready ? .pairEmojiMismatch : .cancel, on: .pairingConfirm)
            placeLeavesByOwnControl()
            cancel()
        }
        NotificationCenter.default.addObserver(self, selector: #selector(backgrounded), name: UIApplication.didEnterBackgroundNotification, object: nil)
        let service = service
        job = Task { [weak self] in
            do {
                let emoji = try await service.start(deviceName: UIDevice.current.name)
                guard let self, !Task.isCancelled else { return }
                self.emoji = emoji
                screen.show(.asking(emoji: emoji), name: link.name)
                ready = true
            } catch {
                guard !Task.isCancelled else { return }
                self?.fail(error)
            }
        }
        let delay = max(0, link.expiresAt.timeIntervalSinceNow)
        expiry = Task { [weak self] in
            try? await Task.sleep(for: .seconds(delay))
            guard !Task.isCancelled else { return }
            self?.fail(PairingError.expired)
        }
    }
    private func confirm() async {
        guard ready, !finished else { return }
        ready = false
        screen.show(.pairing(emoji: emoji), name: link.name)
        do {
            let credentials = try await service.confirm()
            try Task.checkCancellation()
            guard !finished else { return }
            // Proof is valid; account creation now loads authenticated node
            // identity immediately, and the home observes subsequent refreshes.
            expiry?.cancel()
            // Paired just now: the computer says whether its setup is over
            // before it opens (`SetupWait`), so it opens on home or on
            // Continue setup on your computer, with no step between.
            try await context.account.addAgentConnection(credentials, name: link.name, awaitsSetup: true)
            finished = true
            report { Analytics.shared.directPairingCompleted(start: $0) }
        } catch {
            finished = false
            fail(error)
        }
    }
    /// The pairing's one ending, told once.
    private func report(_ ending: (PairingStart) -> Void) {
        guard !reported else { return }
        reported = true
        ending(start)
    }
    private func fail(_ error: Error) {
        guard !finished else { return }
        report { Analytics.shared.directPairingFailed(error, start: $0) }
        finished = true; job?.cancel(); expiry?.cancel()
        let service = service; Task { await service.cancel() }
        screen.show(.ended(error is PairingError ? error.localizedDescription : PairingError.unavailable.localizedDescription), name: link.name)
    }
    private func cancel() {
        // "They don't match" once the emoji are up.
        if !finished {
            report { Analytics.shared.directPairingCancelled(start: $0, emojiMismatch: ready) }
        }
        job?.cancel(); expiry?.cancel(); finished = true
        let service = service; Task { await service.cancel() }
        navigationController?.popViewController(animated: true)
    }
    @objc private func backgrounded() { fail(PairingError.expired) }
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        placeAppeared(analyticsScreen)
    }
    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        placeWillDisappear()
    }
    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        placeDisappeared(analyticsScreen)
        if isMovingFromParent || navigationController == nil || navigationController?.isBeingDismissed == true {
            // Left before it ended: back, or the sheet swiped away.
            if !finished { report { Analytics.shared.directPairingCancelled(start: $0) } }
            job?.cancel(); expiry?.cancel()
            let service = service; Task { await service.cancel() }
        }
    }
}

#endif
#if canImport(UIKit) && DEBUG
/// The pairing screen in each of its states, with nothing started, for the
/// harness's screenshots (`-screen pairing -pairingStage …`): `connecting`,
/// `asking`, `pairing`, and its endings `failed`, `expired`, `rejected`
/// and `used`.
public enum AgentPairingPreview {
    @MainActor
    public static func make(context: AppContext, stage: String, name: String = "Kirill’s MacBook Pro") -> UINavigationController {
        let bundle: [String: Any] = [
            "v": 1, "a": "127.0.0.1", "p": 1, "n": name,
            "t": CanonicalBase64URL.encode(Data(repeating: 7, count: 32)),
            "e": (Date().timeIntervalSince1970 + 86_400) * 1000,
        ]
        let json = (try? JSONSerialization.data(withJSONObject: bundle)) ?? Data()
        // swiftlint:disable:next force_try
        let link = try! PairingLink(PairingLink.prefix + CanonicalBase64URL.encode(json))
        let emoji = ["🦊", "🌵", "🚲", "🍋"]
        let pairing = AgentPairingViewController(context: context, link: link)
        pairing.previewStage = switch stage {
        case "asking": .asking(emoji: emoji)
        case "pairing": .pairing(emoji: emoji)
        case "failed": .ended(PairingError.unavailable.localizedDescription)
        case "expired": .ended(PairingError.expired.localizedDescription)
        case "rejected": .ended(PairingError.rejected.localizedDescription)
        case "used": .ended(PairingError.used.localizedDescription)
        default: .connecting
        }
        let root = UIViewController()
        root.view.backgroundColor = UIColor(Palette.groupedBackground)
        root.title = "Home"  // localization: ignore (preview harness)
        let navigation = UINavigationController(rootViewController: root)
        navigation.pushViewController(pairing, animated: false)
        return navigation
    }
}
#endif
