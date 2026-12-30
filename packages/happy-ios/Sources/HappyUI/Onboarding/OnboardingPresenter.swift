#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// Projects this connection's walk over home. A new home adopts the same driver.
/// A pairing whose computer is still being set up walks its one step here
/// too (`SetupWait`): Continue setup on your computer, until it says so.
/// A Cloud walk can hand inference off at its final computer step and
/// use the same waiting screen until the desktop finishes.
@MainActor
final class OnboardingPresenter {
    private let session: Session
    private let context: AppContext
    private let id: String
    private var driver: OnboardingDriver { session.onboarding }
    private weak var home: UIViewController?
    private weak var navigation: OnboardingNavigationController?
    private var cover: OnboardingCoverView?
    private var foreground: NSObjectProtocol?
    private var shown: Shown?
    private struct Shown {
        let gate: String
        let stance: OnboardingPlan.Stance
        let optional: Bool
        let done: Bool
    }

    struct Join {
        let joined, profiled: Bool
        var onboarding: Onboarding?
        var revision: UUID?
        /// Set up in Happy Cloud's onboarding chat.
        var chatted = false
    }
    static var joins: [String: Join] = [:]
    /// Servers, by origin, whose onboarding chat was just completed here
    /// (`CloudOnboardingChatViewController`): the chat was their walk.
    static var chatted: Set<String> = []
    /// This server was set up in the onboarding chat: it opens on its
    /// Chief of Staff's conversation straight from the chat, with no Meet
    /// your Chief of Staff page between (Kirill, 2026-12-19), home covered
    /// until it is there.
    private var chatted = false
    /// The Chief of Staff's first prompt is on its way, for `chatted`.
    private var starting = false
    /// The cover waits for the conversation landed under it to draw its history.
    private var holding = false
    static var serverPictures: [String: Data] = [:]
    static var created: Set<String> = []

