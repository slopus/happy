#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import HappyStore
import UIKit
import HappyWire
import UltraView

/// The session screen: session/[id].tsx → SessionView.tsx with
/// AgentContentView's floating dock (the phone layout).
///
/// ChatHeaderView rides the system navigation bar, made transparent: its
/// title capsule is the bar's title view and the avatar its right item,
/// over a scrim that strengthens once content scrolls under it.
///
/// The list runs under the navigation bar and the dock. The dock (the bars
/// above the composer, then the composer) sits on the keyboard, or on the
/// safe area while the keyboard is down, and follows the keyboard during an
/// interactive dismiss: `keyboardTracker` is pinned to the keyboard layout
/// guide, so every keyboard frame, animated or dragged, lays the screen out
/// again, inside the keyboard's own animation when there is one. With the
/// floating dock (a phone in portrait),
/// UltraView's keyboard integration moves the keyboard instead
/// (`ChatUltraKeyboard`), and the dock follows what it reports. Every frame
/// comes from `LegacyChatScreenLayout`.
///
/// Messages go snapshot → display items (ChatDisplay: visibility, turns,
/// work groups, the rendered window) → row inputs → plans → the list's
/// geometry and changes, all off the main thread (`ChatRows` in an
/// `ApplyPipeline`). The main thread hands over what it decides (the width,
/// what the reader opened) and applies only what changed. While a pass
/// runs, newer snapshots merge into the next one.
final class LegacyChatViewController: UIViewController, ChatListViewDelegate, ChatComposerDelegate, ComposeHosting, KeyboardPushed {
    private let context: AppContext
    private let account: AccountSession
    /// Read by `AppCoordinator` to skip reopening the chat a tapped
    /// notification names when it is already on top. The tab on screen: a
    /// tab switch shows another in place (`switchChat`).
    private(set) var sessionId: String
    /// The session the screen shows: `sessionId`, or for a `pending-chat:`
    /// screen the session it became once the machine answered. The route
    /// keeps the stand-in's id for as long as its tab is shown.
    private(set) var chatId: String
    private lazy var services = Self.services(account: account, context: context, sessionId: sessionId)

    private lazy var list = ChatListView()
    private lazy var scrim = ChatScrimView()
    private lazy var headerScrim = HeaderScrimView()
    /// The phone's header: the name and the session's status on one glass
    /// capsule, the agent chat's own, in the bar from the first frame.
    private let header = ChatHeaderView()
    private(set) lazy var avatarControl = ChatHeaderAvatarControl()
    private lazy var avatarItem = UIBarButtonItem(customView: avatarControl)
    private lazy var cliWarning = ChatCliWarningPill()
    /// SessionView's `hidesLandscapeHeader`: a phone held sideways drops the
    /// header for a floating back button and a strip behind the status bar.
    private var hidesHeader = false
    private lazy var landscapeBack = ChatLandscapeBackButton()
    private lazy var statusBarStrip = ChatStatusBarStrip()
    /// localSettings' `acknowledgedCliVersions`, read once.
    private lazy var acknowledgedCliVersions = context.account.localSettings.acknowledgedCliVersions
    /// The spinner, an empty chat's EmptyMessages, or the deleted state.
    private lazy var placeholder = ChatPlaceholderView()
    private var headerBackdropVisible = false
    private let gitTask = TaskHolder()
    private var gitStatus: GitStatus?
    private lazy var dock = ChatDockView()
    private lazy var composer: any ChatComposerView = makeComposer()
    /// The composer stays hidden until its draft is restored, its taps
    /// caught meanwhile (`ChatComposerReveal`).
    private lazy var composerReveal = ChatComposerReveal(composer: composer)
    /// The composer of the tab just left, shown in the new one's place
    /// until that one has its draft (`replaceComposer`).
    private var retiringComposer: (any ChatComposerView)?
    /// The bars above the composer, top to bottom: how to bring back a
    /// session that has stopped, the goal, a request the chat can't show
    /// inline, what a Happy Agent session has running.
    private lazy var inactiveHint = ChatInactiveHintView()
    private var resuming = false
    private var resumeTask: Task<String?, Error>?
    private lazy var goalBar = ChatGoalBarView()
    private var goalInFlight: SessionGoalAction?
    private lazy var questionBanner = ChatQuestionBannerView()
    private lazy var rigActivity = ChatRigActivityView()
    /// The session's pictures, for the attachments in the list, kept with
    /// this account's.
    private(set) lazy var chatAttachments: ChatAttachmentImages? = makeChatAttachments()
    private weak var questionSheet: AgentQuestionSheetController?
    /// Questions a sent message answers instead, by the message's local
    /// id: dismissed once it is delivered.
    private var questionsToDismiss: [String: [PendingAgentCommunication]] = [:]
    private lazy var scrollButton = ChatScrollButton()
    private lazy var copyCallout = ChatCopyCallout()
    private lazy var keyboardTracker = UIView()
    /// The keyboard while the list renders with UltraList under a floating
    /// dock; nil otherwise.
    private(set) var ultraKeyboard: ChatUltraKeyboard?
    /// Between appearing and having gone: only then does UltraList's
    /// keyboard work.
    private var appeared = false
    /// Measures each row once per input and width, for the pipeline.
    private let planner = RowPlanner<ChatRowInput, ChatRowPlan> { ChatRowRenderer.plan($0, width: $1) }
    private var rows: ApplyPipeline<ChatRowsInput, ChatRowsApplied, ChatRowsUpdate>?
    private var rowsObservation: ApplyObservation?
    /// What the rows were last asked for, so an unchanged layout pass asks
    /// for nothing.
    private var sentRowsView = ChatRowsView()
    /// The rows' words, in the language the screens spoke when this one was
    /// built; the screens are built again in another.
    private let words = ChatWords(catalog: AppLocalization.screens)
    /// The next time a waiting user message's status is due to show.
    private var graceEnd: Int64?
    private let graceTask = TaskHolder()
    /// The agent message whose copy button shows its tick.
    private var copiedMessageId: String?
    private let copiedTask = TaskHolder()
    private var observation: ApplyObservation?
    /// Moves each time the screen leaves a chat, so nothing worked out for
    /// that chat is applied after.
    private var chatGeneration = 0
    /// A `pending-chat:` screen's record, and the session it was started
    /// beside.
    private var pendingChat: PendingChat?
    private let pendingTask = TaskHolder()
    /// A `compose-chat:` screen's start (`LegacyComposeStart`), until its
    /// first send has made the session; nil on any other chat.
    private var composing: LegacyComposeStart?
    /// Where a compose chat's first send goes, centred over its empty list
    /// as Happy Agent's new work asks Task or Bot: the machine (with more
    /// than one) and the folder, each picked from a menu.
    private lazy var composeTarget = NewWorkPanel(mode: .session)
    /// A compose chat brings the keyboard up as it is pushed.
    private var composeFocusOwed = false
    private var anchorMetadata: JSONValue?
    private var anchorRecord: SessionRecord?
    private var gitSessionId: String?
    private var anchorObservation: ApplyObservation?
    /// Every chat being opened, for the strip's stand-ins.
    private var pendingChats: [String: PendingChat] = [:]
    /// Grouped by project, the checkout the header speaks for and its chats
    /// as tabs under it (`useProjectWorktreeSummary`, WorktreeTabStrip).
    private var checkout: WorktreeCheckout?
    private var checkoutObservation: ApplyObservation?
    private var checkoutSessionId: String?
    private lazy var tabStrip = ChatWorktreeTabStrip()
    /// The strip's scroll on the screen this one replaced, to start from.
    private var inheritedStripOffset: CGFloat?
    /// Readiness diagnostics for content installed during the transition.
    private var opening: ChatOpening?
    private(set) var openingReport: ChatOpening.Report?
    private var construction: ChatConstruction?
    private var seedTask: Task<ChatServices.Seed?, Never>?
    private var connectionTask: Task<Void, Never>?
    private(set) var contentInstalled = false
    var constructionStageSeconds: [CFTimeInterval] { construction?.stageSeconds ?? [] }
    private var constructionStarted = false
    #if DEBUG || HAPPY_FIXTURES
    /// Separate from ChatOpening's readiness clock, which starts after load.
    var constructionSeconds: CFTimeInterval = 0
    private(set) var loadingSeconds: CFTimeInterval = 0
    private(set) var openingLayoutSeconds: CFTimeInterval = 0
    #endif
    /// Which deferred content pieces have arrived, each in once.
    private var sessionApplied = false
    private var checkoutApplied = false
    private var rowsApplied = false
    /// Derived from the account's newest home snapshot during the
    /// transition (`seed`), for the first observations to start from.
    private var seededSession: ChatSessionState?
    /// The checkout the first observation of the chat the header speaks
    /// for (`id`) starts from.
    private var seededCheckout: (id: String, checkout: WorktreeCheckout??)?
    /// How often the store's record changed what the screen drew: none
    /// while it agrees with the seed.
    private(set) var sessionUpdates = 0
    private lazy var sessionActions: HomeSessionActions = {
        let actions = HomeSessionActions(context: context, session: account, host: self)
        actions.onBeforeArchive = { [weak self] id in self?.tabArchiving(id) }
        return actions
    }()

    /// What the screen reads from the latest snapshot besides its rows.
    private var facts: ChatSnapshotFacts?
    private var session = ChatSessionState(record: nil, settings: AccountSettings())
    /// Pages of history, work groups opened or closed, trips to the
    /// background: carried out by the rows' derivation.
    private var windowRequests = ChatWindowRequests()
    /// Pages of history the shown window has taken in, and whether it
    /// holds every message: one page is asked for at a time.
    private var appliedGrows = 0
    private var reachesOldest = false
    /// The chat's history paging (`ChatHistoryPager`): a real chat's, not
    /// a stand-in's or a fixture's.
    private var historyPager: ChatHistoryPager?
    /// How far the oldest rendered row is past the visible area, and what
    /// it is (`ChatOlderPaging.boundary`).
    private var oldestDistance: CGFloat = .greatestFiniteMagnitude
    private var oldestBoundary: String?
    private var inForeground = true
    private var dockDetailsVisible = true
    /// PermissionFooter's list cap for this window, read on the main thread
    /// and handed to the measure with the rest of the row style.
    private var permissionListMaxHeight = PermissionFooterLayout.Metrics.maxListHeight
    /// Permission buttons whose reply is on its way, by permission id.
    private var permissionBusy: [String: PermissionButton.Kind] = [:]
    /// Tools the reader opened, by message id: for as long as the screen
    /// lives, never stored.
    private var expandedTools: Set<String> = []
    /// The tool just opened or closed, held still by the next update, and
    /// how many have been.
    private var pin: ChatListPin?
    private var pins = 0
    /// Moves when the grace timer fires.
    private var graceTick = 0
    /// Diff files the reader opened past "Show N more lines": by tool
    /// message id, then by diff in the tool.
    private var diffExpanded: [String: [Int: Set<Int>]] = [:]
    /// Question forms in the chat, by tool message id: the form as the
    /// latest snapshot has it, and what the reader has done to it.
    private var questionForms: [String: ChatQuestionForm] = [:]
    private var questionDrafts: [String: ChatQuestionState] = [:]
    /// How tall each diagram's page said it is: by row id, then by its
    /// place in the row. For as long as the screen lives.
    private var mermaidHeights: [String: [Int: CGFloat]] = [:]

    init(context: AppContext, session account: AccountSession, sessionId: String) {
        self.context = context
        self.account = account
        self.sessionId = sessionId
        chatId = sessionId
        super.init(nibName: nil, bundle: nil)
        hidesBottomBarWhenPushed = true
        // Only the cached record is needed by the navigation bar. No record
        // projection, checkout grouping, SQL, or composer is made on a tap.
        let home = account.homeFeed.latest
        let cached = home?.sessions.first { $0.id == sessionId }
        // Grouped by project the header names the chat's checkout from its
        // first frame, never the chat, which its tab names.
        let named = home.flatMap { AccountSettings($0.settings).sessionListGrouping == .project ? cached.flatMap(WorktreeCheckout.named) : nil }
        navigationItem.title = named?.headerTitle(metadata: cached?.metadata, gitStatus: nil) ?? cached?.title ?? Strings.Session.newChat
        // The capsule is in the bar as the push starts, the name and status
        // on it, as the agent chat's is; nothing is measured to show it.
        sessionStatus = cached.map { SessionComposerView.headerStatus(record: $0, now: home?.presenceNow) }
        header.statuses = SessionComposerView.headerStatuses + Strings.HeaderStatus.spinning
        header.onOpen = { [weak self] in self?.openInfo() }
        headerTitle = navigationItem.title ?? ""
        applyTitleAndStatus()
        navigationItem.titleView = header
        if ComposeChat.isComposeId(sessionId) {
            let compose = LegacyComposeStart(context: context, account: account)
            compose.host = self
            compose.onChange = { [weak self] in self?.composeChanged() }
            composing = compose
            composeFocusOwed = true
        }
        // Compose too, so the bar never makes room for it later; an empty
        // compose chat has Back alone until its first send.
        showHeader(animated: false)
    }

