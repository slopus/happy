#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// A Happy Cloud server's onboarding over its home: full screen, on Happy
/// Cloud's gradient, one screen per step, desktop's steps in the server's
/// order (`OnboardingPlan`, happy-desktop AppCloudOnboarding.tsx), its words
/// and its moves: Back to the step before, Continue once a step is done,
/// Skip for now on an optional one still open, and Save and exit while
/// nothing holds the person. A progress bar under the status bar fills as
/// steps are done. A phone passes over what is done on a computer (adding a
/// computer, payment).
///
/// It shows while a step is left, and again whenever one is (a gate made
/// required later). Save and exit puts it away while nothing blocks the
/// person; it comes back on the next home. While a step blocks them, Exit
/// leaves the server instead, for what was open before it was joined, else
/// another server here, else where the app starts. Once nothing is left onboarding
/// is completed (`completeOnboarding`) and, for someone who walked the
/// steps here or just joined the server on this phone, their own Joy's
/// conversation opens; for whoever created the server here, the Chief of
/// Staff's, where they may talk to it (desktop's landing).
///
/// Onboarding as the server last answered it on this phone
/// (`OnboardingCache`, read before a join opens the server) decides from
/// home's first frame: a step to show covers home with the flow's gradient
/// (`cover`) until the flow is up over it, so home never shows before its
/// flow, and nothing waits on the network with an empty screen.
@MainActor
final class OnboardingFlow {
    private let session: Session
    private let context: AppContext
    /// The server's connection.
    private let id: String
    private weak var home: UIViewController?
    private var watch: Watch?
    private weak var navigation: OnboardingNavigationController?
    /// What the screen on top shows.
    private var shown: Shown?
    /// Steps the person has left behind on this walk.
    private var passed: Set<String> = []
    /// The step on screen, kept there until the person leaves it.
    private var pinned: String?
    /// Save and exit: not shown again on this home while nothing blocks.
    private var later = false
    /// The finish is under way: nothing new shows meanwhile.
    private var finishing = false
    /// Completed once with nothing to show (the steps a phone passes over).
    private var completedQuietly = false
    /// Waiting to open Your Joy or the Chief of Staff (`land`).
    private var landing = false
    /// Over home until the flow is presented over it, on its first
    /// appearance only.
    private var cover: UIView?
    private var appeared = false

    /// Servers, by address, whose profile was made as they were joined
    /// (Create your profile before the server is kept, `CloudScreens.join`):
    /// their walk starts past it, so the profile is never asked twice. Kept
    /// until the walk finishes, so a home built again meanwhile (its own
    /// flow) passes it too.
    static var profiled: Set<String> = []

    /// Servers, by address, joined on this phone (new to it) and not yet
    /// landed in: every joiner, member or admin, ends in their Your Joy,
    /// whether there were steps to walk or not.
    static var joined: Set<String> = []

    /// Servers, by address, created on this phone and not yet landed in:
    /// their creator lands in the Chief of Staff. Kept across launches, as
    /// desktop keeps `happy.cloud.created.v1` (Cloud doesn't say who
    /// created a server).
    static var created: Set<String> {
        get { Set(UserDefaults.standard.stringArray(forKey: "happy.cloud.created.v1") ?? []) }
        set { UserDefaults.standard.set(Array(newValue), forKey: "happy.cloud.created.v1") }
    }

    /// The picture Create your server was given, by the server's address,
    /// until its creator's profile is saved: then it becomes the server's.
    static var serverPictures: [String: Data] = [:]

    /// What was open when a server was joined here, by the server's
    /// address: where Exit goes back to while a step blocks.
    static var cameFrom: [String: CameFrom] = [:]

    enum CameFrom {
        /// Another server or computer.
        case connection(String)
        /// None: the first screen, or a Happy account.
        case nothing
    }

    struct Shown: Equatable {
        var gate: String
        var stance: OnboardingPlan.Stance
        var done: Bool
    }

