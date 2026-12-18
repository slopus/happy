#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// One transcript for the live account chat and the creator’s read-only workspace copy.
/// Messages use the agent chat’s list, planner and people bubbles. Only the typed
/// responses below the newest row can cause actions. The composer only sends text.
final class CloudOnboardingChatViewController: CloudFullscreenViewController, CloudFlowScreen, AgentInputCardDelegate {
    private typealias Words = Strings.CloudOnboardingChat
    private var sender: ChatPersonFace? {
        state.avatar.map { ChatPersonFace(userId: HomeViewController.interviewID, mark: $0 == .happy ? .happy : .happyTeam) }
    }
    private var shownAvatar: InterviewAvatar?
    let context: AppContext
    private let api: (any OnboardingChatAPI)?
    private let store: OnboardingChatPendingStore
    private let history: AgentClient?
    private var reading: Task<Void, Never>?
    private(set) var server: CloudServer?
    private var chat: OnboardingChat?
    private(set) var state = OnboardingChatState()
    private var handedOff = false
    private(set) var offersBack = false
    private var choice: ChatSetup?
    private let surface = AgentChatSurface()
    private var transcript: AgentChatUltraList { surface.list }
    private var copied: String?
    private let planner = ChatPlanner(syntax: CodeSyntaxService())
    private var header: HeaderScrimView { surface.top }
    private var scrim: HeaderScrimView { surface.bottom }
    private let controls = UIView()
    private var buttons: [UIView] = []
    private var plans: [ChatRowPlan] = []
    private var planning: Task<Void, Never>?
    private var planned: ChatPlanner.Key?
    private var keyboard: ChatUltraKeyboard?
    private var motion: ChatUltraKeyboard.Change?
    var card: AgentInputCardView { surface.card }

    init(context: AppContext, api: any OnboardingChatAPI, store: OnboardingChatPendingStore = .standard) {
        self.context = context
        self.api = api
        self.store = store
        history = nil
        super.init(nibName: nil, bundle: nil)
    }