    private func makeComposer() -> any ChatComposerView {
        // A chat still being started keeps what is typed, and what is sent,
        // on the record standing in for it until the machine answers.
        if let compose = composing {
            // The first send starts the session; until then what is typed
            // is the account's new-session draft.
            return ChatComposerFactory.make(ChatComposerEnvironment(
                sessionId: sessionId, account: account,
                sender: ComposeChatSender { [weak compose] message in
                    guard let compose else { throw LegacyComposeStart.Refused(message: SessionStarter.Message.startFailed) }
                    return try await compose.start(message)
                },
                controls: services.controls,
                draftStorage: ComposeDraftStorage(drafts: compose.drafts),
                newSession: compose.composer
            ))
        }
        let pending = PendingChats.isPendingChatId(sessionId)
        return ChatComposerFactory.make(ChatComposerEnvironment(
            sessionId: sessionId, account: account,
            sender: pending
                ? PendingChatSender(account.pendingChats)
                : ResumingChatSender(base: services.sender) { [weak self] in try await self?.resumeBeforeSend() },
            controls: services.controls,
            draftStorage: pending ? PendingChatComposerStorage(account.pendingChats) : nil
        ))
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override func viewDidLoad() {
        #if DEBUG || HAPPY_FIXTURES
        let loadingStarted = CACurrentMediaTime()
        defer { loadingSeconds = CACurrentMediaTime() - loadingStarted }
        #endif
        super.viewDidLoad()
        linkWatch = LegacyLink.link(for: account).watch { [weak self] state in
            guard let self, link != state else { return }
            link = state
            applyTitleAndStatus()
        }
        view.backgroundColor = UIColor(Palette.surface)
        minimalBackButton()
        navigationItem.largeTitleDisplayMode = .never
        configureHeaderAppearance()
    }

    private func installList() {
        let seed = services.seed
        seedTask = Task.detached(priority: .userInitiated) { seed() }
        list.delegate = self
        list.olderEnd.onAction = { [weak self] in self?.historyPager?.olderAction() }
        // The rows are planned at the list's text size (`ChatRowText`); the
        // placeholder, the header, the CLI warning and the bars over the
        // composer each carry the trait and measure their text off main at
        // it; the composer and the worktree tab strip follow on their own
        // (docs/DYNAMIC-TYPE.md).
        list.traitOverrides.followsTextSize = true
        list.registerForTraitChanges(UIView.textSizeTraits + [UITraitDisplayScale.self]) { [weak self] (_: ChatListView, _) in
            self?.scheduleMeasure()
        }
        view.addSubview(list)
        placeholder.traitOverrides.followsTextSize = true
        placeholder.isHidden = true
        placeholder.onAction = { [weak self] in self?.placeholderAction() }
        view.addSubview(placeholder)
        if let compose = composing {
            composeTarget.machine.menu = compose.machineMenu()
            composeTarget.folder.menu = compose.folderMenu()
            composeTarget.harness.menu = compose.harnessMenu()
            composeTarget.harness.addAction(UIAction { [weak compose] _ in compose?.openHarnessHelp() }, for: .primaryActionTriggered)
            composeTarget.onSessionKind = { [weak compose] in compose?.setKind($0) }
            composeTarget.onBotName = { [weak compose] in compose?.setBotName($0) ?? $0 }
            composeTarget.onReturn = { [weak self] in self?.composer.focus() }
            compose.askName = { [weak self] reason in
                guard let self, !composeTarget.isHidden, composeTarget.sessionKind == .bot else { return false }
                return composeTarget.askName(reason)
            }
            view.addSubview(composeTarget)
            #if DEBUG
            if ComposeTrace.isOn { composeTrace = ComposeTrace(self) }
            #endif
            updateComposeTarget()
        }
    }

    private func installHeader() {
        setUpHeader()
        headerScrim.presence = 0
        view.addSubview(headerScrim)
        cliWarning.isHidden = true
        cliWarning.traitOverrides.followsTextSize = true
        cliWarning.onNeedsLayout = { [weak self] in self?.view.setNeedsLayout() }
        cliWarning.addTarget(self, action: #selector(dismissCliWarning), for: .touchUpInside)
        view.addSubview(cliWarning)
        view.addSubview(scrim)
        registerForTraitChanges([UITraitHorizontalSizeClass.self]) { (self: Self, _) in
            self.dockChanged()
        }
    }

    private func installDock() {
        questionBanner.isHidden = true
        questionBanner.onOpen = { [weak self] in self?.openQuestionSheet() }
        questionBanner.onDismiss = { [weak self] in self?.dismissUnsupportedRequest() }
        inactiveHint.isHidden = true
        inactiveHint.onResume = { [weak self] in self?.resume() }
        goalBar.isHidden = true
        goalBar.onAction = { [weak self] action in self?.performGoalAction(action) }
        rigActivity.isHidden = true
        inactiveHint.onNeedsLayout = { [weak self] in self?.dockBarMeasured() }
        goalBar.onNeedsLayout = { [weak self] in self?.dockBarMeasured() }
        questionBanner.onNeedsLayout = { [weak self] in self?.dockBarMeasured() }
        rigActivity.onNeedsLayout = { [weak self] in self?.dockBarMeasured() }
        for bar in [inactiveHint, goalBar, questionBanner, rigActivity] as [UIView] {
            bar.traitOverrides.followsTextSize = true
        }
        dock.addSubview(inactiveHint)
        dock.addSubview(goalBar)
        dock.addSubview(questionBanner)
        dock.addSubview(rigActivity)
        view.addSubview(dock)
    }

    private func installButtons() {
        scrollButton.alpha = 0
        scrollButton.addTarget(self, action: #selector(scrollToNewest), for: .touchUpInside)
        view.addSubview(scrollButton)
        statusBarStrip.isHidden = !hidesHeader
        view.addSubview(statusBarStrip)
        landscapeBack.isHidden = !hidesHeader
        landscapeBack.addTarget(self, action: #selector(goBack), for: .touchUpInside)
        view.addSubview(landscapeBack)
    }

    private func installTabStrip() {
        tabStrip.isHidden = true
        tabStrip.glass = !docksList
        tabStrip.names = Self.tabNames(account)
        tabStrip.onSelect = { [weak self] id in self?.selectTab(id) }
        tabStrip.onLongPress = { [weak self] id in self?.sessionActions.present(sessionId: id) }
        tabStrip.onAdd = { [weak self] in self?.newTab() }
        tabStrip.showsAdd = true
        view.insertSubview(tabStrip, belowSubview: statusBarStrip)
    }

    private func installKeyboardTracker() {
        keyboardTracker.isHidden = true
        keyboardTracker.isUserInteractionEnabled = false
        keyboardTracker.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(keyboardTracker)
        view.keyboardLayoutGuide.followsUndockedKeyboard = false
        NSLayoutConstraint.activate([
            keyboardTracker.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            keyboardTracker.widthAnchor.constraint(equalToConstant: 1),
            keyboardTracker.topAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
            keyboardTracker.heightAnchor.constraint(equalToConstant: 1),
        ])
    }

    private func installComposer() {
        composer.composerDelegate = self
        dock.addSubview(composer)
        dock.addSubview(composerReveal.catcher)
    }

    private func connectContent() {
        contentInstalled = true
        floatingDockChanged()
        updateHeaderVisibility(animated: false)
        view.setNeedsLayout()
        connectionTask = Task { [weak self, seedTask] in
            let seed = await seedTask?.value
            guard let self, !Task.isCancelled, self.parent != nil,
                  self.context.account.session === self.account else { return }
            if let seed { self.seed(seed) }
            self.connectObservations()
        }
    }

    private func connectObservations() {
        observeChat()
        // Every chat being opened: this screen's own record when it is one,
        // and the strip's stand-ins.
        let pendingChats = services.pendingChats
        pendingTask.task = Task { [weak self] in
            for await chats in await pendingChats.observe() {
                guard let self, !Task.isCancelled, self.context.account.session === self.account else { return }
                self.pendingChats = chats
                if PendingChats.isPendingChatId(self.sessionId) {
                    self.pendingChatChanged(chats[self.sessionId])
                }
                self.updateTabStrip()
            }
        }
        NotificationCenter.default.addObserver(self, selector: #selector(didEnterBackground), name: UIApplication.didEnterBackgroundNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(willEnterForeground), name: UIApplication.willEnterForegroundNotification, object: nil)
        opening = ChatOpening(missing: { [weak self] in self?.openingMissing() ?? [] }) { [weak self] report in
            self?.openingReport = report
            self?.opening = nil
        }
        opening?.check()
    }

    private func startConstruction() {
        guard !constructionStarted else { return }
        constructionStarted = true
        let installs: [() -> Void] = prebuilt ? [] : [
            { [weak self] in self?.installList() },
            { [weak self] in self?.installHeader() },
            { [weak self] in self?.installDock() },
            { [weak self] in self?.installButtons() },
            { [weak self] in self?.installTabStrip() },
            { [weak self] in self?.installKeyboardTracker() },
            { [weak self] in self?.installComposer() },
        ]
        construction = ChatConstruction(steps: installs + [
            { [weak self] in self?.connectContent() },
        ], isCurrent: { [weak self] in
            guard let self else { return false }
            return self.parent != nil && self.context.account.session === self.account
        })
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        appeared = true
        startConstruction()
        // An empty compose has no transcript to stage: built now, its
        // composer can take the keyboard while the push still runs.
        if isComposing { construction?.finish() }
        #if DEBUG
        composeTrace?.event("willAppear built=\(construction?.stageSeconds.map { String(format: "%.3f", $0) } ?? [])")
        #endif
        // A store write: never on the main thread.
        let actions = account.actions
        let chatId = self.chatId
        if !isComposing {
            Task.detached(priority: .userInitiated) { actions.markRead(sessionId: chatId) }
            // sync.ts `onSessionVisible`: a session someone has opened is no
            // longer an abandoned start, in this account.
            account.spawnRequests.release(sessionId: chatId)
        }
        if contentInstalled {
            updateUltraKeyboard()
            ultraKeyboard?.activate()
            updateHeaderVisibility(animated: animated)
        } else {
            // The shell owns the bar from its first frame too, without
            // constructing the landscape controls before the push.
            hidesHeader = tabletBranches.chatHidesHeaderInLandscape
            navigationController?.setNavigationBarHidden(hidesHeader, animated: animated)
        }
        historyPager?.isActive = true
    }

    /// In the window, the push still to run: a compose chat's composer
    /// takes the keyboard now, so it comes up with the push.
    override func viewIsAppearing(_ animated: Bool) {
        super.viewIsAppearing(animated)
        #if DEBUG
        composeTrace?.event("isAppearing restored=\(composer.isRestored)")
        #endif
        // Pushed with the keyboard already coming (`KeyboardPush`), the
        // composer takes it once the push is over, not inside it.
        if !keyboardPushed { takeComposeFocus() }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        Analytics.shared.sessionViewed()
        #if DEBUG
        composeTrace?.appeared()
        #endif
        // In its window now, which a later layout may not follow.
        ultraKeyboard?.refresh()
        takeComposeFocus()
        keyboardPushed = false
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        // ChatList's `active`: a chat not shown asks for no older page.
        historyPager?.isActive = false
        appeared = false
        if let keyboard = ultraKeyboard, keyboard.isActive {
            keyboard.deactivate()
            landDockRiders(on: keyboard.list)
        }
    }

    /// SessionView's unmount: a stand-in that has settled or failed is done
    /// with once its screen goes. One still starting is left alone; the
    /// person can come back to its tab.
    override func didMove(toParent parent: UIViewController?) {
        super.didMove(toParent: parent)
        if parent == nil {
            if let keyboard = ultraKeyboard {
                keyboard.invalidate()
                landDockRiders(on: keyboard.list)
            }
            ultraKeyboard = nil
            construction?.cancel()
            listCoverLink?.invalidate()
            listCoverLink = nil
            opening?.cancel()
            if contentInstalled { endChat() }
            pendingTask.task?.cancel()
            seedTask?.cancel()
            connectionTask?.cancel()
            gitTask.task?.cancel()
            anchorObservation?.cancel()
            // Gone before the machine answered: the start stops, and what
            // was typed stays in the draft for the next compose.
            composing?.cancel()
            #if DEBUG
            composeTrace?.stop()
            #endif
        }
        guard parent == nil, let chat = pendingChat, chat.sessionId != nil || chat.status == .failed else { return }
        let chats = services.pendingChats
        Task { await chats.dismiss(id: chat.id) }
    }

    // MARK: Opening

    /// What content is still missing. This never controls navigation.
    private func openingMissing() -> [String] {
        if view.window == nil {
            #if DEBUG || HAPPY_FIXTURES
            let layoutStarted = CACurrentMediaTime()
            defer { openingLayoutSeconds += CACurrentMediaTime() - layoutStarted }
            #endif
            view.layoutIfNeeded()
        }
        var missing: [String] = []
        if !sessionApplied { missing.append("session") }
        if !checkoutApplied { missing.append("checkout") }
        if !rowsApplied { missing.append("rows") }
        if !hidesHeader && (header.window == nil || header.bounds.width <= 1) {
            missing.append("header")
        }
        if !tabStrip.isHidden, !tabStrip.isSettled { missing.append("strip") }
        if !composer.isRestored { missing.append("composer") }
        if !placeholder.isHidden, !placeholder.measure.isSettled { missing.append("placeholder") }
        if !cliWarning.isHidden, !cliWarning.measure.isSettled { missing.append("cliWarning") }
        let bars = [
            inactiveHint.isHidden || inactiveHint.measure.isSettled,
            goalBar.isHidden || goalBar.measure.isSettled,
            questionBanner.isHidden || questionBanner.measure.isSettled,
            rigActivity.isHidden || rigActivity.measure.isSettled,
        ]
        if bars.contains(false) { missing.append("dock") }
        return missing
    }

    /// Whether a change may animate: not before the screen's first frame.
    private var isShown: Bool {
        contentInstalled && openingReport != nil && !switchHeld && isViewLoaded && view.window != nil && transitionCoordinator == nil
    }

    private static func services(account: AccountSession, context: AppContext, sessionId: String) -> ChatServices {
        ChatServices.make(account: account, sessionId: sessionId, isCurrent: { [weak context, weak account] in
            account != nil && context?.account.session === account
        })
    }

    private func makeChatAttachments() -> ChatAttachmentImages {
        if let source = services.attachmentSource {
            return ChatAttachmentImages(pictures: account.attachmentPictures, sessionId: chatId, files: account.filesDirectory, library: account.media, source: source)
        }
        return ChatAttachmentImages(pictures: account.attachmentPictures, sessionId: chatId, files: account.filesDirectory, load: services.attachment)
    }

    /// Apply the background projection once the views exist. Observations
    /// start from it and change nothing while the store agrees.
    private func seed(_ seed: ChatServices.Seed) {
        seededSession = seed.session
        seededCheckout = (id: sessionId, checkout: .some(seed.checkout))
        // The header was set up before, unseeded: its checkout is observed
        // again, from the seed.
        checkoutObservation?.cancel()
        checkoutObservation = nil
        checkoutSessionId = nil
        sessionChanged(seed.session)
        updateTabStrip()
    }

    /// The session's record, and its rows worked out off the main thread,
    /// for `chatId`: a pipeline of its own for each chat the screen shows,
    /// starting from an empty list and the newest page. Run again when a
    /// pending chat becomes its session, after `endChat`.
    private func observeChat() {
        let generation = chatGeneration
        let chatId = self.chatId
        let seeded = seededSession
        seededSession = nil
        observation = services.observeSession(seeded) { [weak self] state in
            guard let self, self.chatGeneration == generation else { return }
            self.sessionUpdates += 1
            self.sessionChanged(state)
        }
        let planner = self.planner
        let render = RenderServices(account)
        let rows = ApplyPipeline<ChatRowsInput, ChatRowsApplied, ChatRowsUpdate>(
            input: ChatRowsInput(session: session, render: render),
            state: ChatRowsApplied(),
            derive: { input, applied in ChatRows.derive(input, applied: applied, planner: planner) },
            apply: { [weak self] update in
                // Rows worked out for a chat the screen has left, or under an
                // account that is no longer the open one or is stopping (its
                // code drawn plain, its diffs empty), never land.
                guard let self, self.chatGeneration == generation, self.chatId == chatId,
                      self.context.account.session === self.account, !render.isClosed,
                      self.words.language == AppLocalization.language else { return false }
                return self.applyRows(update)
            }
        )
        // Code blocks still being coloured are drawn again when colour comes
        // in. Subscribed before the first rows are planned, so no signal
        // falls between a block's plain answer and the subscription.
        rows.follow(render.codeSyntax.completions()) { input, _ in input.recolour += 1 }
        rows.follow(services.feed.snapshots(sessionId: chatId)) { $0.snapshot = $1 }
        self.rows = rows
        rowsObservation = rows.observation
        // Layout may finish while the seed is awaited, before this pipeline exists.
        scheduleMeasure()
        pageHistory()
    }

    /// Opens the chat's history: its newest page once, older pages as the
    /// reader nears the oldest row, EmptyMessages' own paging, and Retry
    /// and Load more. A stand-in has no history until it is its session.
    private func pageHistory() {
        guard !PendingChats.isPendingChatId(chatId), !ComposeChat.isComposeId(chatId), !isFixture else { return }
        let generation = chatGeneration
        let pager = ChatHistoryPager(sessionId: chatId, history: account.chatHistory)
        pager.list = { [weak self] in self?.historyList }
        pager.onGrowWindow = { [weak self] in
            guard let self, self.chatGeneration == generation else { return }
            self.growWindow()
        }
        pager.onChange = { [weak self] in
            guard let self, self.chatGeneration == generation, self.context.account.session === self.account else { return }
            self.updatePlaceholder()
            self.updateOlderEnd()
        }
        pager.isActive = view.window != nil
        historyPager = pager
        pager.start()
    }

    /// The list as the history's paging reads it.
    private var historyList: ChatHistoryPager.List {
        ChatHistoryPager.List(
            laidOut: list.bounds.height > 0 && list.measuredWidth > 0,
            nearOldest: oldestDistance < list.bounds.height,
            windowCanGrow: !reachesOldest,
            // Until the grown window has rendered, not just been asked for.
            growthPending: windowRequests.grows != appliedGrows,
            oldestBoundary: oldestBoundary
        )
    }

    private func updateOlderEnd() {
        list.olderEnd.status = historyPager?.olderStatus(windowReachesOldest: reachesOldest) ?? .idle
    }

    /// EmptyMessages' Retry and Load more are older fetches; the loading
    /// placeholder's Retry asks for the newest page again.
    private func placeholderAction() {
        guard let historyPager else { return }
        if placeholder.content == .loadFailed {
            historyPager.retryFirstLoad()
        } else {
            historyPager.olderAction()
        }
    }

    /// Stops everything that reads the chat the screen is leaving, on the
    /// main thread and before `chatId` moves, and forgets what the reader
    /// did in it: the next chat's pipeline starts from nothing. The checkout
    /// is kept on screen until the new observation answers; the header's git
    /// status follows `headerSessionId` by itself.
    private func endChat() {
        chatGeneration += 1
        historyPager?.stop()
        historyPager = nil
        oldestDistance = .greatestFiniteMagnitude
        oldestBoundary = nil
        list.olderEnd.status = .idle
        observation?.cancel()
        observation = nil
        rowsObservation?.cancel()
        rowsObservation = nil
        rows = nil
        checkoutObservation?.cancel()
        checkoutObservation = nil
        checkoutSessionId = nil
        graceTask.task?.cancel()
        graceEnd = nil
        copiedTask.task?.cancel()
        copiedMessageId = nil
        facts = nil
        sentRowsView = ChatRowsView()
        windowRequests = ChatWindowRequests()
        appliedGrows = 0
        reachesOldest = false
        permissionBusy = [:]
        expandedTools = []
        diffExpanded = [:]
        pin = nil
        pins = 0
        graceTick = 0
        questionForms = [:]
        questionDrafts = [:]
        questionsToDismiss = [:]
        mermaidHeights = [:]
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        if isMovingFromParent, let facts, let home = account.homeFeed.latest,
           ReviewRequests.isComplete(facts, session: session, settings: AccountSettings(home.settings)) {
            ReviewRequests.shared.leaving(self)
        }
        MessageLiftOverlay.putBack(from: self)
        if contentInstalled { keepStripOffset() }
        if ultraKeyboard?.isDriving == true { ultraKeyboard?.dismissImmediately() }
        // A swipe back let go of: the dock rides the keyboard where it is,
        // not where the swipe's notifications left it.
        transitionCoordinator?.animate(alongsideTransition: nil) { [weak self] context in
            guard context.isCancelled, let self, self.view.window != nil else { return }
            self.ultraKeyboard?.resyncWithGuide()
            self.view.setNeedsLayout()
        }
        // Screens pushed from here, and the one under it, have their bar.
        if hidesHeader, navigationController?.topViewController !== self {
            navigationController?.setNavigationBarHidden(false, animated: animated)
        }
    }

    // MARK: Layout

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        guard contentInstalled else { return }
        updateHeaderVisibility(animated: false)
        updateUltraKeyboard()
        ultraKeyboard?.prepareLayout(guideTop: keyboardTracker.frame.minY)
        layoutScreen(keyboard: insetMotion)
        ultraKeyboard?.refresh()
        updatePermissionListMaxHeight()
        if list.contentWidth != sentRowsView.width || list.traitCollection.textEnvironment != sentRowsView.text.environment {
            scheduleMeasure()
        }
    }

    private var maxContentWidth: CGFloat {
        ContentWidth.maxWidth // Tablet (HappyUI/Tablet): layout.ts maxWidth, was 800 by size class.
    }

    /// The move a layout inside the composer's own animation takes the
    /// list's inset on.
    private var insetMotion: ChatUltraKeyboard.Change?

    /// `keyboard` is the move UltraList's keyboard reported, or the
    /// composer's, for the list to take its inset on.
    private func layoutScreen(keyboard: ChatUltraKeyboard.Change? = nil) {
        let size = view.bounds.size
        let safeArea = LayoutInsets(view.safeAreaInsets)
        // What reads keeps inside the safe area's sides (`LegacyChatScreenLayout`).
        let band = safeArea.sides(of: size)
        let composerHeight = composer.composerHeight(fitting: band.width)
        // Restored while answering: it shows in this frame, in the place
        // of the tab left's.
        retireComposer()
        composerReveal.heightRead()
        // Until then the tab left's keeps the dock as it was.
        let shownComposer = retiringComposer ?? composer
        let screen = LegacyChatScreenLayout(.init(
            size: size,
            safeArea: safeArea,
            // The guide's top is the safe area's bottom while the keyboard
            // is down, and the layout never goes below that.
            keyboardTop: ultraKeyboard?.keyboardTop(guideTop: keyboardTracker.frame.minY) ?? keyboardTracker.frame.minY,
            accessories: dockBars.map { $0.inset ? .inset($0.measurable) : .fullWidth($0.measurable) },
            composerHeight: retiringComposer?.composerHeight(fitting: band.width) ?? composerHeight,
            composerCardOffset: shownComposer.cardOffset,
            maxContentWidth: maxContentWidth,
            // TabletBranches: chatFloatingDock and chatInputPaddingH.
            docked: docksList,
            accessoryPaddingH: docksList ? TabletBranches.Metrics.tabletInputPaddingH : TabletBranches.Metrics.phoneInputPaddingH,
            hidesHeader: hidesHeader,
            headerAccessory: tabStrip.isHidden ? 0 : WorktreeTabStripLayout.Metrics.height,
            keyboardMovesInset: ultraKeyboard != nil
        ))
        list.setLayoutFrame(screen.list)
        list.setEdgeInsets(newest: screen.newestEdgeInset, oldest: screen.oldestEdgeInset, keyboard: keyboard)
        headerScrim.setLayoutFrame(screen.headerScrim)
        if let frame = screen.headerAccessory, !tabStrip.isHidden {
            tabStrip.maxWidth = ContentWidth.headerMaxWidth
            tabStrip.setLayoutFrame(frame)
        }
        if !cliWarning.isHidden, let label = cliWarning.label(width: band.width) {
            cliWarning.place(CliWarningPillLayout(width: size.width, sides: safeArea, top: screen.headerBottom, label: label))
        }
        // Loading the session and the deleted state take the whole screen;
        // an empty chat sits between the bar and the dock.
        placeholder.setLayoutFrame(dock.isHidden ? view.bounds : screen.placeholder)
        if composing != nil {
            // Centred between the bar and the dock where the tallest keyboard
            // seen leaves it, so the keyboard coming or going moves nothing
            // (Kirill).
            let area = screen.placeholder
            composeRoom = area
            let keyboardTop = ultraKeyboard?.keyboardTop(guideTop: keyboardTracker.frame.minY) ?? keyboardTracker.frame.minY
            let reserve = KeyboardReserve.shared.hold(size.height - keyboardTop, height: size.height)
            // The dock rests on the safe area's bottom with the keyboard down.
            let dockFoot = min(keyboardTop, size.height - safeArea.bottom)
            let bottom = NewWorkLayout.heldBottom(bottom: area.maxY, keyboardTop: dockFoot, height: size.height, reserve: reserve)
            composeTarget.place(composeTarget.layout(width: size.width, sides: safeArea, top: area.minY, bottom: bottom))
        }
        header.maxWidth = ChatTitleLayout.maxWidth(barWidth: band.width)
        dock.setLayoutFrame(screen.dock)
        for (bar, frame) in zip(dockBars, screen.accessories) { bar.view.setLayoutFrame(frame) }
        shownComposer.setLayoutFrame(screen.composer)
        if shownComposer !== composer {
            // Measured where it will be, out of sight.
            composer.setLayoutFrame(CGRect(origin: screen.composer.origin, size: CGSize(width: screen.composer.width, height: composerHeight)))
        }
        composerReveal.layout(composerFrame: screen.composer)
        scrollButton.setLayoutFrame(screen.scrollButton)
        scrim.setLayoutFrame(screen.scrim)
        if let back = screen.backButton { landscapeBack.setLayoutFrame(back) }
        if let strip = screen.statusBarShadow { statusBarStrip.setLayoutFrame(strip) }
    }

    /// One `ChatUltraKeyboard` for the chat's list in every layout.
    ///
    /// Under an iPad's dock, the
    /// keyboard moves the list's newest inset instead of its frame, which
    /// UltraView can't carry on its viewport motion, and a backdrop under
    /// the dock covers the rows the list now runs under it
    /// (`LegacyChatScreenLayout`'s `keyboardMovesInset`). UltraView chooses
    /// whether to drive this keyboard or keep the system's fallback.
    private func updateUltraKeyboard() {
        // A layout after the chat has left its navigation makes none.
        let current = parent != nil ? list.ultra.list : nil
        if let keyboard = ultraKeyboard, current != nil, keyboard.list === current { return }
        if let old = ultraKeyboard {
            // Its list may already be off screen: it keeps it for this.
            old.invalidate()
            landDockRiders(on: old.list)
        }
        ultraKeyboard = current.map { ultraList in
            ChatUltraKeyboard(
                list: ultraList, view: view,
                accessoryHeight: { [weak self] in self?.dock.bounds.height ?? 0 },
                hasInput: { [weak self] in self?.composer.isTextFocused ?? false },
                changed: { [weak self] change in
                    guard let self, self.contentInstalled else { return }
                    self.followUltraKeyboard(change)
                }
            )
        }
        if keyboardPushed, keyboardStartsDown { ultraKeyboard?.startsDown = true }
        if appeared { ultraKeyboard?.activate() }
    }

    /// What rides the dock: placed by the keyboard, so carried with it.
    private var dockRiders: [UIView] { [dock, scrollButton, scrim, placeholder] }

    /// UltraList's keyboard moved: the screen takes its new layout at once,
    /// and what rides the dock is carried there from where it is drawn now,
    /// on the motion the list's inset just started (UltraView's
    /// `applyViewportMotion`). The scrim reaches from the dock to the
    /// bottom, so its height moves too; the placeholder only moves, so its
    /// centred content glides.
    private func followUltraKeyboard(_ change: ChatUltraKeyboard.Change) {
        let ultraList = list.ultra.list
        let riders = dockRiders
        let drawn = riders.map { $0.layer.presentation()?.frame ?? $0.frame }
        let scrimHeight = scrim.layer.presentation()?.bounds.height ?? scrim.bounds.height
        let insets = list.contentInsets, size = list.bounds.size
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        UIView.performWithoutAnimation { layoutScreen(keyboard: change) }
        let moved = list.contentInsets != insets || list.bounds.size != size
        if moved || change.finishes {
            for (view, old) in zip(riders, drawn) {
                ultraList.applyViewportMotion(to: view.layer, keyPath: "position.y", displacement: moved ? Double(old.midY - view.frame.midY) : 0)
            }
            ultraList.applyViewportMotion(to: scrim.layer, keyPath: "bounds.size.height", displacement: moved ? Double(scrimHeight - scrim.bounds.height) : 0)
        }
        CATransaction.commit()
    }

    /// The screen has gone or the keyboard is done with: nothing `ultraList`'s
    /// motion carried keeps moving.
    private func landDockRiders(on ultraList: UltraListView) {
        guard contentInstalled else { return }
        for view in dockRiders { ultraList.applyViewportMotion(to: view.layer, keyPath: "position.y", displacement: 0) }
        ultraList.applyViewportMotion(to: scrim.layer, keyPath: "bounds.size.height", displacement: 0)
    }

    /// TabletBranches' `chatFloatingDock`: only the portrait phone floats
    /// the dock over the list, with the fades behind the bar and the dock
    /// and the bars above the composer that hide while the reader is back.
    private var floatingDock: Bool {
        !docksList && !hidesHeader
    }

    /// The docked list (`LegacyChatScreenLayout.Input.docked`) in the
    /// iPad's main panel, which keeps the phone's bar but has room for
    /// nothing to scroll under it or the strip (docs/IPAD.md).
    private var docksList: Bool {
        traitCollection.userInterfaceIdiom == .pad && traitCollection.horizontalSizeClass == .regular
    }

    /// TabletBranches' `chatHidesHeaderInLandscape`, as the window is now.
    /// Only the screen on top owns the bar; the ones pushed from here get it
    /// back in `viewWillDisappear`.
    private func updateHeaderVisibility(animated: Bool) {
        let hides = tabletBranches.chatHidesHeaderInLandscape
        if let navigation = navigationController, navigation.topViewController === self, navigation.isNavigationBarHidden != hides {
            navigation.setNavigationBarHidden(hides, animated: animated)
        }
        guard hides != hidesHeader else { return }
        hidesHeader = hides
        landscapeBack.isHidden = !hides
        statusBarStrip.isHidden = !hides
        updateTabStrip()
        floatingDockChanged()
        updateCliWarning()
        view.setNeedsLayout()
    }

    /// The fades come and go with the floating dock, and the bars above the
    /// composer always show without it.
    private func floatingDockChanged() {
        guard contentInstalled else { return }
        headerScrim.isHidden = !floatingDock
        // Docked, the scrim is the backdrop under the dock, empty unless
        // the keyboard moves the list's inset.
        scrim.isBackdrop = !floatingDock
        scrim.isHidden = dock.isHidden
        if !floatingDock && !dockDetailsVisible { setDockDetailsVisible(true) }
    }

    /// SessionView's `router.back()`.
    @objc private func goBack() {
        navigationController?.popViewController(animated: true)
    }

    // MARK: Data

    private func sessionChanged(_ state: ChatSessionState) {
        session = state
        if awaitingRecord, state.record != nil {
            awaitingRecord = false
            awaitingRecordTask.task?.cancel()
        }
        sessionApplied = true
        rows?.update { $0.session = state }
        updateHeader()
        updateCliWarning()
        updatePlaceholder()
        updateDockBars()
        updateComposer()
        scheduleMeasure()
        opening?.check()
    }

    // MARK: Header

    /// The agent chat's header over a transparent bar: the system back
    /// button, the name and status on one glass capsule (`header`, in the
    /// bar since `init`), Compose; the scrim is the screen's own.
    private func setUpHeader() {
        avatarControl.pictures = account.avatarPictures
        avatarControl.isHidden = true
        avatarControl.addTarget(self, action: #selector(openInfo), for: .touchUpInside)
        if #available(iOS 26.0, *) {
            // The control is its own glass.
            avatarItem.hidesSharedBackground = true
        }
        applyHeaderBranch()
    }

    /// At the right only Compose, a glass circle as Back is: the session's
    /// permission mode and details are on its profile, which the title opens.
    private var composeItems: [UIBarButtonItem] {
        [HeaderBar.composeItem { [weak self] in self?.compose() }]
    }

    /// The name as the header says it (`updateHeader`).
    private var headerTitle = ""
    /// The session's status as the header says it: the composer's
    /// (`composerDidChangeHeaderStatus`), the record home held until then.
    private var sessionStatus: ChatHeaderStatus?

    /// The account's link as its headers show it (`LegacyLink`), the
    /// same one home's title reads.
    private var link: LinkState = .online
    private var linkWatch: Watch?

    /// What is under the name: a chat still being started says what the
    /// start is doing; while the account's link isn't live, where it is
    /// ("connecting…", "waiting for network…"), with the spinner, as
    /// Telegram's does; any other, its session's status.
    private var shownStatus: ChatHeaderStatus? {
        if let compose = composing, isComposing {
            return compose.progress.map { ChatHeaderStatus(text: $0, color: UIColor(Palette.textSecondary), working: true) }
        }
        if Strings.HeaderStatus.spins(link) {
            return ChatHeaderStatus(text: Strings.HeaderStatus.text(link), color: UIColor(Palette.textSecondary), spins: true)
        }
        return sessionStatus
    }

    /// What is under the name now, for tests.
    var headerStatusText: String? { shownStatus?.text }
    /// Whether the spinner turns before it, for tests.
    var headerStatusSpins: Bool { header.statusSpins }

    /// The name and status on the capsule, the status crossfading as the
    /// agent chat's does.
    private func applyTitleAndStatus() {
        let status = shownStatus
        if header.titleView.text != headerTitle {
            header.titleView.text = headerTitle
            header.resize()
        }
        header.setStatus(status?.text ?? "", color: status?.color ?? UIColor(Palette.textSecondary))
        header.statusShimmers = status?.working == true
        header.statusSpins = status?.spins == true
    }

    /// ChatHeaderView's glass capsule over the scrim, with the back button
    /// at the left; the iPad's main panel keeps it (docs/IPAD.md). At the
    /// right only Compose (`composeItems`), set with the title in `init`.
    private func applyHeaderBranch() {
        navigationItem.titleView = header
        applyTitleAndStatus()
        if contentInstalled { tabStrip.glass = !docksList } // TabletBranches.worktreeStripGlass
        floatingDockChanged()
    }

    /// The shell uses the chat's bar style from its first frame, before
    /// any glass controls or text plans exist.
    private func configureHeaderAppearance() {
        let appearance = UINavigationBarAppearance()
        appearance.configureWithTransparentBackground()
        appearance.titleTextAttributes = TextStyles.headerTitle.attributes(color: UIColor(Palette.headerTint))
        navigationItem.standardAppearance = appearance
        navigationItem.scrollEdgeAppearance = appearance
        navigationItem.compactAppearance = appearance
        navigationItem.compactScrollEdgeAppearance = appearance
    }

    private func updateHeader() {
        updateCheckoutObservation()
        updateGitObservation()
        // A chat that doesn't exist yet can't speak for its checkout: the
        // header reads the chat it was started beside until it can, and
        // a stand-in's title is "New chat" for as long as it stands.
        let pending = PendingChats.isPendingChatId(sessionId)
        let headerRecord = session.record ?? (pending ? anchorRecord : nil)
        var model = ChatHeaderModel(session: headerRecord, dataReady: (session.dataReady && !awaitingRecord) || isFixture, gitStatus: gitStatus, pending: pending && headerRecord == nil)
        if pending, model.title != .loading { model.title = .name(nil) }
        var title = switch model.title {
        case .loading: ""
        case .deleted: Strings.SessionDetail.sessionDeleted
        case .name(let name): name ?? Strings.Session.newChat
        }
        // Grouped by project the header names the checkout; the strip
        // under it holds its tabs. Under the name is the status, as in the
        // agent chat: the branch and line counts are on session info.
        if let checkout {
            title = checkout.headerTitle(metadata: headerRecord?.metadata, gitStatus: gitStatus)
        }
        if isComposing || (awaitingRecord && session.record == nil) { title = Strings.Session.newChat }
        navigationItem.title = title
        headerTitle = title
        applyTitleAndStatus()

        let settings = session.settings
        avatarControl.isHidden = session.record == nil
        avatarControl.accessibilityLabel = title
        if let record = session.record {
            let metadata = record.metadata
            avatarControl.content = AvatarView.Content(
                avatar: SessionAvatar(
                    seed: record.avatarSeed,
                    isBot: record.isBot,
                    isTask: record.isTask,
                    harness: settings.bool("showHarnessIconInSessionHeader")
                        ? SessionAvatar.harness(flavor: metadata?["flavor"]?.stringValue, clientId: metadata?["client"]?["id"]?.stringValue)
                        : nil,
                    image: session.avatarImage
                ),
                style: settings.avatarStyle,
                monochrome: !model.connected || settings.avatarMonochrome
            )
        }
    }

    // MARK: Worktree tabs

    /// The chat the header speaks for: this one once it exists, the one a
    /// chat being opened was started beside until then.
    private var headerSessionId: String {
        session.record != nil ? chatId : pendingChat?.anchorSessionId ?? chatId
    }

    /// The chip that stands for the open chat: the stand-in while the chat
    /// is unnamed, its session from the moment it is not.
    private var selectedTabId: String {
        pendingChat?.sessionId ?? sessionId
    }

    /// The header's git status: the checkout of the chat it speaks for.
    private func updateGitObservation() {
        guard let git = services.gitStatus else { return }
        let id = headerSessionId
        guard id != gitSessionId else { return }
        gitSessionId = id
        // Another tab of the checkout on screen shares its status: the
        // header keeps it until the new observation answers.
        if checkout == nil { gitStatus = nil }
        gitTask.task = Task { [weak self] in
            for await status in await git.observe(sessionId: id) {
                guard let self, !Task.isCancelled else { return }
                self.gitStatus = status
                self.updateHeader()
            }
        }
        Task { await git.refresh(sessionId: id) }
    }

    private func updateCheckoutObservation() {
        let id = headerSessionId
        guard id != checkoutSessionId else { return }
        checkoutSessionId = id
        // The seed is this chat's own checkout, or on a switch the one on
        // screen.
        let seeded = seededCheckout?.id == id ? seededCheckout?.checkout : nil
        seededCheckout = nil
        if let seeded {
            checkout = seeded
            checkoutApplied = true
        }
        checkoutObservation = services.observeCheckout(id, seeded) { [weak self] checkout in
            guard let self else { return }
            self.checkout = checkout
            self.checkoutApplied = true
            self.updateHeader()
            self.updateTabStrip()
            self.opening?.check()
        }
    }

    /// `resolveWorktreeTabs`: the checkout's chats, then the ones still
    /// being opened beside them, each chat once.
    private func stripTabs(_ checkout: WorktreeCheckout) -> [ChatWorktreeTabStrip.Item] {
        let pending = WorktreeTabs.pendingBeside(pendingChats, tabIds: checkout.tabs.map(\.id))
        let resolved = WorktreeTabs.resolve(tabs: checkout.tabs, pending: pending)
        return resolved.tabs.map { tab in
            ChatWorktreeTabStrip.Item(
                id: tab.id, title: tab.title ?? Strings.Session.newChat, shimmers: tab.working,
                blocked: tab.blocked, unread: tab.unread, pending: false
            )
        } + resolved.pending.map { chat in
            ChatWorktreeTabStrip.Item(id: chat.id, title: Strings.Session.newChat, shimmers: true, blocked: false, unread: false, pending: true)
        }
    }

    /// SessionView's `showTabStrip`, inside the header, so not on a phone
    /// held sideways.
    private func updateTabStrip() {
        let shown = checkout != nil && !hidesHeader
        if let checkout {
            if tabStrip.isHidden, shown {
                tabStrip.restore(offset: inheritedStripOffset ?? Self.stripOffsets(account)[checkout.id] ?? 0)
                inheritedStripOffset = nil
            }
            tabStrip.update(items: stripTabs(checkout), selectedId: selectedTabId)
        }
        guard shown == tabStrip.isHidden else { return }
        tabStrip.isHidden = !shown
        view.setNeedsLayout()
        // In place at once, so no animation that runs next (the composer
        // growing, a bar) carries it in from nothing.
        if isShown { UIView.performWithoutAnimation { view.layoutIfNeeded() } }
    }

    /// Switching shows the tab in this screen rather than pushing one, so
    /// back still returns to the list.
    private func selectTab(_ id: String, pending: PendingChat? = nil) {
        guard id != sessionId, id != selectedTabId else { return }
        switchChat(to: id, pending: pending)
    }

    /// The screen shows another tab of its checkout in place. The header,
    /// the strip and the dock stay; only what belongs to a chat moves to
    /// the new one, and nothing of the tab left shows in it:
    /// - the old tab's rows stay until the new tab's first rows replace
    ///   them in one apply (`holdSwitch`), never a spinner between;
    /// - the new tab gets a composer of its own, reading its own draft,
    ///   attachments and picks; the old one stays in the dock until that
    ///   draft is in, then goes, writing its draft to its own chat
    ///   (`retireComposer`);
    /// - the header keeps naming the checkout, from the first frame.
    /// `pending` is a chat the strip's `+` is opening, known before the
    /// account's pending chats say so.
    private func switchChat(to id: String, pending: PendingChat? = nil) {
        guard contentInstalled, id != sessionId else { return }
        // A stand-in left once it has settled or failed is done with, as
        // when its screen goes (`didMove(toParent:)`).
        if let left = pendingChat, left.sessionId != nil || left.status == .failed {
            let chats = services.pendingChats
            Task { await chats.dismiss(id: left.id) }
        }
        MessageLiftOverlay.putBack(from: self)
        keepStripOffset()
        let leftRecord = session.record
        let leftId = chatId
        endChat()
        connectionTask?.cancel()
        awaitingRecord = false
        awaitingRecordTask.task?.cancel()
        resuming = false
        goalInFlight = nil
        questionSheet?.dismiss(animated: false)
        sessionId = id
        chatId = id
        services = Self.services(account: account, context: context, sessionId: id)
        chatAttachments = makeChatAttachments()
        TabletRoutes.record(.session(id: id), for: self)
        // Until the new tab's own projection is in (`seed`), the record
        // home holds, and its status, which its composer takes over; what
        // that projection decides (the dock's bars, the rows) stays the
        // tab left's until then. The checkout's name stays as it is.
        let home = account.homeFeed.latest
        let cached = home?.sessions.first { $0.id == id }
        session = ChatSessionState(record: cached, settings: session.settings, dataReady: session.dataReady)
        sessionStatus = cached.map { SessionComposerView.headerStatus(record: $0, now: home?.presenceNow) }
        if let pending { pendingChats[pending.id] = pending }
        let pendingChat = PendingChats.isPendingChatId(id) ? pendingChats[id] : nil
        // The checkout is the one on screen: observed again from it, so the
        // same answer changes nothing.
        seededCheckout = checkout.map { (id: pendingChat?.anchorSessionId ?? id, checkout: .some($0)) }
        holdSwitch()
        replaceComposer()
        UIView.performWithoutAnimation {
            // What it shows for the session from its first frame.
            updateComposer()
            pendingChatChanged(pendingChat)
            // Opened beside the tab left: its header reads that tab's
            // record from the start.
            if let chat = pendingChat, chat.anchorSessionId == leftId, anchorRecord == nil {
                anchorRecord = leftRecord
                anchorMetadata = leftRecord?.metadata
            }
            updateHeader()
            updateTabStrip()
            view.layoutIfNeeded()
        }
        // A store write: never on the main thread.
        let actions = account.actions
        Task.detached(priority: .userInitiated) { actions.markRead(sessionId: id) }
        account.spawnRequests.release(sessionId: id)
        // The shell keeps the sidebar's row on the tab shown.
        if let navigation = navigationController {
            navigation.delegate?.navigationController?(navigation, didShow: self, animated: false)
        }
        let generation = chatGeneration
        let seed = services.seed
        connectionTask = Task { [weak self] in
            let seed = await Task.detached(priority: .userInitiated) { seed() }.value
            guard let self, !Task.isCancelled, self.chatGeneration == generation,
                  self.context.account.session === self.account else { return }
            UIView.performWithoutAnimation {
                if let seed { self.seed(seed) }
                self.observeChat()
            }
        }
    }

    /// From a tab switch to the new tab's first rows: the old rows and the
    /// placeholder stay as they are, and nothing animates. At most
    /// `ChatOpening.limit`, after which the new tab shows what it has.
    private var switchHeld = false
    private let switchHoldTask = TaskHolder()
    /// The tab left's rows and placeholder as drawn, over them until the
    /// new tab's are drawn: both are drawn off the main thread, a frame or
    /// two after they are applied.
    private var listCover: UIView?
    private var listCoverLink: CADisplayLink?
    private var listCoverStarted: CFTimeInterval = 0

    /// Whether a tab switch still shows the tab left's rows, for tests.
    var isHoldingSwitch: Bool { switchHeld || listCover != nil || retiringComposer != nil }

    private func holdSwitch() {
        switchHeld = true
        rowsApplied = false
        // The rows on screen are the tab left's until then.
        list.isUserInteractionEnabled = false
        if listCover == nil {
            let cover = UIView(frame: view.bounds)
            cover.isUserInteractionEnabled = false
            // Opaque, so the new rows drawing under it don't show through.
            cover.backgroundColor = view.backgroundColor
            for shown in [list, placeholder] where !shown.isHidden {
                guard let drawn = shown.snapshotView(afterScreenUpdates: false) else { continue }
                drawn.frame = shown.frame
                cover.addSubview(drawn)
            }
            view.insertSubview(cover, aboveSubview: placeholder)
            listCover = cover
        }
        listCoverStarted = CACurrentMediaTime()
        listCoverLink?.invalidate()
        let link = CADisplayLink(target: self, selector: #selector(checkListCover))
        link.add(to: .main, forMode: .common)
        listCoverLink = link
        let generation = chatGeneration
        switchHoldTask.task = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(Int(ChatOpening.limit * 1000)))
            guard !Task.isCancelled, let self, self.chatGeneration == generation else { return }
            self.releaseSwitch()
        }
    }

    private func releaseSwitch() {
        guard switchHeld else { return }
        switchHeld = false
        switchHoldTask.task?.cancel()
        list.isUserInteractionEnabled = true
        // The new tab's placeholder first, so the cover waits for it too.
        UIView.performWithoutAnimation {
            updatePlaceholder()
            view.layoutIfNeeded()
        }
        checkListCover()
    }

    /// The cover goes once the new tab's rows are drawn, or the tab left's
    /// are gone from the list if it has none, in the frame they show; never
    /// after `ChatOpening.limit`.
    @objc private func checkListCover() {
        guard !switchHeld || CACurrentMediaTime() - listCoverStarted > ChatOpening.limit else { return }
        // An empty apply reaches UltraList's rows a pass later.
        let rowsDrawn = list.plans.isEmpty ? list.ultra.list.items.isEmpty : list.isDisplayReady
        let drawn = rowsDrawn && (placeholder.isHidden || placeholder.measure.isSettled)
        guard drawn || CACurrentMediaTime() - listCoverStarted > ChatOpening.limit else { return }
        listCoverLink?.invalidate()
        listCoverLink = nil
        listCover?.removeFromSuperview()
        listCover = nil
        updateHeaderBackdrop(distanceFromOldest: list.maximumVisibleMinY - list.visibleMinY)
        // The new tab's composer, if it is in, shows with them.
        if retiringComposer != nil {
            view.setNeedsLayout()
            UIView.performWithoutAnimation { view.layoutIfNeeded() }
        }
    }

    /// The new tab's composer, made for its chat as a fresh screen's is,
    /// so its draft, attachments and picks are its own. The old one keeps
    /// its place, and the dock its height, until the new one has its draft
    /// measured; both are swapped in one layout (`retireComposer`).
    private func replaceComposer() {
        let old = composer
        if retiringComposer == nil {
            retiringComposer = old
        } else {
            // Switched again before the last one was in: it never shows.
            composerReveal.catcher.removeFromSuperview()
            old.removeFromSuperview()
        }
        let next = makeComposer()
        next.composerDelegate = self
        composer = next
        composerReveal = ChatComposerReveal(composer: next)
        dock.insertSubview(next, belowSubview: retiringComposer ?? old)
        dock.addSubview(composerReveal.catcher)
        view.setNeedsLayout()
    }

    /// The new tab's composer is restored and its rows are drawn: it takes
    /// the old one's place in this layout pass, in the frame the rows show.
    /// A keyboard up stays up, on the new composer.
    private func retireComposer() {
        // A tap on it while it waited (`ChatComposerReveal`) shows it now.
        guard let old = retiringComposer, composer.isRestored, listCover == nil || composer.isTextFocused else { return }
        retiringComposer = nil
        let focused = old.isTextFocused
        if focused { composer.focus() }
        // Its pending edit is written to its own chat as it leaves.
        old.removeFromSuperview()
        old.composerDelegate = nil
    }

    /// Archiving the open tab moves the screen to its neighbour first, the
    /// tab to its left, so the chat is never seen coming apart; with no tab
    /// left the screen goes back.
    private func tabArchiving(_ archivedId: String) {
        guard let checkout, archivedId == selectedTabId else { return }
        let pending = WorktreeTabs.pendingBeside(pendingChats, tabIds: checkout.tabs.map(\.id))
        let tabs = WorktreeTabs.resolve(tabs: checkout.tabs, pending: pending).tabs
        if let neighbour = WorktreeTabs.neighbour(of: archivedId, in: tabs) {
            switchChat(to: neighbour)
        } else {
            navigationController?.popViewController(animated: true)
        }
    }

    /// Where each checkout's strip was last scrolled to, per account, so a
    /// screen on the same checkout comes back where the finger left it.
    private final class StripOffsets {
        var offsets: [String: CGFloat] = [:]
    }

    private static let stripOffsetTable = NSMapTable<AccountSession, StripOffsets>.weakToStrongObjects()

    private static func stripOffsets(_ account: AccountSession) -> [String: CGFloat] {
        stripOffsetTable.object(forKey: account)?.offsets ?? [:]
    }

    /// The strip's measured names, per account.
    private static let tabNameTable = NSMapTable<AccountSession, WorktreeTabNames>.weakToStrongObjects()

    private static func tabNames(_ account: AccountSession) -> WorktreeTabNames {
        if let names = tabNameTable.object(forKey: account) { return names }
        let names = WorktreeTabNames()
        tabNameTable.setObject(names, forKey: account)
        return names
    }

    private func keepStripOffset() {
        guard let checkout, !tabStrip.isHidden else { return }
        let table = Self.stripOffsetTable.object(forKey: account) ?? StripOffsets()
        table.offsets[checkout.id] = tabStrip.offset
        Self.stripOffsetTable.setObject(table, forKey: account)
    }

    /// Not on a phone held sideways (TabletBranches' `chatShowsCliWarning`).
    private func updateCliWarning() {
        let warning = CliVersionWarning(metadata: session.metadata, acknowledged: acknowledgedCliVersions)
        cliWarning.warning = warning
        let hidden = warning == nil || hidesHeader
        guard hidden != cliWarning.isHidden else { return }
        cliWarning.isHidden = hidden
        view.setNeedsLayout()
    }

    @objc private func dismissCliWarning() {
        guard let acknowledged = cliWarning.warning?.dismissed(in: acknowledgedCliVersions) else { return }
        acknowledgedCliVersions = acknowledged
        context.account.localSettings.acknowledgedCliVersions = acknowledged
        updateCliWarning()
    }

    /// `Math.min(260, Math.round(windowHeight * 0.35))`, as the window is now.
    private func updatePermissionListMaxHeight() {
        guard let window = view.window else { return }
        let height = PermissionFooterLayout.maxListHeight(windowHeight: window.bounds.height)
        guard height != permissionListMaxHeight else { return }
        permissionListMaxHeight = height
        scheduleMeasure()
    }

    /// The iPad's window crossed the split's width: the list docks under
    /// the bar, or floats under it again.
    private func dockChanged() {
        applyHeaderBranch()
        view.setNeedsLayout()
    }

    @objc private func openInfo() {
        guard session.record != nil else { return }
        push(.sessionInfo(id: chatId), context: context)
    }

    /// The permission modes its composer offers, for the session's profile
    /// over it (`SessionInfoViewController`).
    var permissionChoice: PermissionModeChoice? {
        composer.permissionChoice
    }

    private var isPendingChat: Bool {
        PendingChats.isPendingChatId(sessionId) && session.record == nil
    }

    // MARK: Compose

    /// The start behind an empty chat compose opened, for the tests.
    var composeStart: LegacyComposeStart? { composing }
    #if DEBUG
    /// `HAPPY_COMPOSE_TRACE`: the empty chat's frames, as new work's.
    private var composeTrace: ComposeTrace?
    #endif
    /// Where the empty chat's panel is centred: under the bar, over the dock.
    private var composeRoom: CGRect = .zero

    /// An empty chat compose opened, with no session yet.
    var isComposing: Bool {
        composing != nil && ComposeChat.isComposeId(chatId)
    }

    /// The bar's compose: an empty chat in this one's place, Back still
    /// leading home. An empty chat already here just takes the keyboard.
    func compose() {
        guard !isComposing else {
            composer.focus()
            return
        }
        let chat = LegacyChatViewController(context: context, session: account, sessionId: ComposeChat.makeId())
        ComposeNavigation.replace(self, with: chat, keyboardUp: composer.isTextFocused)
    }

    private func composeChanged() {
        guard isComposing else { return }
        updateHeader()
        updateComposeTarget()
        if contentInstalled { updateComposer() }
        showHeader(animated: true)
    }

    /// The header shown: Back alone while an empty compose chat has
    /// nothing sent; its name, status and Compose once the first send
    /// starts the session (`ConversationHeader`). A refused start is
    /// empty again.
    private var headerShown: Bool?

    private func showHeader(animated: Bool) {
        let shown = !isComposing || composing?.isStarting == true
        guard shown != headerShown else { return }
        headerShown = shown
        ConversationHeader.show(shown, title: header, items: composeItems, on: navigationItem, animated: animated)
    }

    /// What the first send makes and where it goes; while it starts the
    /// target is fixed, and once the chat is real it goes.
    private func updateComposeTarget() {
        guard let compose = composing else { return }
        if !isComposing { composeTarget.isHidden = true }
        // Made: the panel stays as it was while it goes, though the draft
        // already offers a session again.
        guard compose.sessionId == nil else { return }
        // Nothing of it until this account's computers are known, so it
        // comes in its final shape, the kinds or a session alone.
        composeTarget.isHidden = !compose.knowsComputers
        composeTarget.isLocked = compose.isStarting
        // The kinds show where a computer's Happy Agent makes more than a
        // session (`shownKinds`).
        composeTarget.setSessionKinds(compose.shownKinds, enabled: compose.enabledKinds, current: compose.kind, botName: compose.drafts.botName)
        composeTarget.showsMachine = true
        composeTarget.machine.title = compose.machineName
        composeTarget.machine.status = compose.machineStatus
        composeTarget.folder.title = compose.folderName
        // Nothing to run: the row is setup help, as home's dock had it.
        let help = compose.offersHarnessHelp
        let harness = composeTarget.harness
        harness.title = help ? Strings.Home.harnessHelp : compose.composer.choices.currentAgent.name
        harness.icon = .ionicons(help ? "help-circle-outline" : "hardware-chip-outline")
        harness.menu = help ? nil : harness.menu ?? compose.harnessMenu()
        harness.showsMenuAsPrimaryAction = !help
        harness.accessibilityLabel = help ? Strings.Home.harnessHelpLabel : Strings.Home.harnessTitle
        harness.accessibilityTraits = help ? .link : .button
        view.setNeedsLayout()
    }

    /// The keyboard a compose chat opens with, as soon as it is in the
    /// window: the composer shows at once rather than wait for its draft
    /// to be measured (`focus`), so the keyboard comes up with the push.
    private func takeComposeFocus() {
        guard composeFocusOwed, isComposing, contentInstalled, view.window != nil else { return }
        composeFocusOwed = false
        composer.focus()
        #if DEBUG
        composeTrace?.event("focus \(traceResponder)")
        #endif
    }

    /// Pushed by `KeyboardPush`: the keyboard comes up with the push, held
    /// by a stand-in until the push is over.
    private var keyboardPushed = false
    /// Built before the push, while the keyboard came (`keyboardPushWillWait`).
    private var prebuilt = false
    private var keyboardStartsDown = false

    /// An empty compose builds all but its connection while the keyboard
    /// comes, nothing moving yet, rather than in the push's first frame;
    /// the connection waits for the screen to be in its stack.
    func keyboardPushWillWait() {
        guard isComposing, !constructionStarted, !prebuilt else { return }
        prebuilt = true
        installList()
        installHeader()
        installDock()
        installButtons()
        installTabStrip()
        installKeyboardTracker()
        installComposer()
    }

    /// Laid out with the keyboard down, unless it was up already.
    func keyboardPushWillStart(keyboardUp: Bool) {
        keyboardPushed = true
        keyboardStartsDown = !keyboardUp
    }

    /// Built as the push started, this screen's keyboard wasn't listening
    /// when the notification was posted: it hears it now, the dock riding
    /// the keyboard up from where it was laid out.
    func keyboardPushStarted(_ keyboard: Notification) {
        ultraKeyboard?.hear(keyboard)
    }

    /// The session the first send started: the screen becomes its chat in
    /// place, keeping the composer, its keyboard and whatever was typed
    /// since (`becomeChat`).
    private func composeStarted(_ real: String) {
        awaitRecord()
        becomeChat(real)
        composing?.cancel()
        composing = nil
        composeTarget.dismiss()
        updateHeader()
        showHeader(animated: true)
        updatePlaceholder()
        list.revealNextSend()
    }

    /// A session this screen just made, whose row the account's home
    /// snapshot hasn't brought yet: the daemon has answered and the store
    /// confirmed it (`ensureSessionReady`), but the shared snapshot the chat
    /// reads can still be the one from before. Until the record is seen,
    /// a missing one is on its way, not deleted: the chat waits with its
    /// composer. A record seen and then gone is deleted, as is one that
    /// never comes.
    private var awaitingRecord = false
    private let awaitingRecordTask = TaskHolder()
    /// How long a missing row is on its way; shorter in tests.
    var recordWait: Duration = .seconds(15)

    private func awaitRecord() {
        awaitingRecord = true
        let wait = recordWait
        awaitingRecordTask.task = Task { [weak self] in
            try? await Task.sleep(for: wait)
            guard !Task.isCancelled, let self, self.awaitingRecord else { return }
            self.awaitingRecord = false
            self.updateHeader()
            self.updatePlaceholder()
        }
    }

    /// Whether the screen is waiting for its fresh session's row, for tests.
    var isAwaitingRecord: Bool { awaitingRecord }

    private func pendingChatChanged(_ chat: PendingChat?) {
        guard chat != pendingChat else { return }
        if chat?.anchorSessionId != pendingChat?.anchorSessionId {
            anchorMetadata = nil
            anchorRecord = nil
            anchorObservation = chat.map { chat in
                services.observeOtherSession(chat.anchorSessionId) { [weak self] state in
                    guard let self, state.record != self.anchorRecord else { return }
                    self.anchorRecord = state.record
                    self.anchorMetadata = state.metadata
                    self.updateHeader()
                    self.updatePlaceholder()
                }
            }
        }
        pendingChat = chat
        if let real = chat?.sessionId, real != chatId {
            becomeChat(real)
            // The stand-in's placeholder stays until the session's rows
            // replace it, never a spinner between.
            if contentInstalled { holdSwitch() }
        }
        updateHeader()
        updatePlaceholder()
        // The start isn't coming. It has said why, and the writing went back
        // to the chat this was opened beside, which is where the screen goes.
        if let chat, chat.status == .failed, chat.sessionId == nil {
            switchChat(to: chat.anchorSessionId)
        }
    }

    /// The machine answered: the screen becomes the chat in place. The
    /// composer is the same one, retargeted, so its text, caret and keyboard
    /// carry across (SessionView keeps it mounted through the arrival); only
    /// what it reads and sends moves to the session. The handover has written
    /// the session's draft before the record named it.
    ///
    /// The stand-in's list is empty (nothing is stored under its id), so the
    /// new chat's first rows install whole, as on a screen just opened.
    private func becomeChat(_ real: String) {
        endChat()
        chatId = real
        services = Self.services(account: account, context: context, sessionId: real)
        chatAttachments = makeChatAttachments()
        composer.retarget(ChatComposerEnvironment(sessionId: real, account: account, sender: services.sender, controls: services.controls))
        observeChat()
        scheduleMeasure()
        if view.window != nil {
            // A store write: never on the main thread.
            let actions = account.actions
            Task.detached(priority: .userInitiated) { actions.markRead(sessionId: real) }
            account.spawnRequests.release(sessionId: real)
        }
    }

    /// The strip's `+`: a sibling chat, started where the open one runs and
    /// configured like it. Its tab and screen are the person's on the press;
    /// the start runs underneath, behind any other.
    private func newTab() {
        guard let checkout, let openId = session.record?.id ?? pendingChat?.anchorSessionId,
              let launcher = ChatPendingStarts.of(account, context: context)?.launcher else { return }
        let known = checkout.tabs.map(\.id)
        Task { [weak self] in
            let chat = await launcher.open(anchorSessionId: openId, knownSessionIds: known)
            self?.selectTab(chat.id, pending: chat)
        }
    }

    private var isFixture: Bool {
        #if DEBUG || HAPPY_FIXTURES
        FixtureScenarios.isFixture(sessionId)
        #else
        false
        #endif
    }

    /// SessionView's states around the conversation: a spinner until
    /// sessions have been fetched, the deleted state once they have and
    /// this one is gone; in a session, a spinner until its messages are in
    /// and EmptyMessages if there are none.
    private func updatePlaceholder() {
        // The tab left's stays until the new tab's rows replace it.
        guard !switchHeld else { return }
        let content: ChatPlaceholderView.Content?
        var fullScreen = false
        if let record = session.record {
            if let facts, !facts.isEmpty {
                content = nil
            } else if facts?.isLoaded == true {
                content = .empty(
                    ChatEmptyState(metadata: record.metadata, createdAt: record.createdAt, now: Int64(Date().timeIntervalSince1970 * 1000)),
                    historyPager?.emptyStatus ?? .noMessages
                )
            } else {
                content = historyPager?.firstLoadFailed == true ? .loadFailed : .loading
            }
        } else if isComposing {
            // The empty chat: the composer, and where it goes.
            content = nil
        } else if awaitingRecord {
            // Just made, its row on its way: the composer stays.
            content = .loading
        } else if isPendingChat {
            // The composer stays: it is the one thing on this screen that
            // survives the chat's arrival.
            content = pendingChat.map { .pendingChat(PendingChatPlaceholderModel(queued: $0.queued, anchorMetadata: anchorMetadata)) } ?? .loading
        } else {
            content = session.dataReady ? .deleted : .loading
            fullScreen = true
        }
        if let content { placeholder.show(content) }
        placeholder.isHidden = content == nil
        list.isHidden = fullScreen
        if dock.isHidden != fullScreen {
            dock.isHidden = fullScreen
            scrim.isHidden = fullScreen
            view.setNeedsLayout()
        }
    }

    /// The bars shown above the composer, in order, with their heights.
    private var dockBars: [(view: UIView, measurable: Measurable, inset: Bool)] {
        var bars: [(view: UIView, measurable: Measurable, inset: Bool)] = []
        if !inactiveHint.isHidden { bars.append((inactiveHint, inactiveHint.barMeasurable, true)) }
        if !goalBar.isHidden { bars.append((goalBar, goalBar.barMeasurable, true)) }
        if !questionBanner.isHidden { bars.append((questionBanner, questionBanner.bannerMeasurable, true)) }
        if !rigActivity.isHidden { bars.append((rigActivity, rigActivity.barMeasurable, false)) }
        return bars
    }

    /// SessionView's input stack: InactiveArchivedHint, AgentGoalBar,
    /// AgentQuestionBanner and RigActivityBar. A bar that comes or goes moves
    /// the composer with an animation; while the reader is scrolled back they
    /// stay faded.
    private func updateDockBars() {
        let before = dockBars.map { $0.view }
        let hint = InactiveSessionHint(session: session.record, machine: session.machine)
        if let hint {
            inactiveHint.show(hint, resuming: resuming)
        }
        inactiveHint.isHidden = hint == nil
        let goal = session.record.flatMap(VisibleAgentGoal.init)
        if let goal {
            goalBar.show(goal, inFlight: goalInFlight)
        }
        goalBar.isHidden = goal == nil
        updateQuestionBanner()
        let indicators = RigActivityIndicator.indicators(session.metadata)
        rigActivity.show(indicators)
        rigActivity.isHidden = indicators.isEmpty

        let bars = dockBars
        for bar in bars { bar.view.alpha = dockDetailsVisible ? 1 : 0 }
        // Contents can change a bar's height without it coming or going.
        guard bars.map({ $0.view }) != before || !bars.isEmpty else { return }
        view.setNeedsLayout()
        if isViewLoaded && isShown {
            UIView.animate(withDuration: 0.25, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction]) {
                self.view.layoutIfNeeded()
            }
        }
    }

    /// A bar's plan came in: the dock takes the bars' heights again, moving
    /// the composer as a bar coming or going does. A bar is measured off
    /// main, so one that just came, or a new text size, shows once its plan
    /// is in.
    private func dockBarMeasured() {
        view.setNeedsLayout()
        opening?.check()
        guard isViewLoaded, isShown else { return }
        UIView.animate(withDuration: 0.25, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction]) {
            self.view.layoutIfNeeded()
        }
    }

    /// AgentQuestionBanner: the first request the chat can't show inline.
    /// An answer from another device closes the sheet here too.
    private func updateQuestionBanner() {
        let pending = AgentCommunications.pending(session.agentState)
        let fallback = pending.first(where: AgentCommunications.usesFallback)
        if let sheet = questionSheet, !pending.contains(where: { $0.id == sheet.pending.id }) {
            sheet.dismiss(animated: true)
        }
        if let fallback {
            questionBanner.show(fallback)
        }
        questionBanner.isHidden = fallback == nil
    }

    /// agentGoalActionHandler.ts: Edit asks for the new goal first; the
    /// button spins until the request is done.
    private func performGoalAction(_ action: SessionGoalAction) {
        guard goalInFlight == nil, let current = goalBar.goal?.text else { return }
        let goalAction = services.goalAction
        Task { [weak self] in
            var edited: String?
            if action == .edit {
                guard let self else { return }
                edited = await DetailAlerts.prompt(
                    Strings.AgentGoal.editGoal, nil,
                    defaultValue: current,
                    placeholder: Strings.AgentGoal.currentGoal,
                    confirmTitle: Strings.Common.save,
                    on: self
                )
            }
            guard let dispatch = VisibleAgentGoal.dispatch(action, current: current, edited: edited), let self else { return }
            self.goalInFlight = action
            self.updateDockBars()
            // Failures are only logged in happy-app; the bar stays as it was.
            try? await goalAction(dispatch.action, dispatch.objective)
            self.goalInFlight = nil
            self.updateDockBars()
        }
    }

    /// useSessionQuickActions' performResume: one at a time, spinning until
    /// it is done; a failure is an alert. The session reconnects under its
    /// own id, so the hint just goes once it is back.
    private func resume() {
        guard resumeTask == nil, let task = startResume() else { return }
        Task { [weak self] in
            do {
                _ = try await task.value
            } catch {
                if let self { DetailActionAlert.show(error, on: self) }
            }
        }
    }

    /// The resume running now, or a new one; nil without a session. Opens
    /// the session it reattached as when that is another id.
    private func startResume() -> Task<String?, Error>? {
        if let resumeTask { return resumeTask }
        guard let record = session.record else { return nil }
        let resume = services.resume
        let machine = session.machine
        resuming = true
        updateDockBars()
        let task = Task { [weak self] () async throws -> String? in
            defer {
                self?.resumeTask = nil
                self?.resuming = false
                self?.updateDockBars()
            }
            let opened = try await resume(record, machine)
            if let self, let opened, opened != self.chatId {
                self.push(.session(id: opened), context: self.context)
            }
            return opened
        }
        resumeTask = task
        return task
    }

    /// Before a send: a disconnected session that can resume is resumed
    /// first (or the resume already running is awaited), since the CLI skips
    /// what is already in the log when it reattaches. The id it came back
    /// as, or nil to send where the composer points.
    private func resumeBeforeSend() async throws -> String? {
        if resumeTask == nil, InactiveSessionHint(session: session.record, machine: session.machine)?.action != .resume {
            return nil
        }
        // The composer only logs a failed send and keeps the text; say why here.
        let started = resumeTask == nil
        do {
            return try await startResume()?.value
        } catch {
            // A resume the Resume button started shows its own alert.
            if started { DetailActionAlert.show(error, on: self) }
            throw error
        }
    }

    private func openQuestionSheet() {
        guard let pending = questionBanner.pending, case .form = pending.kind, presentedViewController == nil else { return }
        let controls = services.controls
        let sessionId = self.chatId
        let sheet = AgentQuestionSheetController(
            pending: pending,
            submit: { answers in
                try await controls.answerQuestion(sessionId: sessionId, id: pending.id, answers: answers, kind: pending.rawKind)
            },
            cancel: {
                // The agent asks again if the dismissal never lands.
                try? await controls.cancelQuestion(sessionId: sessionId, id: pending.id, kind: pending.rawKind)
            }
        )
        questionSheet = sheet
        present(sheet, animated: true)
    }

    private func dismissUnsupportedRequest() {
        guard let pending = questionBanner.pending else { return }
        let controls = services.controls
        let sessionId = self.chatId
        Task { try? await controls.cancelQuestion(sessionId: sessionId, id: pending.id, kind: pending.rawKind) }
    }

    private func updateComposer() {
        composer.update(ChatComposerState(
            session: session,
            usage: facts?.usage,
            delivery: facts?.delivery ?? [:],
            isLoaded: facts?.isLoaded ?? false,
            hasPendingQuestion: facts?.hasPendingQuestion ?? false,
            newSessionChoices: isComposing ? composing?.composer.choices : nil,
            newSessionPlaceholder: isComposing ? composing?.placeholder : nil,
            isStartingNewSession: isComposing && composing?.isStarting == true,
            newSessionTakesAttachments: isComposing && composing?.takesAttachments == true
        ))
    }

    /// Applies what the rows' derivation worked out. Refused when the list
    /// was planned for another width or text size: the next pass
    /// has the new one.
    private func applyRows(_ update: ChatRowsUpdate) -> Bool {
        if update.list != nil,
           update.width != list.contentWidth || update.text != list.traitCollection.textEnvironment {
            return false
        }
        ApplyPerf.measure(.chatList) {
            var touched = 0
            var windowReset = false
            if let facts = update.facts {
                // Before the placeholder reads its status.
                windowReset = historyPager?.receive(.init(facts)) ?? false
                self.facts = facts
                dismissAnsweredQuestions(facts)
                updatePlaceholder()
                updateComposer()
            }
            if let forms = update.questionForms { questionForms = forms }
            scheduleGraceEnd(update.graceEnd, now: update.now)
            // Before the list, which reports its scroll position as it
            // applies, and may ask for the next page.
            appliedGrows = update.grows
            reachesOldest = update.reachesOldest
            var switched = false
            if let rows = update.list {
                oldestBoundary = update.oldestBoundary
                touched += list.apply(rows, animated: rowsApplied)
                // A switched tab opens at its newest message, as a fresh one.
                if switchHeld { list.scrollToNewest(animated: false) }
                switched = switchHeld
                rowsApplied = true
            }
            if switched { releaseSwitch() }
            if windowReset {
                // History W3: the window dropped rows it showed; it is back
                // at the newest, and so is the reader.
                list.scrollToNewest(animated: false)
            }
            updateOlderEnd()
            // Each settlement checks again, once its rows are in.
            if facts?.isLoaded == true { historyPager?.check() }
            return touched
        }
        opening?.check()
        return true
    }

    /// Measures again when the first waiting message's quiet spell ends,
    /// so its status shows.
    private func scheduleGraceEnd(_ end: Int64?, now: Int64) {
        guard end != graceEnd else { return }
        graceEnd = end
        graceTask.task?.cancel()
        guard let end else { return }
        graceTask.task = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(end - now))
            guard !Task.isCancelled, let self else { return }
            self.graceEnd = nil
            self.graceTick += 1
            self.scheduleMeasure()
        }
    }

    /// Hands what the main thread decides to the rows' derivation, if it
    /// changed: the list's width and layout, and what the reader did.
    private func scheduleMeasure() {
        guard let rows else { return }
        let view = ChatRowsView(
            width: list.contentWidth,
            maxContentWidth: maxContentWidth,
            text: ChatRowText(environment: list.traitCollection.textEnvironment, words: words),
            permissionListMaxHeight: permissionListMaxHeight,
            inForeground: inForeground,
            permissionBusy: permissionBusy,
            expandedTools: expandedTools,
            diffExpanded: diffExpanded,
            copiedMessageId: copiedMessageId,
            questionDrafts: questionDrafts,
            requests: windowRequests,
            pin: pin,
            pins: pins,
            tick: graceTick,
            mermaidHeights: mermaidHeights
        )
        guard view != sentRowsView else { return }
        sentRowsView = view
        rows.update { $0.view = view }
    }

    /// Adds a page of history once the reader is within a screen of it,
    /// one page at a time.
    private func growWindow() {
        guard !list.plans.isEmpty, !reachesOldest, windowRequests.grows == appliedGrows else { return }
        windowRequests.grows += 1
        scheduleMeasure()
    }

    /// The fade behind the bar while rows are under it. A tab switch's
    /// cover keeps the tab left's until it goes.
    private func updateHeaderBackdrop(distanceFromOldest: CGFloat) {
        guard listCover == nil else { return }
        let backdrop = LegacyChatScreenLayout.headerBackdropVisible(distanceFromOldest: distanceFromOldest)
        if backdrop != headerBackdropVisible {
            headerBackdropVisible = backdrop
            headerScrim.presence = backdrop ? 1 : 0
        }
    }

    // MARK: ChatListViewDelegate

    func chatList(_ list: ChatListView, didScroll distanceFromNewest: CGFloat, distanceFromOldest: CGFloat) {
        updateHeaderBackdrop(distanceFromOldest: distanceFromOldest)
        let showButton = LegacyChatScreenLayout.showsScrollButton(distanceFromNewest: distanceFromNewest)
        if (scrollButton.alpha > 0) != showButton {
            UIView.animate(withDuration: 0.2, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction]) {
                self.scrollButton.alpha = showButton ? 1 : 0
            }
        }
        let details = !floatingDock || LegacyChatScreenLayout.dockDetailsVisible(distanceFromNewest: distanceFromNewest, currentlyVisible: dockDetailsVisible)
        if details != dockDetailsVisible { setDockDetailsVisible(details) }
        oldestDistance = distanceFromOldest
        if let historyPager, facts?.isLoaded == true {
            historyPager.check()
        } else if distanceFromOldest < list.bounds.height {
            growWindow()
        }
    }

    /// The composer's status rows and the bars above it fade, but keep
    /// their space.
    private func setDockDetailsVisible(_ visible: Bool) {
        dockDetailsVisible = visible
        composer.setDetailsVisible(visible, animated: true)
        let bars = dockBars.map { $0.view }
        UIView.animate(withDuration: 0.2, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction]) {
            for bar in bars { bar.alpha = visible ? 1 : 0 }
        }
    }

    func chatList(_ list: ChatListView, perform action: ChatRowAction) {
        switch action {
        case .copyMessage(let id, let text):
            UIPasteboard.general.string = text
            // MessageCopyButton: a tick for 1.5 s.
            copiedMessageId = id
            copiedTask.task?.cancel()
            copiedTask.task = Task { [weak self] in
                try? await Task.sleep(for: .milliseconds(1500))
                guard !Task.isCancelled, let self else { return }
                self.copiedMessageId = nil
                self.scheduleMeasure()
            }
            scheduleMeasure()
        case .toggleGroup(let id):
            windowRequests.toggles.append(id)
            scheduleMeasure()
        case .toggleTool(let id):
            if expandedTools.remove(id) == nil { expandedTools.insert(id) }
            pin = .row(id)
            pins += 1
            scheduleMeasure()
        case .openMessage(let messageId):
            push(.sessionMessage(id: chatId, messageId: messageId), context: context)
        case .openMessageFile(let messageId, let file):
            push(.sessionMessage(id: chatId, messageId: messageId, file: file), context: context)
        case .openFile(let path):
            push(.sessionFile(id: chatId, path: path), context: context)
        case .permission(let tap):
            answer(tap)
        case .questionOption(let toolId, let questionId, let option):
            guard let form = questionForms[toolId]?.form, let question = form.questions.first(where: { $0.id == questionId }) else { return }
            var state = questionDrafts[toolId] ?? ChatQuestionState(form: form)
            guard state.canInteract, !state.submitting else { return }
            state.selections.toggle(question, option: option)
            questionDrafts[toolId] = state
            scheduleMeasure()
        case .questionSubmit(let toolId):
            submitQuestion(toolId)
        case .mermaidHeight(let row, let index, let height):
            // Planned again off the main thread, only if the box grows.
            guard let kept = MarkdownLayout.mermaidHeightToKeep(
                reported: height, kept: mermaidHeights[row]?[index], scale: traitCollection.displayScale
            ) else { return }
            mermaidHeights[row, default: [:]][index] = kept
            scheduleMeasure()
        case .diffShowMore(let toolId, let chunk, let file):
            diffExpanded[toolId, default: [:]][chunk, default: []].insert(file)
            // The tool is already open. Loading more lines at the newest
            // edge should reveal them above the composer. In history, hold
            // the reader's position just as when opening a tool.
            pin = list.distanceFromNewest <= 0.5 ? .newest : .row(toolId)
            pins += 1
            scheduleMeasure()
        case .option(let title):
            let sender = services.sender
            let sessionId = self.chatId
            Task { _ = try? await sender.send(OutgoingMessage(text: title), sessionId: sessionId) }
        case .retry(let localId):
            let sender = services.sender
            Task { try? await sender.retry(localId: localId) }
        case .cancelUpload(let localId, _):
            // A picture's cross takes out that file alone; its text still goes.
            let sender = services.sender
            Task { try? await sender.discard(localId: localId) }
        case .copyMenu, .selectable, .markdownSelectable:
            // Long presses; see `chatList(_:hold:frame:at:)`.
            break
        case .openMedia, .openArtifact, .openPipelineRun, .toggleTurn, .openURL, .linkButton, .openPerson, .openCall, .react, .openSpace, .openReply:
            // Only V2 conversations show media, artifacts, turns and tool screens.
            break
        case .toggleDownload(let ref):
            chatAttachments?.toggle(ref)
        case .playAttachment(let attachment):
            // Plays as soon as its first range is here, streaming.
            guard let images = chatAttachments else { return }
            VideoOpening.shared.open(boardKey: images.download(attachment.ref)?.boardKey, from: self, failed: { [weak self] in
                let alert = UIAlertController(title: nil, message: Strings.fileUnavailable, preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: Strings.Common.ok, style: .default))
                self?.present(alert, animated: true)
            }) { images.player(attachment) }
        }
    }

    func chatList(_ list: ChatListView, hold action: ChatRowAction, frame: CGRect, at point: CGPoint, canvas: ChatPlanView?) {
        // A message lifts, Telegram's way, with Copy and Select.
        if let plan = canvas?.plan, let selection = plan.selection, let window = view.window {
            switch action {
            case .copyMenu, .markdownSelectable:
                let adapter = list.ultra
                let source = MessageLiftSource(
                    plan: plan, selection: selection,
                    canvas: { [weak adapter] in adapter?.canvas(forPlan: plan.id) },
                    setLifted: { [weak adapter] lifted in adapter?.liftedId = lifted ? plan.id : nil },
                    host: self
                )
                if MessageLiftOverlay.present(source, in: window) != nil { return }
            default:
                break
            }
        }
        switch action {
        case .copyMenu(let text):
            ChatCopyMenu.present(copying: text, anchor: frame, in: list)
        case .selectable(let text):
            copyCallout.present(copying: text, at: point, in: list)
        case .markdownSelectable(let paragraph, let markdown):
            if context.account.localSettings.markdownCopyV2 {
                push(.textSelection(text: markdown), context: context)
            } else {
                copyCallout.present(copying: paragraph, at: point, in: list)
            }
        default:
            chatList(list, perform: action)
        }
    }

    func chatList(_ list: ChatListView, selectText text: String) {
        push(.textSelection(text: text), context: context)
    }

    func chatList(_ list: ChatListView, openLink url: String) {
        guard let url = URL(string: url) else { return }
        openBrowser(url)
    }

    /// Sends a permission answer; the button pulses until it has gone.
    private func answer(_ tap: ChatPermissionTap) {
        guard permissionBusy[tap.permissionId] == nil else { return }
        permissionBusy[tap.permissionId] = tap.kind
        scheduleMeasure()
        let controls = services.controls
        let setPermissionMode = services.setPermissionMode
        let sessionId = self.chatId
        let reply = tap.reply
        Task { [weak self] in
            do {
                if reply.allow {
                    try await controls.allow(sessionId: sessionId, permissionId: tap.permissionId, mode: reply.mode, allowedTools: reply.allowedTools, decision: reply.decision, updatedInput: nil)
                } else {
                    try await controls.deny(sessionId: sessionId, permissionId: tap.permissionId, mode: reply.mode, allowedTools: reply.allowedTools, decision: reply.decision)
                }
                if let mode = reply.permissionMode { await setPermissionMode(mode) }
            } catch {
                // The buttons stay as they were, so the reader can try again.
            }
            guard let self else { return }
            self.permissionBusy[tap.permissionId] = nil
            self.scheduleMeasure()
        }
    }

    /// Sends a question form's answers. The summary shows at once; if the
    /// answer fails, the form comes back as it was.
    private func submitQuestion(_ toolId: String) {
        guard let entry = questionForms[toolId], let reply = entry.form.reply else { return }
        let (tool, form) = (entry.tool, entry.form)
        var state = questionDrafts[toolId] ?? ChatQuestionState(form: form)
        state.form = form
        guard state.canInteract, !state.submitting, state.selections.allAnswered(form.questions) else { return }
        let answers = state.selections.answers(form.questions)
        state.sent = answers
        state.submitting = true
        questionDrafts[toolId] = state
        scheduleMeasure()
        let controls = services.controls
        let sessionId = self.chatId
        Task { [weak self] in
            var failed = false
            do {
                switch reply {
                case .permission(let id):
                    let input = InlineQuestionForm.askUserQuestionInput(tool, answers: answers)
                    try await controls.allow(sessionId: sessionId, permissionId: id, mode: nil, allowedTools: nil, decision: .approved, updatedInput: input)
                case .communication(let id, let kind):
                    try await controls.answerQuestion(sessionId: sessionId, id: id, answers: InlineQuestionForm.communicationAnswers(form.questions, answers: answers), kind: kind)
                }
            } catch {
                failed = true
            }
            guard let self, var state = self.questionDrafts[toolId] else { return }
            state.submitting = false
            if failed { state.sent = nil }
            self.questionDrafts[toolId] = state
            self.scheduleMeasure()
        }
    }

    // MARK: ChatComposerDelegate

    /// Inside the composer's animation when its text grew or shrank; never
    /// animated before the screen's first frame.
    func composerDidInvalidateHeight(_ composer: any ChatComposerView) {
        view.setNeedsLayout()
        guard composer === self.composer || composer === retiringComposer else { return }
        if isShown {
            // UltraList never moves inside a UIView animation: its newest
            // inset goes on the composer's own (its default curve), so the
            // rows rise with the dock's top, not ahead of it.
            let duration = UIView.inheritedAnimationDuration
            let ultraList = list.ultra.list
            let held = ultraList.isTracking || ultraList.isDragging || ultraList.isDecelerating
            insetMotion = duration > 0 ? ChatUltraKeyboard.Change(transition: .easeInOut(duration), compensates: !held) : nil
            defer { insetMotion = nil }
            view.layoutIfNeeded()
        } else {
            UIView.performWithoutAnimation { view.layoutIfNeeded() }
        }
    }

    func composerDidChangeFocus(_ composer: any ChatComposerView) {}

    /// The session's status is the header's, under its name.
    func composerDidChangeHeaderStatus(_ composer: any ChatComposerView) {
        guard composer === self.composer else { return }
        sessionStatus = composer.headerStatus
        applyTitleAndStatus()
    }

    /// The draft is restored: the composer shows at the height laid out
    /// for it, now. A report for the chat before a retarget isn't this
    /// one's.
    func composerDidRestore(_ composer: any ChatComposerView, generation: Int) {
        guard composer === self.composer, generation == composer.restoreGeneration else { return }
        if retiringComposer != nil {
            view.setNeedsLayout()
            UIView.performWithoutAnimation { view.layoutIfNeeded() }
        }
        view.layoutIfNeeded()
        composerReveal.restored(generation: generation)
        opening?.check()
        // During a `KeyboardPush` the composer waits for the push's end.
        if !keyboardPushed { takeComposeFocus() }
    }

    /// Telegram's send: at the newest message it flies in from the
    /// composer; further up, `didSend` scrolls down to it instead.
    func composerWillSend(_ composer: any ChatComposerView, from card: AgentInputCardView) {
        guard composer === self.composer, !isComposing, ChatSendFlight.flies(distance: list.distanceFromNewest) else { return }
        list.ultra.flight = ChatSendFlight(source: ChatSendFlight.source(from: card, in: view), host: view, message: nil)
    }

    func composer(_ composer: any ChatComposerView, didSend localId: String) {
        // A send from the tab left is its own chat's.
        guard composer === self.composer else { return }
        // The first send made the session: this screen is its chat now.
        if let compose = composing, isComposing, let real = compose.sessionId {
            composeStarted(real)
            return
        }
        list.ultra.flight?.identify(localId)
        list.revealNextSend()
        // A message sent while the agent waits on questions answers them:
        // once it is delivered, the forms are dismissed (SessionView's
        // handleSend), so the agent reads the text as the reply.
        let pending = AgentCommunications.pending(session.agentState)
        if !pending.isEmpty {
            questionsToDismiss[localId] = pending
        }
    }

    private func dismissAnsweredQuestions(_ facts: ChatSnapshotFacts) {
        guard !questionsToDismiss.isEmpty else { return }
        let controls = services.controls
        let sessionId = self.chatId
        for (localId, communications) in questionsToDismiss {
            if case .failed = facts.delivery[localId] {
                questionsToDismiss[localId] = nil
                continue
            }
            let delivered = facts.delivery[localId] == nil && facts.storedLocalIds.contains(localId)
            guard delivered else { continue }
            questionsToDismiss[localId] = nil
            Task {
                for communication in communications {
                    try? await controls.cancelQuestion(sessionId: sessionId, id: communication.id, kind: communication.rawKind)
                }
            }
        }
    }

    // MARK: Actions

    @objc private func scrollToNewest() {
        list.scrollToNewest(animated: true)
    }

    @objc private func didEnterBackground() {
        inForeground = false
        // Coming back to an idle session should not land on a wall of
        // expanded tool calls.
        windowRequests.backgrounds += 1
        scheduleMeasure()
    }

    @objc private func willEnterForeground() {
        inForeground = true
        scheduleMeasure()
    }
}