    init(session: Session, context: AppContext, id: String, home: UIViewController) {
        self.session = session
        self.context = context
        self.id = id
        self.home = home
        watch = session.watchOnboarding { [weak self] in self?.follow($0) }
    }

    /// Home is about to show: one whose flow will show a step (as
    /// onboarding stands, cached or read), or that was just joined here
    /// (it lands in Your Joy), is covered first, in the same frame, by the
    /// gradient the flow opens on, over the window's other views (home's
    /// toolbar too), until the flow is presented over it when home has
    /// appeared, or the landing is pushed under it; given up within a
    /// second whatever happens, or once a join's landing has (`land`).
    func homeWillAppear() {
        guard !appeared else { return }
        appeared = true
        let steps = session.onboarding.map { plan($0).current != nil } ?? false
        guard navigation == nil, steps || joinedHere, let home else { return }
        guard let host = home.view.window ?? home.navigationController?.view ?? home.view else { return }
        let cover = GrainGradientView(palette: StartViewController.Colors.grain)
        cover.frame = host.bounds
        cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        cover.layer.zPosition = 1000
        cover.accessibilityIdentifier = "onboarding-cover"
        host.addSubview(cover)
        self.cover = cover
        let limit: Duration = steps ? .seconds(1) : .seconds(12)
        Task { @MainActor [weak self] in
            try? await Task.sleep(for: limit)
            guard let self else { return UIView.animate(withDuration: 0.25, animations: { cover.alpha = 0 }, completion: { _ in cover.removeFromSuperview() }) }
            uncover(animated: true)
        }
    }

    /// Home came back on screen: a flow it couldn't show then shows now.
    func homeAppeared() {
        if let cover, let window = home?.view.window, cover.superview !== window {
            cover.frame = window.bounds
            window.addSubview(cover)
        }
        follow(session.onboarding)
    }

    private func uncover(animated: Bool) {
        guard let cover else { return }
        self.cover = nil
        guard animated else { return cover.removeFromSuperview() }
        UIView.animate(withDuration: 0.25, animations: { cover.alpha = 0 }, completion: { _ in cover.removeFromSuperview() })
    }

    private func plan(_ onboarding: Onboarding) -> OnboardingPlan {
        OnboardingPlan(onboarding, passed: profiledHere ? passed.union(["profile"]) : passed, pinned: pinned)
    }

    private func follow(_ onboarding: Onboarding?) {
        guard let onboarding, !finishing else { return }
        givePicture(onboarding)
        let plan = plan(onboarding)
        guard let gate = plan.current, let stance = plan.stance else {
            if navigation != nil || joinedHere && !landing { return finish(plan) }
            uncover(animated: true)
            return completeQuietly(onboarding, plan: plan)
        }
        let next = Shown(gate: gate.id, stance: stance, done: plan.currentDone)
        if navigation == nil {
            guard !later || plan.blocked, let home, home.view.window != nil, home.presentedViewController == nil else { return }
            pinned = gate.id
            present(first: dressed(screen(for: plan, onboarding: onboarding), plan: plan), shown: next, over: home)
        } else if next.gate != shown?.gate || next.stance != shown?.stance {
            pinned = gate.id
            replace(with: dressed(screen(for: plan, onboarding: onboarding), plan: plan), shown: next)
        } else if let top = navigation?.viewControllers.first {
            if let screen = top as? OnboardingNoticeViewController, stance != .act { screen.show(notice(for: gate, plan: plan)) }
            if next.done != shown?.done, next.done, let step = top as? any OnboardingStepScreen { step.showDone { [weak self] in self?.leave(gate.id) } }
            shown = next
            dressed(top, plan: plan)
        }
        navigation?.progress.set(plan.sequence.count > 1 ? plan.progress : nil, animated: true)
    }