    init(context: AppContext, history: AgentClient, avatar: InterviewAvatar) {
        self.context = context
        self.history = history
        state.avatar = avatar
        api = nil
        store = .memory()
        super.init(nibName: nil, bundle: nil)
        offersBack = true
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
    deinit { planning?.cancel(); reading?.cancel() }

    override func viewDidLoad() {
        super.viewDidLoad()
        followsTextSize()
        title = Words.team
        surface.installTitle(Words.team, on: navigationItem)
        navigationItem.largeTitleDisplayMode = .never
        navigationItem.hidesBackButton = !offersBack
        view.accessibilityIdentifier = "cloud-onboarding-chat"
        gradient.isHidden = true
        view.backgroundColor = UIColor(Palette.surface)
        transcript.accessibilityIdentifier = "cloud-chat-transcript"
        transcript.host = self
        view.addSubview(transcript)
        view.addSubview(header)
        view.addSubview(scrim)
        view.addSubview(card)
        card.textView.accessibilityIdentifier = "cloud-chat-text"
        card.delegate = self
        card.primaryControl.accessibilityIdentifier = "cloud-chat-send"
        keyboard = ChatUltraKeyboard(list: transcript.list, view: view,
            accessoryHeight: { [weak self] in
                guard let self, !card.isHidden else { return 0 }
                return max(0, view.bounds.maxY - (keyboard?.height ?? 0) - card.frame.minY)
            }, hasInput: { [weak self] in self?.card.textView.isFirstResponder == true },
            changed: { [weak self] change in self?.followKeyboard(change) })
        NotificationCenter.default.addObserver(self, selector: #selector(foregrounded), name: UIApplication.willEnterForegroundNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(backgrounded), name: UIApplication.didEnterBackgroundNotification, object: nil)
        redraw()
        if history != nil { readHistory() }
    }

    private func readHistory() {
        guard let history else { return }
        reading?.cancel()
        state.problem = nil
        redraw()
        reading = Task { [weak self] in
            do {
                let copy = try await history.interview()
                guard let self, !Task.isCancelled else { return }
                state.items = copy.items
                state.avatar = copy.avatar
                state.status = .completed
            } catch {
                guard let self, !Task.isCancelled else { return }
                state.problem = .read(.refused(nil))
            }
            self?.redraw()
        }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        placeBack()
        keyboard?.activate()
        resume()
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        if keyboard?.isDriving == true { keyboard?.dismissImmediately() }
        if history == nil { navigationController?.interactivePopGestureRecognizer?.isEnabled = true }
        pause()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        keyboard?.deactivate()
    }

    @objc private func foregrounded() { resume() }
    @objc private func backgrounded() { pause() }

    /// Back, and the edge swipe with it, only where there is somewhere to go.
    private func placeBack() {
        navigationItem.setHidesBackButton(!offersBack, animated: false)
        guard navigationController?.topViewController === self else { return }
        navigationController?.interactivePopGestureRecognizer?.isEnabled = offersBack
    }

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
        guard let server, chat == nil, let api else { return redraw() }
        self.server = server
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
        offersBack = false
        if isViewLoaded { placeBack() }
        redraw()
    }

    private func changed(_ state: OnboardingChatState) {
        let old = self.state
        if let previous = old.composerReplyTo, previous != state.composerReplyTo { card.text = "" }
        self.state = state
        if let avatar = state.avatar, old.avatar == nil { Analytics.shared.onboardingStepViewed(.interview, on: self, avatar: avatar) }
        if state != old { redraw() }
        if state.signedOut, !old.signedOut { driver?.send(.sessionEnded) }
    }

    private func completed(_ named: CloudServer) {
        guard navigationController?.topViewController === self else { return }
        handedOff = true
        redraw()
        driver?.suggested = choice.map { (named.id, $0) }
        driver?.send(.chatCompleted(CloudFlowServer(named)))
    }

    private func finish(_ action: ChatSetup?, offer: String?) {
        guard let chat, controls.isUserInteractionEnabled, !handedOff, !state.completing,
              state.completable, offer == state.items.last?.id else { return }
        if let action, state.setupUI?.connections.values.contains(action) != true { return }
        choice = action
        controls.isUserInteractionEnabled = false
        Task { await chat.complete(offer: offer) }
    }

    func agentInputCardDidChangeText(_ card: AgentInputCardView) {
        card.configuration.primaryAction = card.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? .idle : .send
    }
    func agentInputCardDidInvalidateHeight(_ card: AgentInputCardView) { view.setNeedsLayout() }
    func agentInputCardDidPressPrimary(_ card: AgentInputCardView) { agentInputCardDidPressSend(card) }
    func agentInputCardShouldInsertNewline(_ card: AgentInputCardView) -> Bool {
        agentInputCardDidPressSend(card)
        return false
    }
    func agentInputCardDidPressSend(_ card: AgentInputCardView) {
        let words = card.text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty, controls.isUserInteractionEnabled, let awaiting = state.composerReplyTo, let chat else { return }
        controls.isUserInteractionEnabled = false
        card.text = ""
        Task { await chat.send(.text(words), replyingTo: awaiting) }
    }

    private func note(_ text: String, id: String) {
        let label = UILabel()
        label.accessibilityIdentifier = id
        label.text = text
        label.textColor = UIColor(Palette.textSecondary)
        label.font = .preferredFont(forTextStyle: .footnote)
        label.adjustsFontForContentSizeCategory = true
        label.textAlignment = .center
        label.numberOfLines = 0
        buttons.append(label)
    }

    private func button(_ title: String, id: String, primary: Bool = false, tap: @escaping @MainActor () -> Void) {
        let button = RoundButton(title: title, size: .normal, display: primary ? .filled : .inverted)
        button.isOutlined = !primary
        button.accessibilityIdentifier = id
        button.onTap = tap
        if primary { button.isLoading = state.completing || handedOff }
        buttons.append(button)
    }

    private func redraw() {
        guard isViewLoaded else { return }
        if shownAvatar != state.avatar, let sender {
            surface.header.titleView.showFace(sender)
            shownAvatar = state.avatar
        }
        buttons.forEach { $0.removeFromSuperview() }
        buttons = []
        controls.isUserInteractionEnabled = !handedOff && !state.completing
        let working = state.typing && history == nil && state.status != nil
        surface.status(state.reconnecting ? .connecting : .online, activity: working ? .init(phase: .working, startedAt: nil) : nil, loaded: state.status != nil || state.problem != nil)
        // Account chat does not report presence. Only show known worker and transport states.
        if !working && !state.reconnecting && (state.status != nil || state.problem != nil) { surface.header.status = "" }
        if let problem = state.problem {
            note(Words.problem(problem), id: "cloud-chat-problem")
            if case .read = problem {
                button(Words.tryAgain, id: "cloud-chat-retry") { [weak self] in
                    if let chat = self?.chat { Task { await chat.retry() } } else { self?.readHistory() }
                }
            }
        } else if state.reconnecting { note(Words.reconnecting, id: "cloud-chat-reconnecting") }
        if state.composerReplyTo != nil, history == nil {
            let placeholder: String? = if case .text(let value) = state.shownInput { value } else { nil }
            card.isHidden = false
            card.configuration.placeholder = placeholder ?? Strings.Composer.reply(to: Words.team)
            if let text = state.returned, card.text.isEmpty { card.text = text }
            agentInputCardDidChangeText(card)
        } else {
            if !card.isHidden { card.textView.resignFirstResponder() }
            card.isHidden = true
        }
        scrim.isHidden = card.isHidden
        if case .options(let list) = state.shownInput, let awaiting = state.awaiting, let chat {
            let pick: (OnboardingChatInput.Option) -> Void = { [weak self] option in
                guard let self, self.state.awaiting == awaiting, self.controls.isUserInteractionEnabled else { return }
                self.controls.isUserInteractionEnabled = false
                Task { await chat.send(.option(option), replyingTo: awaiting) }
            }
            if let question = state.questionUI, question.awaiting == awaiting,
               question.document.elements.values.allSatisfy({ element in
                   element["type"]?.stringValue != "icon" || GenUIIcons.exists(element["props"]?["name"]?.stringValue ?? "")
               }) {
                let block = GenUIBlockView()
                block.accessibilityIdentifier = "cloud-chat-question"
                block.interaction.onAction = { key, action in
                    if let option = question.option(key, action: action) { pick(option) }
                }
                buttons.append(block)
            } else {
                for (index, option) in list.enumerated() {
                    button(option.label, id: "cloud-chat-option-\(index)") { pick(option) }
                }
            }
        }
        if state.completable && history == nil {
            let offer = state.items.last?.id
            if let stack = state.setupUI {
                let block = GenUIBlockView()
                block.interaction.onAction = { [weak self] key, action in
                    guard let target = stack.connections[key], target.action == action else { return }
                    self?.finish(target, offer: offer)
                }
                buttons.append(block)
            }
            let complete = RoundButton(title: state.setupUI == nil ? Words.complete : Strings.CloudOnboarding.skip, size: .normal, display: .inverted)
            complete.accessibilityIdentifier = "cloud-chat-complete"
            complete.isLoading = state.completing || handedOff
            complete.onTap = { [weak self] in self?.finish(nil, offer: offer) }
            buttons.append(complete)
        }
        buttons.forEach { controls.addSubview($0) }
        planned = nil
        view.setNeedsLayout()
    }

    private func followKeyboard(_ change: ChatUltraKeyboard.Change) {
        guard viewIfLoaded?.window != nil else { return }
        ChatComposerMotion.follow(list: transcript.list, riders: [card, scrim], scrim: scrim, finishes: change.finishes) {
            motion = change
            defer { motion = nil }
            view.setNeedsLayout()
            view.layoutIfNeeded()
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let size = view.bounds.size
        let safe = LayoutInsets(view.safeAreaInsets)
        let maxWidth = ContentWidth.maxWidth
        surface.header.maxWidth = ChatTitleLayout.maxWidth(barWidth: size.width)
        let guide = view.keyboardLayoutGuide.layoutFrame.minY
        keyboard?.prepareLayout(guideTop: guide)
        let top = keyboard.flatMap { $0.isActive ? $0.keyboardTop(guideTop: guide) : nil } ?? guide
        let compact = ChatScreenLayout.compacts(size: size, safeArea: safe, keyboardTop: top, maxContentWidth: maxWidth, restingCardHeight: card.restingHeight(fitting:))
        if card.configuration.compact != compact { card.configuration.compact = compact }
        let layout = ChatScreenLayout(size: size, safeArea: safe, keyboardTop: top, maxContentWidth: maxWidth) { card.isHidden ? 0 : card.height(fitting: $0) }
        card.setLayoutFrame(layout.card)
        scrim.setLayoutFrame(ChatFootLayout(size: size, card: layout.card).scrim)
        header.setLayoutFrame(layout.headerScrim)
        if transcript.frame != view.bounds { transcript.frame = view.bounds }
        transcript.setViewport(frame: layout.list, insets: UIEdgeInsets(top: layout.listTop, left: 0, bottom: layout.listBottom, right: 0), keyboard: motion)
        keyboard?.refresh()
        let width = layout.list.width
        let limit = OnboardingChatLayout.measure(width: width, maxContentWidth: maxWidth)
        let sizes = buttons.map { item in
            if let block = item as? GenUIBlockView, let document = state.questionUI?.document ?? state.setupUI?.document {
                let identity = state.questionUI.map { "question/" + $0.awaiting } ?? "setup"
                let embed = GenUIMessageEmbed(agentId: nil, toolCallId: identity, document: document, width: limit, environment: traitCollection.textEnvironment)
                var runs = GenUIRuns(host: GenUIHost(server: .happyAgent, origin: true, secretActions: false, plugins: false), sends: false)
                runs.question = state.questionUI
                runs.connectionsOnly = state.questionUI == nil
                block.show(embed.planner, width: limit, identity: embed.identity, files: nil, runs: runs)
                return CGSize(width: limit, height: embed.height)
            }
            if let button = item as? RoundButton { return button.sizeThatFits(CGSize(width: min(limit, 280), height: .greatestFiniteMagnitude)) }
            return item.sizeThatFits(CGSize(width: limit, height: .greatestFiniteMagnitude))
        }
        let footer = OnboardingChatLayout(width: width, maxContentWidth: maxWidth, sizes: sizes)
        for (button, frame) in zip(buttons, footer.frames) { button.setLayoutFrame(frame) }
        transcript.footer = buttons.isEmpty ? nil : (controls, footer.height)
        let key = ChatPlanner.Key(width: width, maxContentWidth: maxWidth, environment: traitCollection.textEnvironment, agentFace: sender)
        guard width > 0, planned != key else { return }
        planned = key
        planning?.cancel()
        let (state, planner, copied) = (state, planner, copied)
        planning = Task { [weak self] in
            let items = await Task.detached(priority: .userInitiated) { Self.messages(state) }.value
            let plans = await planner.plans(items, key: key, copied: copied, opened: Set(items.map(\.id)))
            guard let self, !Task.isCancelled else { return }
            transcript.apply(plans, animated: !self.plans.isEmpty)
            self.plans = plans
        }
    }

    nonisolated private static func messages(_ state: OnboardingChatState) -> [ChatItem] {
        var items = state.items.map { item in
            ChatItem(id: "chat:" + item.id, role: item.role == .agent ? .agent : .user, pieces: [.text(item.text)], delivery: .sent,
                     time: (try? Date(item.createdAt, strategy: .iso8601)).map { $0.timeIntervalSince1970 * 1000 },
                     author: nil)
        }
        if let pending = state.sending {
            items.append(ChatItem(id: "pending:" + pending.replyTo, role: .user, pieces: [.text(pending.reply.text)], delivery: .sending))
        }
        return items
    }
}

extension CloudOnboardingChatViewController: AgentChatTranscriptHost {
    func show(_ plan: ChatRowPlan, in view: ChatPlanView) { view.apply(plan); placedChunks(of: plan, in: view) }
    func placedChunks(of plan: ChatRowPlan, in view: ChatPlanView) { view.accessibilityLabel = plan.accessibilityLabel }
    func transcriptScrolled() {}
    func transcriptWillBeginDragging() {}
    func transcriptDidEndDragging() {}
    func transcriptTapped(_ action: ChatRowAction) {
        if case .copyMessage(let id, let text) = action {
            UIPasteboard.general.string = text
            copied = id
            planned = nil
            view.setNeedsLayout()
        }
    }
    func transcriptOpened(_ url: String) {}
    func transcriptHeld(_ action: ChatRowAction, in view: UIView, frame: CGRect, at point: CGPoint) {}
}
#endif