extension LegacyChatViewController: ChatAttachmentProviding {}

/// Cancels the feed when the screen goes away.
private final class TaskHolder {
    var task: Task<Void, Never>?

    deinit {
        task?.cancel()
    }
}

/// The fade behind the dock that lets messages scroll under it
/// (AgentContentView's LinearGradient).
final class ChatScrimView: UIView {
    override class var layerClass: AnyClass { CAGradientLayer.self }

    /// The docked layout's backdrop under the dock: the screen's ground,
    /// solid, where the list used to stop.
    var isBackdrop = false {
        didSet { if isBackdrop != oldValue { update() } }
    }

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        update()
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self]) { (self: Self, _) in
            self.update()
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    private func update() {
        guard let gradient = layer as? CAGradientLayer else { return }
        backgroundColor = isBackdrop ? UIColor(Palette.surface) : nil
        guard !isBackdrop else {
            gradient.colors = nil
            return
        }
        let dark = traitCollection.userInterfaceStyle == .dark
        let base: UIColor = dark ? .black : .white
        let stops: [CGFloat] = dark ? [0, 0.20, 0.66] : [0, 0.18, 0.74]
        gradient.colors = stops.map { base.withAlphaComponent($0).cgColor }
        gradient.locations = [0, 0.42, 1]
    }
}