    /// Back to the step before (desktop's Back) on all but the first; Save
    /// and exit while nothing blocks the person, Exit (`leaveServer`) while
    /// something does: never a step with no way out.
    @discardableResult
    private func dressed(_ screen: UIViewController, plan: OnboardingPlan) -> UIViewController {
        screen.navigationItem.hidesBackButton = true
        if let previous = plan.previous {
            if screen.navigationItem.leftBarButtonItem?.accessibilityIdentifier != "onboarding-back" {
                let back = UIBarButtonItem(image: UIImage(systemName: "chevron.backward"), primaryAction: UIAction { [weak self] _ in self?.back(to: previous) })
                back.accessibilityLabel = Strings.CloudOnboarding.back
                back.accessibilityIdentifier = "onboarding-back"
                screen.navigationItem.leftBarButtonItem = back
            } else {
                screen.navigationItem.leftBarButtonItem?.primaryAction = UIAction(image: UIImage(systemName: "chevron.backward")) { [weak self] _ in self?.back(to: previous) }
            }
        } else {
            screen.navigationItem.leftBarButtonItem = nil
        }
        let leaves = plan.blocked
        if screen.navigationItem.rightBarButtonItem?.accessibilityIdentifier != (leaves ? "onboarding-leave" : "onboarding-exit") {
            let exit = UIBarButtonItem(title: leaves ? Strings.CloudOnboarding.leave : Strings.CloudOnboarding.exit, primaryAction: UIAction { [weak self] _ in
                guard let self else { return }
                later = true
                if leaves { leaveServer() } else { close() }
            })
            exit.accessibilityIdentifier = leaves ? "onboarding-leave" : "onboarding-exit"
            screen.navigationItem.rightBarButtonItem = exit
        }
        return screen
    }

    /// Out of a server whose steps block the person (it does nothing for
    /// them meanwhile): back to what was open when it was joined here, else
    /// another server or computer here, else where the app starts (a Happy
    /// account, or the first screen), and the next launch with it. Its
    /// steps show again whenever it is opened again.
    private func leaveServer() {
        let accounts = context.account
        let connections = accounts.agentConnections
        let others = connections.accounts.filter { $0.id != id && !$0.revoked }
        let came = server.flatMap { Self.cameFrom[$0] }
        let next: String? = switch came {
        case .connection(let previous)?: others.first { $0.id == previous }?.id ?? others.first?.id
        case .nothing?: nil
        case nil: others.first?.id
        }
        // What opens goes in under the flow, which goes off over it
        // (`AccountAddingFlow`): this server's home never shows between.
        let flow = navigation
        navigation = nil
        shown = nil
        pinned = nil
        Task { @MainActor in
            if let next { try? await accounts.switchAccount(to: next) }
            else {
                await accounts.setShowsAgentConnections(false)
                try? await connections.select(nil, leaving: true)
            }
            // Still up, nothing having opened: it goes here.
            if let flow, flow.presentingViewController != nil, !flow.isBeingDismissed { flow.dismiss(animated: true) }
        }
    }

    /// Leaves the step on screen for the next one; what the server says
    /// decides which.
    private func leave(_ gate: String) {
        passed.insert(gate)
        if pinned == gate { pinned = nil }
        follow(session.onboarding)
    }

    private func back(to gate: String) {
        pinned = gate
        follow(session.onboarding)
    }

    // MARK: Moving between screens

    private func present(first screen: UIViewController, shown: Shown, over home: UIViewController) {
        let navigation = OnboardingNavigationController(rootViewController: screen)
        navigation.modalPresentationStyle = .fullScreen
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        self.navigation = navigation
        self.shown = shown
        // Over the whole of home at once: slid up or faded in, home's header
        // shows with it on the way. The cover goes once it is under.
        home.present(navigation, animated: false) { [weak self] in self?.uncover(animated: false) }
    }

