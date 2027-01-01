#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import SafariServices
import UIKit

/// Happy Cloud's onboarding chat, full screen on the gradient: the agent's
/// bubbles (a Markdown subset: paragraphs, bold, italic, links, lists) and
/// the person's, the typing indicator while the agent works, and under the
/// transcript exactly what the agent waits for: nothing at all, a text bar,
/// or options to tap. Once it is done, Complete under its last words gives
/// the server's real name to the connect flow (`chatCompleted`), which
/// connects to it as to any server; the button spins until the flow's next
/// screen takes this one's place.
///
/// An answer goes out at once and shows as sending, the input hidden, until
/// the server takes it; it is sent again on its own for as long as it takes
/// (`OnboardingChat`), with a quiet Reconnecting… after a few tries. A
/// refusal for good is said inline and gives the input back.
///
/// No title and no ⋯ (Steve, 2026-12-17): the bar holds Back only where
/// the account has servers besides the chat's, the edge swipe off with it.
/// The transcript grows from the bottom.
///
/// Motion (`OnboardingChatLayout.Motion`; Steve, 2026-12-30): one curve and
/// no overshoot. The agent's message grows out of the typing bubble in
/// place, its words fading in; any other bubble or card comes in out of its
/// sender's bottom corner; options, the text bar, Complete and the face fade
/// in once the words have settled; what leaves fades where it is. The text bar keeps its room whether it shows or not, so it
/// comes and goes without moving the transcript, and it rides the keyboard,
/// on the keyboard's own curve, and under a finger dragging the transcript
/// down (`CloudStageKeyboard`); a tap on the transcript puts it away too.
/// Reduce Motion: fades only, and the dots pulse instead of hopping.
///
/// Setup steps (happy-cluster docs/onboarding-chat.md, "Setup steps"): an
/// agent's message may offer one step's card (`SetupStepCardView`), a
/// bigger bubble of its own under its words. The card stays with that
/// message and turns into its finished state where it is; the chat's own
/// item saying what the step came to is never a bubble. With open text
/// (`text_open`) the text bar is always there, whatever the agent offers
/// beside it, and options sit over it. An answer never moves what is above
/// it: the transcript keeps reaching as far down as it did until what
/// comes after fills that room (`held`).
///
/// Where the chat says whose face the agent has (`avatar`), it shows beside
/// the first bubble of each of the agent's turns.
///
/// v2 (onboarding-chat-v2-spec.md): an agent's message shows what it
/// attaches under its words (`OnboardingChatAttachmentsView`), with the
/// app's own media pieces: pictures and recordings in the tiles a channel's
/// message has, a picture opening in the viewer that swipes between the
/// chat's pictures, a recording in the system's player; a link or file is a
/// row that opens in a sheet inside the app (Safari's, or Quick Look for a
/// file), never outside it. A YouTube video plays only in YouTube's own
/// player, inline (`OnboardingYouTubeView`). The Complete message's (the
/// terms of use) sit over Complete. Options may be ticked several at a time, then sent with
/// Continue, and options with a picture are tiles (`OnboardingChoicesView`),
/// as the Chief of Staff's face is picked. One picture type for all of it
/// (`OnboardingChatImage`, `OnboardingChatMedia`).
///
/// While the flow makes the temporary server (`creatingChat`) it shows the
/// typing indicator alone. The chat is read while this screen is on screen
/// and in front, and never otherwise. Laid out by `OnboardingChatLayout`.
final class CloudOnboardingChatViewController: CloudFullscreenViewController, CloudFlowScreen, ChatMediaProviding {
    let context: AppContext
    private let api: any OnboardingChatAPI
    private let store: OnboardingChatPendingStore
    /// The chat's server; nil while it is being made.
    private(set) var server: CloudServer?
    private var chat: OnboardingChat?
    private(set) var state = OnboardingChatState()
    /// What analytics says of this opening of the chat (docs/product-analytics.md).
    private let report = OnboardingChatReport()
    /// The chat's first page came: it is the step `interview`, until the person leaves it.
    private var met = false
    override var onboardingStep: AnalyticsEvent.OnboardingStep? { met ? .interview : nil }
    /// Said as its first page comes (`changed`), with whose face the agent has.
    override var saysOwnStep: Bool { true }
    /// Complete went through and the flow connects: the button spins.
    private var handedOff = false
    private var companion: OnboardingNoticeViewController?
    /// Back shows: the account has other servers to go back to.
    private(set) var offersBack = false
    /// Back, where it shows: with other servers, or once Complete failed, so
    /// the person is never held here. Without other servers it leaves the
    /// flow signed in (`CloudFlowDriver.left`).
    private var showsBack: Bool {
        if case .complete? = state.problem { true } else { offersBack }
    }

    private let scroll = UIScrollView()
    /// Holds the transcript, which runs to the screen's foot under the
    /// text bar's room and fades there (`CloudStageLayout.footFade`), as
    /// every whole-scrolling step does: nothing is cut off.
    private let transcript = UIView()
    private let fade = CAGradientLayer()
    /// Where the fade was last drawn from, and at what height.
    private var fadeDrawn: (from: CGFloat, height: CGFloat)?
    private var bubbles: [String: ChatBubble] = [:]
    /// The answer on its way.
    private var pending: ChatBubble?
    private let typing = TypingBubble()
    private let problem = ProblemView()
    /// The sign-in a step needs failed, or the chat hasn't moved for too long: said, with Try again.
    private let notice = ProblemView()
    private let hint = StyledLabel(style: TextStyles.startSeparator, color: Palette.startTextSecondary, alignment: .right)
    private let complete = RoundButton(title: Strings.CloudOnboardingChat.complete, size: .normal)
    private let footer = UIView()
    private let bar = UIView()
    private let field = OnboardingChatSurface(radius: OnboardingChatLayout.Metrics.field / 2)
    let text = OnboardingChatField()
    private let send = SendButton(type: .system)
    /// Setup steps' cards, by the agent item that offered each.
    private var cards: [String: SetupStepCardView] = [:]
    /// What each agent item attaches, under its words, by the item.
    private var attached: [String: OnboardingChatAttachmentsView] = [:]
    /// The chat's pictures and recordings, read with its sign-in; nil until its server is known.
    private var media: OnboardingChatMedia?
    var chatMedia: ChatMediaSource? { media }
    /// A file open in Quick Look.
    private var preview: FilePreview?
    /// The agent's face, one for each of its turns in sight.
    private var faces: [UIImageView] = []
    /// Does the setup steps the cards offer, and says where each stands
    /// between the chat's reads. Nil: the cards show what the transcript says.
    var stepHost: (any SetupStepHost)? {
        didSet {
            stepHost?.changed = { [weak self] in
                self?.redraw()
                self?.gatesSaid()
            }
            stepHost?.onNotificationsAnswered { [weak self] answer, at in self?.report.notificationsAnswered(answer, at: at) }
            joinProblem = nil
            // A look picked before the phone had signed in to the server.
            if let look = pickedLook { stepHost?.keep(look) }
            // Where its watch of the gates starts.
            settled = SettledGates()
            gatesSaid()
            oldValue?.setWatching(false)
            watchSteps()
            redraw()
        }
    }
    /// The gates the server had settled when the host last said (`gatesSaid`).
    private var settled = SettledGates()

    /// The host says where the steps stand. A gate the server settled since
    /// it last said (here or on another device) has the chat read again at
    /// once: its server works the steps out when a read starts, not while
    /// one waits.
    private func gatesSaid() {
        answerAwaited()
        // Nothing heard of the server yet: the watch starts with what it first says.
        guard stepHost?.live.isEmpty == false else { return }
        let awaited = state.awaitedStep.map { step in [step.id] + (step.focus.map { [step.id + ":" + $0] } ?? []) } ?? []
        guard let stepHost, settled.take(stepHost.live, awaited: awaited), let chat else { return }
        Task { await chat.readAgain() }
    }
    /// A gate may settle here or on another device. Send its hidden answer
    /// through the same persistent, retrying queue as a typed reply. The
    /// chat rechecks the item when this task runs, including after a race
    /// with Skip or a newer read.
    private func answerAwaited() {
        guard let chat, let stepHost, let card = state.installedCard(live: stepHost.live) else { return }
        report.finished(card.item)
        Task { await chat.send(.installed(card.step), replyingTo: card.item) }
    }

