#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// Projects this connection's walk over home. A new home adopts the same driver.
/// A pairing whose computer is still being set up walks its one step here
/// too (`SetupWait`): Continue setup on your computer, until it says so.
/// So does a Happy Cloud server the person chose to set up on their
/// computer (Connect your AI's Set up AI on your computer), until the
/// server's onboarding is finished there or the person chooses Continue on
/// this phone, which brings the server's own steps back.
///
/// Once a Happy Cloud server's walk is done on the phone (nothing left to
/// show, finishing, or landing), Setup desktop app comes last, while the
/// server's offer stands (`SetupDesktopOffer`): Happy Cloud's instructions
/// (`InstallDesktopViewController`, `.cloud`) in the walk's place, or over
/// home when there was nothing to walk. Skip for now and Happy Desktop's
/// sign-in approved here both answer it, and the walk ends as it would
/// have (home, or the chat it lands on).
@MainActor
final class OnboardingPresenter {
    private let session: Session
    private let context: AppContext
    private let id: String
    private var driver: OnboardingDriver { session.onboarding }
    private weak var home: UIViewController?
    private weak var navigation: OnboardingNavigationController?
    private var cover: UIView?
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
    }
    static var joins: [String: Join] = [:]
    static var serverPictures: [String: Data] = [:]
    static var created: Set<String> = []

    /// Setup desktop app's offers; a test's own.
    var offers = SetupDesktopOffer.shared
    private var answered: NSObjectProtocol?

    init(session: Session, context: AppContext, id: String, home: UIViewController) {
        self.session = session
        self.context = context
        self.id = id
        self.home = home
        // Closed over a step that blocks: back in front, so are its steps.
        foreground = NotificationCenter.default.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, self.driver.presenter === self, self.driver.flow.closed else { return }
                self.driver.send(.opened())
            }
        }
        answered = NotificationCenter.default.addObserver(forName: SetupDesktopOffer.answered, object: nil, queue: .main) { [weak self] note in
            guard (note.userInfo?["id"] as? String) == id else { return }
            MainActor.assumeIsolated { self?.render() }
        }
    }

    isolated deinit {
        foreground.map(NotificationCenter.default.removeObserver)
        answered.map(NotificationCenter.default.removeObserver)
        cover?.removeFromSuperview()
        if driver.presenter == nil { driver.send(.shown(.other)) }
    }

    func homeWillAppear() {
        guard driver.presenter !== self, let home else { return }
        driver.presenter = nil
        driver.send(.shown(.other))
        let join = Self.joins.removeValue(forKey: id)
        driver.send(.opened(joined: join?.joined == true, profiled: join?.profiled == true))
        driver.presenter = self
        coverHome()
    }

    /// Covers home while a step is about to come up over it, so home is
    /// never glimpsed first; for no longer than 3 seconds.
    func coverHome() {
        guard cover == nil, driver.presenter === self, driver.flow.covered, let home,
              let host = home.view.window ?? home.navigationController?.view ?? home.view else { return }
        let cover = GrainGradientView(palette: StartViewController.Colors.grain)
        cover.frame = host.bounds
        cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        cover.layer.zPosition = 1000
        cover.accessibilityIdentifier = "onboarding-cover"
        host.addSubview(cover)
        self.cover = cover
        Task { [weak self, weak cover] in
            try await Task.sleep(for: .seconds(3))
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
        if !flow.covered { cover?.removeFromSuperview(); cover = nil }
        guard let home, flow.top != .other else { return }
        // A held server's walk is the wait's, made here: nothing of the server's to report.
        if let onboarding = flow.onboarding, session.isCloud, !driver.holds {
            Analytics.shared.onboardingRead(onboarding, connection: id)
            givePicture(onboarding)
        }
        guard home.presentedViewController === navigation, let stack = home.navigationController, stack.topViewController === home else { return }
        if offersSetupDesktop(flow) {
            if offers.isPending(id) { return showSetupDesktop() }
            // Answered while the walk's completion is still on its way: it
            // stays until that comes, never showing the last step again.
            if case .finishing = flow.screen, navigation.map(Self.setsUpDesktop) == true { return }
        }
        if case .landing(let agent) = flow.screen {
            let row = session.snapshot.allRows.first { $0.agentId == agent } ?? session.home.allRows.first { $0.agentId == agent }
            session.warm.tap(agent)
            let chat = ChatViewController(session: session, agentId: agent, title: row?.label ?? Strings.CloudOnboarding.chiefOfStaff, spaceId: row?.spaceId, intro: nil)
            stack.pushViewController(chat, animated: navigation == nil && cover == nil)
            driver.send(.shown(.other))
            driver.send(.landed)
            driver.send(.settled)
            return close()
        }
        guard flow.pinned != nil else { return close() }
        navigation?.view.isUserInteractionEnabled = flow.screen == .walking
        guard let onboarding = flow.onboarding, let plan = flow.plan, let gate = plan.current, let stance = plan.stance else { return }
        let next = Shown(gate: gate.id, stance: stance, optional: gate.requirement == .optional, done: plan.currentDone)
        if let navigation, let top = navigation.viewControllers.first, next.gate == shown?.gate, next.stance == shown?.stance,
           next.optional == shown?.optional, next.done || shown?.done == false {
            if let screen = top as? OnboardingNoticeViewController, stance != .act { screen.show(notice(for: gate, plan: plan)) }
            if next.done != shown?.done, next.done, let step = top as? any OnboardingStepScreen { step.showDone { [weak self] in self?.driver.send(.leave(gate.id)) } }
            dressed(top, plan: plan)
            shown = next
        } else {
            let screen = dressed(screen(for: gate, plan: plan, onboarding: onboarding), plan: plan)
            shown = next
            if let navigation {
                navigation.view.endEditing(true)
                navigation.setViewControllers([screen], animated: true)
            } else {
                let navigation = OnboardingNavigationController(rootViewController: screen)
                navigation.modalPresentationStyle = .fullScreen
                AppCoordinator.applyAppearance(to: navigation.navigationBar)
                self.navigation = navigation
                home.present(navigation, animated: false) { [weak self] in
                    guard let self, driver.presenter === self else { return }
                    driver.send(.shown(.walk))
                    driver.send(.settled)
                }
            }
            if session.isCloud, gate.kind != .setup { Analytics.shared.gateShown(gate, stance: stance, connection: id) }
        }
        navigation?.progress.set(plan.sequence.count > 1 ? plan.progress : nil, animated: true)
    }

    @discardableResult
    private func dressed(_ screen: UIViewController, plan: OnboardingPlan) -> UIViewController {
        // No way back to an earlier step: only ✕, which closes the walk.
        let bar = screen.navigationItem
        bar.hidesBackButton = true
        // The wait has its way past it in its own words, under them (Open
        // anyway; Continue on this phone): the bar keeps ⋯ and Get help,
        // as a step with nothing to save does.
        if plan.current?.kind == .setup { return screen }
        // Closes the walk onto this server's home, whether or not a step blocks.
        if bar.rightBarButtonItem?.accessibilityIdentifier == "onboarding-exit" { return screen }
        let exit = UIBarButtonItem(image: UIImage(systemName: "xmark"), primaryAction: UIAction { [weak self] _ in self?.driver.send(.exit) })
        exit.accessibilityLabel = Strings.CloudOnboarding.exit
        exit.accessibilityIdentifier = "onboarding-exit"
        bar.rightBarButtonItem = exit
        return screen
    }

    /// The walk is done on the phone, so Setup desktop app may come: a Happy
    /// Cloud server not held for its computer, whose own answer has come
    /// (never the cache's alone: another member's, or one before a new
    /// step), finishing or landing, or away with nothing left to show of
    /// what it read.
    private func offersSetupDesktop(_ flow: OnboardingFlow) -> Bool {
        guard session.isCloud, !driver.holds, driver.heard else { return false }
        switch flow.screen {
        case .finishing, .landing: return true
        case .away: return flow.plan.map { $0.current == nil } ?? false
        case .walking: return false
        }
    }

    /// Setup desktop app in the walk's place, or presented over home with
    /// nothing walked. Its Skip for now answers the offer.
    private func showSetupDesktop() {
        guard let home else { return }
        cover?.removeFromSuperview()
        cover = nil
        if let navigation, Self.setsUpDesktop(navigation) { return }
        let screen = InstallDesktopViewController(context: context, kind: .cloud)
        screen.navigationItem.hidesBackButton = true
        screen.onSkip = { [weak self] in
            guard let self else { return }
            offers.complete(id)
            render()
        }
        shown = nil
        if let navigation {
            navigation.view.isUserInteractionEnabled = true
            navigation.view.endEditing(true)
            navigation.progress.set(nil, animated: true)
            navigation.setViewControllers([screen], animated: true)
        } else {
            let navigation = OnboardingNavigationController(rootViewController: screen)
            navigation.modalPresentationStyle = .fullScreen
            AppCoordinator.applyAppearance(to: navigation.navigationBar)
            self.navigation = navigation
            home.present(navigation, animated: true)
        }
    }

    /// Whether `navigation` stands on Setup desktop app, the scanner's
    /// steps over it aside.
    private static func setsUpDesktop(_ navigation: UINavigationController) -> Bool {
        (navigation.viewControllers.first as? InstallDesktopViewController)?.kind == .cloud
    }

    private func close() {
        guard let navigation else { return }
        self.navigation = nil
        shown = nil
        navigation.dismiss(animated: true)
    }

    // MARK: Screens

    private func screen(for gate: OnboardingGate, plan: OnboardingPlan, onboarding: Onboarding) -> UIViewController {
        let optional = gate.requirement == .optional
        let step: any OnboardingStepScreen
        switch plan.stance == .act ? gate.kind : .unknown {
        case .profile: return profileScreen()
        case .inference:
            step = OnboardingInferenceViewController(context: context, session: session, handle: serverName, optional: optional)
        case .plugins(let plugins):
            step = OnboardingPluginsViewController(context: context, session: session, plugins: plugins, optional: optional)
        case .mobileApp:
            step = OnboardingNotificationsViewController(context: context, session: session, appStore: Self.appStore(onboarding), optional: optional)
        case .teammates:
            step = OnboardingTeammatesViewController(context: context, session: session, handle: serverName, optional: optional, web: web)
        case .setup:
            let screen = OnboardingNoticeViewController.setupWait(context: context, server: session.server == nil ? nil : HappyCloud.handle(server: session.server) ?? serverName)
            screen.secondary?.action = { [driver] in driver.send(.exit) }
            return screen
        case .computer, .paymentMethod, .payment, .unknown:
            let screen = OnboardingNoticeViewController(context: context, notice: notice(for: gate, plan: plan))
            screen.onPrimary = { [weak screen, driver] in
                if plan.stance == .update { await UIApplication.shared.open(Self.appStore(onboarding)); return }
                screen?.say(nil)
                do { try await driver.read() }
                catch { screen?.say(Strings.CloudOnboarding.couldntCheck) }
            }
            return screen
        }
        step.secondary?.isHidden = !plan.skippable
        step.secondary?.action = { [weak step, driver] in
            do { try await driver.read(skipping: gate) }
            catch { step?.say(Strings.CloudOnboarding.couldntSkip) }
        }
        if plan.currentDone { step.showDone { [driver] in driver.send(.leave(gate.id)) } }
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
    private func profileScreen() -> UIViewController {
        let session = session
        let client = session.client
        let screen = CloudProfileViewController(
            context: context, handle: serverName, prefill: CloudScreens.appleName,
            seed: context.account.agentConnections.placeholderSeed(for: id) ?? id
        ) { name, photo in
            let profile = try await client.profile()
            if profile.name != name { _ = try await client.renameProfile(name, email: profile.email, version: profile.version) }
            CloudScreens.appleName = nil
            guard let photo else { return true }
            return (try? await client.setProfilePhoto(photo, contentType: "image/jpeg")) != nil
        }
        screen.finished = { [weak self] photoSaved in
            guard let photoSaved else { return }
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
        guard let server = session.server, let picture = Self.serverPictures[server],
              driver.flow.passed.contains("profile") || onboarding.gate("profile")?.status == .done else { return }
        Self.serverPictures[server] = nil
        let client = session.client
        Task { try? await client.setServerPicture(picture, contentType: "image/jpeg") }
    }

    // MARK: Words

    /// The server as its team names it, as desktop's steps say it: its
    /// display name, else its name; another server, as the app names it.
    private var serverName: String {
        session.server.flatMap(OnboardingCache.title) ?? HappyCloud.serverName(session.server)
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

/// The flow's navigation: a progress bar centred in the bar's place, kept
/// across screens so it fills rather than jumps. It stays while a step
/// scrolls (what scrolls fades before the bar, `raisesHeader`), and steps
/// aside only for a page pushed on a step, which has its own title there.
final class OnboardingNavigationController: UINavigationController, UINavigationControllerDelegate, AccountAddingFlow {
    let progress = OnboardingProgressView()

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { topOrientations }

    override func viewDidLoad() {
        super.viewDidLoad()
        delegate = self
        view.addSubview(progress)
    }

    func navigationController(_ navigationController: UINavigationController, willShow viewController: UIViewController, animated: Bool) {
        // A page pushed on a step (a plugin's page) has its own title there.
        progress.setAside(!(viewController is CloudStageViewController))
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        view.bringSubviewToFront(progress)
        let bar = navigationBar.frame
        let size = OnboardingProgressView.size
        progress.frame = CGRect(x: (view.bounds.width - size.width) / 2, y: bar.midY - size.height / 2, width: size.width, height: size.height)
    }
}

/// How far along onboarding is: a short capsule that fills; hidden for a
/// flow of one step.
final class OnboardingProgressView: UIView {
    static let size = CGSize(width: 96, height: 6)
    private let fill = UIView()
    private var fraction: Double?
    /// A page with its own title is under it.
    private var aside = false

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        clipsToBounds = true
        layer.cornerRadius = Self.size.height / 2
        backgroundColor = UIColor(Palette.startDot)
        fill.backgroundColor = UIColor(Palette.startText)
        addSubview(fill)
        alpha = 0
        isAccessibilityElement = true
        accessibilityIdentifier = "onboarding-progress"
        accessibilityTraits = .updatesFrequently
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// Nil hides it.
    func set(_ fraction: Double?, animated: Bool) {
        guard fraction != self.fraction else { return }
        let first = self.fraction == nil
        self.fraction = fraction
        accessibilityValue = fraction.map { "\(Int(($0 * 100).rounded()))%" }
        let apply = {
            self.alpha = self.shownAlpha
            self.layoutFill()
        }
        guard animated, !first, !UIAccessibility.isReduceMotionEnabled else { return apply() }
        UIView.animate(withDuration: 0.45, delay: 0.1, usingSpringWithDamping: 0.9, initialSpringVelocity: 0, options: [.beginFromCurrentState], animations: apply)
    }

    private var shownAlpha: CGFloat { fraction == nil || aside ? 0 : 1 }

    /// Fades out while a page with its own title is under it; only a change moves it.
    func setAside(_ aside: Bool) {
        guard aside != self.aside else { return }
        self.aside = aside
        UIView.animate(withDuration: 0.2, delay: 0, options: [.beginFromCurrentState]) { self.alpha = self.shownAlpha }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        layoutFill()
    }

    private func layoutFill() {
        let width = bounds.width * CGFloat(min(max(fraction ?? 0, 0), 1))
        fill.frame = CGRect(x: 0, y: 0, width: width, height: bounds.height)
        fill.layer.cornerRadius = bounds.height / 2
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

    var onPrimary: (() async -> Void)?
    /// Where Open Happy on your computer has its TV and title, for a step
    /// that puts its own there (`setupWait`); nil: under the bar.
    private var anchor: InstallDesktopViewController.Anchor?

    override var letterAnchors: (art: CGRect, title: CGFloat)? {
        anchor?.place(in: view, bar: navigationController?.navigationBar)
    }
    override var artSide: CGFloat { anchor == nil ? super.artSide : letterAnchors?.art.width ?? super.artSide }

    init(context: AppContext, notice: Notice, play: StateSceneView.Play = .onAppear) {
        super.init(context: context, scene: notice.scene, title: notice.title, body: notice.body, primary: notice.primary, secondary: notice.secondary, play: play)
        raisesHeader = true
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "onboarding-notice"
        anchor?.attach(to: view)
        primary.accessibilityIdentifier = "onboarding-primary"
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

    /// Continue setup on your computer (`SetupWait`): nothing to do here
    /// but wait, so no action of its own, only the way past it: Open
    /// anyway for a pairing; for a `server` (its handle), where to finish
    /// it on the computer, and Continue on this phone, which brings its
    /// steps back here.
    static func setupWait(context: AppContext, server: String? = nil) -> OnboardingNoticeViewController {
        typealias Text = Strings.SetupWait
        let screen = OnboardingNoticeViewController(context: context, notice: .init(scene: .tv, title: Text.title, body: server.map(Text.serverBody) ?? Text.body, primary: "",
                                                                                    secondary: server == nil ? Text.openAnyway : Text.onThisPhone), play: .still)
        screen.keepsActionRoom = false
        screen.primary.isHidden = true
        // The TV and title where the pairing and Open Happy on your
        // computer have theirs, so the three read as one; the TV still.
        let anchor = InstallDesktopViewController.Anchor()
        screen.anchor = anchor
        screen.header = .letter
        return screen
    }
}
#endif