    /// `screen` in the place of the one on top, coming in as a push; a
    /// sheet over the flow (the photo picker, a sign-in) or a move under
    /// way is let finish first.
    private func replace(with screen: UIViewController, shown: Shown) {
        guard let navigation else { return }
        self.shown = shown
        screen.loadViewIfNeeded()
        Task { @MainActor in
            var waited = 0
            while navigation.presentedViewController != nil || navigation.transitionCoordinator != nil, waited < 40 {
                try? await Task.sleep(for: .milliseconds(50))
                waited += 1
            }
            navigation.view.window?.endEditing(true)
            navigation.setViewControllers([screen], animated: true)
        }
    }

    private func close(then: (() -> Void)? = nil) {
        guard let navigation else { then?(); return }
        self.navigation = nil
        shown = nil
        pinned = nil
        navigation.dismiss(animated: true, completion: then)
    }

    // MARK: Screens

    private func screen(for plan: OnboardingPlan, onboarding: Onboarding) -> UIViewController {
        guard let gate = plan.current else { return UIViewController() }
        let screen: UIViewController
        if plan.stance != .act {
            screen = notice(notice(for: gate, plan: plan)) { [weak self] notice in
                guard let self else { return }
                if plan.stance == .update { await UIApplication.shared.open(Self.appStore(onboarding)) }
                else { await checkAgain(notice) }
            }
        } else {
            screen = self.screen(for: gate, onboarding: onboarding)
        }
        if let step = screen as? any OnboardingStepScreen {
            skips(gate, plan: plan, on: step)
            if plan.currentDone, plan.stance == .act { step.showDone { [weak self] in self?.leave(gate.id) } }
        }
        return screen
    }

    private func screen(for gate: OnboardingGate, onboarding: Onboarding) -> UIViewController {
        let optional = gate.requirement == .optional
        switch gate.kind {
        case .profile:
            return profileScreen()
        case .inference(let inference):
            let session = session
            return OnboardingInferenceViewController(context: context, session: session, inference: inference,
                                                     optional: optional) { _ = try? await session.readOnboarding() }
        case .plugins(let plugins):
            let screen = OnboardingPluginsViewController(context: context, session: session, plugins: plugins, optional: optional)
            screen.released = { [weak self] in self?.leave(gate.id) }
            return screen
        case .mobileApp:
            return OnboardingNotificationsViewController(context: context, session: session, appStore: Self.appStore(onboarding), optional: optional)
        case .teammates:
            let screen = OnboardingTeammatesViewController(context: context, session: session, handle: serverName,
                                                           optional: optional, web: web)
            screen.released = { [weak self] in self?.leave(gate.id) }
            return screen
        case .computer, .paymentMethod, .payment, .unknown:
            // Passed over on a phone, or one this app can't show: never the
            // gate on screen while the person can act on it.
            return notice(.init(scene: .magicWand, title: Strings.CloudOnboarding.updateTitle, body: Strings.CloudOnboarding.updateBody,
                                primary: Strings.CloudOnboarding.updateAction)) { _ in await UIApplication.shared.open(Self.appStore(onboarding)) }
        }
    }