    /// The chat is on screen and in front, as its reads are (`resume`, `pause`).
    private var inFront = false
    /// The host hears of the server's gates while the chat is in front and
    /// still the person's: not under another screen or behind another app,
    /// and not once Complete handed the server over to be opened.
    private func watchSteps() { stepHost?.setWatching(inFront && !handedOff) }
    /// Makes the host for the chat's server, once the phone has signed in to it there.
    var hosts: (@MainActor (CloudServer) async throws -> (any SetupStepHost)?)?
    private var pickedLook: OnboardingChatInput.Look?
    /// How far down the transcript reaches: room once added is never taken
    /// away, so nothing moves up because something went (`OnboardingChatLayout.follow`).
    private(set) var kept: CGFloat = 0
    /// The room over the first row, measured once for a width.
    private var lead: CGFloat?
    /// The width `kept` and `lead` were measured at.
    private var laidWidth: CGFloat = 0
    /// The row that starts the agent's latest batch, as last laid out.
    private weak var batchRow: UIView?
    /// The foot of what is in sight, and of the last row, as last laid out.
    private var laidFrame: CGFloat = 0
    private var laidFoot: CGFloat = 0
    /// Faces put in place in this layout pass and not shown yet (`show`).
    private var fresh: [UIView] = []
    /// How long the update under way takes to move what it moves, and until when the transcript is on its way.
    private var moving: TimeInterval = 0
    /// Where the update under way takes the transcript, on the scroll's own time.
    private var travel: CGFloat?
    private var movingUntil: CFTimeInterval = 0
    /// The options as one block in the transcript, under the agent's words.
    private var choices: OnboardingChoicesView?
    /// The theme picker, in the options' place, and the looks it shows.
    private var themes: OnboardingThemePicker?
    private var shownLooks: [OnboardingChatInput.Look]?
    private var shownOptions: [OnboardingChatInput.Option] = []
    private var shownMultiple = false
    /// What shows, as last drawn: the layout reads these, never `isHidden`,
    /// so a view fading out keeps its place until it has gone.
    private var shows = Shown()
    /// The keyboard's top in the view as its notification said; nil while down.
    private var keyboardTop: CGFloat?
    /// Where a finger has the keyboard while it drags it; nil otherwise.
    private var draggedTop: CGFloat?
    private lazy var keyboard = CloudStageKeyboard(view: view, scroll: scroll, accessoryHeight: { [weak self] in
        self.map { $0.shows.bar ? $0.footer.bounds.height : 0 } ?? 0
    }) { [weak self] change in self?.keyboardDriven(change) }
    private var rowCount = 0
    /// Views put in place this layout without moving there.
    private var snapping: [UIView] = []
    /// Bubbles and cards coming in, from a little smaller: the person's, or the agent's.
    private var arriving: [(view: UIView, mine: Bool)] = []
    /// How wide a bubble's words may be, as last laid out.
    private var textWidth: CGFloat = 280

    private struct Shown: Equatable {
        var typing = false
        var problem = false
        var hint = false
        var complete = false
        var bar = false
        var notice = false
    }