    init(session: Session, context: AppContext, id: String, home: UIViewController) {
        self.session = session
        self.context = context
        self.id = id
        self.home = home
        // Closed over a step that blocks: back in front, so are its steps.
        foreground = NotificationCenter.default.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, self.driver.presenter === self else { return }
                if self.driver.flow.closed { self.driver.send(.opened()) }
                if self.session.isCloud { Task { try? await self.driver.read() } }
            }
        }
    }

    isolated deinit {
        foreground.map(NotificationCenter.default.removeObserver)
        cover?.removeFromSuperview()
        if driver.presenter == nil { driver.send(.shown(.other)) }
    }

    func homeWillAppear() {
        guard driver.presenter !== self, let home else { return }
        driver.presenter = nil
        driver.send(.shown(.other))
        let join = Self.joins.removeValue(forKey: id).flatMap { $0.revision == driver.revision ? $0 : nil }
        if let onboarding = join?.onboarding { driver.seed(onboarding) }
        if join?.chatted == true {
            chatted = true
            // Never longer than this: a server that says nothing owes nothing.
            Task { [weak self] in
                try? await Task.sleep(for: .seconds(10))
                guard let self, chatted, !starting else { return }
                chatted = false
                uncover()
                render()
            }
        }
        // A walk left under way: the cover from home's first frame, not home.
        let resumed = session.isCloud && OnboardingCache.walking(id)
        driver.send(.opened(joined: join?.joined == true, profiled: join?.profiled == true, resumed: resumed))
        driver.presenter = self
        coverHome()
    }

    /// Covers home while a step is about to come up over it, so home is
    /// never glimpsed first; for no longer than 3 seconds, or 6 while the
    /// gates are still to be read (a launch into a walk under way). Its
    /// header follows the steps' rule (`OnboardingCoverView`).
    func coverHome() {
        guard cover == nil, driver.presenter === self, driver.flow.covered || chatted, let home,
              let host = home.view.window ?? home.navigationController?.view ?? home.view else { return }
        let cover = OnboardingCoverView(context: context, home: home)
        cover.frame = host.bounds
        cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        cover.layer.zPosition = 1000
        host.addSubview(cover)
        self.cover = cover
        let wait: Duration = driver.flow.onboarding == nil ? .seconds(6) : .seconds(3)
        Task { [weak self, weak cover] in
            try await Task.sleep(for: wait)
            if let self, let cover, self.cover === cover, driver.presenter === self { driver.send(.settled) }
        }
    }

    func homeAppeared() {
        if let cover, let window = home?.view.window, cover.superview !== window {
            cover.frame = window.bounds
            window.addSubview(cover)
        }
        driver.send(.shown(.home))
        driver.followSetup()
    }

    func homeDisappearing() {
        if navigation == nil, driver.presenter === self { driver.send(.shown(.other)) }
    }

    func render() {
        let flow = driver.flow
        // From the chat: home stays covered until the Chief of Staff's conversation is there.
        if !flow.covered, !(chatted && flow.pinned == nil), !starting, !holding { uncover() }
        guard let home, flow.top != .other else { return }
        if let onboarding = flow.onboarding, session.isCloud {
            Analytics.shared.onboardingRead(onboarding, connection: id)
            givePicture(onboarding)
        }
        guard home.presentedViewController === navigation, let stack = home.navigationController, stack.topViewController === home else { return }
        if case .landing(let agent) = flow.screen {
            // Its first prompt held back: the Chief of Staff's page comes
            // first (the render `landed` sets off), and its Start lands.
            if driver.chiefIntro != nil {
                driver.send(.landed)
                driver.send(.settled)
                return
            }
            // From the chat: the cover fades off the conversation once its history is drawn.
            let fromChat = chatted
            chatted = false
            if fromChat { land(agent, stack: stack) { [weak self] in self?.uncover() } } else { land(agent, stack: stack) }
            driver.send(.landed)
            driver.send(.settled)
            return close()
        }
        if driver.chiefIntro != nil, chatted, flow.pinned == nil, flow.screen == .away { return startDirectly() }
        if let chief = driver.chiefIntro, flow.pinned == nil, flow.screen == .away { return introduce(chief, home: home) }
        // From the chat with nothing owed: the cover goes once the gates are read.
        if chatted, flow.screen == .away, flow.onboarding?.finished == true, flow.pinned == nil, !starting { chatted = false; uncover() }
        guard flow.pinned != nil else { return close() }
        navigation?.view.isUserInteractionEnabled = flow.screen == .walking
        guard let onboarding = flow.onboarding, let plan = flow.plan, let gate = plan.current, let stance = plan.stance else { return }
        // Connect your AI's list is read while the steps before it show.
        let inference = { (gate: OnboardingGate) in if case .inference = gate.kind { true } else { false } }
        if session.isCloud, !inference(gate), plan.gates.contains(where: inference) { OnboardingInferenceViewController.prefetch(session) }
        // And the card bonus, for what Add a card and Add credit say credit buys.
        if plan.gates.contains(where: \.isPayment) { OnboardingCardViewController.prefetch(session) }
        // An in-flight handoff keeps the same gate ID when the server
        // releases its requirement. Replace the notice to update its exit.
        let mayExit = gate.id == Onboarding.setupGate && !onboarding.continueOnDesktop && onboarding.desktopHandoff?.canExitWait == true
        let next = Shown(gate: gate.id, stance: stance, optional: gate.requirement == .optional || mayExit, done: plan.currentDone)
        if let navigation, let top = navigation.viewControllers.first, next.gate == shown?.gate, next.stance == shown?.stance,
           next.optional == shown?.optional, next.done || shown?.done == false {
            if let screen = top as? OnboardingNoticeViewController, stance != .act { screen.show(notice(for: gate, plan: plan)) }
            if next.done != shown?.done, next.done, let step = top as? any OnboardingStepScreen {
                step.showDone { [weak self] in self?.continued(gate) }
            }
            dressed(top)
            shown = next
        } else {
            let screen = dressed(screen(for: gate, plan: plan, onboarding: onboarding))
            shown = next
            put(screen, over: home)
            if session.isCloud { Analytics.shared.gateShown(gate, stance: stance, connection: id) }
        }
    }

    /// `screen` as the walk's one page: in place of the one shown, else
    /// presented over home.
    private func put(_ screen: UIViewController, over home: UIViewController) {
        if let navigation {
            navigation.view.endEditing(true)
            navigation.setViewControllers([screen], animated: true)
        } else {
            let navigation = OnboardingNavigationController(rootViewController: screen, context: context)
            navigation.modalPresentationStyle = .fullScreen
            AppCoordinator.applyAppearance(to: navigation.navigationBar)
            self.navigation = navigation
            home.present(navigation, animated: false) { [weak self] in
                guard let self, driver.presenter === self else { return }
                driver.send(.shown(.walk))
                driver.send(.settled)
            }
        }
    }

    /// The person's own Chief of Staff's conversation, pushed on home.
    /// `drawn`: once its transcript is up (or 3 s at most), for the cover to go then.
    private func land(_ agent: String, stack: UINavigationController, drawn: (@MainActor () -> Void)? = nil) {
        let row = session.snapshot.allRows.first { $0.agentId == agent } ?? session.home.allRows.first { $0.agentId == agent }
        session.warm.tap(agent)
        let chat = ChatViewController(session: session, agentId: agent, title: row?.label ?? session.chiefName, spaceId: row?.spaceId, intro: nil)
        if let drawn {
            holding = true
            var once = false
            let go = { [weak self] in if !once { once = true; self?.holding = false; drawn() } }
            chat.onDrawn = go
            Task { try? await Task.sleep(for: .seconds(3)); go() }
        }
        stack.pushViewController(chat, animated: navigation == nil && cover == nil)
        driver.send(.shown(.other))
    }

    /// The walk's last page, Meet your Chief of Staff, once onboarding is
    /// finished and its first prompt not sent: in the last step's place,
    /// or over home on a later launch. Its Start sends the prompt, then
    /// its conversation opens and the page goes.
    private func introduce(_ chief: Onboarding.ChiefOfStaff, home: UIViewController) {
        navigation?.view.isUserInteractionEnabled = true
        let mark = chiefMark(chief)
        if let screen = navigation?.viewControllers.first as? OnboardingChiefViewController { return screen.show(mark) }
        let screen = OnboardingChiefViewController(context: context, mark: mark, images: session.images, chief: session.chiefName)
        screen.start = { [weak self, weak screen] in
            guard let self, let screen else { return }
            await start(from: screen)
        }
        shown = nil
        put(dressed(screen), over: home)
    }

    /// The bot's own photo where its row is read and has one; else Happy
    /// Cloud's default picture.
    private func chiefMark(_ chief: Onboarding.ChiefOfStaff) -> Row.Mark {
        let row = chief.agentId.flatMap { agent in session.snapshot.allRows.first { $0.agentId == agent } }
        if let mark = row?.mark, case .image = mark { return mark }
        return .happy
    }

    /// From the chat: the Chief of Staff's first prompt goes at once, and
    /// its conversation is put under the cover, which then fades. A failure
    /// shows Meet your Chief of Staff with its Start, as ever.
    private func startDirectly() {
        guard !starting else { return }
        starting = true
        Task { [weak self] in
            guard let self else { return }
            let agent = try? await driver.startChiefOfStaff()
            starting = false
            chatted = false
            guard driver.presenter === self, let stack = home?.navigationController else { return uncover() }
            guard let agent else { return render() }
            // The cover goes once the conversation has drawn its history: never an empty frame.
            land(agent, stack: stack) { [weak self] in self?.uncover() }
            close()
        }
    }

    /// The cover goes, fading over what is under it.
    private func uncover() {
        guard let cover else { return }
        self.cover = nil
        OnboardingChatMotion.fade(OnboardingChatLayout.Motion.reveal) { cover.alpha = 0 } then: { cover.removeFromSuperview() }
    }

    private func start(from screen: OnboardingChiefViewController) async {
        let agent: String
        do { agent = try await driver.startChiefOfStaff() }
        catch is CancellationError { return }
        catch { return screen.say(Strings.CloudOnboarding.chiefStartFailed(chief: session.chiefName)) }
        guard driver.presenter === self, let stack = home?.navigationController, navigation?.viewControllers.first === screen else { return }
        land(agent, stack: stack)
        close()
    }

    @discardableResult
    private func dressed(_ screen: UIViewController) -> UIViewController {
        // A required step still blocks this server. Another server may be
        // available in the directory even when the switcher has one entry.
        screen.navigationItem.hidesBackButton = true
        if session.isCloud, screen is any OnboardingStepScreen, screen.navigationItem.rightBarButtonItem == nil,
           context.account.cloudDirectory?.entries.isEmpty == false {
            let servers = UIAction(title: Strings.CloudConnect.serversTitle, image: UIImage(systemName: "server.rack")) { [weak screen, context] _ in
                guard let screen, screen.navigationController?.topViewController === screen,
                      screen.presentedViewController == nil else { return }
                AccountAdding.servers(context: context, from: screen)
            }
            screen.navigationItem.rightBarButtonItem = StartMenu.helpButton(from: screen, identifier: "cloud-step-more", actions: [servers])
        }
        return screen
    }

    private func close() {
        guard let navigation else { return }
        self.navigation = nil
        shown = nil
        // A redeemed optional grant can finish with a relay error still
        // over the walk. Dismiss the whole walk from its presenting home.
        if let home, home.presentedViewController === navigation { home.dismiss(animated: true) }
        else { navigation.dismiss(animated: true) }
    }

    // MARK: Screens

    private func screen(for gate: OnboardingGate, plan: OnboardingPlan, onboarding: Onboarding) -> UIViewController {
        let screen = unmarked(for: gate, plan: plan, onboarding: onboarding)
        if session.isCloud, let screen = screen as? CloudFullscreenViewController {
            screen.onboardingGate = AnalyticsEvent.OnboardingGate(gate)
        }
        return screen
    }

    /// Continue on a gate done while it shows: the walk goes past it.
    private func continued(_ gate: OnboardingGate) {
        if session.isCloud { Analytics.shared.controlUsed(.gateContinue, on: .gate(.init(gate))) }
        driver.send(.leave(gate.id))
    }

    /// A gate's Skip for now, as the catalog names it.
    private static func skip(_ gate: AnalyticsEvent.OnboardingGate) -> AnalyticsEvent.Control {
        switch gate {
        case .profile: .gateProfileSkip
        case .computer: .gateComputerSkip
        case .mobileApp: .gateMobileAppSkip
        case .inference: .gateInferenceSkip
        case .plugins: .gatePluginsSkip
        case .teammates: .gateTeammatesSkip
        case .paymentMethod: .gatePaymentMethodSkip
        case .payment: .gatePaymentSkip
        case .unknown: .skip
        }
    }

    private func unmarked(for gate: OnboardingGate, plan: OnboardingPlan, onboarding: Onboarding) -> UIViewController {
        let optional = gate.requirement == .optional
        let step: any OnboardingStepScreen
        switch plan.stance == .act ? gate.kind : .unknown {
        case .profile: return profileScreen(gate)
        case .inference:
            step = OnboardingInferenceViewController(context: context, session: session, handle: serverName, optional: plan.skippable)
        case .plugins(let plugins):
            step = OnboardingPluginsViewController(context: context, session: session, plugins: plugins, optional: optional)
        case .notifications:
            step = OnboardingNotificationsViewController(context: context, session: session, appStore: Self.appStore(onboarding), optional: optional,
                                                         off: driver.notifications == .denied)
        case .teammates:
            step = OnboardingTeammatesViewController(context: context, session: session, handle: serverName, optional: optional, web: web)
        case .paymentMethod:
            step = OnboardingCardViewController(context: context, session: session, optional: optional, skippable: plan.skippable)
        case .payment(let payment):
            step = OnboardingCreditViewController(context: context, session: session, payment: payment, optional: optional, skippable: plan.skippable)
        case .setup where !session.isCloud || (!onboarding.continueOnDesktop && onboarding.desktopHandoff?.canExitWait == true):
            // A local pairing or an optional Cloud wait may be left without
            // approving a device or marking the server setup complete.
            let screen = OnboardingNoticeViewController.setupWait(context: context)
            screen.secondary?.action = { [driver] in driver.send(.exit) }
            return screen
        case .setup:
            return OnboardingNoticeViewController.setupHeld(context: context)
        case .computerSignIn:
            return OnboardingNoticeViewController.setupHeld(context: context, computerSession: session)
        // Passed over on a phone (`OnboardingPlan.passesOver`), or one this app can't show.
        case .computer, .mobileApp, .unknown:
            let screen = OnboardingNoticeViewController(context: context, notice: notice(for: gate, plan: plan))
            screen.onPrimary = { [weak screen, driver] in
                // Update opens the App Store; Check again reads the gates again.
                if let place = screen?.analyticsPlace { Analytics.shared.controlUsed(plan.stance == .update ? .open : .retry, on: place) }
                if plan.stance == .update { await UIApplication.shared.open(Self.appStore(onboarding)); return }
                screen?.say(nil)
                do { try await driver.read() }
                catch { let words = await Strings.Connectivity.diagnosed(error); screen?.say(words) }
            }
            return screen
        }
        step.secondary?.isHidden = !plan.skippable
        step.secondary?.action = { [weak step, driver] in
            if let place = step?.analyticsPlace { Analytics.shared.controlUsed(Self.skip(.init(gate)), on: place) }
            do { try await driver.read(skipping: gate) }
            catch { step?.say(Strings.CloudOnboarding.couldntSkip) }
        }
        if plan.currentDone { step.showDone { [weak self] in self?.continued(gate) } }
        return step
    }

    /// What holds the person, in desktop's words.
    private func notice(for gate: OnboardingGate, plan: OnboardingPlan) -> OnboardingNoticeViewController.Notice {
        typealias Text = Strings.CloudOnboarding
        let step = Text.step(gate)
        return switch plan.stance {
        case .update?: .init(scene: .magicWand, title: Text.updateTitle, body: Text.updateBody, primary: Text.updateAction)
        case .unavailable?: .init(scene: .snail, title: Text.notReadyTitle, body: Text.notReadyBody(step), primary: Text.checkAgain)
        default: .init(scene: .owl, title: Text.waitingTitle, body: Text.waitingBody(step, owners: plan.owners), primary: Text.checkAgain)
        }
    }

    /// Create your profile: the name and any picture in one step, prefilled
    /// with what the server has (another device may have saved it).
    private func profileScreen(_ gate: OnboardingGate) -> UIViewController {
        let session = session
        let client = session.client
        let id = id
        let screen = CloudProfileViewController(
            context: context, handle: serverName, prefill: CloudScreens.appleName,
            seed: context.account.agentConnections.placeholderSeed(for: id) ?? id
        ) { name, photo in
            let profile = try await client.profile()
            // Saved even when it is the name the server suggested: the
            // save is what completes the gate, as Create your profile on
            // the way in and Android's step save it.
            _ = try await client.renameProfile(name, email: profile.email, version: profile.version)
            CloudScreens.savedName()
            guard let photo else { return true }
            return (try? await client.setProfilePhoto(photo, contentType: "image/jpeg")) != nil
        }
        screen.finished = { [weak self] photoSaved in
            guard let photoSaved else { return }
            // The name is the server's now: the gate is done, though the
            // walk passes it on its own record whatever a read says.
            Analytics.shared.gateDone(gate, connection: id)
            if !photoSaved { CloudScreens.photoNotePending = true }
            try? await session.onboarding.read()
            self?.driver.send(.leave("profile"))
        }
        // Apple's name from this sign-in, else the profile's or the server's suggestion.
        if CloudScreens.appleName == nil {
            Task { [weak screen] in
                guard let suggested = (try? await client.profile())?.name, let screen, screen.nameField.text.text?.isEmpty != false else { return }
                screen.nameField.text.text = suggested
                screen.edited()
            }
        }
        return screen
    }

    /// The picture Create your server was given becomes the server's once
    /// its creator's profile is saved (desktop's order), sent once.
    private func givePicture(_ onboarding: Onboarding) {
        let membership = context.account.agentConnections.membership(for: id)
        let key = membership.map { $0.accountID + ":" + $0.serverID } ?? session.server
        guard let key, let picture = Self.serverPictures[key],
              driver.flow.passed.contains("profile") || onboarding.gate("profile")?.status == .done else { return }
        Self.serverPictures[key] = nil
        let client = session.client
        Task { try? await client.setServerPicture(picture, contentType: "image/jpeg") }
    }

    // MARK: Words

    /// The server as its team names it, as desktop's steps say it: its
    /// display name, else its name; another server, as the app names it.
    private var serverName: String {
        OnboardingCache.title(id) ?? session.server.flatMap(OnboardingCache.title) ?? HappyCloud.serverName(session.server)
            ?? (session.computerName.isEmpty ? Strings.CloudOnboarding.yourServer : session.computerName)
    }

    /// The App Store page the server names, else Happy's.
    private static func appStore(_ onboarding: Onboarding) -> URL {
        if case .mobileApp(let app)? = onboarding.gate("mobileApp")?.kind, let url = app.appStoreUrl.flatMap(URL.init(string:)) { return url }
        return URL(string: "https://apps.apple.com/us/app/happy-claude-code-client/id6748571505")!
    }

    /// The server in the web app.
    private var web: URL? {
        HappyCloud.serverName(session.server).flatMap { URL(string: "https://\($0).\(HappyCloud.web)/") }
    }
}