    private func notice(_ notice: OnboardingNoticeViewController.Notice, primary: @escaping (OnboardingNoticeViewController) async -> Void) -> OnboardingNoticeViewController {
        let screen = OnboardingNoticeViewController(context: context, notice: notice)
        screen.onPrimary = { [weak screen] in
            guard let screen else { return }
            await primary(screen)
        }
        return screen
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

    /// Skip for now on an optional step still open: skipped for the person
    /// (or the team), then the next. A step done meanwhile just goes.
    private func skips(_ gate: OnboardingGate, plan: OnboardingPlan, on screen: some OnboardingStepScreen) {
        screen.secondary?.isHidden = !plan.skippable
        screen.secondary?.action = { [weak self, weak screen] in
            guard let self, let screen else { return }
            if let current = session.onboarding?.gate(gate.id), current.status == .done || current.status == .skipped { return leave(gate.id) }
            do {
                session.took(try await session.client.skipOnboardingGate(gate.id))
                leave(gate.id)
            } catch {
                screen.say(Strings.CloudOnboarding.couldntSkip)
            }
        }
    }

    private func checkAgain(_ notice: OnboardingNoticeViewController) async {
        notice.say(nil)
        do { try await session.readOnboarding() }
        catch { notice.say(Strings.CloudOnboarding.couldntCheck) }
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
            _ = try? await session.readOnboarding()
            self?.leave("profile")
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

    // MARK: The finish

    /// Nothing is left: onboarding is completed, the flow goes, and someone
    /// who walked the steps here lands in their own Joy, or its creator in
    /// the Chief of Staff.
    private func finish(_ plan: OnboardingPlan) {
        finishing = true
        // A join stays in `joined` until it lands (`land`), so a home
        // rebuilt meanwhile (a row's Open opens it) lands there.
        let walked = !passed.isEmpty || joinedHere
        if let server {
            Self.profiled.remove(server)
            Self.cameFrom[server] = nil
        }
        let session = session
        Task { @MainActor [weak self] in
            await Self.complete(session, legacy: plan.legacy)
            guard let self else { return }
            // Their conversation goes in under the flow, or the cover, first:
            // either goes off over it, never over home.
            if walked { await land() }
            uncover(animated: true)
            close { [weak self] in self?.finishing = false }
        }
    }

    /// The picture Create your server was given becomes the server's once
    /// its creator's profile is saved (desktop's order), sent once.
    private func givePicture(_ onboarding: Onboarding) {
        guard let server, let picture = Self.serverPictures[server],
              profiledHere || onboarding.gate("profile")?.status == .done else { return }
        Self.serverPictures[server] = nil
        let client = session.client
        Task { try? await client.setServerPicture(picture, contentType: "image/jpeg") }
    }

    /// The server's address, as `joined` and `profiled` keep it.
    private var server: String? {
        context.account.agentConnections.accounts.first(where: { $0.id == id })?.server
    }

    /// Joined on this phone and not landed in yet.
    private var joinedHere: Bool {
        server.map(Self.joined.contains) ?? false
    }

    /// Its profile was made as it was joined, this walk (`profiled`).
    private var profiledHere: Bool {
        server.map(Self.profiled.contains) ?? false
    }

    /// Nothing to show and nothing finished: what is left is what a phone
    /// passes over, which completing skips while it is optional.
    private func completeQuietly(_ onboarding: Onboarding, plan: OnboardingPlan) {
        guard !onboarding.finished, !plan.legacy, !completedQuietly else { return }
        completedQuietly = true
        let session = session
        Task { await Self.complete(session, legacy: false) }
    }

    /// `POST /v0/onboarding/complete`, then read again. Refused while a gate
    /// a phone passes over is required (a computer, payment): that one is
    /// done on a computer, and the person isn't held here for it.
    private static func complete(_ session: Session, legacy: Bool) async {
        if !legacy { try? await session.client.completeOnboarding() }
        _ = try? await session.readOnboarding()
    }

    /// Where the walk ends: the Chief of Staff's conversation for whoever
    /// created the server here, where they may talk to it; else Your Joy's.
    /// Pushed over home once the bots say which it is (they may still be
    /// arriving on a server just joined) and home is on top: at once under
    /// this flow or the cover, else after a screen presented over home goes;
    /// given up ten seconds on, or once something else is pushed over home.
    private func land() async {
        guard !landing else { return }
        landing = true
        let session = session, server = server, flow = navigation
        let chief = server.flatMap { Self.created.contains($0) ? session.onboarding?.chiefOfStaff : nil }
            .flatMap { $0.canTalk ? $0.agentId : nil }
        var waited = 0
        for _ in 0..<1200 where waited < 20 {
            // A home rebuilt has its own flow, which lands instead.
            guard let home else { return }
            let over = home.presentedViewController
            if over == nil || over === flow, let navigation = home.navigationController {
                guard navigation.topViewController === home else { break }
                if let agentId = chief ?? session.snapshot.joyAgentId {
                    let row = session.snapshot.allRows.first { $0.agentId == agentId } ?? session.home.allRows.first { $0.agentId == agentId }
                    session.warm.tap(agentId)
                    navigation.pushViewController(ChatViewController(session: session, agentId: agentId, title: row?.label ?? (agentId == chief ? Strings.CloudOnboarding.chiefOfStaff : Strings.CloudOnboarding.joy),
                                                                     spaceId: row?.spaceId, intro: nil), animated: over == nil && cover == nil)
                    break
                }
                waited += 1
            }
            try? await Task.sleep(for: .milliseconds(500))
        }
        if let server {
            Self.joined.remove(server)
            Self.created.remove(server)
        }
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
/// across screens so it fills rather than jumps. It and Save and exit step
/// aside while the screen on top is scrolled under them (a field's keyboard
/// lifts the screen), so they never lie over the screen's picture.
final class OnboardingNavigationController: UINavigationController, UINavigationControllerDelegate, AccountAddingFlow {
    let progress = OnboardingProgressView()
    private var scrolled: NSKeyValueObservation?

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { topOrientations }

    override func viewDidLoad() {
        super.viewDidLoad()
        delegate = self
        view.addSubview(progress)
    }

    func navigationController(_ navigationController: UINavigationController, willShow viewController: UIViewController, animated: Bool) {
        // A page pushed on a step (a provider's sign-in) has its own title there.
        guard let scroll = (viewController as? CloudStageViewController)?.scroll else { scrolled = nil; return progress.setCovered(true) }
        scrolled = scroll.observe(\.contentOffset, options: [.initial, .new]) { [weak self, weak viewController] scroll, _ in
            MainActor.assumeIsolated {
                let covered = scroll.contentOffset.y > 1
                self?.progress.setCovered(covered)
                viewController?.navigationItem.rightBarButtonItem?.isHidden = covered
            }
        }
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
    /// The screen under it is scrolled up behind it.
    private var covered = false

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

    private var shownAlpha: CGFloat { fraction == nil || covered ? 0 : 1 }

    /// Fades out while the screen is under it; only a change moves it.
    func setCovered(_ covered: Bool) {
        guard covered != self.covered else { return }
        self.covered = covered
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
/// its action, and an optional quieter one (Skip for Now); what went wrong
/// shows under the words, in room kept for it.
final class OnboardingNoticeViewController: CloudStageViewController, OnboardingStepScreen {
    struct Notice: Equatable {
        var scene: StateScene
        var title: String
        var body: String
        var primary: String
        var secondary: String?
    }

    var onPrimary: (() async -> Void)?
    private let status = CloudStageViewController.bodyLabel("")

    init(context: AppContext, notice: Notice) {
        super.init(context: context, scene: notice.scene, title: notice.title, body: notice.body, primary: notice.primary, secondary: notice.secondary)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "onboarding-notice"
        primary.accessibilityIdentifier = "onboarding-primary"
        secondary?.accessibilityIdentifier = "onboarding-secondary"
        primary.action = { [weak self] in await self?.onPrimary?() }
        status.textColor = UIColor(Palette.textDestructive)
        content.addSubview(status)
    }

    /// New words in place (who the person waits for).
    func show(_ notice: Notice) {
        titleLabel.string = notice.title
        bodyLabel.string = notice.body
        relayout()
    }

    func say(_ problem: String?) {
        status.string = problem ?? ""
        relayout()
    }

    override func contentHeight(width: CGFloat) -> CGFloat { Self.statusHeight(status, width: width) }
    override func steadyContentHeight(width: CGFloat) -> CGFloat { Self.statusRoom }
    override func layoutContent() { status.setLayoutFrame(content.bounds) }
}
#endif