    init(context: AppContext, api: any OnboardingChatAPI, store: OnboardingChatPendingStore = .standard) {
        self.context = context
        self.api = api
        self.store = store
        super.init(nibName: nil, bundle: nil)
        OnboardingContext.prepare()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "cloud-onboarding-chat"
        navigationItem.hidesBackButton = !showsBack
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.alwaysBounceVertical = true
        scroll.keyboardDismissMode = .interactive
        scroll.topEdgeEffect.style = .soft
        scroll.accessibilityIdentifier = "cloud-chat-transcript"
        transcript.addSubview(scroll)
        transcript.layer.mask = fade
        view.insertSubview(transcript, aboveSubview: gradient)
        let tap = UITapGestureRecognizer(target: self, action: #selector(transcriptTapped))
        tap.cancelsTouchesInView = false
        scroll.addGestureRecognizer(tap)
        typing.accessibilityIdentifier = "cloud-chat-typing"
        problem.accessibilityIdentifier = "cloud-chat-problem"
        problem.retry.onTap = { [weak self] in self?.retry() }
        notice.accessibilityIdentifier = "cloud-chat-notice"
        notice.retry.accessibilityIdentifier = "cloud-chat-notice-retry"
        notice.retry.onTap = { [weak self] in self?.noticeRetry() }
        hint.string = Strings.CloudOnboardingChat.reconnecting
        hint.accessibilityIdentifier = "cloud-chat-reconnecting"
        complete.accessibilityIdentifier = "cloud-chat-complete"
        complete.onTap = { [weak self] in self?.completeTapped() }
        for subview in [typing, problem, notice, hint, complete] as [UIView] {
            subview.alpha = 0
            scroll.addSubview(subview)
        }
        text.returnKeyType = .send
        text.enablesReturnKeyAutomatically = true
        text.accessibilityIdentifier = "cloud-chat-text"
        text.delegate = self
        send.setImage(UIImage(systemName: "arrow.up", withConfiguration: UIImage.SymbolConfiguration(pointSize: 16, weight: .semibold)), for: .normal)
        send.tintColor = UIColor(Palette.roundButtonText)
        send.backgroundColor = UIColor(Palette.roundButtonFill)
        send.layer.cornerRadius = OnboardingChatLayout.Metrics.send / 2
        send.accessibilityLabel = Strings.CloudOnboardingChat.send
        send.accessibilityIdentifier = "cloud-chat-send"
        send.addAction(UIAction { [weak self] _ in self?.sendTyped() }, for: .touchUpInside)
        for subview in [field, text, send] as [UIView] { bar.addSubview(subview) }
        // Hidden by its alpha only: the field keeps the keyboard while an
        // answer is on its way, and `shows.bar` keeps it from taking anything.
        bar.alpha = 0
        footer.addSubview(bar)
        view.addSubview(footer)
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardWillChange(_:)), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(foregrounded), name: UIApplication.willEnterForegroundNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(backgrounded), name: UIApplication.didEnterBackgroundNotification, object: nil)
        update(from: state, animated: false)
        registerForTraitChanges([UITraitUserInterfaceStyle.self, UITraitPreferredContentSizeCategory.self]) { (self: Self, _) in
            self.describeDisplay()
        }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        placeBack()
        keyboard.activate()
        describeDisplay()
        resume()
    }

    /// The screen, appearance and text size, for the agent's next read
    /// (`OnboardingContext`).
    private func describeDisplay() {
        guard let screen = view.window?.windowScene?.screen else { return }
        let body = UIFont.preferredFont(forTextStyle: .body, compatibleWith: UITraitCollection(preferredContentSizeCategory: traitCollection.preferredContentSizeCategory))
        let defaultBody = UIFont.preferredFont(forTextStyle: .body, compatibleWith: UITraitCollection(preferredContentSizeCategory: .large))
        OnboardingContext.display = .init(width: screen.bounds.width, height: screen.bounds.height, scale: screen.scale,
                                          dark: traitCollection.userInterfaceStyle == .dark, textScale: body.pointSize / defaultBody.pointSize)
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        if keyboard.isDriving { keyboard.dismissImmediately() }
        navigationController?.interactivePopGestureRecognizer?.isEnabled = true
        pause()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        keyboard.deactivate()
    }

    @objc private func foregrounded() { resume() }
    @objc private func backgrounded() { pause() }

    /// Back, and the edge swipe with it, only where it may be used (`showsBack`).
    private func placeBack() {
        navigationItem.setHidesBackButton(!showsBack, animated: false)
        guard navigationController?.topViewController === self else { return }
        navigationController?.interactivePopGestureRecognizer?.isEnabled = showsBack
    }

    /// Read while on screen and in front: never under another screen.
    private func resume() {
        guard let chat, !handedOff, navigationController?.topViewController === self,
              viewIfLoaded?.window != nil else { return }
        inFront = true
        watchSteps()
        if joining == .failed { join() }
        report.opened()
        followReport()
        Task { await chat.resume() }
    }

    private func pause() {
        inFront = false
        watchSteps()
        guard let chat else { return }
        Task { await chat.pause() }
    }

    // MARK: What the flow says

    /// The chat of `server`, or nil while the flow makes it. A screen's
    /// chat is one server's for its life. `offersBack`: the account has
    /// other servers.
    func show(server: CloudServer?, offersBack: Bool) {
        handedOff = false
        watchSteps()
        self.offersBack = offersBack
        if isViewLoaded { placeBack() }
        guard let server, chat == nil else { return redraw() }
        self.server = server
        let chatServer = server.id
        media = OnboardingChatMedia { [api] digest in try await api.onboardingChatMedia(chatServer, digest: digest) }
        let chat = OnboardingChat(server: server.id, api: api, store: store) { [weak self] state in
            Task { @MainActor in self?.changed(state) }
        }
        self.chat = chat
        Task { [weak self] in
            await chat.onCompleted { named in
                Task { @MainActor in self?.completed(named) }
            }
        }
        resume()
        redraw()
    }

    /// The flow connects to the named server: the button spins until its next screen.
    func connecting() {
        handedOff = true
        watchSteps()
        offersBack = false
        if isViewLoaded { placeBack() }
        redraw()
    }

    private func changed(_ state: OnboardingChatState) {
        dispatchPrecondition(condition: .onQueue(.main))
        let old = self.state
        self.state = state
        if isViewLoaded, state.problem != old.problem { placeBack() }
        if state.status == .completed, old.status != .completed, let named = state.server {
            completed(named)
            return
        }
        // Leave the chat in front for presence and long polls, with no step host or actions.
        if state.continueOnDesktop, state.problem == nil, !state.signedOut {
            if companion == nil {
                view.endEditing(true)
                let wait = OnboardingNoticeViewController.setupHeld(context: context)
                addChild(wait)
                wait.view.frame = view.bounds
                wait.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
                view.addSubview(wait.view)
                wait.didMove(toParent: self)
                companion = wait
            }
            return
        }
        if let companion {
            companion.willMove(toParent: nil)
            companion.view.removeFromSuperview()
            companion.removeFromParent()
            self.companion = nil
        }
        // The chat's first page: who the person meets, once per arrival.
        if old.status == nil, state.status != nil {
            met = true
            report.arrived(on: self, avatar: state.avatar)
        }
        wantHost(for: state)
        watchStall(state)
        update(from: old, animated: viewIfLoaded?.window != nil)
        if state.signedOut, !old.signedOut { driver?.send(.sessionEnded) }
    }

    /// The steps' host is asked for only once the chat has something for
    /// it, a step's card or the theme input: a server before the steps
    /// never has, so nothing of its chat changes (the host signs the phone
    /// in to the chat's server while it chats).
    private func wantHost(for state: OnboardingChatState) {
        guard joining == .idle, stepHost == nil else { return }
        var needs = state.items.contains { $0.role == .agent && $0.offersStep != nil }
        if case .theme = state.input { needs = true }
        guard needs else { return }
        join()
    }

    /// The phone's sign-in to the chat's server, which the steps' host needs.
    /// A sign-in that fails is never left at that (Kirill, 2026-12-19: the
    /// cards stayed dead for the rest of the chat): it is tried again on its
    /// own while the chat is in front, sooner at first, at once when a card
    /// is pressed or Try again is, and a card pressed meanwhile is done as
    /// soon as it goes through.
    private enum Joining: Equatable { case idle, joining, failed }
    private var joining = Joining.idle
    private var joinFailures = 0
    /// Why the sign-in failed last, and the same once the notice said so: it
    /// stands until the sign-in goes through, however often it is tried.
    private var joinWhy = AnalyticsEvent.ErrorCode.unknown
    private var joinProblem: AnalyticsEvent.ErrorCode?
    /// A card's control pressed before the host was there: done once it is.
    private var queued: (action: SetupStepAction, card: SetupStepCard)?
    /// The cards' actions do something here: the host is there, or can be had.
    private var stepsAct: Bool { stepHost != nil || hosts != nil }

    private func join() {
        guard joining != .joining, stepHost == nil, let hosts, let server else { return }
        joining = .joining
        redraw()
        Task { [weak self] in
            let host: (any SetupStepHost)?, why: AnalyticsEvent.ErrorCode
            do { (host, why) = (try await hosts(server), .unknown) }
            catch { (host, why) = (nil, error is CloudScreens.TimedOut ? .timeout : .init(chat: error)) }
            guard let self, stepHost == nil else { return }
            guard let host else {
                joining = .failed
                joinWhy = why
                joinFailures += 1
                // What was pressed meanwhile is the person's again; the notice says why.
                queued = nil
                redraw()
                let wait = min(30, pow(2, Double(min(joinFailures, 5))))
                try? await Task.sleep(for: .seconds(wait))
                if joining == .failed, inFront { join() }
                return
            }
            joining = .idle
            joinFailures = 0
            stepHost = host
            if let (action, card) = queued {
                queued = nil
                host.perform(action, on: card, from: self)
            }
        }
    }

    /// What the agent waits on hasn't moved for a while: the chat is read
    /// again (the chat's server works its turn out when a read starts), and
    /// later the person is told, with Try again, never left on the dots.
    private var stall: Task<Void, Never>?
    private var stalled = false
    private struct Moment: Equatable {
        var items: Int
        var status: OnboardingChatStatus?
        var input: OnboardingChatInput
        var sending: Bool
        var awaiting: String?
        var blocked: Bool
    }
    private var moment: Moment?
    static var stallRead: Duration = .seconds(40)
    static var stallSay: Duration = .seconds(50)

    private func watchStall(_ state: OnboardingChatState) {
        let now = Moment(items: state.items.count, status: state.status, input: state.input, sending: state.sending != nil,
                         awaiting: state.awaiting, blocked: state.waitingWithoutAction)
        guard now != moment else { return }
        moment = now
        stall?.cancel()
        if stalled { stalled = false }
        // Only where nothing here can move the chat on: the agent writing, or
        // waiting with nothing to give it (no input, or a step this app can't do).
        guard now.blocked else { return }
        stall = Task { [weak self] in
            try? await Task.sleep(for: Self.stallRead)
            guard !Task.isCancelled, let chat = self?.chat else { return }
            await chat.readAgain()
            try? await Task.sleep(for: Self.stallSay)
            guard !Task.isCancelled, let self else { return }
            stalled = true
            redraw()
        }
    }

    /// Try again under the notice: the sign-in, or the chat read again.
    private func noticeRetry() {
        Analytics.shared.chatControlUsed(.retry)
        if joining == .failed { join() }
        if stalled, let chat {
            stalled = false
            moment = nil
            watchStall(state)
            Task { await chat.readAgain() }
        }
        redraw()
    }

    /// The notice under the transcript, if any: the sign-in that a step
    /// needs failed, or the chat hasn't moved for too long.
    private var noticeText: String? {
        if joining == .failed, state.awaitedStep != nil || state.items.contains(where: { $0.role == .agent && $0.offersStep != nil }) {
            return Strings.CloudOnboardingChat.notJoined
        }
        return stalled ? Strings.CloudOnboardingChat.stalled : nil
    }

    private func completed(_ named: CloudServer) {
        report.completed(here: finishesHere)
        // The chat was this server's walk: it opens on its Chief of Staff (`OnboardingPresenter.chatted`).
        if let key = CloudScreens.cacheKey(for: named, context: context) { OnboardingPresenter.chatted.insert(key) }
        handedOff = true
        watchSteps()
        redraw()
        driver?.send(.chatCompleted(CloudFlowServer(named)))
    }

    private func redraw() { update(from: state, animated: viewIfLoaded?.window != nil) }

    // MARK: Taps

    private func sendTyped() {
        let words = (text.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty, shows.bar, let item = state.textReplyTo, let chat else { return }
        answers(item)
        text.text = ""
        edited()
        // Gone at once, not a beat later when the chat says it is sending.
        OnboardingChatMotion.fade(OnboardingChatLayout.Motion.leave) { self.bar.alpha = 0 }
        // The box is gone until the agent offers it again, and the keyboard with it: now, with the send, so
        // nothing that comes after (the agent's dots, its face) is carried down by it.
        if state.steady { text.resignFirstResponder() }
        Task { await chat.send(.text(words)) }
    }

    private func picked(_ option: OnboardingChatInput.Option) {
        guard let chat, state.sending == nil else { return }
        answers(state.awaiting)
        Task { await chat.send(.option(option)) }
    }

    /// Continue under the options ticked: they go as one answer, in the options' order.
    private func ticked(_ chosen: [OnboardingChatInput.Option]) {
        guard let chat, state.sending == nil, !chosen.isEmpty else { return }
        answers(state.awaiting)
        Task { await chat.send(.options(chosen)) }
    }

    /// What an agent's message attaches, tapped: a picture in the viewer,
    /// with every picture of the chat to swipe through; a recording in the
    /// system's player; a link in Safari's sheet over the app; a file in
    /// Quick Look, else Safari's sheet too. Nothing leaves the app.
    private func open(_ attachment: OnboardingChatAttachment, key: String?) {
        guard presentedViewController == nil else { return }
        view.endEditing(true)
        switch attachment {
        case .image:
            guard let media, let key else { return }
            let pictures = state.items.flatMap(\.attachments).compactMap { attachment -> Picture? in
                guard case .image(let image) = attachment else { return nil }
                let size = image.width.flatMap { width in image.height.map { CGSize(width: width, height: $0) } }
                return Picture(key: OnboardingChatMedia.key(image), thumbhash: nil, label: Strings.picture, size: size)
            }
            // The viewer is no place the catalog names.
            Analytics.shared.chatControlUsed(.open, target: .other)
            present(PictureViewController(source: media, pictures: pictures, index: pictures.firstIndex { $0.key == key } ?? 0), animated: true)
        case .video(let url, _):
            guard let media, let key else { return }
            Analytics.shared.chatControlUsed(.chatPlayVideo)
            VideoOpening.shared.open(boardKey: nil, from: self, failed: { [weak self] in self?.browse(url) }) { media.player(key) }
        case .link(let url, _), .youtube(_, let url, _):
            // A YouTube video plays only in its own player: here, fallen back to a link, its page.
            Analytics.shared.chatControlUsed(.chatOpenLink)
            browse(url)
        case .file(let url, let title):
            Analytics.shared.chatControlUsed(.chatOpenLink)
            guard let media else { return browse(url) }
            let preview = FilePreview(loader: media, media: media.file(url, title: title))
            self.preview = preview
            Task { [weak self] in
                let controller = await preview.controller()
                guard let self, self.preview === preview, presentedViewController == nil else { return }
                if let controller { present(controller, animated: true) } else { browse(url) }
            }
        }
    }

    /// A page in Safari's sheet over the app, never the system's browser.
    private func browse(_ url: URL) {
        guard presentedViewController == nil else { return }
        present(SFSafariViewController(url: url), animated: true)
    }

    private func retry() {
        guard let chat else { return }
        Analytics.shared.chatControlUsed(.retry)
        Task { await chat.retry() }
    }

    private func completeTapped() {
        guard let chat, !complete.isLoading else { return }
        Analytics.shared.chatControlUsed(.chatComplete)
        if state.status == .completable { finishesHere = true }
        complete.isLoading = true
        Task { await chat.complete() }
    }

    private var finishesHere = false

    // MARK: Analytics

    /// The person answers `item`, with a tap, now.
    private func answers(_ item: String?) {
        followReport()
        report.tapped(item)
    }

    /// Tells analytics how the chat stands. With something over the chat
    /// (a sheet, a prompt) nothing new under it was
    /// seen: it is asked again until that has gone.
    private func followReport() {
        let covered = presentedViewController != nil || navigationController?.presentedViewController != nil
        report.follow(state, inFront: inFront && !covered, asksComplete: !state.completing && !handedOff,
                      finishedHere: { [weak self] item in self?.cards[item]?.card.map { self?.stepHost?.finishedHere($0) ?? false } ?? false },
                      connecting: joinProblem, stalled: stalled && joinProblem == nil)
        guard inFront, covered, uncovering == nil else { return }
        uncovering = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(300))
            guard let self else { return }
            uncovering = nil
            followReport()
        }
    }
    private var uncovering: Task<Void, Never>?

    /// The vendor of an AI sign-in found on a computer.
    private static func vendor(_ found: FoundSignIn?) -> AnalyticsEvent.ProviderKind? { found.map { .init(vendor: $0.found.provider) } }

    @objc private func transcriptTapped() { view.endEditing(true) }

    /// The words in the field changed: Send with them, and the field as tall as they are.
    private func edited() {
        // Words go out once the one before them has landed.
        let empty = (text.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || state.textReplyTo == nil
        send.isEnabled = !empty
        send.alpha = empty ? 0.4 : 1
        guard fieldHeight != laidField, laidField > 0, view.window != nil else { return }
        let grow = {
            self.view.setNeedsLayout()
            self.view.layoutIfNeeded()
        }
        guard !UIAccessibility.isReduceMotionEnabled else { return UIView.performWithoutAnimation(grow) }
        let motion = OnboardingChatMotion.mover()
        motion.addAnimations(grow)
        motion.startAnimation()
    }

    /// The field's height for the words in it, and as last laid out.
    private var fieldHeight: CGFloat { OnboardingChatLayout.field(text: text.words) }
    private var laidField: CGFloat = 0

    // MARK: Drawing

    /// The chat's first page has been drawn.
    private var opened = false

    /// From `old` to `state`: views made and dropped, then one motion for
    /// all of it.
    private func update(from old: OnboardingChatState, animated: Bool) {
        guard isViewLoaded else { return }
        view.layoutIfNeeded()
        let reduce = UIAccessibility.isReduceMotionEnabled
        // A chat gone back to opens where it rests, all of it there: nothing of it arrives.
        let returning = !opened && state.items.contains { $0.role == .user }
        if state.status != nil { opened = true }
        let animated = animated && !returning
        let typingFrame: CGRect? = shows.typing && typing.alpha > 0 ? typing.frame : nil
        // The agent's words that came, first to last, and every bubble and card that did.
        var grown: [ChatBubble] = []
        var arrivals: [(view: UIView, mine: Bool)] = []
        var gone: [UIView] = []
        var revealed: [UIView] = []
        var hidden: [UIView] = []
        var taken: ChatBubble?

        // A step's card follows its step, wherever in the transcript it is; one
        // pressed before the phone was signed in to the server works until it is.
        var live = stepHost?.live ?? [:]
        if let (_, card) = queued { live[card.step == "plugins" ? card.focus.map { card.step + ":" + $0 } ?? card.step : card.step, default: SetupStepLive()].phase = .working }
        let steps = state.setupCards(live: live, acts: stepsAct)
        let active = state.awaiting.flatMap { steps[$0] }
        let searches = state.awaitedStep?.id == "inference" && active?.kind == .inference && active?.phase == .pending
            && state.sending == nil && state.problem == nil && !state.signedOut
        stepHost?.setInferenceCard(searches ? active?.item : nil)
        // What the transcript alone says of each: a card the server finished
        // elsewhere before it was ever shown is no card at all.
        let said = state.setupCards()
        defer {
            answerAwaited()
            followReport()
        }
        for (id, card) in cards {
            guard let step = steps[id] else { continue }
            card.apply(step, animated: animated)
            // Instructions written in the message dim with their step once it is offered again below, as a card's words do.
            guard step.instructsInMessage, let words = bubbles[id]?.words else { continue }
            let alpha: CGFloat = step.phase == .continued ? SetupStepCardView.dimmed : 1
            guard words.alpha != alpha else { continue }
            if animated { OnboardingChatMotion.change { words.alpha = alpha } } else { words.alpha = alpha }
        }
        let known = Set(old.items.map(\.id))
        for item in state.items where bubbles[item.id] == nil {
            // What a step came to is said by its card, where the card is.
            if item.role == .user, item.step != nil || item.hidden { continue }
            // Taken: the bubble sent becomes the transcript's own.
            if item.role == .user, let sent = pending, state.sending == nil, !known.contains(item.id),
               item.replyTo.map({ $0 == old.sending?.replyTo }) ?? (sent.words.attributedText.string == item.text) {
                bubbles[item.id] = sent
                pending = nil
                // The transcript's own words for it (a look picked reads as the chat wrote it).
                if sent.words.attributedText.string != item.text { sent.set(item.text) }
                sent.accessibilityIdentifier = "cloud-chat-user-\(item.id)"
                taken = sent
                continue
            }
            // A step the server had finished before its card was ever shown (on
            // another device, or never the person's on a phone) has no card. The
            // app's own step is the exception: on the phone it is done, and says so in a line.
            let offered = steps[item.id].flatMap { step in step.open || said[item.id]?.open == false || step.kind == .mobileApp ? step : nil }
            let bubble = ChatBubble(role: item.role)
            if item.role == .agent { bubble.words.onLink = { Analytics.shared.chatControlUsed(.chatOpenLink) } }
            // The computer's step is written out in the message that offers it, numbered.
            bubble.set(item.text, steps: offered?.instructsInMessage == true ? Strings.ComputerSignIn.steps : [])
            bubble.accessibilityIdentifier = "cloud-chat-\(item.role.rawValue)-\(item.id)"
            scroll.addSubview(bubble)
            bubbles[item.id] = bubble
            if item.role == .agent, !item.attachments.isEmpty {
                let attachments = OnboardingChatAttachmentsView(item.attachments, media: media)
                attachments.onOpen = { [weak self, weak attachments] index, _ in
                    guard let self, let attachments else { return }
                    open(attachments.attachments[index], key: attachments.keys[index])
                }
                attachments.onBrowse = { [weak self] url in
                    guard let self, presentedViewController == nil else { return }
                    Analytics.shared.chatControlUsed(.chatOpenLink)
                    browse(url)
                }
                attachments.onPlay = { Analytics.shared.chatControlUsed(.chatPlayVideo) }
                attachments.onResize = { [weak self] in self?.view.setNeedsLayout() }
                scroll.addSubview(attachments)
                attached[item.id] = attachments
                if animated { arrivals.append((attachments, false)) }
            }
            if let step = offered {
                let card = SetupStepCardView()
                card.apply(step)
                card.onLink = { Analytics.shared.chatControlUsed(.chatOpenLink, card: .init(id: step.step)) }
                card.onAction = { [weak self] card, action in self?.act(action, on: card) }
                scroll.addSubview(card)
                cards[item.id] = card
                if animated { arrivals.append((card, false)) }
            }
            guard animated else { continue }
            if item.role == .agent { grown.append(bubble) } else { arrivals.append((bubble, true)) }
        }
        // Superseded, or refused for good: the answer sent goes.
        if state.sending == nil, let sent = pending {
            pending = nil
            gone.append(sent)
        }
        // A card's Skip is said by its card, never a bubble.
        if let sending = state.sending, pending == nil, !sending.reply.hidden {
            let bubble = ChatBubble(role: .user)
            bubble.set(sending.reply.text)
            bubble.accessibilityIdentifier = "cloud-chat-pending"
            scroll.addSubview(bubble)
            pending = bubble
            if animated { arrivals.append((bubble, true)) }
        }

        let was = shows
        var now = Shown()
        now.typing = state.typing
        now.problem = state.problem != nil
        let noticed = noticeText
        now.notice = noticed != nil
        if let noticed { notice.label.string = noticed }
        if noticed == Strings.CloudOnboardingChat.notJoined { joinProblem = joinWhy }
        now.hint = state.hint
        now.complete = state.completable
        let input = state.shownInput
        now.bar = state.textShown
        shows = now

        if let shown = state.problem {
            problem.label.string = Strings.CloudOnboardingChat.problem(shown)
            problem.offersRetry = switch shown {
            case .read: true
            case .complete: state.completable
            case .send: false
            }
        }
        complete.isLoading = state.completing || handedOff
        if now.bar {
            text.placeholder = state.textPlaceholder ?? Strings.CloudOnboardingChat.placeholder
            if let returned = state.returned, (text.text ?? "").isEmpty { text.text = returned }
        }
        let offered: (list: [OnboardingChatInput.Option], multiple: Bool) = if case .options(let list, _, let multiple) = input { (list, multiple) } else { ([], false) }
        if offered.list != shownOptions || offered.multiple != shownMultiple {
            if let choices { gone.append(choices) }
            // In the transcript, under the agent's words, as part of the chat.
            choices = offered.list.isEmpty ? nil : OnboardingChoicesView(options: offered.list, multiple: offered.multiple, media: media)
            if let choices {
                choices.onPick = { [weak self] option in self?.picked(option) }
                choices.onConfirm = { [weak self] chosen in self?.ticked(chosen) }
                scroll.addSubview(choices)
                revealed.append(choices)
            }
            shownOptions = offered.list
            shownMultiple = offered.multiple
        }
        var looks: [OnboardingChatInput.Look]?
        if case .theme(let listed) = input { looks = listed }
        if looks != shownLooks {
            if let themes { gone.append(themes) }
            themes = looks.map { looks in
                let picker = OnboardingThemePicker(looks: looks, current: ThemeController.current(in: context))
                // Trying one takes the whole app there, at once.
                picker.onTry = { [weak self] look in
                    guard let self, let preference = look.choice.preference else { return }
                    ThemeController.show(preference, in: context, animated: true)
                }
                picker.onPick = { [weak self] look in
                    guard let self, state.sending == nil else { return }
                    if let preference = look.choice.preference { ThemeController.show(preference, in: context, animated: true) }
                    pickedLook = look
                    stepHost?.keep(look)
                    picked(look.option)
                }
                scroll.addSubview(picker)
                return picker
            }
            shownLooks = looks
            if let themes { revealed.append(themes) }
        }
        // Options, nothing to give, or Complete: the keyboard has nothing
        // to type into. An answer on its way, and the agent writing after
        // it, keep it, for the next question.
        if !now.bar, state.sending == nil, state.status != .working, text.isFirstResponder { text.resignFirstResponder() }
        // What the agent offers, and what is said of a failure, comes in with a fade, and goes with one.
        for (view, shown, before) in [(bar, now.bar, was.bar), (complete, now.complete, was.complete), (problem, now.problem, was.problem),
                                      (notice, now.notice, was.notice), (hint, now.hint, was.hint)] as [(UIView, Bool, Bool)] {
            if shown, !before { revealed.append(view) }
            if !shown, before { hidden.append(view) }
        }
        edited()

        // The message grows out of the dots, in their place; every other comes in as its own.
        let morph = typingFrame != nil && !grown.isEmpty && !reduce && animated
        arrivals += grown.dropFirst(morph ? 1 : 0).map { ($0, false) }
        if now.typing, !was.typing || morph { arrivals.append((typing, false)) } else if !now.typing, was.typing, !morph { hidden.append(typing) }
        // Where the new ones start, before anything moves.
        UIView.performWithoutAnimation {
            for leaving in gone { leaving.isUserInteractionEnabled = false }
            if morph, let typingFrame, let bubble = grown.first {
                bubble.prepare(textWidth: textWidth)
                bubble.frame = typingFrame
                bubble.place(text: bubble.words.frame)
                bubble.words.alpha = 0
                bubble.take(dots: typing.shownDots())
                typing.alpha = 0
            }
            for view in arrivals.map(\.view) + revealed { view.alpha = 0 }
        }
        if now.typing { typing.animate(reduce: reduce) } else { typing.stop() }
        // What comes into sight is put where it goes, not moved there.
        snapping = revealed
        arriving = arrivals
        defer { snapping = []; arriving = [] }

        let place = {
            self.view.setNeedsLayout()
            self.view.layoutIfNeeded()
        }
        let arrive = {
            for (view, _) in arrivals {
                view.transform = .identity
                // On its way: dimmed, until taken.
                view.alpha = view === self.pending ? 0.6 : 1
            }
        }
        let cleanup = { for view in gone { view.removeFromSuperview() } }
        guard animated else {
            return UIView.performWithoutAnimation {
                place()
                arrive()
                for view in revealed { view.alpha = 1 }
                for view in hidden { view.alpha = 0 }
                taken?.alpha = 1
                cleanup()
            }
        }
        typealias Motion = OnboardingChatLayout.Motion
        // When the words are where they stay: at once where nothing came.
        var settled: TimeInterval = 0
        if reduce {
            UIView.performWithoutAnimation(place)
            OnboardingChatMotion.fade(Motion.reveal, arrive)
            settled = arrivals.isEmpty ? 0 : Motion.reveal
        } else {
            let motion = OnboardingChatMotion.mover()
            motion.addAnimations {
                place()
                arrive()
            }
            moving = motion.duration
            motion.startAnimation()
            moving = 0
            settled = arrivals.isEmpty && !morph ? 0 : Motion.move
            if let travel {
                let scrolling = OnboardingChatMotion.mover(Motion.scroll)
                scrolling.addAnimations { self.scroll.contentOffset.y = travel }
                scrolling.startAnimation()
                settled = Motion.scroll
            }
        }
        travel = nil
        if morph, let bubble = grown.first {
            OnboardingChatMotion.fade(Motion.reveal, delay: Motion.move - Motion.reveal) { bubble.words.alpha = 1 }
        }
        if let taken { OnboardingChatMotion.change { taken.alpha = 1 } }
        OnboardingChatMotion.fade(Motion.leave) {
            for view in gone + hidden { view.alpha = 0 }
        } then: { cleanup() }
        if !revealed.isEmpty {
            OnboardingChatMotion.fade(Motion.reveal, delay: settled) { for view in revealed { view.alpha = 1 } }
        }
    }

    /// A card's control was pressed: its step is the host's to do or skip.
    private func act(_ action: SetupStepAction, on card: SetupStepCard) {
        guard !handedOff, !state.completing else { return }
        view.endEditing(true)
        let action: SetupStepAction = card.kind == .computer && action == .primary ? .skip : action
        used(action, on: card)
        // Skip answers the card the agent waits on, as Desktop's does: the chat records the gate's skip where the
        // step may be skipped, and the agent goes on either way (`option_id: "skip"`).
        if action == .skip, card.item == state.awaiting, state.status == .waiting, state.sending == nil, let chat {
            queued = nil
            answers(card.item)
            Task { await chat.send(.skipStep, replyingTo: card.item) }
            return
        }
        if let stepHost { return stepHost.perform(action, on: card, from: self) }
        // Not signed in to the server yet: the card works until it is, then does it.
        queued = action == .cancel ? nil : (action, card)
        if action != .cancel { join() }
        redraw()
    }

    /// A card's control, as it is pressed: done now, or once the phone is
    /// signed in to the server. Skip is an answer, never a control.
    private func used(_ action: SetupStepAction, on card: SetupStepCard) {
        let step = AnalyticsEvent.ChatStep(id: card.step)
        func say(_ control: AnalyticsEvent.Control, _ provider: AnalyticsEvent.ProviderKind? = nil) {
            Analytics.shared.chatControlUsed(control, card: step, provider: provider)
        }
        switch action {
        case .primary: say(.chatStepStart, Self.vendor(card.lead))
        case .more: say(.more)
        case .cancel: say(.chatStepCancel)
        case .use(let id):
            guard let row = card.found.first(where: { $0.id == id }), row.state == .available || row.state == .failed else { return }
            // A row that failed says Retry.
            say(row.state == .failed ? .retry : .chatImportFound, Self.vendor(row))
        case .skip: break
        }
    }

    /// The transcript's rows, top to bottom, with their views.
    /// `turns`: the rows that begin a turn though the agent spoke last: its
    /// words after a step's result, which the step's card says.
    /// `side`: the agent's side of the column, from its bubbles' edge to the
    /// person's, where the options and the looks lie.
    private func rows(textWidth: CGFloat, column: CGFloat, card: CGFloat, side: CGFloat) -> (rows: [(OnboardingChatLayout.Row, UIView)], turns: Set<Int>) {
        var rows: [(OnboardingChatLayout.Row, UIView)] = []
        var turns: Set<Int> = []
        var resulted = false
        for item in state.items {
            if item.role == .user, item.step != nil { resulted = true }
            guard let bubble = bubbles[item.id] else { continue }
            if resulted { turns.insert(rows.count) }
            resulted = false
            let size = bubble.textSize(width: textWidth)
            rows.append((item.role == .agent ? .agent(size) : .user(size), bubble))
            // What it attaches, under its words, across the agent's side as a card is.
            if let attachments = attached[item.id] { rows.append((.card(attachments.size(width: card)), attachments)) }
            // A step written out in its message has only its actions, offered under it, as wide as the message.
            if let step = cards[item.id] {
                if step.card?.instructsInMessage == true {
                    rows.append((.offer(step.size(width: ceil(size.width) + OnboardingChatLayout.Metrics.padding.horizontal)), step))
                } else {
                    rows.append((.card(step.size(width: card)), step))
                }
            }
        }
        // What the agent waits for, under its words, in the chat: the options, or the looks.
        if let choices {
            rows.append((.offer(choices.size(width: side)), choices))
        } else if let themes {
            rows.append((.offer(themes.size(width: side)), themes))
        }
        if let pending { rows.append((.user(pending.textSize(width: textWidth)), pending)) }
        if shows.hint, !shows.complete { rows.append((.note(hint.sizeThatFits(CGSize(width: column, height: 40))), hint)) }
        // The dots after a step's result are a turn's too, as the words they turn into.
        if shows.typing {
            if resulted { turns.insert(rows.count) }
            rows.append((.typing, typing))
        }
        if shows.problem { rows.append((.problem(problem.size(width: side)), problem)) }
        if shows.notice { rows.append((.problem(notice.size(width: side)), notice)) }
        if shows.complete { rows.append((.complete(OnboardingChatLayout.action(label: complete.label.intrinsicContentSize.width, width: side)), complete)) }
        if shows.hint, shows.complete { rows.append((.problem(CGSize(width: side, height: hint.lineHeight)), hint)) }
        return (rows, turns)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let size = view.bounds.size
        let safe = LayoutInsets(view.safeAreaInsets)
        let column = OnboardingChatLayout.column(width: size.width, safeArea: safe)
        // Before the first page the dots stand where the first words will: beside a face.
        let gutter = OnboardingChatLayout.gutter(face: state.avatar != nil || state.status == nil)
        textWidth = OnboardingChatLayout.textWidth(column: column.width)
        let side = max(0, column.width - gutter)
        let (rows, turns) = rows(textWidth: textWidth, column: column.width, card: OnboardingChatLayout.cardWidth(column: column.width, gutter: gutter), side: side)

        // The footer holds the text bar alone, and keeps its room whether it shows or not.
        let barLayout = OnboardingChatLayout.textBar(column: column, field: fieldHeight)
        laidField = fieldHeight
        let keyboardAt = draggedTop ?? keyboardTop
        let screen = OnboardingChatLayout.screen(size: size, safeArea: safe, keyboardTop: keyboardAt, footer: barLayout.height)
        footer.setLayoutFrame(screen.footer)
        // By its centre: it slides in, and a frame set under that slide would land it off its place.
        put(bar, CGRect(x: 0, y: 0, width: size.width, height: barLayout.height))
        field.setLayoutFrame(barLayout.field)
        send.setLayoutFrame(barLayout.send)
        text.setLayoutFrame(OnboardingChatLayout.typed(in: barLayout.field, send: barLayout.send))

        // The transcript runs down to the keyboard or the screen's foot, under the bar's room, and fades there.
        let floor = min(size.height, keyboardAt ?? size.height)
        let barBottom = navigationController.map { $0.navigationBar.frame.maxY } ?? safe.top
        let bottom = max(0, floor - screen.footer.minY)
        let visible = max(0, floor - barBottom - bottom)
        if laidWidth != size.width { kept = 0; lead = nil; batchRow = nil; laidFoot = 0 }
        laidWidth = size.width
        let lead = self.lead ?? OnboardingChatLayout.lead(visible: visible)
        if visible > 0 { self.lead = lead }

        // Where a row that is there already stands on the screen, before and after: whether this pass moves the transcript.
        let anchor = rows.first { !$0.1.bounds.isEmpty && $0.1.alpha > 0 }?.1
        let onScreen = { [scroll] in anchor.map { $0.center.y - $0.bounds.height / 2 - scroll.contentOffset.y + scroll.frame.minY } }
        let stood = onScreen()
        // Where it is scrolled to, never past its end (a finger's pull), and that place kept while its frame and insets change under it.
        let end = scroll.contentSize.height + scroll.contentInset.bottom - scroll.bounds.height
        let atTop = scroll.contentOffset.y <= -scroll.contentInset.top
        let offset = atTop ? -barBottom : min(scroll.contentOffset.y, max(-scroll.contentInset.top, end))
        if scroll.contentSize.height < offset + floor - bottom { scroll.contentSize.height = offset + floor - bottom }
        transcript.setLayoutFrame(CGRect(x: 0, y: 0, width: size.width, height: floor))
        scroll.setLayoutFrame(transcript.bounds)
        placeFade(height: floor, from: screen.footer.minY + barLayout.field.midY)
        let placed = OnboardingChatLayout.transcript(rows.map(\.0), column: column, gutter: gutter, turns: turns, lead: lead)
        for ((_, view), place) in zip(rows, placed.rows) {
            put(view, place.frame) {
                (view as? ChatBubble)?.place(text: place.text.offsetBy(dx: -place.frame.minX, dy: -place.frame.minY))
                (view as? ChatBubble)?.join(above: place.joinsAbove, below: place.joinsBelow)
                (view as? TypingBubble)?.joinCorners(above: place.joinsAbove, below: place.joinsBelow)
                (view as? SetupStepCardView)?.join(above: place.joinsAbove, below: place.joinsBelow)
                (view as? OnboardingChatAttachmentsView)?.joinsBelow = place.joinsBelow
                (view as? OnboardingThemePicker)?.layout(width: place.frame.width)
            }
        }
        place(faces: state.avatar != nil ? OnboardingChatLayout.faces(rows.map(\.0), placed: placed.rows, column: column, turns: turns) : [])
        scroll.contentInset = UIEdgeInsets(top: barBottom, left: 0, bottom: bottom, right: 0)
        scroll.verticalScrollIndicatorInsets = scroll.contentInset

        // The agent's latest batch comes to near the middle of what's in sight, and the last row stays in sight.
        let batch = OnboardingChatLayout.batch(rows.map(\.0), turns: turns)
        let batchTop = batch.map { placed.rows[$0].frame.minY }
        let newBatch = batch.map { rows[$0].1 !== batchRow } ?? false
        batchRow = batch.map { rows[$0].1 }
        // Answered: the person's words, or the dots, come after it.
        let answered = batch.map { batch in
            rows.dropFirst(batch + 1).contains { if case .user = $0.0 { true } else { $0.1 === typing } }
        } ?? false
        let foot = OnboardingChatLayout.foot(rows.map(\.0), placed: placed.rows)
        let moved = rows.count != rowCount || abs(floor - bottom - laidFrame) > 0.5 || foot > laidFoot + 0.5
        laidFrame = floor - bottom
        laidFoot = foot
        let followed = OnboardingChatLayout.follow(content: placed.height, kept: kept, batch: batchTop, arrives: newBatch,
                                                   last: moved && !scroll.isTracking && !rows.isEmpty ? foot : nil, answered: answered,
                                                   offset: offset, frame: floor, top: barBottom, bottom: bottom)
        kept = followed.height
        scroll.contentSize = CGSize(width: size.width, height: followed.height)
        if abs(scroll.contentOffset.y - followed.offset) > 0.5 {
            // An update takes it there on the scroll's own time; anything else (the keyboard) in its own.
            if moving > 0 {
                travel = followed.offset
                movingUntil = max(movingUntil, CACurrentMediaTime() + OnboardingChatLayout.Motion.scroll)
            } else {
                scroll.contentOffset.y = followed.offset
            }
        }
        // Dots or words coming in with a face: it follows them.
        if moving > 0 { movingUntil = max(movingUntil, CACurrentMediaTime() + moving) }
        // In motion, and until when: a face that comes meanwhile fades in once the transcript is where it stays.
        let duration = max(moving, UIView.inheritedAnimationDuration)
        if duration > 0, let stood, let stands = onScreen(), abs(stands - stood) > 0.5 {
            movingUntil = max(movingUntil, CACurrentMediaTime() + duration)
        }
        show(self.fresh, animated: view.window != nil && rowCount > 0)
        self.fresh = []
        rowCount = rows.count
        keyboard.refresh()
    }

    /// The transcript fades at its foot, from a little over the text bar's
    /// middle down (`CloudStageLayout.footFade`), as every whole-scrolling
    /// step does; drawn again only when that changes.
    private func placeFade(height: CGFloat, from: CGFloat) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        fade.frame = CGRect(x: 0, y: 0, width: transcript.bounds.width, height: height)
        guard fadeDrawn.map({ abs($0.from - from) > 0.5 || abs($0.height - height) > 0.5 }) ?? true else { return }
        let stops = CloudStageLayout.footFade(height: height, from: from)
        fade.colors = stops.map { UIColor.black.withAlphaComponent($0.alpha).cgColor }
        fade.locations = stops.map { NSNumber(value: $0.location) }
        fadeDrawn = (from, height)
    }

    /// The agent's face beside each of its turns. One more is put where it
    /// goes, unseen (`fresh`), and shown once the pass knows whether the
    /// transcript moves; the others move with their rows.
    private func place(faces frames: [CGRect]) {
        while faces.count > frames.count { faces.removeLast().removeFromSuperview() }
        while faces.count < frames.count {
            let face = UIImageView(image: state.avatar == .happy ? ClayIconImages.chiefOfStaff : UIImage.happy("happy-team.jpg"))
            face.contentMode = .scaleAspectFill
            face.clipsToBounds = true
            face.layer.cornerRadius = OnboardingChatLayout.Metrics.face / 2
            face.isAccessibilityElement = false
            face.accessibilityIdentifier = "cloud-chat-face"
            let frame = frames[faces.count]
            UIView.performWithoutAnimation {
                face.frame = frame
                face.alpha = 0
            }
            scroll.insertSubview(face, at: 0)
            faces.append(face)
            fresh.append(face)
        }
        for (face, frame) in zip(faces, frames) { put(face, frame) }
    }

    /// A face comes in where it stays, with a fade and nothing else: while
    /// the transcript is on its way somewhere (a long answer raising it,
    /// the keyboard), the fade waits until it is there.
    private func show(_ faces: [UIView], animated: Bool) {
        guard !faces.isEmpty else { return }
        guard animated else { return UIView.performWithoutAnimation { faces.forEach { $0.alpha = 1 } } }
        // Out of the motion this pass is part of, which would end the fade with itself.
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            let wait = max(0, movingUntil - CACurrentMediaTime())
            OnboardingChatMotion.fade(OnboardingChatLayout.Motion.reveal, delay: wait) { faces.forEach { $0.alpha = 1 } }
        }
    }

    /// Moves `view` to `frame` by its centre and size, so a transform
    /// (coming in) stays its own; one coming into sight, or never placed,
    /// goes there at once.
    private func put(_ view: UIView, _ frame: CGRect, also: @escaping () -> Void = {}) {
        let apply = {
            view.bounds.size = frame.size
            view.center = CGPoint(x: frame.midX, y: frame.midY)
            also()
        }
        if let mine = arriving.first(where: { $0.view === view })?.mine {
            return UIView.performWithoutAnimation {
                apply()
                if !UIAccessibility.isReduceMotionEnabled { view.shrinkToArrive(mine: mine) }
            }
        }
        if view.bounds.isEmpty || snapping.contains(where: { $0 === view }) { UIView.performWithoutAnimation(apply) } else { apply() }
    }

    // MARK: The keyboard

    /// The footer goes with the keyboard: to where it ends, in its time, on
    /// its curve, the transcript with it.
    @objc private func keyboardWillChange(_ note: Notification) {
        // A finger's release or return already carries the screen.
        if isViewLoaded, keyboard.handle(note) { return }
        guard isViewLoaded, let window = view.window,
              let end = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue else { return }
        let local = view.convert(end, from: window.screen.coordinateSpace)
        let docked = local.maxY >= view.bounds.maxY - 1
        let top: CGFloat? = !docked || local.isEmpty || local.minY >= view.bounds.maxY - view.safeAreaInsets.bottom - 0.5 ? nil : local.minY
        draggedTop = nil
        guard top != keyboardTop else { return }
        keyboardTop = top
        let duration = (note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? NSNumber)?.doubleValue ?? 0
        let curve = (note.userInfo?[UIResponder.keyboardAnimationCurveUserInfoKey] as? NSNumber)?.uintValue ?? 7
        guard duration > 0 else { return view.setNeedsLayout() }
        UIView.animate(withDuration: duration, delay: 0, options: [UIView.AnimationOptions(rawValue: curve << 16), .beginFromCurrentState, .allowUserInteraction]) {
            self.view.setNeedsLayout()
            self.view.layoutIfNeeded()
        }
    }

    /// A finger has the keyboard: the footer follows it at once. Let go
    /// of, it goes down or back up, the footer with it on its motion.
    private func keyboardDriven(_ change: CloudStageKeyboard.Change) {
        guard isViewLoaded, view.window != nil else { return }
        if change.dragging {
            draggedTop = change.top
            UIView.performWithoutAnimation {
                view.setNeedsLayout()
                view.layoutIfNeeded()
            }
            return
        }
        draggedTop = nil
        keyboardTop = change.top >= view.bounds.maxY - view.safeAreaInsets.bottom - 0.5 ? nil : change.top
        guard let motion = change.motion else { return view.setNeedsLayout() }
        motion.addAnimations {
            self.view.setNeedsLayout()
            self.view.layoutIfNeeded()
        }
        motion.startAnimation()
    }
}