/// ChatList's jump-to-newest button: a 32 pt circle with a hairline ring.
final class ChatScrollButton: UIControl {
    private let icon = UIImageView(image: .icon(.octicons("arrow-down"), size: 14))

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = UIColor(Palette.surface).withAlphaComponent(0.9)
        layer.borderWidth = 1
        layer.shadowOffset = CGSize(width: 0, height: 1)
        layer.shadowRadius = 2
        layer.shadowOpacity = 0.1
        icon.tintColor = UIColor(Palette.text)
        icon.contentMode = .center
        addSubview(icon)
        accessibilityLabel = "Scroll to bottom"
        accessibilityTraits = .button
        updateColors()
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self]) { (self: Self, _) in
            self.updateColors()
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        layer.cornerRadius = bounds.height / 2
        icon.setLayoutFrame(bounds)
    }

    override var isHighlighted: Bool {
        didSet { backgroundColor = UIColor(Palette.surface).withAlphaComponent(isHighlighted ? 0.7 : 0.9) }
    }

    private func updateColors() {
        layer.borderColor = UIColor(Palette.legacyDivider).resolvedColor(with: traitCollection).cgColor
        layer.shadowColor = UIColor(Palette.shadow).resolvedColor(with: traitCollection).cgColor
    }
}
#if DEBUG
extension LegacyChatViewController: ComposeTraced {
    var traceResponder: String {
        func card(_ view: UIView) -> AgentInputCardView? {
            if let card = view as? AgentInputCardView { return card }
            return view.subviews.lazy.compactMap(card).first
        }
        guard contentInstalled, let card = card(composer) else { return "none" }
        return card.textView.isFirstResponder ? "composer" : "none"
    }
    var traceComposer: UIView? { contentInstalled ? composer : nil }
    var tracePanel: UIView? { isComposing ? composeTarget : nil }
    var traceRoom: (top: CGFloat, bottom: CGFloat) { (composeRoom.minY, composeRoom.maxY) }
}
#endif
#endif