/// The flow's navigation: home's switcher as each step's title, centred
/// as on an iPhone's home, so the person sees which server they are
/// onboarding and can switch to another or add one. Only while the phone
/// has another account (`OnboardingHeader`): a first server's walk has no
/// title, and the title comes and goes as accounts do. A page pushed on a
/// step (a plugin's page) has its own title there instead. As the bar's
/// title it draws its own glass, so its menu grows from and goes back
/// into that glass's capsule (`AccountSwitcherButton.capsulePreview`).
/// Laid over the bar outside it instead, the face went missing for a
/// second after its menu closed.
final class OnboardingNavigationController: UINavigationController, UINavigationControllerDelegate, AccountAddingFlow {
    private let context: AppContext
    private var header: OnboardingHeaderTitle?
    var switcher: AccountSwitcher? { header?.switcher }
    /// Whether the steps' title is the switcher (`OnboardingHeader`).
    var showsHeader: Bool { header?.shows ?? false }

    init(rootViewController: UIViewController, context: AppContext) {
        self.context = context
        super.init(rootViewController: rootViewController)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { topOrientations }

    override func viewDidLoad() {
        super.viewDidLoad()
        delegate = self
        header = OnboardingHeaderTitle(context: context, navigation: self) { $0 is CloudStageViewController }
    }

    override func setViewControllers(_ viewControllers: [UIViewController], animated: Bool) {
        viewControllers.forEach { header?.entitle($0) }
        super.setViewControllers(viewControllers, animated: animated)
    }

    func navigationController(_ navigationController: UINavigationController, willShow viewController: UIViewController, animated: Bool) {
        header?.entitle(viewController)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        header?.layout()
    }
}

/// An onboarding screen that can say what went wrong under its words.
@MainActor
protocol OnboardingStepScreen: CloudStageViewController {
    func say(_ problem: String?)
    /// Its gate is done while it is on screen: Continue leaves it.
    func showDone(_ leave: @escaping @MainActor () -> Void)
}

extension OnboardingStepScreen {
    /// Continue in the step's action's place; Skip for now goes.
    func showDone(_ leave: @escaping @MainActor () -> Void) {
        primary.title = Strings.CloudOnboarding.continueAction
        primary.isHidden = false
        primary.isEnabled = true
        primary.action = { leave() }
        secondary?.isHidden = true
        relayout()
    }
}

/// One onboarding screen that asks nothing typed: its scene, what it says,
/// its action, and an optional quieter one (Skip for Now).
final class OnboardingNoticeViewController: CloudStageViewController, OnboardingStepScreen {
    struct Notice: Equatable {
        var scene: StateScene
        var title: String
        var body: String
        var primary: String
        var secondary: String?
    }