extension CloudOnboardingChatViewController: UITextViewDelegate {
    /// Return sends, as Send does. While an answer is on its way the bar is
    /// hidden but keeps the keyboard, so the next question can be typed into
    /// at once: nothing typed meanwhile goes anywhere.
    func textView(_ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
        if text == "\n" {
            sendTyped()
            return false
        }
        return shows.bar
    }

    func textViewDidChange(_ textView: UITextView) { edited() }
}

/// What the person types, in the bubbles' own words: one line in the
/// field's height, then a line at a time as it grows
/// (`OnboardingChatLayout.field`), scrolling past the last.
final class OnboardingChatField: UITextView {
    private static let style = TextStyles.onboardingChat
    private let hint = StyledLabel(style: OnboardingChatField.style, color: Palette.startTextSecondary, lines: 1)
    private var type: [NSAttributedString.Key: Any] { Self.style.attributes(color: UIColor(Palette.startText)) }

    var placeholder: String {
        get { hint.string }
        set { hint.string = newValue; accessibilityHint = newValue }
    }

    init() {
        super.init(frame: .zero, textContainer: nil)
        backgroundColor = .clear
        textContainer.lineFragmentPadding = 0
        let over = (OnboardingChatLayout.Metrics.field - OnboardingChatLayout.Metrics.line) / 2
        textContainerInset = UIEdgeInsets(top: over, left: 0, bottom: over, right: 0)
        showsVerticalScrollIndicator = false
        isScrollEnabled = false
        typingAttributes = type
        hint.lineBreakMode = .byTruncatingTail
        hint.alpha = 0.5
        hint.isUserInteractionEnabled = false
        hint.isAccessibilityElement = false
        addSubview(hint)
        NotificationCenter.default.addObserver(self, selector: #selector(changed), name: UITextView.textDidChangeNotification, object: self)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override var text: String! {
        get { super.text }
        set {
            super.attributedText = NSAttributedString(string: newValue ?? "", attributes: type)
            changed()
        }
    }

    private var laid = CGSize.zero

    @objc private func changed() {
        typingAttributes = type
        hint.isHidden = !text.isEmpty
        setNeedsLayout()
    }

    /// How tall its words are at its width.
    var words: CGFloat {
        guard !text.isEmpty, bounds.width > 0 else { return OnboardingChatLayout.Metrics.line }
        return sizeThatFits(CGSize(width: bounds.width, height: .greatestFiniteMagnitude)).height - textContainerInset.top - textContainerInset.bottom
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let line = OnboardingChatLayout.Metrics.line
        let scrolls = words > line * CGFloat(OnboardingChatLayout.Metrics.fieldLines) + 0.5
        if isScrollEnabled != scrolls { isScrollEnabled = scrolls }
        // Past its last line the cursor stays in sight as the field stops growing.
        if scrolls, bounds.size != laid { scrollRangeToVisible(selectedRange) }
        laid = bounds.size
        hint.frame = CGRect(x: 0, y: textContainerInset.top, width: bounds.width, height: line)
    }
}

/// Send: a circle in the field's end, with room for a finger around it.
private final class SendButton: UIButton {
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        let room = (OnboardingChatLayout.Metrics.sendTouch - OnboardingChatLayout.Metrics.send) / 2
        return bounds.insetBy(dx: -room, dy: -room).contains(point)
    }
}

/// One message: the agent's on glass, the person's filled, its words
/// selectable and its links tappable.
private final class ChatBubble: UIView {
    private let role: OnboardingChatItem.Role
    private let glass = OnboardingChatSurface()
    let words: OnboardingChatWords
    private var attributed = NSAttributedString()

    init(role: OnboardingChatItem.Role) {
        self.role = role
        words = OnboardingChatWords(link: role == .agent ? Palette.startText : Palette.roundButtonText)
        super.init(frame: .zero)
        join(above: false, below: false)
        clipsToBounds = true
        if role == .agent {
            addSubview(glass)
        } else {
            backgroundColor = UIColor(Palette.roundButtonFill)
        }
        addSubview(words)
        isAccessibilityElement = true
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// `steps`: numbered instructions under the agent's words, in the same bubble.
    func set(_ text: String, steps: [String] = []) {
        let color = UIColor(role == .agent ? Palette.startText : Palette.roundButtonText)
        attributed = role == .agent ? OnboardingChatMarkdown.render(text, steps: steps, controls: Strings.ComputerSignIn.stepControls, color: color)
            : TextStyles.onboardingChat.attributedString(text, color: color)
        words.attributedText = attributed
        accessibilityLabel = attributed.string.replacingOccurrences(of: "\t", with: " ")
        setNeedsLayout()
    }

    /// The words' own size, no wider than `width`.
    func textSize(width: CGFloat) -> CGSize { words.textSize(width: width) }

    /// Its corners, where it meets the rest of its run on its sender's side.
    func join(above: Bool, below: Bool) { joinCorners(above: above, below: below, mine: role == .user) }

    /// The typing bubble's dots, over the words that take their place, going as the bubble grows.
    func take(dots: [UIView]) {
        for dot in dots { addSubview(dot) }
        OnboardingChatMotion.fade(OnboardingChatLayout.Motion.leave) { dots.forEach { $0.alpha = 0 } } then: { dots.forEach { $0.removeFromSuperview() } }
    }

    /// Before it grows in: its words where they will rest, so the bubble
    /// opens over them and they never move.
    func prepare(textWidth: CGFloat) {
        let p = OnboardingChatLayout.Metrics.padding
        let size = textSize(width: textWidth)
        words.frame = CGRect(x: p.left, y: p.top, width: size.width, height: size.height)
    }

    func place(text: CGRect) {
        glass.frame = bounds
        words.bounds.size = text.size
        words.center = CGPoint(x: text.midX, y: text.midY)
    }
}

/// The agent writing: three dots that hop in turn, on its glass; with
/// Reduce Motion they pulse.
private final class TypingBubble: UIView {
    private let glass = OnboardingChatSurface()
    private let dots = (0..<3).map { _ in UIView() }