    /// An explicit legacy sign-in link at a required wait must still use
    /// this login's approval and binding checks. No code is requested here.
    private(set) weak var computerSession: Session?
    var onPrimary: (() async -> Void)?
    /// Where Open Happy on your computer has its TV and title, for a step
    /// that puts its own there (`setupWait`); nil: under the bar.
    private var anchor: StartViewController.Reference?

    override var letterAnchors: (art: CGRect, title: CGFloat)? {
        anchor?.hero(in: view, bar: navigationController?.navigationBar)
    }
    override var artSide: CGFloat { anchor == nil ? super.artSide : letterAnchors?.art.width ?? super.artSide }
    /// The block centred on the screen, not where the first screen has its mark.
    private var centred = false
    override var anchorsToStart: Bool { centred ? false : super.anchorsToStart }

    init(context: AppContext, notice: Notice, play: StateSceneView.Play = .onAppear) {
        super.init(context: context, scene: notice.scene, title: notice.title, body: notice.body, primary: notice.primary, secondary: notice.secondary, play: play)
        raisesHeader = true
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "onboarding-notice"
        anchor?.install(in: view)
        primary.accessibilityIdentifier = "onboarding-primary"
        primary.titles = [Strings.CloudOnboarding.continueAction]
        secondary?.accessibilityIdentifier = "onboarding-secondary"
        primary.action = { [weak self] in await self?.onPrimary?() }
    }