    init() {
        super.init(frame: .zero)
        joinCorners(above: false, below: false)
        clipsToBounds = true
        addSubview(glass)
        for dot in dots {
            Self.ink(dot)
            addSubview(dot)
        }
        isAccessibilityElement = true
        accessibilityLabel = Strings.CloudOnboardingChat.typing
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func layoutSubviews() {
        super.layoutSubviews()
        glass.frame = bounds
        for (dot, frame) in zip(dots, OnboardingChatLayout.dots(in: bounds.size)) {
            dot.bounds.size = frame.size
            dot.center = CGPoint(x: frame.midX, y: frame.midY)
        }
    }

    func animate(reduce: Bool) {
        guard dots[0].layer.animation(forKey: "typing") == nil else { return }
        let start = CACurrentMediaTime()
        for (index, dot) in dots.enumerated() {
            let animation: CAAnimation
            if reduce {
                let pulse = CABasicAnimation(keyPath: "opacity")
                pulse.fromValue = 1
                pulse.toValue = 0.35
                pulse.duration = 0.6
                pulse.autoreverses = true
                animation = pulse
            } else {
                let hop = CAKeyframeAnimation(keyPath: "transform.translation.y")
                hop.values = OnboardingChatLayout.hop
                hop.keyTimes = OnboardingChatLayout.hopTimes.map { NSNumber(value: $0) }
                hop.timingFunctions = [CAMediaTimingFunction(name: .easeOut), CAMediaTimingFunction(name: .easeIn), CAMediaTimingFunction(name: .linear)]
                hop.duration = OnboardingChatLayout.hopCycle
                animation = hop
            }
            animation.repeatCount = .infinity
            animation.beginTime = start + Double(index) * OnboardingChatLayout.hopStagger
            animation.isRemovedOnCompletion = false
            dot.layer.add(animation, forKey: "typing")
        }
    }

    func stop() { dots.forEach { $0.layer.removeAnimation(forKey: "typing") } }

    private static func ink(_ dot: UIView) {
        dot.backgroundColor = UIColor(Palette.startTextSecondary)
        dot.layer.cornerRadius = OnboardingChatLayout.Metrics.dot / 2
    }

    /// The dots as they are on screen now, mid-hop: for the message that grows out of them.
    func shownDots() -> [UIView] {
        dots.map { dot in
            let copy = UIView(frame: dot.layer.presentation()?.frame ?? dot.frame)
            Self.ink(copy)
            return copy
        }
    }
}

/// Something that didn't go through: why, and, for a read, Try again.
private final class ProblemView: UIView {
    let label = StyledLabel(style: TextStyles.startSeparator, color: Palette.startTextSecondary)
    let retry = RoundButton(title: Strings.CloudOnboardingChat.tryAgain, size: .normal, display: .inverted)
    var offersRetry = true {
        didSet { retry.isHidden = !offersRetry; setNeedsLayout() }
    }

    init() {
        super.init(frame: .zero)
        retry.accessibilityIdentifier = "cloud-chat-retry"
        retry.label.color = Palette.startText
        addSubview(label)
        addSubview(retry)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// At the agent's edge, as all it offers: why, then Try again under it, its words level with them.
    private func frames(width: CGFloat) -> (label: CGRect, retry: CGRect, height: CGFloat) {
        let words = CGRect(x: 0, y: 0, width: width, height: label.measurable.height(fitting: width))
        guard offersRetry else { return (words, .zero, words.maxY) }
        let size = OnboardingChatLayout.action(label: retry.label.intrinsicContentSize.width, width: width)
        let button = CGRect(origin: CGPoint(x: -RoundButtonMetrics.of(.normal).paddingHorizontal, y: words.maxY), size: size)
        return (words, button, button.maxY)
    }

    func size(width: CGFloat) -> CGSize { CGSize(width: width, height: frames(width: width).height) }

    override func layoutSubviews() {
        super.layoutSubviews()
        let frames = frames(width: bounds.width)
        label.setLayoutFrame(frames.label)
        retry.setLayoutFrame(frames.retry)
    }
}

/// The agent's Markdown, the subset the chat speaks: paragraphs, bold,
/// italic, code, links and lists. Anything else reads as its plain text.
enum OnboardingChatMarkdown {
    /// `markdown` with numbered `steps` under it, as Continue on your
    /// computer draws them (`NumberedStepsLayout`): the numbers in a column
    /// of their own, each step's words after it, and each of `controls` in
    /// semibold where a step names it.
    static func render(_ markdown: String, steps: [String], controls: [String], color: UIColor) -> NSAttributedString {
        let words = render(markdown, color: color)
        guard !steps.isEmpty else { return words }
        let style = TextStyles.onboardingChat
        var attributes = style.attributes(color: color)
        let font = LegacyFonts.font(.regular, size: style.size)
        attributes[.font] = font
        let numbers = steps.indices.map { "\($0 + 1)." }
        let column = (numbers.map { ceil(($0 as NSString).size(withAttributes: [.font: font]).width) }.max() ?? 0) + NumberedStepsLayout.Metrics.numberGap
        let out = NSMutableAttributedString(attributedString: words)
        for (index, step) in steps.enumerated() {
            let line = NSMutableAttributedString(string: numbers[index] + "\t" + step, attributes: attributes)
            for control in controls {
                let range = (line.string as NSString).range(of: control)
                if range.location != NSNotFound { line.addAttribute(.font, value: LegacyFonts.font(.semiBold, size: style.size), range: range) }
            }
            if let paragraph = (attributes[.paragraphStyle] as? NSParagraphStyle)?.mutableCopy() as? NSMutableParagraphStyle {
                paragraph.firstLineHeadIndent = 0
                paragraph.headIndent = column
                paragraph.tabStops = [NSTextTab(textAlignment: .left, location: column)]
                paragraph.defaultTabInterval = column
                paragraph.paragraphSpacing = index == steps.count - 1 ? 0 : NumberedStepsLayout.Metrics.stepGap
                line.addAttribute(.paragraphStyle, value: paragraph, range: NSRange(location: 0, length: line.length))
            }
            if out.length > 0 { out.append(NSAttributedString(string: "\n", attributes: attributes)) }
            out.append(line)
        }
        return out
    }