    /// New words in place (who the person waits for).
    func show(_ notice: Notice) {
        titleLabel.string = notice.title
        bodyLabel.string = notice.body
        relayout()
    }

    func say(_ problem: String?) { warn(problem) }

    /// Continue setup on your computer (`SetupWait`), a pairing's: nothing
    /// to do here but wait, so no action of its own, only the way past it,
    /// Open anyway.
    static func setupWait(context: AppContext) -> OnboardingNoticeViewController {
        typealias Text = Strings.SetupWait
        let screen = OnboardingNoticeViewController(context: context, notice: .init(scene: .tv, title: Text.title, body: Text.body, primary: "",
                                                                                    secondary: Text.openAnyway), play: .still)
        screen.keepsActionRoom = false
        screen.primary.isHidden = true
        // The TV and title where the pairing and Open Happy on your
        // computer have theirs, so the three read as one; the TV still.
        let anchor = StartViewController.Reference()
        screen.anchor = anchor
        screen.header = .letter
        return screen
    }

    /// Continue setup on your computer, Happy Cloud's: held until the
    /// desktop finishes, so nothing to press and no Skip; the TV and its
    /// words in the middle (Steve, 2026-12-15).
    static func setupHeld(context: AppContext, computerSession: Session? = nil) -> OnboardingNoticeViewController {
        typealias Text = Strings.SetupWait
        let screen = OnboardingNoticeViewController(context: context, notice: .init(scene: .tv, title: Text.title, body: Text.body, primary: ""), play: .still)
        screen.keepsActionRoom = false
        screen.primary.isHidden = true
        screen.computerSession = computerSession
        screen.centred = true
        return screen
    }
}
#endif