    /// `style`: the bubbles' own words, or the text it stands in for (a card's body).
    /// `centred`: its paragraphs are, as that screen's line is; its lists never.
    static func render(_ markdown: String, color: UIColor, style: TextStyle = TextStyles.onboardingChat, centred: Bool = false) -> NSAttributedString {
        let out = NSMutableAttributedString()
        // What a list's words hang by, as the numbers and dots grow with the words.
        let hang = style.size / TextStyles.onboardingChat.size
        // A paragraph's room under it; a list item's less, so a list reads as one.
        func spans(_ spans: [MarkdownSpan], indent: CGFloat = 0, bold: Bool = false, spacing: CGFloat = OnboardingChatLayout.Metrics.paragraphGap) -> NSAttributedString {
            let alignment: NSTextAlignment = centred && indent == 0 ? .center : .natural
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
            if let paragraph = (style.attributes(color: color, alignment: alignment)[.paragraphStyle] as? NSParagraphStyle)?.mutableCopy() as? NSMutableParagraphStyle {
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
            paragraph.paragraphSpacing = OnboardingChatLayout.Metrics.paragraphGap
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
                for item in items { block(spans(plain(String(repeating: "   ", count: item.depth) + "•  ") + item.spans, indent: (18 + CGFloat(item.depth) * 14) * hang, spacing: 4)) }
            case .numberedList(let items):
                for item in items { block(spans(plain(String(repeating: "   ", count: item.depth) + "\(item.number).  ") + item.spans, indent: (22 + CGFloat(item.depth) * 14) * hang, spacing: 4)) }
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
