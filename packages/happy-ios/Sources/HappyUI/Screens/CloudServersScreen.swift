#if canImport(UIKit)
import AuthenticationServices
import CryptoKit
import GoogleSignIn
import HappyAnalytics
import HappyCore
import HappyLayout
import OSLog
import UIKit

/// The navigation Happy Cloud is presented in, full screen; the
/// coordinator dismisses it over the account it opened.
final class CloudNavigationController: UINavigationController, AccountAddingFlow {
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { topOrientations }
}

/// One of Happy Cloud's screens: the flow's start is the screen before the
/// first of them.
protocol CloudFlowScreen: AccountAddingFlow {}

/// A sign-in step after the welcome, replaced by the servers once signed
/// in.
protocol CloudSignInStep: CloudFlowScreen {}

/// A step that opens typing in a field: pushed with its keyboard
/// (`CloudScreens.pushTyping`), and coming back to it, the field takes the
/// keyboard as the step comes in, rather than after.
@MainActor
protocol CloudTyping: UIViewController {
    var typingField: UITextField? { get }
}

/// Happy Cloud's screens, full screen on the first screen's Grain Gradient,
/// in desktop's order (CloudConnectScreen.tsx):
///
/// 1. Welcome: desktop's Cloud slides in the first screen's gallery, and
///    under them the sign-in: Sign in with Apple and Continue with Google
///    (both native), Sign in with GitHub (GitHub's page in the app,
///    straight from the accounts service) and Continue with email (a code
///    sent by email, typed in the app). Skipped while the account's
///    session is available.
/// 2. Your servers: the account's servers, one tap opening any; an account
///    with none goes to where its first is made instead. An invite is a
///    link, opened in the app on a screen of its own
///    (`CloudInviteViewController`), before any of these; the list loads
///    again when the app comes back.
///
/// After the sign-in the screens are the state machine's (`CloudFlowDriver`).
///
/// From Connect, Set up a server opens the Happy Cloud choice
/// (`StartViewController`). The directory owns saved sessions
/// independently of the picker. See docs/SERVER-SIGN-IN.md.
@MainActor
enum CloudScreens {
    /// Changing the picker account ends any consent to join an invite.
    static var account: CloudAccount? {
        didSet {
            guard oldValue !== account else { return }
            pendingJoin = nil
            if oldValue != nil { appleName = nil }
        }
    }
    /// The name Apple gave this sign-in, which it gives only the first
    /// time: what "What's your name?" offers. In memory only.
    static var appleName: String?
    /// Where an invite opened from a link asks what it offers; a test's
    /// fake API.
    static var inviteHTTP: any HTTPTransport = NoRedirectURLSessionTransport()

    /// The consent a tap on an invite's Sign in to join gives: this
    /// invite, taken without a second tap, by the sign-in that tap opened
    /// and no other. `step` is the welcome pushed over the invite; a
    /// sign-in belongs to the consent when it finishes on that welcome or
    /// on a step pushed over it (email's address and code), so cancelling
    /// one provider there and choosing another still does.
    struct PendingJoin {
        let invite: CloudInvite
        let offer: CloudInvitePreview
        weak var step: UIViewController?

        func belongs(to controller: UIViewController) -> Bool {
            guard let step, let stack = controller.navigationController?.viewControllers,
                  let at = stack.firstIndex(where: { $0 === step }) else { return false }
            return stack[at...].contains { $0 === controller }
        }
    }
    /// The consent now given, if any. In memory only. It ends at once
    /// when the person comes back to the invite, the invite closes,
    /// another link arrives (`first`, and the coordinator as the link
    /// comes in), or the account changes; a sign-in begun anywhere else,
    /// or before the tap, neither takes the invite nor uses the consent
    /// up (`signedIn`).
    static var pendingJoin: PendingJoin?

    private static var current: CloudFlowDriver?

    /// The app's one connect flow; a test's own context gets its own.
    static func driver(for context: AppContext) -> CloudFlowDriver {
        if let current, current.context === context { return current }
        current?.offScreen()
        let driver = CloudFlowDriver(context: context)
        current = driver
        return driver
    }

    /// The first screen of the flow: an invite link's invite, whether or
    /// not the account is signed in; else the servers while the account's
    /// pass lasts, or the welcome.
    static func first(context: AppContext, invite: CloudInviteLink? = nil, selected: Bool = false) -> UIViewController {
        if invite == nil, (!selected || account != nil), context.account.cloudDirectory?.entries.isEmpty == false {
            pendingJoin = nil
            driver(for: context).offScreen()
            return CloudGroupsViewController(context: context)
        }
        if !selected, let directory = context.account.cloudDirectory {
            let connections = context.account.agentConnections
            let owner = connections.activeID.flatMap { connections.membership(for: $0)?.accountID }
            // An invite with several possible accounts requires an explicit
            // choice before joining. A single saved session can be reused.
            let live = directory.entries.compactMap(\.session)
            if invite != nil, live.count > 1 { account = nil }
            else if let owner { account = directory.entries.first { $0.id == owner }?.session }
            else if directory.entry(for: account) == nil { account = live.count == 1 ? live.first : nil }
        }
        pendingJoin = nil
        // An account whose session ended here is signed in to again.
        Analytics.shared.cloudSignInOffered(again: account.map { !$0.isLive() } ?? false)
        let driver = driver(for: context)
        driver.offScreen()
        if let account, !account.isLive() { self.account = nil }
        if let invite { return CloudInviteViewController(context: context, link: invite) }
        return driver.begin()
    }

    /// Can’t access a computer?: the onboarding that sets up a server on
    /// this phone, signing in first where needed. The only way to it for an
    /// account with no server, whose list offers the computer alone.
    static func setUpHere(context: AppContext) -> UIViewController {
        if account?.isLive() != true {
            let live = context.account.cloudDirectory?.entries.compactMap(\.session) ?? []
            if live.count > 1 { return CloudGroupsViewController(context: context) }
            account = live.first
        }
        pendingJoin = nil
        if account == nil { Analytics.shared.cloudSignInOffered(again: false) }
        return driver(for: context).begin(setsUpHere: true)
    }

    /// Whether the sign-in on `controller` is `setUpHere`'s.
    private static func setsUpHere(_ controller: UIViewController) -> Bool {
        controller.navigationController?.viewControllers.contains { ($0 as? CloudWelcomeViewController)?.setsUpHere == true } == true
    }

    /// Whether `controller` is still part of what is on screen: in a
    /// navigation stack that hasn't been closed, dismissed or given to
    /// another flow. A step popped by Back, or left behind in a sheet
    /// that went away, is not.
    static func isShown(_ controller: UIViewController) -> Bool {
        guard let navigation = controller.navigationController, navigation.viewControllers.contains(where: { $0 === controller }) else { return false }
        var root: UIViewController = navigation
        while let parent = root.parent { root = parent }
        guard !root.isBeingDismissed else { return false }
        // Under a sheet of its own (a provider's sign-in) its view can be
        // out of the window while it is still the screen under it.
        return root.viewIfLoaded?.window != nil || root.presentingViewController != nil || root.presentedViewController != nil
    }

    /// Signed in, on `controller`: the invite whose Sign in to join opened
    /// this sign-in, taken now; else the flow goes on (`CloudFlowDriver.signedIn`).
    ///
    /// A sign-in that finishes after its step has left the screen (the
    /// flow closed, or a link took its place while a code was being
    /// checked) signs nobody in: its session is let go, and neither the
    /// account nor a consent given on the newer screen is touched.
    static func signedIn(_ account: CloudAccount, method: CloudLastSignIn.Method?, context: AppContext, from controller: UIViewController) async {
        let directory = context.account.cloudDirectory
        let kept = directory?.entry(for: account)
        guard isShown(controller) else {
            Analytics.shared.cloudSignInCancelled(provider: method)
            if kept == nil { Task { await account.signOut() } }
            return
        }
        if let directory, kept == nil {
            do {
                try await directory.keep(account) { isShown(controller) }
            } catch {
                Task { await account.signOut() }
                (controller as? CloudWelcomeViewController)?.signInEnded()
                if isShown(controller) { (controller as? CloudFullscreenViewController)?.warn(Strings.HappyCloud.failure(error)) }
                return
            }
            guard isShown(controller) else { return }
        }
        // Read before the account changes, which ends it.
        let join = pendingJoin.flatMap { $0.belongs(to: controller) ? $0 : nil }
        let driver = driver(for: context)
        self.account = account
        pendingJoin = nil
        if let join {
            // An invite's sign-in doesn't list the servers: it says nothing of a new account.
            Analytics.shared.cloudSignedIn(listed: nil, provider: method)
            Task { CloudLastSignIn.remember(email: try? await account.me().email, method: method) }
            return replace(from: controller, with: CloudInviteViewController(context: context, link: .invite(join.invite), joining: join.offer))
        }
        let welcome = WelcomeEntry.signIn(for: controller)
        if let saved = directory?.entry(for: account), !setsUpHere(controller) {
            CloudLastSignIn.remember(email: saved.me.email, method: method)
            Analytics.shared.cloudSignedIn(listed: nil, provider: method)
            // No servers: on to the computer. A list that can't be read has its own retry.
            if let welcome, let home = try? await inTime(HappyCloud.name, { try await account.home() }), home.servers.isEmpty {
                return welcome.openComputer(after: controller)
            }
            return CloudGroupsViewController.afterSignIn(context: context, from: controller)
        }
        if let welcome {
            Analytics.shared.cloudSignedIn(listed: nil, provider: method)
            Task { CloudLastSignIn.remember(email: try? await account.me().email, method: method) }
            return welcome.openComputer(after: controller)
        }
        await driver.signedIn(method: method, on: controller)
    }

    /// An invite's step done for good: `screen` takes the place of every
    /// Happy Cloud screen above the flow's, coming in as a push.
    /// Where it is the first screen, the sheet's Close goes with it.
    static func replace(from controller: UIViewController, with screen: UIViewController) {
        guard let navigation = controller.navigationController else { return }
        whenStill(navigation) {
            // Gone while this waited (Back, or another flow in its place):
            // nothing takes the place of a step that isn't there.
            guard navigation.viewControllers.contains(where: { $0 === controller }) else { return }
            // Built first, so the keyboard and the push start together.
            screen.loadViewIfNeeded()
            navigation.view.window?.endEditing(true)
            let old = navigation.viewControllers
            var stack: [UIViewController]
            if let index = old.lastIndex(where: { current?.shows($0) == true }) { stack = Array(old[...index]) }
            else { stack = Array(old.prefix { !($0 is CloudFlowScreen) || ($0 as? CloudWelcomeViewController)?.beforeComputer == true }) }
            if stack.isEmpty, let close = (old.first as? CloudWaitlistViewController)?.close ?? old.first?.navigationItem.leftBarButtonItem { screen.navigationItem.leftBarButtonItem = close }
            stack.append(screen)
            navigation.setViewControllers(stack, animated: true)
        }
    }

    /// `go` once nothing moves in `navigation` (a transition, a sheet on
    /// its way out), or after two seconds.
    static func whenStill(_ navigation: UINavigationController, _ go: @escaping @MainActor () -> Void) {
        let moving = { navigation.presentedViewController != nil || navigation.transitionCoordinator != nil }
        guard moving() else { return go() }
        Task { @MainActor in
            for _ in 0..<40 where moving() { try? await Task.sleep(for: .milliseconds(50)) }
            go()
        }
    }

    /// Pushes a step that opens typing with its keyboard: the push and the
    /// keyboard start together, as new work's does (`KeyboardPush`). With
    /// the keyboard already up the push goes at once and the keyboard
    /// stays, taking the new field's kind. `show` brings it in another way
    /// (in the place of the screen on top, say).
    static func pushTyping(_ screen: UIViewController & CloudTyping, on navigation: UINavigationController?,
                           show: ((UINavigationController) -> Void)? = nil) {
        guard let navigation else { return }
        // Its field dressed (the address's keyboard, the code's digits) for
        // the stand-in to copy. Its observer, heard first, finds it out of
        // its window and leaves the keyboard to `keyboardPushStarted`.
        screen.loadViewIfNeeded()
        let keyboardUp = (navigation.topViewController as? CloudStageViewController)?.keyboardTop != nil
        KeyboardPush.push(screen, on: navigation, traits: screen.typingField, keyboardUp: keyboardUp, show: show)
    }

    /// Done. When the account open changed, the coordinator ends the flow
    /// over the new account's home (`AccountAddingFlow`); dismissing here
    /// too would show the old home first. Otherwise the sheet goes, or a
    /// pushed flow returns to where it began.
    static func finish(from controller: UIViewController, opened: Bool) {
        guard let navigation = controller.navigationController else { return }
        current?.leaving(navigation)
        guard !opened, !navigation.isBeingDismissed else { return }
        if navigation.presentingViewController != nil { navigation.dismiss(animated: true); return }
        if let start = navigation.viewControllers.last(where: { !($0 is CloudFlowScreen) || ($0 as? CloudWelcomeViewController)?.isFirst == true }) { navigation.popToViewController(start, animated: true) }
    }

    /// Opens a server already on this phone, as Continue does, and ends
    /// the flow over it.
    static func open(_ id: String, context: AppContext, from controller: UIViewController) async throws {
        let accounts = context.account
        if !accounts.showsAgentConnections { await accounts.setShowsAgentConnections(true) }
        accounts.cancelAddingAccount()
        let opened = accounts.agentConnections.activeID != id
        try await Analytics.shared.accountSwitch(on: .step(.servers)) {
            try await accounts.switchAccount(to: id)
        }
        finish(from: controller, opened: opened)
    }

    /// Before there is a local connection, the stable directory account
    /// and server IDs isolate onboarding state between memberships.
    static func cacheKey(for server: CloudServer, context: AppContext) -> String? {
        guard let owner = context.account.cloudDirectory?.entry(for: account) else { return server.origin }
        return owner.id + ":" + server.id
    }

    /// A saved connection only counts as joined under its own account.
    static func connection(to server: CloudServer, context: AppContext) -> String? {
        connection(to: server, context: context, owner: context.account.cloudDirectory?.entry(for: account))
    }

    static func connection(to server: CloudServer, context: AppContext, owner: CloudDirectory.Entry?) -> String? {
        let connections = context.account.agentConnections
        guard let origin = server.origin else { return nil }
        let membership = owner.map { CloudMembership(accountID: $0.id, serverID: server.id) }
        return connections.usable.first {
            !$0.revoked && $0.server == origin && connections.membership(for: $0.id) == membership
        }?.id
    }

    /// The server isn't kept without the member's name.
    struct NameNeeded: Error {}

    /// Each kept waitlisted server's account email, by connection: what its
    /// waitlist says it will write to. Only on this phone.
    static var waitlistEmails: [String: String] {
        get { UserDefaults.standard.dictionary(forKey: "happy.cloud.waitlistEmails.v1") as? [String: String] ?? [:] }
        set { UserDefaults.standard.set(newValue, forKey: "happy.cloud.waitlistEmails.v1") }
    }

    /// The kept waitlisted server `id`'s screen, full screen with Close
    /// (the switcher's row): the flow's (`CloudFlowDriver.beginKept`).
    static func presentWaitlist(for id: String, context: AppContext, over controller: UIViewController) {
        var host = controller
        while let next = host.presentedViewController, !next.isBeingDismissed { host = next }
        // Its session ended (an earlier build took the waitlist's refusal
        // for a sign-out): it can't be asked. Happy Cloud's sign-in lists
        // it, to keep it again or open it once let in.
        if context.account.agentConnections.signedOut(id) {
            if let owner = context.account.agentConnections.membership(for: id)?.accountID {
                account = context.account.cloudDirectory?.entries.first { $0.id == owner }?.session
                return AccountAdding.connectToCloud(context: context, from: host, selected: true)
            }
            return AccountAdding.connectToCloud(context: context, from: host)
        }
        guard let screen = driver(for: context).beginKept(id) else { return }
        let navigation = CloudAccessNavigationController(rootViewController: screen)
        navigation.modalPresentationStyle = .fullScreen
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        host.present(navigation, animated: true)
    }

    /// A picture picked on Create your profile that didn't upload, said
    /// once the person has landed (`takePhotoNote`).
    static var photoNotePending = false

    /// The photo note, once: what shows it says it.
    static func takePhotoNote() -> String? {
        guard photoNotePending else { return nil }
        photoNotePending = false
        return Strings.CloudConnect.photoFailed
    }

    /// Signs this phone in to `server` with the token it let in and saves
    /// the connection, not opened. A server that wants the member's
    /// profile pushes Create your profile over `controller` first; Back
    /// there throws `NameNeeded`. `from` is the screen the person is on.
    ///
    /// The connection is the member's the token names: one already on
    /// this phone is used again only when it is to this server as that
    /// member (`AgentConnections.addServer`), so another person's saved
    /// session there, or a signed-out one, is never opened in its place.
    /// Servers the phone signed in to while their onboarding chat was
    /// open: Complete's own join then counts as the join it is.
    static var chatJoined: Set<String> = []

    /// Signs the phone in to `server` while its onboarding chat is open, so
    /// the chat's setup steps can be done there: the connection's ID, kept
    /// but not opened. Nil where the server doesn't take the phone yet (it
    /// waits its turn, or its member has no name to give it), and then
    /// Complete joins as ever.
    static func joinForChat(_ server: CloudServer, context: AppContext, makeFlow: (String) throws -> ServerSignInFlow) async throws -> String? {
        guard let account, let origin = server.origin, let flow = try? makeFlow(origin) else { return nil }
        let handle = HappyCloud.handle(server.name)
        let admission = try await account.admission(to: server)
        guard admission.access == .active else { return nil }
        let (access, grant) = admission.token
        var member = try await inTime(handle) { try await flow.signedIn(access: access, grant: grant, installation: .recorded) }
        if member.needsProfile {
            // The name the account already has, else one made from its email: an
            // account with an email alone gets its setup steps too, never dead cards.
            var name = appleName
            if name == nil { name = await flow.someName(for: member) }
            if name == nil { name = (try? await account.me())?.email.flatMap(ProfileName.from(email:)) }
            guard let name else { return nil }
            let named = member
            member = try await inTime(handle) { try await flow.saveProfile(name, for: named) }
        }
        let signedIn = member
        guard self.account === account else { throw CancellationError() }
        let (id, added) = try await inTime(handle) { try await context.account.addServer(signedIn, open: false, owner: account, serverID: server.id) }
        OnboardingCache.keepTitle(server.shownTitle, for: id)
        if added { chatJoined.insert(id) }
        return id
    }

    static func enter(_ server: CloudServer, access: OAuthAccess, grant: OAuthGrant, context: AppContext, on controller: UIViewController,
                      makeFlow: (String) throws -> ServerSignInFlow = { try ServerSignInFlow.cloud($0) }) async throws -> (id: String, added: Bool, from: UIViewController) {
        guard let origin = server.origin else { throw ServerSignInError.invalidURL }
        let owner = account
        let flow = try makeFlow(origin)
        let handle = HappyCloud.handle(server.name)
        let signedIn = try await inTime(handle) { try await flow.signedIn(access: access, grant: grant, installation: .recorded) }
        let accounts = context.account
        // Hand off only a successful join, keyed by member connection (two may share a server).
        func keep(_ member: ServerSignInFlow.SignedIn) async throws -> (String, Bool) {
            let onboarding = await flow.readOnboarding(for: member)
            guard self.account === owner else { throw CancellationError() }
            let (id, kept) = try await inTime(handle) { try await accounts.addServer(member, open: false, owner: owner, serverID: server.id) }
            OnboardingCache.keepTitle(server.shownTitle, for: id)
            // Signed in to while it chatted: this is still the join.
            let added = chatJoined.remove(id) != nil || kept
            OnboardingPresenter.joins[id] = .init(joined: added, profiled: signedIn.needsProfile, onboarding: onboarding,
                                                  revision: accounts.agentConnections.signInRevision(for: id),
                                                  chatted: cacheKey(for: server, context: context).map { OnboardingPresenter.chatted.remove($0) != nil } ?? false)
            return (id, added)
        }
        // Its onboarding read first: the server opens on its first step, never on an empty wait.
        guard signedIn.needsProfile else {
            let (id, added) = try await keep(signedIn)
            return (id, added, controller)
        }
        guard isShown(controller), let navigation = controller.navigationController else { throw NameNeeded() }
        let suggested = await flow.suggestedName(for: signedIn)
        guard isShown(controller) else { throw NameNeeded() }
        let saved = Saved()
        let screen = CloudProfileViewController(
            context: context, handle: server.shownTitle, prefill: appleName ?? suggested, seed: server.name, gettingIn: true
        ) { name, photo in
            let named = try await inTime(handle) { try await flow.saveProfile(name, for: signedIn) }
            saved.signedIn = named
            guard let photo else { return true }
            return (try? await inTime(handle) { try await flow.saveProfilePhoto(photo, for: named) }) != nil
        }
        return try await withCheckedThrowingContinuation { continuation in
            let resume = { (result: Result<(id: String, added: Bool, from: UIViewController), any Error>) in
                guard !saved.resumed else { return }
                saved.resumed = true
                continuation.resume(with: result)
            }
            // Continue spins on until the server is open, or this failed.
            screen.finished = { photoSaved in
                guard let photoSaved, let named = saved.signedIn else { return resume(.failure(NameNeeded())) }
                appleName = nil
                if !photoSaved { photoNotePending = true }
                do {
                    let (id, added) = try await keep(named)
                    resume(.success((id, added, screen)))
                    for _ in 0..<200 where isShown(screen) && accounts.agentConnections.activeID != id { try? await Task.sleep(for: .milliseconds(25)) }
                } catch {
                    if navigation.viewControllers.contains(controller) { navigation.popToViewController(controller, animated: true) }
                    resume(.failure(error))
                }
            }
            pushTyping(screen, on: navigation)
        }
    }

    /// What Create your profile saved, read once it is done.
    private final class Saved: @unchecked Sendable {
        var signedIn: ServerSignInFlow.SignedIn?
        var resumed = false
    }

    /// How long typing pauses before a server name is judged: its rules and
    /// whether it is free are said only once the person stops, as desktop's.
    nonisolated static let nameCheckDelay: Duration = .milliseconds(800)

    /// Whether `name` is free, asked once typing pauses; nil once typing
    /// went on. An ended session is the flow's (`sessionEnded`).
    static func check(_ name: String, on screen: CloudFullscreenViewController) async -> Result<CloudAccount.Availability, any Error>? {
        try? await Task.sleep(for: nameCheckDelay)
        guard !Task.isCancelled else { return nil }
        let answer: Result<CloudAccount.Availability, any Error>
        do {
            if let availability = screen.driver?.availability { answer = .success(try await availability(name)) }
            else if let account { answer = .success(try await account.availability(name)) }
            else { throw CloudAccountError.signInRequired }
        } catch { answer = .failure(error) }
        guard !Task.isCancelled else { return nil }
        if case .failure(CloudAccountError.signInRequired) = answer {
            screen.driver?.send(.sessionEnded)
            return nil
        }
        return answer
    }

    /// How long a server's sign-in may go on before it is said to have
    /// failed: desktop's invite accept's. Never a wait without end.
    nonisolated static let connectLimit: Duration = .seconds(30)

    /// A server's sign-in past `connectLimit`.
    struct TimedOut: Error {
        let server: String
    }

    /// `operation`'s answer, or `TimedOut` once `connectLimit` has passed;
    /// what was asked then goes on unwaited, so nothing half kept is cut
    /// short (a server kept late is there on Try again).
    static func inTime<T: Sendable>(_ server: String, limit: Duration = connectLimit, _ operation: @escaping @Sendable () async throws -> T) async throws -> T {
        let once = Once<T>()
        return try await withCheckedThrowingContinuation { continuation in
            once.continuation = continuation
            Task {
                do { once.finish(.success(try await operation())) } catch { once.finish(.failure(error)) }
            }
            Task {
                try? await Task.sleep(for: limit)
                once.finish(.failure(TimedOut(server: server)))
            }
        }
    }

    /// The first answer of two racing: the other is dropped.
    private final class Once<T: Sendable>: @unchecked Sendable {
        private let lock = NSLock()
        var continuation: CheckedContinuation<T, any Error>?

        func finish(_ result: Result<T, any Error>) {
            lock.lock()
            let waiting = continuation
            continuation = nil
            lock.unlock()
            waiting?.resume(with: result)
        }
    }

    static func problem(_ error: any Error) -> String {
        switch error {
        case is NameNeeded: Strings.ServerSignIn.nameNeeded
        case let error as TimedOut: Strings.CloudConnect.timedOut(error.server)
        case let error as CloudAccountError: Strings.HappyCloud.failure(error)
        // Happy Cloud's API out of reach, or its session's refresh: the
        // account stays signed in, to try again.
        case OAuthError.network: Strings.HappyCloud.unreachable
        case is URLError: Strings.Connectivity.message(for: error)
        default: Strings.ServerSignIn.failure(error)
        }
    }
}

/// The gradient, under a bar that shows it through, for every Cloud screen.
@MainActor
class CloudFullscreenViewController: UIViewController {
    let gradient = GrainGradientView(palette: StartViewController.Colors.grain)
    let toast = WarningToastView()
    /// The getting-in step this screen is (`onboarding_step_viewed`), if any.
    var onboardingStep: AnalyticsEvent.OnboardingStep? { nil }
    /// It says its step's arrival itself, not as it appears.
    var saysOwnStep: Bool { false }
    /// The kept connection the step is about, if any.
    var onboardingConnection: String? { nil }
    /// The server's onboarding gate this screen is, if any: its presenter
    /// says (`OnboardingPresenter`).
    var onboardingGate: AnalyticsEvent.OnboardingGate?
    /// Where what is used on it is used: its step, else its gate.
    var analyticsPlace: AnalyticsEvent.Place? { onboardingStep.map { .step($0) } ?? onboardingGate.map { .gate($0) } }
    /// The connect flow this screen is one of; nil for a step outside it.
    weak var driver: CloudFlowDriver?

    override func viewDidLoad() {
        super.viewDidLoad()
        gradient.frame = view.bounds
        gradient.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(gradient)
        view.addSubview(toast)
        let bar = UINavigationBarAppearance()
        bar.configureWithTransparentBackground()
        navigationItem.standardAppearance = bar
        navigationItem.scrollEdgeAppearance = bar
        navigationItem.compactAppearance = bar
        minimalBackButton()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        view.bringSubviewToFront(toast)
        toast.place(in: view.bounds, safeArea: view.safeAreaInsets)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if let step = onboardingStep, !saysOwnStep { Analytics.shared.onboardingStepViewed(step, on: self, connection: onboardingConnection) }
        if let context = (self as? CloudWelcomeViewController)?.context ?? (self as? CloudStageViewController)?.context,
           self is CloudWelcomeViewController || self is CloudCreateViewController || self is CloudOnboardingChatViewController || self is CloudWaitlistViewController {
            var items = (navigationItem.rightBarButtonItems ?? []).filter { $0.accessibilityIdentifier != "cloud-accounts" }
            if let item = CloudAccountMenu.item(context: context, from: self) { items.append(item) }
            navigationItem.rightBarButtonItems = items
        }
        stepAppeared()
        driver?.appeared(self)
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        placeWillDisappear()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        toast.hide(animated: false)
        // Back or swiped away from a step: left unfinished.
        stepDisappeared(onboardingStep)
        Analytics.shared.onboardingStepLeft(self)
        // Popped (Back, a finished edge swipe) or swapped away: the flow hears it.
        driver?.left(self)
    }

    /// Errors and warnings overlay the screen, without participating in its layout.
    func warn(_ text: String?) {
        guard let text, !text.isEmpty else { return toast.hide() }
        loadViewIfNeeded()
        toast.show(text)
    }
}

/// Happy Cloud's welcome, desktop's (`CLOUD_SLIDES` in a `WelcomeScreen`),
/// with the sign-in in its action's place: its slides in the first screen's
/// gallery, their top where the first screen's slides' is, Sign in with
/// Apple where Start is, Continue with Google under it, and Sign in with
/// GitHub and Continue with email under them, the last where the first
/// screen's Scan QR code is (`CloudWelcomeLayout`).
///
/// The four are one set of pills (`CloudProviderButton`) in the first
/// screen's two styles, their marks in one column. From a tap on
/// Apple's, Google's or GitHub's until that sign-in ends, its pill spins
/// and all four are off (`signingIn`): through the provider's sheet and
/// the accounts service, and on success until the next screen has taken
/// the welcome's place. Cancelled or failed, they are back as they were.
///
/// - Sign in with Apple: Sign in with Apple, then `POST /v1/auth/native`.
/// - Continue with Google: Google's own sign-in, then `POST /v1/auth/native`
///   the same way.
/// - Sign in with GitHub: the accounts service's authorization request
///   with `provider=github`, which goes straight to GitHub, in the app's
///   own browser sheet.
/// - Continue with email: the address, then the code sent to it
///   (`CloudEmailViewController`), all in the app.
///
/// ⋯ in the bar has Get help (`StartMenu.helpButton`). A toast says when
/// the account's sign-in has ended, or why one failed. Ten taps on the cloud mark within four seconds open a
/// test account's sign-in.
final class CloudWelcomeViewController: CloudFullscreenViewController, CloudFlowScreen, AssignedWelcome, ASWebAuthenticationPresentationContextProviding {
    /// The sign-in between the intro and the computer, never Happy Cloud's.
    let beforeComputer: Bool
    /// The welcome itself (`login-first`): the intro's slides over the ways
    /// to sign in, then the first screen's "or" and Scan QR code.
    let isFirst: Bool
    var isIntro: Bool { isFirst }
    var bypassedByLink = false
    var onClose: (() -> Void)? {
        didSet { if isViewLoaded { updateClose() } }
    }
    private(set) var scan: RoundButton?
    private var or: StyledLabel?
    private var scanning = false {
        didSet { updateBusy() }
    }
    /// Opened by Can’t access a computer? (`CloudScreens.setUpHere`).
    let setsUpHere: Bool
    private(set) var skip: RoundButton?
    /// Desktop's Cloud slides: the Happy Cloud mark in liquid metal, then 🤖, 🔒, ✨, 👐.
    static let slides = StartGalleryView.cloudSlides

    let context: AppContext
    private static let log = Logger(subsystem: "engineering.happy", category: "cloud-sign-in")
    private var expired: Bool
    private let scroll = UIScrollView()
    let gallery: StartGalleryView
    let appleButton = CloudProviderButton(.apple, title: Strings.CloudConnect.apple, identifier: "cloud-apple")
    let google = CloudProviderButton(.google, title: Strings.CloudConnect.google, identifier: "cloud-google")
    let github = CloudProviderButton(.github, title: Strings.CloudConnect.github, identifier: "cloud-github")
    let email = CloudProviderButton(.email, title: Strings.CloudEmail.action, identifier: "cloud-email")
    /// The last sign-in this phone keeps (`CloudLastSignIn`): "Last used"
    /// on its way's pill, and, after an email sign-in, the email step
    /// filled in with its address.
    /// Only a label: choosing it is a real sign-in.
    private(set) var last: CloudLastSignIn?
    let lastUsed = CloudBadgeView(Strings.CloudConnect.lastUsed)
    /// Where the label is kept; the tests' own.
    var defaults = UserDefaults.standard
    /// The first screen, measured and never shown, so the slides line up
    /// with its slides (`StartViewController.Reference`).
    private let reference = StartViewController.Reference()
    private var taps = CloudLogoTaps()
    private var browser: ASWebAuthenticationSession?
    private var apple: CloudApple?
    /// The sign-in running, its pill spinning and all four off; nil when
    /// none is.
    private(set) var signingIn: CloudSignInProvider? {
        didSet { updateBusy() }
    }
    private func updateBusy() {
        let free = signingIn == nil && !scanning
        skip?.isEnabled = free
        scan?.isLoading = scanning
        scan?.isEnabled = free
        if beforeComputer { navigationItem.rightBarButtonItem?.isEnabled = free }
        for button in [appleButton, google, github, email] {
            button.isBusy = button.provider == signingIn
            button.isEnabled = free
        }
    }
    /// Signed in, the pill spinning until the welcome goes; should the
    /// welcome come back instead, that sign-in is over.
    private var signedIn = false
    /// Where the test account's and email's sign-ins go; the tests' fake
    /// accounts.
    var http: any HTTPTransport = NoRedirectURLSessionTransport()

    override var onboardingStep: AnalyticsEvent.OnboardingStep? { isFirst ? .welcome : .signIn }
    override var saysOwnStep: Bool { isFirst }
    private var step: AnalyticsEvent.OnboardingStep { isFirst ? .welcome : .signIn }

    init(context: AppContext, expired: Bool = false, beforeComputer: Bool = false, setsUpHere: Bool = false, isFirst: Bool = false) {
        self.isFirst = isFirst
        self.beforeComputer = beforeComputer
        self.setsUpHere = setsUpHere
        // The slides show once. A sign-in after them holds one still picture.
        gallery = if isFirst {
            StartGalleryView(slides: StartGalleryView.startSlides)
        } else if beforeComputer {
            StartGalleryView(slides: [.init(art: .logo, title: Strings.Start.signUpTitle, body: Strings.Start.signUpBody)])
        } else {
            StartGalleryView(slides: setsUpHere ? Array(Self.slides.prefix(1)) : Self.slides, interval: StartGalleryView.cloudInterval)
        }
        self.context = context
        self.expired = expired
        super.init(nibName: nil, bundle: nil)
        followsTextSize()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = !beforeComputer ? "cloud-welcome" : "happy-welcome"
        navigationItem.rightBarButtonItem = StartMenu.helpButton(from: self, identifier: "cloud-welcome-more")
        if isFirst {
            navigationItem.rightBarButtonItem?.accessibilityIdentifier = "intro-more"
            navigationItem.rightBarButtonItem?.menu = UIMenu(children: [UIDeferredMenuElement.uncached { [weak self] done in
                guard let self else { return done([]) }
                done(StartMenu.items(context: context, from: self, busy: signingIn != nil || scanning) { [weak self] in self?.scanning = $0 })
            }])
        }
        updateClose()
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.showsVerticalScrollIndicator = false
        scroll.alwaysBounceVertical = false
        view.addSubview(scroll)
        appleButton.onTap = { [weak self] in
            Analytics.shared.controlUsed(.signInApple, on: self?.step ?? .signIn)
            Task { await self?.signInWithApple() }
        }
        google.onTap = { [weak self] in
            Analytics.shared.controlUsed(.signInGoogle, on: self?.step ?? .signIn)
            Task { await self?.signInWithGoogle() }
        }
        github.onTap = { [weak self] in
            Analytics.shared.controlUsed(.signInGithub, on: self?.step ?? .signIn)
            Task { await self?.signInWithGitHub() }
        }
        email.onTap = { [weak self] in
            guard let self, signingIn == nil else { return }
            Analytics.shared.controlUsed(.signInEmail, on: step)
            warn(nil)
            // Only an email sign-in's own address: Apple's or Google's may be
            // a relay (Hide My Email) nobody typed or would sign in with.
            let email = last?.method == .email ? last?.email : nil
            CloudScreens.pushTyping(CloudEmailViewController(context: context, http: http, email: email, happyAccount: beforeComputer), on: navigationController)
        }
        if !beforeComputer { gallery.onArtTap = { [weak self] in self?.logoTapped(at: Date()) } }
        lastUsed.accessibilityIdentifier = "cloud-last-used"
        for subview in [gallery, appleButton, google, github, email, lastUsed] as [UIView] { scroll.addSubview(subview) }
        if isFirst {
            let or = StyledLabel(style: TextStyles.startSeparator, color: Palette.startTextFaint, lines: 1, alignment: .center)
            or.string = Strings.Start.or
            or.accessibilityIdentifier = "start-or"
            scroll.addSubview(or)
            self.or = or
            let action = RoundButton(title: Strings.Onboarding.scanButton)
            action.glass = .regular
            action.label.color = Palette.startText
            action.spinner.color = StartViewController.Colors.text
            action.accessibilityIdentifier = "intro-scan"
            action.onTap = { [weak self] in self?.startScan() }
            scroll.addSubview(action)
            scan = action
        } else if beforeComputer {
            let action = RoundButton(title: L.onboarding_continueWithoutAccount, display: .inverted)
            action.label.color = Palette.startTextSecondary
            action.accessibilityIdentifier = "auth-skip"
            action.onTap = { [weak self] in self?.continueWithoutAccount() }
            scroll.addSubview(action)
            skip = action
        }
        reference.install(in: view)
        showLast()
    }

    private func updateClose() {
        guard let onClose else { return }
        let item = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { _ in
            Analytics.shared.controlUsed(.close, on: .welcome)
            Analytics.shared.onboardingLeft(.welcome, how: .close)
            onClose()
        })
        item.accessibilityIdentifier = "start-close"
        navigationItem.leftBarButtonItem = item
    }

    /// `login-first`'s other way in; whatever it reads, `HappyScan` routes.
    private func startScan() {
        guard signingIn == nil, !scanning else { return }
        Analytics.shared.controlUsed(.welcomeScanCode, on: .welcome)
        Analytics.shared.onboardingWayChosen(.scanCode)
        AccountAdding.begin(context: context, from: self) { [weak self] in self?.scanning = $0 }
    }

    /// The kept label, read again each time the welcome shows: a sign-in
    /// since may have changed it.
    private func showLast() {
        last = CloudLastSignIn.load(defaults: defaults)
        lastUsed.isHidden = last?.method == nil
        for button in [appleButton, google, github, email] {
            button.accessibilityValue = button.provider.method == last?.method ? Strings.CloudConnect.lastUsed : nil
        }
        view.setNeedsLayout()
    }

    private func pill(_ method: CloudLastSignIn.Method) -> CloudProviderButton {
        switch method {
        case .apple: appleButton
        case .google: google
        case .github: github
        case .email: email
        }
    }

    /// Back from a step that was typing, the keyboard goes down with the
    /// pop rather than after it.
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .portraitOnPhone }

    /// The welcome's layout: Apple's, Google's, GitHub's and email's
    /// buttons (`buttons`, in that order) each as wide as its mark and
    /// words, all as wide as the widest, so their marks stand in one column.
    static func layout(size: CGSize, safeArea: LayoutInsets, buttons: [CloudProviderButton], slides: [StartLayout.Slide], dots: CGSize,
                       reference: StartViewController.Reference, skip: CGSize = .zero, separator: CGSize = .zero) -> CloudWelcomeLayout {
        CloudWelcomeLayout(
            size: size,
            safeArea: safeArea,
            button: buttons[0].sizeThatFits(.zero),
            google: buttons[1].sizeThatFits(.zero),
            secondary: buttons[2].sizeThatFits(.zero),
            tertiary: buttons[3].sizeThatFits(.zero),
            slides: slides,
            dots: dots,
            startGallery: reference.layout(size: size, safeArea: safeArea).gallery.minY, skip: skip, separator: separator
        )
    }

    /// The welcome, measured and never shown, for a step after it to put
    /// its art and title where the welcome's are (the waitlist).
    @MainActor final class Reference {
        private let start = StartViewController.Reference()
        private let slides = StartGalleryView.Measure(slides: CloudWelcomeViewController.slides)
        private let buttons = [CloudProviderButton(.apple, title: Strings.CloudConnect.apple, identifier: ""),
                               CloudProviderButton(.google, title: Strings.CloudConnect.google, identifier: ""),
                               CloudProviderButton(.github, title: Strings.CloudConnect.github, identifier: ""),
                               CloudProviderButton(.email, title: Strings.CloudEmail.action, identifier: "")]

        func install(in view: UIView) {
            start.install(in: view)
            for piece in slides.labels.flatMap({ [$0.title, $0.body] }) + buttons as [UIView] {
                piece.isHidden = true
                piece.isAccessibilityElement = false
                piece.accessibilityElementsHidden = true
                view.addSubview(piece)
            }
        }

        /// The welcome's art (its square) and title top in `view`, under
        /// the same bar.
        func anchors(in view: UIView, bar: UINavigationBar?) -> (art: CGRect, title: CGFloat) {
            var insets = view.safeAreaInsets
            if let bar, !bar.isHidden { insets.top = max(0, insets.top - bar.frame.height) }
            let layout = CloudWelcomeViewController.layout(size: view.bounds.size, safeArea: LayoutInsets(insets), buttons: buttons,
                                                           slides: slides.slides, dots: slides.dotsSize, reference: start)
            let gallery = layout.start.gallery
            return (layout.start.art.offsetBy(dx: gallery.minX, dy: gallery.minY), gallery.minY + (layout.start.titles.first?.minY ?? 0))
        }
    }

    override func viewIsAppearing(_ animated: Bool) {
        super.viewIsAppearing(animated)
        turnsUprightOnPhone()
        if !isMovingToParent {
            view.window?.endEditing(true)
            showLast()
        }
        if signedIn {
            signedIn = false
            signingIn = nil
        }
    }

    override func viewDidAppear(_ animated: Bool) {
        if isFirst {
            if onClose != nil { Analytics.shared.screenViewed(.accountAdd) }
            Analytics.shared.onboardingStepViewed(.welcome, on: self, welcomeVariant: bypassedByLink ? nil : .loginFirst)
            bypassedByLink = false
        }
        if beforeComputer { Analytics.shared.cloudSignInOffered(again: false) }
        super.viewDidAppear(animated)
        gallery.isRunning = true
        if expired {
            expired = false
            warn(Strings.CloudConnect.expired)
        }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        gallery.isRunning = false
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        // The first screen's safe area: without this one's bar, which sits over its top row.
        var insets = view.safeAreaInsets
        if let bar = navigationController?.navigationBar, !bar.isHidden {
            insets.top = max(0, insets.top - bar.frame.height)
        }
        let layout = Self.layout(size: view.bounds.size, safeArea: LayoutInsets(insets), buttons: [appleButton, google, github, email],
                                 slides: gallery.slides, dots: gallery.dotsSize, reference: reference,
                                 skip: (skip ?? scan)?.layout(width: StartLayout.Metrics.buttonMinWidth).size ?? .zero,
                                 separator: or?.measurable.size(fitting: .greatestFiniteMagnitude) ?? .zero)
        scroll.frame = view.bounds
        scroll.contentSize = CGSize(width: view.bounds.width, height: insets.top + layout.start.contentHeight + insets.bottom)
        gallery.setLayoutFrame(layout.start.gallery)
        gallery.apply(layout.start)
        appleButton.setLayoutFrame(layout.button)
        google.setLayoutFrame(layout.google)
        github.setLayoutFrame(layout.secondary)
        email.setLayoutFrame(layout.tertiary)
        skip?.setLayoutFrame(layout.skip)
        scan?.setLayoutFrame(layout.skip)
        or?.setLayoutFrame(layout.separator)
        if let method = last?.method {
            lastUsed.setLayoutFrame(CloudWelcomeLayout.badge(lastUsed.sizeThatFits(.zero), on: pill(method).frame))
        }
    }

    /// The tenth tap within four seconds opens a test account's sign-in.
    func logoTapped(at now: Date) {
        guard taps.tap(at: now) else { return }
        taps = CloudLogoTaps()
        let signIn = CloudTestSignInViewController(context: context)
        signIn.http = http
        CloudScreens.pushTyping(signIn, on: navigationController)
    }

    private func signInWithApple() async {
        await signIn(with: .apple) {
            let apple = CloudApple(anchor: view)
            self.apple = apple
            defer { self.apple = nil }
            let identity = try await apple.signIn()
            CloudScreens.appleName = identity.name ?? CloudScreens.appleName
            return try await CloudAccount.signIn(provider: "apple", idToken: identity.idToken, nonce: identity.nonce,
                                                 authorizationCode: identity.authorizationCode, name: identity.name)
        }
    }

    /// Google's own sign-in, then the accounts service with the nonce its ID
    /// token was bound to, as Apple's.
    private func signInWithGoogle() async {
        await signIn(with: .google) {
            let identity = try await CloudGoogle.signIn(presenting: self)
            return try await CloudAccount.signIn(provider: "google", idToken: identity.idToken, nonce: identity.nonce,
                                                 authorizationCode: nil, name: nil)
        }
    }

    /// GitHub's own page in the app's browser sheet, ephemeral: no Safari
    /// cookie comes in, so after Back signs the account out another GitHub
    /// account can be picked, and iOS asks no "wants to use … to sign in"
    /// first. Passwords and passkeys still fill.
    private func signInWithGitHub() async {
        await signIn(with: .github) {
            let request = try CloudAccount.request(provider: "github")
            let callback = try await CloudBrowser.authenticate(request.url, anchor: self, ephemeral: true) { self.browser = $0 }
            return try await CloudAccount.signIn(request, callback: callback)
        }
    }

    /// One sign-in with `provider`, its pill spinning and the others off
    /// throughout; none while another runs. Cancelling it shows nothing.
    func signIn(with provider: CloudSignInProvider, _ attempt: @MainActor () async throws -> CloudAccount) async {
        guard signingIn == nil else { return }
        signingIn = provider
        warn(nil)
        Analytics.shared.cloudSignInStarted(provider: provider.method)
        do {
            let account = try await attempt()
            signedIn = true
            await CloudScreens.signedIn(account, method: provider.method, context: context, from: self)
            return
        } catch OAuthError.cancelled {
            Analytics.shared.cloudSignInCancelled(provider: provider.method)
        } catch let error as ASAuthorizationError where provider == .apple {
            if error.code == .canceled {
                Analytics.shared.cloudSignInCancelled(provider: provider.method)
            } else {
                Self.log.error("Sign in with Apple failed: \(error.code.rawValue, privacy: .public)")
                Analytics.shared.cloudSignInFailed(error, provider: provider.method)
                warn(Strings.CloudConnect.appleFailed)
            }
        } catch {
            Analytics.shared.cloudSignInFailed(error, provider: provider.method)
            if !beforeComputer { warn(await Strings.HappyCloud.diagnosedFailure(error)) }
            else { warn(L.native_providerAccounts_signInFailed) }
        }
        signingIn = nil
    }

    /// The flow is on the welcome again after a sign-in made here (its
    /// session ended as the list was read, or Back while it was): that
    /// sign-in is over, and the pills are back as they were.
    func signInEnded() {
        signedIn = false
        signingIn = nil
    }

    /// The account's sign-in has ended: said over the pills, now or as
    /// the welcome comes in.
    func sayExpired() {
        if viewIfLoaded?.window == nil { expired = true } else { warn(Strings.CloudConnect.expired) }
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor { CloudBrowser.anchor(view) }
}

/// One Happy Cloud step after the welcome: the gradient, optional art, a
/// title, a line under it, what the step holds, and its actions at the
/// bottom (`CloudStageLayout`).
///
/// Nothing on a step moves but for the keyboard:
/// - what went wrong and can be tried again (a wrong code, no network) is
///   said in a toast over the top of the step (`warn`, `WarningToastView`),
///   which lies over it and moves nothing; it goes when it is closed, the
///   person acts again (`warn(nil)`) or the step leaves the screen;
/// - the block is centred by its steady measure (`steadyContentHeight`,
///   `steadyBody`), so a status line, a hint or a list arriving grows down
///   from where it is; a status line keeps two lines' room
///   (`statusRoom`). The actions keep their places, the primary's even
///   while it is hidden (`keepsActionRoom`). A list (`pinsActions`)
///   scrolls alone between the title and the actions, which all stay put,
///   so a long one never pushes them out of sight;
/// - the keyboard is followed as the chat's composer follows it: from its
///   will-change notification, on its own duration and curve, in one
///   animation (`keyboardWillChange`). A finger drags it down as the
///   chat's (`CloudStageKeyboard`): the step follows it frame by frame,
///   from where it rests (`keyboardDrop`), so catching it moves nothing,
///   and goes with its release. Where UltraView can't drive the keyboard,
///   the system's interactive dismissal moves it and the step follows the
///   layout guide the same way. A step coming in reads where the keyboard
///   already is (`viewIsAppearing`), so a push with the keyboard up moves
///   nothing.
class CloudStageViewController: CloudFullscreenViewController, CloudFlowScreen, CloudTyping, KeyboardPushed, UIScrollViewDelegate {
    let context: AppContext
    let scroll: UIScrollView = CloudStageScroll()
    let art: StateSceneView?
    let titleLabel: StyledLabel
    let bodyLabel: StyledLabel
    /// The body in Markdown, in `bodyLabel`'s place while it is set
    /// (`showBody`): the agent's own words on the chat's handoff screen.
    private(set) var bodyWords: OnboardingChatWords?
    let content = UIView()
    let primary: RoundButton
    /// Shown in the primary action's place instead of it, such as Sign in
    /// with Apple's own button.
    var primaryReplacement: UIView? {
        didSet {
            oldValue?.removeFromSuperview()
            primary.isHidden = primaryReplacement != nil
            if let primaryReplacement { (pinsActions ? view : scroll).addSubview(primaryReplacement) }
            relayout()
        }
    }
    let secondary: RoundButton?
    /// The secondary action (onboarding's Skip) is the bar's right item,
    /// in the place of ⋯ Get help, rather than under the primary
    /// (Steve, 2026-12-15). Its button keeps its title, state and action,
    /// and is never laid out; hidden, ⋯ comes back. Set before the view loads.
    var secondaryInBar = false
    /// The secondary action under the primary, unless it is in the bar.
    private var placedSecondary: RoundButton? { secondaryInBar ? nil : secondary }
    /// ⋯ with Get help, the bar's while the secondary isn't.
    private var helpItem: UIBarButtonItem?
    private lazy var secondaryItem = UIBarButtonItem(title: secondary?.title, primaryAction: UIAction { [weak self] _ in self?.secondary?.tapped() })
    /// A quiet text action under the secondary one, the step's last (the
    /// code step's Change email).
    let tertiary: RoundButton?
    /// Pinned to the keyboard layout guide: where a finger has the keyboard
    /// while it drags it.
    private let keyboardProbe = UIView()
    /// The keyboard's top in the view as its last notification said; nil
    /// while it is down.
    private(set) var keyboardTop: CGFloat?
    /// A typing step keeps the same form geometry as QuickType/AutoFill
    /// comes and goes. Insets still follow the actual keyboard frame.
    private var keyboardAnchor: CGFloat?
    /// A finger is dragging the keyboard down in the system's interactive
    /// dismissal: the layout follows the guide.
    private var followsGuide = false
    /// Puts the keyboard away under a finger, as the chat's.
    private lazy var keyboard = CloudStageKeyboard(view: view, scroll: scroll) { [weak self] change in self?.keyboardDriven(change) }
    /// Where a finger has the keyboard (`keyboard`) while it drags it; nil
    /// otherwise.
    private var draggedTop: CGFloat?
    /// The keyboard's resting geometry the screen last scrolled for.
    private var scrolledForKeyboard: CGFloat?
    /// Pushed while the keyboard comes (`KeyboardPush`): laid out with it
    /// down, whatever the guide already says, so its notification carries
    /// the step up with it.
    private var startsDown = false
    /// Between coming in and starting to go: a step on its way out stays as
    /// it is while the keyboard leaves with it (a pop takes the keyboard
    /// sideways with the step, not down).
    private var showing = false
    /// The actions' places are kept while they are hidden (Continue until a
    /// server is joined, Try Again until a connection fails), so showing one
    /// moves nothing. Off for a step whose only action is in its content.
    var keepsActionRoom = true
    /// Only the step's content scrolls, while its art, title, line and
    /// actions stay in place around it (`CloudStageLayout`): a list that
    /// can be long. Set before the view loads.
    var pinsActions = false
    /// With `pinsActions` and a raised header, the art, title and line
    /// scroll with the content from the start: the whole step scrolls,
    /// only the bar and the actions stay, over it. What scrolls runs to
    /// the screen's edges, under the bar and the actions, with only a
    /// fade at the foot, from a little over the action down
    /// (`CloudStageLayout.footFade`; Kirill, 2026-12-15). Set before the
    /// view loads.
    var scrollsHeader = false
    /// The art right under the bar, the title and line after it, and what
    /// the step holds right under them (`CloudStageLayout`'s `raised`):
    /// onboarding's steps. What scrolls up fades before it reaches the bar.
    var header: CloudStageLayout.Header = .centered
    var raisesHeader: Bool {
        get { header != .centered }
        set { header = newValue ? .raised : .centered }
    }
    /// The body the block is centred by when the body changes (Connecting's
    /// failure); nil: the body as it is.
    var steadyBody: String? {
        didSet { steadyBodyLabel = steadyBody.map { CloudStageViewController.bodyLabel($0) } }
    }
    /// `steadyBody`, measured as the body is.
    private var steadyBodyLabel: StyledLabel?
    /// With `pinsActions`, what scrolls fades out under the line and over
    /// the actions, so a row never runs into them.
    private let fade = CAGradientLayer()
    /// Where a whole-scrolling step's foot fade was last drawn from.
    private var footFade: CGFloat?
    /// Where the pinned actions start in the view; the view's bottom
    /// without any shown.
    private var actionsTop: CGFloat?
    /// Where the scrolled list starts to fade under the line, with `pinsActions`.
    private var listTop: CGFloat = 0
    /// The header scrolls with a raised list (very large text).
    private var headerScrolls = false
    /// A centred line under the actions, the last thing on the step. Set
    /// before the view loads.
    var footnote: StyledLabel?
    /// A letter's art and title top, where the screen before had its own
    /// (`CloudStageLayout`'s `letter`); nil: under the bar.
    var letterAnchors: (art: CGRect, title: CGFloat)? { nil }
    /// The first screen, measured and never shown, for `heroAnchors`.
    private let startReference = StartViewController.Reference()
    /// Whether the step's scene and title sit where the first screen's
    /// mark and title are, at its size, so the mark never moves through
    /// onboarding (Kirill, 2026-12-13): every step with a scene but a list
    /// (Your servers), a field (the keyboard moves those) or a letter.
    var anchorsToStart: Bool {
        art != nil && !pinsActions && typingField == nil && (header == .centered || header == .raised)
    }
    /// The first screen's art square and title top in this view, when
    /// `anchorsToStart`.
    var heroAnchors: (art: CGRect, title: CGFloat)? {
        anchorsToStart ? startReference.hero(in: view, bar: navigationController?.navigationBar) : nil
    }

    /// `play`: how the scene plays (`StateSceneView.Play`); a still one never moves.
    init(context: AppContext, scene: StateScene?, title: String, body: String, primary: String, secondary: String? = nil, secondaryDisplay: RoundButtonDisplay = .inverted,
         tertiary: String? = nil, play: StateSceneView.Play = .onAppear) {
        self.context = context
        art = scene.map { StateSceneView(scene: $0, size: CloudStageLayout.Metrics.scene, play: play, replayLabel: title) }
        titleLabel = StartGalleryView.titleLabel(title)
        bodyLabel = CloudStageViewController.bodyLabel(body)
        self.primary = RoundButton(title: primary)
        self.secondary = secondary.map { RoundButton(title: $0, size: secondaryDisplay == .filled ? .large : .normal, display: secondaryDisplay) }
        self.tertiary = tertiary.map { RoundButton(title: $0, size: .normal, display: .inverted) }
        super.init(nibName: nil, bundle: nil)
        for button in [self.primary, self.secondary].compactMap({ $0 }) where button.display == .filled {
            button.label.style.maxScale = CloudStageLayout.Metrics.pillTextMaxScale
        }
        if let secondary = self.secondary, secondaryDisplay == .inverted { Self.quiet(secondary) }
        if let tertiary = self.tertiary { Self.quiet(tertiary) }
        followsTextSize()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// A step's line: a slide's, grown no further than its title.
    static func bodyLabel(_ string: String) -> StyledLabel {
        StartGalleryView.bodyLabel(string, style: TextStyles.cloudStageBody)
    }

    /// A text action in the gradient's secondary colour.
    static func quiet(_ button: RoundButton) {
        button.label.color = Palette.startTextSecondary
        button.spinner.color = UIColor(Palette.startTextSecondary)
    }

    /// The room a status line keeps whether or not it says anything: two
    /// lines, the longest the steps say.
    static var statusRoom: CGFloat { 2 * (TextStyles.startSlideBody.lineHeight ?? 24) }

    /// A status line's height in the column: its room, or more for a longer one.
    static func statusHeight(_ status: StyledLabel, width: CGFloat) -> CGFloat {
        max(statusRoom, status.string.isEmpty ? 0 : status.measurable.height(fitting: width))
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        startReference.install(in: view)
        // Every step's ⋯ with Get help, as the welcome's, where the step has
        // nothing there already (onboarding's Exit); a step with its own replaces it.
        if navigationItem.rightBarButtonItem == nil {
            navigationItem.rightBarButtonItem = StartMenu.helpButton(from: self, identifier: "cloud-step-more")
        }
        if secondaryInBar, let secondary {
            helpItem = navigationItem.rightBarButtonItem
            secondary.onStateChange = { [weak self] in self?.placeSecondaryItem() }
        }
        scroll.contentInsetAdjustmentBehavior = .never
        // Its keyboard mode is the step's keyboard's (`CloudStageKeyboard`).
        scroll.keyboardDismissMode = .interactive
        scroll.delegate = self
        // A step that scrolls whole tucks under the bar as chat detail's
        // messages do: the bar's own soft material over it, no line.
        if pinsActions, scrollsHeader { scroll.topEdgeEffect.style = .soft }
        view.addSubview(scroll)
        // A list scrolls alone, under its art, title and line (`pinsActions`).
        for subview in [art, titleLabel, bodyLabel, bodyWords].compactMap({ $0 as UIView? }) { (pinsActions ? view : scroll).addSubview(subview) }
        scroll.addSubview(content)
        for subview in [primary, placedSecondary, tertiary, footnote].compactMap({ $0 }) { (pinsActions ? view : scroll).addSubview(subview) }
        // A drag begun on a row's button scrolls the list, as a table's does.
        (scroll as? CloudStageScroll)?.scrollsFromControls = pinsActions
        // The guide, read only while a finger drags the keyboard; a
        // floating or split iPad keyboard covers nothing.
        view.keyboardLayoutGuide.followsUndockedKeyboard = false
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
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardWillChange(_:)), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
    }

    /// Skip in the bar while it is shown, ⋯ while it is hidden; off while
    /// it is off or running.
    private func placeSecondaryItem() {
        guard secondaryInBar, let secondary else { return }
        secondaryItem.title = secondary.title
        secondaryItem.isEnabled = secondary.isEnabled && !secondary.isLoading
        secondaryItem.accessibilityIdentifier = secondary.accessibilityIdentifier
        let item = secondary.isHidden ? helpItem : secondaryItem
        guard navigationItem.rightBarButtonItem !== item else { return }
        navigationItem.setRightBarButton(item, animated: viewIfLoaded?.window != nil)
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        placeSecondaryItem()
    }

    /// The field the step types in, which has the keyboard while it shows;
    /// nil for a step without one.
    var typingField: UITextField? { nil }

    /// Coming in, or back: the keyboard is where the guide says, whatever
    /// it did while this step was away. Back on a step, its field takes
    /// the keyboard as it comes in (the keyboard stays up, taking its
    /// kind), or a step without one puts it away, so the keyboard moves
    /// with the pop rather than after it.
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .portraitOnPhone }

    override func viewIsAppearing(_ animated: Bool) {
        super.viewIsAppearing(animated)
        turnsUprightOnPhone()
        followsGuide = false
        draggedTop = nil
        keyboard.activate()
        view.layoutIfNeeded()
        keyboardTop = startsDown ? nil : guideTop
        keyboardAnchor = keyboardTop
        startsDown = false
        showing = true
        view.setNeedsLayout()
        guard !isMovingToParent else { return }
        if let field = typingField {
            if !field.isFirstResponder { field.becomeFirstResponder() }
        } else {
            view.window?.endEditing(true)
        }
    }

    /// Pushed in (with its keyboard, `CloudScreens.pushTyping`), the field
    /// takes the keyboard the push brought.
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        // Back after an edge swipe let go of halfway, too.
        showing = true
        keyboard.activate()
        if let field = typingField, !field.isFirstResponder { field.becomeFirstResponder() }
    }

    func keyboardPushWillStart(keyboardUp: Bool) { startsDown = !keyboardUp }

    /// The step is in its window now: it rides the keyboard up from here.
    /// Its own observer heard the same notification out of its window, or
    /// hears it after this, and either way moves nothing more
    /// (`keyboardWillChange`).
    func keyboardPushStarted(_ keyboard: Notification) { keyboardWillChange(keyboard) }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        showing = false
        // A finger or a release holding the keyboard lets it go at once,
        // the step staying as it is.
        if keyboard.isDriving { keyboard.dismissImmediately() }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        // Covered or gone: the keyboard isn't this step's to follow.
        keyboard.deactivate()
        draggedTop = nil
    }

    // MARK: The keyboard

    /// The guide's top, nil where it rests on the safe area (no keyboard),
    /// or isn't placed yet: out of a window, or before its first layout,
    /// the probe sits at the view's top.
    private var guideTop: CGFloat? {
        let top = keyboardProbe.frame.maxY
        guard view.window != nil, top > view.safeAreaInsets.top else { return nil }
        return top < view.bounds.maxY - view.safeAreaInsets.bottom - 0.5 ? top : nil
    }

    /// The step goes with the keyboard: to where it ends, in its time, on
    /// its curve, in one animation.
    @objc private func keyboardWillChange(_ note: Notification) {
        // A finger's release or return already carries the step.
        if isViewLoaded, keyboard.handle(note) { return }
        guard isViewLoaded, showing, let window = view.window,
              let end = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue else { return }
        let local = view.convert(end, from: window.screen.coordinateSpace)
        // Undocked (an iPad's floating or split keyboard) it covers nothing.
        let docked = local.maxY >= view.bounds.maxY - 1
        let top: CGFloat? = !docked || local.isEmpty || local.minY >= view.bounds.maxY - view.safeAreaInsets.bottom - 0.5 ? nil : local.minY
        // Let go of mid-drag, the keyboard goes back up or down from where
        // the finger left it, and the step with it.
        let followed = followsGuide
        followsGuide = false
        let duration = (note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? NSNumber)?.doubleValue ?? 0
        let curve = (note.userInfo?[UIResponder.keyboardAnimationCurveUserInfoKey] as? NSNumber)?.uintValue ?? 7
        guard top != keyboardTop || followed else { return }
        keyboardTop = top
        keyboardAnchor = CloudStageLayout.keyboardAnchor(current: keyboardAnchor, reported: top)
        guard duration > 0 else { return view.setNeedsLayout() }
        UIView.animate(withDuration: duration, delay: 0, options: [UIView.AnimationOptions(rawValue: curve << 16), .beginFromCurrentState, .allowUserInteraction]) {
            self.view.setNeedsLayout()
            self.view.layoutIfNeeded()
        }
    }

    /// A finger has the keyboard (`keyboard`): the step follows it at
    /// once. Let go of, it goes down or back up, and the step with it, in
    /// its time and on its curve.
    private func keyboardDriven(_ change: CloudStageKeyboard.Change) {
        guard isViewLoaded, showing, view.window != nil else { return }
        followsGuide = false
        if change.dragging {
            draggedTop = change.top
            UIView.performWithoutAnimation {
                view.setNeedsLayout()
                view.layoutIfNeeded()
            }
            return
        }
        draggedTop = nil
        let top: CGFloat? = change.top >= view.bounds.maxY - view.safeAreaInsets.bottom - 0.5 ? nil : change.top
        keyboardTop = top
        keyboardAnchor = CloudStageLayout.keyboardAnchor(current: keyboardAnchor, reported: top)
        guard let motion = change.motion else { return view.setNeedsLayout() }
        motion.addAnimations {
            self.view.setNeedsLayout()
            self.view.layoutIfNeeded()
        }
        motion.startAnimation()
    }

    /// How far under where it rests a finger has the keyboard: the step
    /// moves down from its resting place by as much, so catching the
    /// keyboard moves nothing, whatever room it keeps over it.
    private var keyboardDrop: CGFloat? {
        guard let keyboardTop, let top = draggedTop ?? (followsGuide ? guideTop ?? view.bounds.maxY : nil) else { return nil }
        return max(0, top - keyboardTop)
    }

    /// A finger on the step while the keyboard is up may drag it down in
    /// the system's interactive dismissal: the step follows the guide until
    /// the keyboard says where it went.
    func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
        if keyboardTop != nil, scroll.keyboardDismissMode == .interactive { followsGuide = true }
        // The gradient holds still under a scroll: the rows' blur, the
        // fade's mask and the glass over it are drawn again only as they move.
        gradient.paused = true
    }

    func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) { gradient.paused = false }

    func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) {
        if !decelerate { gradient.paused = false }
        // A drag that never moved the keyboard hears no notification.
        guard followsGuide, let top = guideTop, let keyboardTop, abs(top - keyboardTop) < 1 else { return }
        followsGuide = false
    }

    // MARK: Layout

    /// The art's side: the scene's, or a step's own art's.
    var artSide: CGFloat { art == nil ? 0 : heroAnchors?.art.width ?? CloudStageLayout.Metrics.scene }
    /// A line under the art, as measured; zero without one.
    var captionSize: CGSize { .zero }
    /// Places a step's own art and the line under it, faded out while not
    /// `shown`.
    func layoutArt(_ art: CGRect, caption: CGRect, shown: Bool) {}
    /// How tall the step's own part is at `width`.
    func contentHeight(width: CGFloat) -> CGFloat { 0 }
    /// How tall the step's own part is with nothing come or gone: status
    /// lines at their room, a list at its loading size. The block is
    /// centred by it.
    func steadyContentHeight(width: CGFloat) -> CGFloat { contentHeight(width: width) }
    /// Places the step's own part in `content`'s bounds.
    func layoutContent() {}

    func relayout() { view.setNeedsLayout() }

    /// The body: `markdown` in the body's own style, its paragraphs centred,
    /// where there is some, else `plain`. `onLink`: one of its links was opened.
    func showBody(_ plain: String, markdown: String?, onLink: (() -> Void)? = nil) {
        bodyMarkdown = markdown
        bodyLabel.string = markdown == nil ? plain : ""
        bodyWords?.removeFromSuperview()
        bodyWords = markdown.map { _ in OnboardingChatWords(link: Palette.startText) }
        bodyWords?.onLink = onLink
        bodyWords?.accessibilityIdentifier = "cloud-step-body"
        bodyWordsStyle = nil
        drawBodyWords()
        if let bodyWords, isViewLoaded, let host = titleLabel.superview { host.addSubview(bodyWords) }
        viewIfLoaded?.setNeedsLayout()
    }

    private var bodyMarkdown: String?
    private var bodyWordsStyle: TextStyle?

    /// At the person's text size, as `bodyLabel` draws itself: again as it changes.
    private func drawBodyWords() {
        let style = bodyLabel.renderedStyle
        guard let bodyMarkdown, let bodyWords, style != bodyWordsStyle else { return }
        bodyWordsStyle = style
        bodyWords.attributedText = OnboardingChatMarkdown.render(bodyMarkdown, color: UIColor(Palette.startTextSecondary), style: style, centred: true)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        drawBodyWords()
        let size = view.bounds.size
        let safeArea = LayoutInsets(view.safeAreaInsets)
        let column = CloudStageLayout.column(size: size, safeArea: safeArea)
        let primaryShown = !primary.isHidden || primaryReplacement != nil
        let primaryPlaced = primaryShown || keepsActionRoom
        var actions: [CloudStageLayout.Action] = []
        if primaryPlaced { actions.append(.init(height: primary.layout(width: column).size.height)) }
        if let secondary = placedSecondary, !secondary.isHidden || keepsActionRoom {
            let gap = secondary.display == .filled ? CloudStageLayout.Metrics.actionGap : CloudStageLayout.Metrics.textActionGap
            actions.append(.init(height: secondary.layout(width: column).size.height, gap: gap))
        }
        if let tertiary, !tertiary.isHidden || keepsActionRoom {
            actions.append(.init(height: tertiary.layout(width: column).size.height, gap: CloudStageLayout.Metrics.textActionGap))
        }
        let footnoteShown = footnote.map { !$0.isHidden && !$0.string.isEmpty } ?? false
        if let footnote, footnoteShown {
            actions.append(.init(height: footnote.measurable.height(fitting: column), gap: CloudStageLayout.Metrics.actionGap))
        }
        // Dragged down, the step goes down from where it rests by as much.
        let keyboardLine = keyboardAnchor.map { $0 + (keyboardDrop ?? 0) }
        let accessoryRoom = typingField == nil ? 0 : CloudStageLayout.Metrics.keyboardAccessoryRoom
        let hero = heroAnchors
        let layout = CloudStageLayout(
            size: size, safeArea: safeArea, keyboardTop: keyboardLine.map { $0 - accessoryRoom }, keyboardViewportTop: followsGuide ? guideTop : keyboardTop,
            art: artSide, caption: captionSize,
            title: titleLabel.measurable,
            body: bodyWords.map { words in Measurable { words.textSize(width: $0) } } ?? (bodyLabel.string.isEmpty ? .fixed(.zero) : bodyLabel.measurable),
            content: Measurable { [unowned self] width in CGSize(width: width, height: contentHeight(width: width)) },
            steadyBody: steadyBodyLabel?.measurable,
            steadyContent: Measurable { [unowned self] width in CGSize(width: width, height: steadyContentHeight(width: width)) },
            titleLine: titleLabel.lineHeight, bodyLine: bodyLabel.lineHeight,
            pinsActions: pinsActions,
            header: header,
            letterArt: letterAnchors?.art,
            letterTitle: letterAnchors?.title,
            heroArt: hero?.art,
            heroTitle: hero?.title,
            scrollsHeader: scrollsHeader,
            actions: actions
        )
        scroll.frame = view.bounds
        scroll.contentSize = CGSize(width: size.width, height: layout.contentHeight)
        scroll.contentInset.bottom = layout.keyboardInset
        scroll.verticalScrollIndicatorInsets.bottom = layout.keyboardInset + layout.pinnedInset
        // A step that fits stays still; with the keyboard up a finger can
        // still pull it down (interactive dismissal).
        scroll.alwaysBounceVertical = keyboardTop != nil || layout.contentHeight + layout.keyboardInset > size.height + 0.5
        // Once each time the keyboard settles somewhere new: the action
        // stays in sight, and a finger's scroll after that is left alone.
        if !followsGuide, draggedTop == nil, scrolledForKeyboard != keyboardAnchor {
            scrolledForKeyboard = keyboardAnchor
            // A pinned list is left where a finger put it, only brought
            // back within its end.
            let end = max(0, layout.contentHeight + layout.keyboardInset - size.height)
            let offset = !pinsActions ? layout.keyboardOffset : layout.keyboardOffset > 0 ? layout.keyboardOffset : min(scroll.contentOffset.y, end)
            if !scroll.isDragging { scroll.contentOffset.y = offset }
        }
        // Very large text: a raised list's header scrolls with it.
        let headerHost: UIView = pinsActions && !layout.headerScrolls ? view : scroll
        for subview in [art, titleLabel, bodyLabel, bodyWords].compactMap({ $0 as UIView? }) where subview.superview !== headerHost { headerHost.addSubview(subview) }
        headerScrolls = layout.headerScrolls
        art?.setLayoutFrame(layout.art)
        art?.alpha = layout.artShown ? 1 : 0
        layoutArt(layout.art, caption: layout.caption, shown: layout.artShown)
        titleLabel.setLayoutFrame(layout.title)
        bodyLabel.setLayoutFrame(layout.body)
        bodyWords?.setLayoutFrame(layout.body)
        content.setLayoutFrame(layout.content)
        layoutContent()
        var frames = layout.actions[...]
        if primaryPlaced, let frame = frames.popFirst() {
            primary.setLayoutFrame(Self.pill(frame, primary))
            primaryReplacement?.setLayoutFrame(frame)
        }
        if let secondary = placedSecondary, !secondary.isHidden || keepsActionRoom, let frame = frames.popFirst() { secondary.setLayoutFrame(Self.pill(frame, secondary)) }
        if let tertiary, !tertiary.isHidden || keepsActionRoom, let frame = frames.popFirst() { tertiary.setLayoutFrame(frame) }
        if let footnote, footnoteShown, let frame = frames.popFirst() { footnote.setLayoutFrame(frame) }
        actionsTop = pinsActions ? [primaryShown ? primary.frame : nil, placedSecondary.flatMap { $0.isHidden ? nil : $0.frame }].compactMap { $0?.minY }.min() ?? size.height : nil
        // A raised step's whole scroll fades out under the bar.
        listTop = pinsActions ? layout.listTop : view.safeAreaInsets.top
        placeFade()
        keyboard.refresh()
    }

    /// A filled pill as wide as the first screen's and the welcome's:
    /// at least `buttonMinWidth`, wider for longer words, centred in the
    /// column; a text action keeps the column.
    static func pill(_ frame: CGRect, _ button: RoundButton) -> CGRect {
        guard button.display == .filled else { return frame }
        let width = min(frame.width, max(StartLayout.Metrics.buttonMinWidth, button.layout(width: StartLayout.Metrics.buttonMinWidth).size.width))
        return CGRect(x: frame.midX - width / 2, y: frame.minY, width: width, height: frame.height)
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) { placeFade() }

    /// Clear down to the line's foot, opaque from 24 under it; opaque down
    /// to 44 over the actions, clear from 12 over them. The mask rides the
    /// scroll's bounds, so it stays put on screen. A raised step without
    /// pinned actions is clear down to the bar and opaque from 8 under it.
    /// The stops never cross, so a short room is clear rather than drawn
    /// under the line. A step that scrolls whole (`scrollsHeader`) runs to
    /// the screen's edges, under a fade at the foot while an action is
    /// over it (`CloudStageLayout.footFade`).
    private func placeFade() {
        // A letter tucks under the bar unfaded.
        let actionsTop = actionsTop ?? (raisesHeader && header != .letter ? scroll.bounds.height + 44 : nil)
        let whole = pinsActions && scrollsHeader
        guard let actionsTop, scroll.bounds.height > 0, !whole || actionsTop < scroll.bounds.height else {
            if scroll.layer.mask != nil { scroll.layer.mask = nil }
            footFade = nil
            return
        }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        if whole {
            // A text action has no ground of its own: what scrolls is gone
            // before it, behind the pill over it.
            let quiet = placedSecondary.flatMap { $0.isHidden || $0.display == .filled ? nil : $0.frame.minY }
            let from = quiet ?? actionsTop + primary.bounds.height / 2
            if scroll.layer.mask == nil || footFade != from || fade.bounds.size != scroll.bounds.size {
                let stops = quiet.map { CloudStageLayout.quietFade(height: scroll.bounds.height, clear: $0) }
                    ?? CloudStageLayout.footFade(height: scroll.bounds.height, from: from)
                fade.colors = stops.map { UIColor.black.withAlphaComponent($0.alpha).cgColor }
                fade.locations = stops.map { NSNumber(value: $0.location) }
                footFade = from
                scroll.layer.mask = fade
            }
            fade.frame = CGRect(origin: CGPoint(x: 0, y: scroll.contentOffset.y), size: scroll.bounds.size)
            return
        }
        if scroll.layer.mask == nil {
            let clear = UIColor.clear.cgColor, black = UIColor.black.cgColor
            fade.colors = [clear, clear, black, black, clear, clear]
            scroll.layer.mask = fade
        }
        let height = scroll.bounds.height
        fade.frame = CGRect(origin: CGPoint(x: 0, y: scroll.contentOffset.y), size: scroll.bounds.size)
        let soft: CGFloat = pinsActions && !headerScrolls
            ? (header == .compact ? CloudStageLayout.Metrics.compactContentGap : CloudStageLayout.Metrics.raisedContentGap)
            : CloudStageLayout.Metrics.raisedTop
        let stops = [0, listTop, listTop + soft, max(0, actionsTop - CloudStageLayout.Metrics.pinnedFade), max(0, actionsTop - 12), height]
        var floor: CGFloat = 0
        fade.locations = stops.map { stop in
            floor = max(floor, min(height, max(0, stop)))
            return NSNumber(value: Double(floor / height))
        }
    }
}

/// A step's scroll; `scrollsFromControls`: a drag begun on a button
/// scrolls rather than taps it.
private final class CloudStageScroll: UIScrollView {
    var scrollsFromControls = false

    override func touchesShouldCancel(in view: UIView) -> Bool { scrollsFromControls || super.touchesShouldCancel(in: view) }
}

/// Taps on the welcome's logo: ten within four seconds open the test
/// account form.
struct CloudLogoTaps {
    static let needed = 10
    static let within: TimeInterval = 4
    private var times: [Date] = []

    /// Whether this tap is the tenth within the window.
    mutating func tap(at now: Date) -> Bool {
        times = times.filter { now.timeIntervalSince($0) < Self.within } + [now]
        return times.count >= Self.needed
    }
}

/// A test account's login and password, and its sign-in button. Made only
/// once the logo opens it; the password lives in the field alone.
final class CloudTestSignIn: UIView {
    let login = CloudField(prefix: nil, placeholder: Strings.HappyCloud.testLogin)
    let password = CloudField(prefix: nil, placeholder: Strings.HappyCloud.testPassword)
    let button = RoundButton(title: Strings.HappyCloud.testSignIn, size: .normal, display: .inverted)

    init() {
        super.init(frame: .zero)
        accessibilityIdentifier = "cloud-test-sign-in"
        login.text.accessibilityIdentifier = "cloud-test-login"
        password.text.accessibilityIdentifier = "cloud-test-password"
        button.accessibilityIdentifier = "cloud-test-submit"
        CloudStageViewController.quiet(button)
        login.text.returnKeyType = .next
        password.text.returnKeyType = .go
        password.text.isSecureTextEntry = true
        for view in [login, password, button] { addSubview(view) }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    private func items(width: CGFloat) -> [CloudColumnLayout.Item] {
        [.init(height: CloudField.height), .init(height: CloudField.height, gap: 12), .init(height: button.layout(width: width).size.height, gap: 12)]
    }

    func height(width: CGFloat) -> CGFloat { CloudColumnLayout.stack(items(width: width), width: width).height }

    override func layoutSubviews() {
        super.layoutSubviews()
        let frames = CloudColumnLayout.stack(items(width: bounds.width), width: bounds.width).frames
        login.setLayoutFrame(frames[0])
        password.setLayoutFrame(frames[1])
        button.setLayoutFrame(frames[2])
    }
}

/// A test account's sign-in, for testing every surface without Apple or
/// GitHub: its login and password, opened by ten taps on the welcome's
/// Happy mark, wherever the welcome shows: a test account signs in again
/// with it while Happy Cloud isn't offered too.
final class CloudTestSignInViewController: CloudStageViewController, CloudSignInStep, UITextFieldDelegate {
    private(set) var testSignIn: CloudTestSignIn?
    /// Where the test account's sign-in goes; the tests' fake accounts.
    var http: any HTTPTransport = NoRedirectURLSessionTransport()

    init(context: AppContext) {
        super.init(context: context, scene: .closedLock, title: Strings.CloudConnect.signInTitle, body: "", primary: Strings.CloudConnect.signInTitle)
        // Its button is in the form.
        keepsActionRoom = false
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "cloud-sign-in"
        primary.isHidden = true
        let form = CloudTestSignIn()
        form.login.text.delegate = self
        form.password.text.delegate = self
        form.button.action = { [weak self] in await self?.signInWithTestAccount() }
        content.addSubview(form)
        testSignIn = form
    }

    /// The password while it has the keyboard, else the login.
    override var typingField: UITextField? {
        guard let form = testSignIn else { return nil }
        return form.password.text.isFirstResponder ? form.password.text : form.login.text
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        guard let form = testSignIn else { return true }
        if textField === form.login.text { form.password.text.becomeFirstResponder() } else { form.button.tapped() }
        return false
    }

    /// The form's button's action; it leaves `isLoading` to the button.
    func signInWithTestAccount() async {
        guard let form = testSignIn else { return }
        let login = (form.login.text.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let password = form.password.text.text ?? ""
        Analytics.shared.controlUsed(.signInTestAccount, on: .signIn)
        guard !login.isEmpty, !password.isEmpty else { return warn(Strings.HappyCloud.testMissing) }
        warn(nil)
        Analytics.shared.cloudSignInStarted(provider: nil)
        do {
            let account = try await CloudAccount.signIn(login: login, password: password, http: http)
            form.password.text.text = nil
            view.endEditing(true)
            await CloudScreens.signedIn(account, method: nil, context: context, from: self)
        } catch {
            Analytics.shared.cloudSignInFailed(error, provider: nil)
            warn(await Strings.HappyCloud.diagnosedFailure(error))
        }
    }

    override func contentHeight(width: CGFloat) -> CGFloat { testSignIn?.height(width: width) ?? 0 }

    override func layoutContent() {
        testSignIn?.setLayoutFrame(content.bounds)
    }
}

/// One Sign in with Apple: the name and email asked for, the request
/// bound to a fresh nonce by its SHA-256, and what the accounts service
/// needs back, the raw nonce among it.
@MainActor
final class CloudApple: NSObject, ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
    struct Identity { let idToken: String; let nonce: String; let authorizationCode: String?; let name: String? }
    private let anchor: UIView
    private var continuation: CheckedContinuation<Identity, any Error>?
    private var nonce = ""

    init(anchor: UIView) { self.anchor = anchor }

    func signIn() async throws -> Identity {
        nonce = Self.nonce()
        let request = ASAuthorizationAppleIDProvider().createRequest()
        request.requestedScopes = [.fullName, .email]
        request.nonce = SHA256.hash(data: Data(nonce.utf8)).map { String(format: "%02x", $0) }.joined()
        let controller = ASAuthorizationController(authorizationRequests: [request])
        controller.delegate = self
        controller.presentationContextProvider = self
        return try await withCheckedThrowingContinuation { continuation in
            self.continuation = continuation
            controller.performRequests()
        }
    }

    static func nonce() -> String {
        var bytes = [UInt8](repeating: 0, count: 32)
        _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        return bytes.map { String(format: "%02x", $0) }.joined()
    }

    nonisolated func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization) {
        let credential = authorization.credential as? ASAuthorizationAppleIDCredential
        let idToken = credential?.identityToken.flatMap { String(data: $0, encoding: .utf8) }
        let code = credential?.authorizationCode.flatMap { String(data: $0, encoding: .utf8) }
        // Apple gives the name only the first time; it goes with that sign-in.
        let name = credential?.fullName.map { PersonNameComponentsFormatter().string(from: $0) }.flatMap { $0.isEmpty ? nil : $0 }
        MainActor.assumeIsolated {
            guard let idToken else { return finish(.failure(OAuthError.invalidResponse)) }
            finish(.success(Identity(idToken: idToken, nonce: nonce, authorizationCode: code, name: name)))
        }
    }

    nonisolated func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: any Error) {
        let cancelled = (error as? ASAuthorizationError)?.code == .canceled
        MainActor.assumeIsolated { finish(.failure(cancelled ? OAuthError.cancelled : error)) }
    }

    nonisolated func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        MainActor.assumeIsolated { CloudBrowser.anchor(anchor) }
    }

    private func finish(_ result: Result<Identity, any Error>) {
        continuation?.resume(with: result)
        continuation = nil
    }
}

/// One Continue with Google: Google's own sign-in (GoogleSignIn, with the
/// variant's `GIDClientID` from its Info.plist), its ID token bound to a
/// fresh nonce, which goes back raw with it. Google's session isn't kept:
/// the account is the accounts service's, and the next sign-in asks again.
@MainActor
enum CloudGoogle {
    struct Identity { let idToken: String; let nonce: String }

    static func signIn(presenting controller: UIViewController) async throws -> Identity {
        let nonce = CloudApple.nonce()
        let idToken: String = try await withCheckedThrowingContinuation { continuation in
            GIDSignIn.sharedInstance.signIn(withPresenting: controller, hint: nil, additionalScopes: nil, nonce: nonce) { result, error in
                if let idToken = result?.user.idToken?.tokenString { return continuation.resume(returning: idToken) }
                let cancelled = (error as? GIDSignInError)?.code == .canceled
                continuation.resume(throwing: cancelled ? OAuthError.cancelled : error ?? OAuthError.invalidResponse)
            }
        }
        GIDSignIn.sharedInstance.signOut()
        return Identity(idToken: idToken, nonce: nonce)
    }

    /// Google's redirect, if `url` is one; the app opens nothing for it.
    static func handle(_ url: URL) -> Bool { GIDSignIn.sharedInstance.handle(url) }
}

/// One of the welcome's four sign-in buttons, in the first screen's two
/// styles (Steve, 2026-12-03): Sign in with Apple filled as Start is, the
/// other three in regular glass as Scan QR code is, all 50 tall with round
/// ends and Start's words; the provider's mark, then its words, laid out
/// by `CloudProviderButtonLayout` so the four marks stand in one column.
///
/// Sign in with Apple's keeps to Apple's rules for a custom button (Human
/// Interface Guidelines, Sign in with Apple): black with white ink on the
/// light sky and white with black ink on the dark (`Palette.cloudApple*`),
/// Start's own two, with Apple's logo file for that fill (the White file
/// on black, the Black on white), as tall as the button and centred on
/// the marks' column, its words the others', at least 8% clear at the end.
///
/// While its sign-in runs (`isBusy`) a spinner in the ink takes the
/// mark's place; nothing else moves.
final class CloudProviderButton: UIControl {
    let provider: CloudSignInProvider
    let label: StyledLabel
    /// The provider's mark in its square, or Apple's logo file
    /// (`CloudProviderButtonLayout.logo`).
    let mark: UIView
    let spinner = UIActivityIndicatorView(style: .medium)
    var onTap: (() -> Void)?
    /// The other three's regular glass, Scan QR code's.
    private let glass: UIVisualEffectView?

    private var ink: ColorToken { provider == .apple ? Palette.cloudAppleInk : Palette.startText }

    init(_ provider: CloudSignInProvider, title: String, identifier: String) {
        self.provider = provider
        if let drawn = provider.mark {
            mark = CloudProviderMarkView(drawn)
        } else {
            // "Logo - SIWA - Left-aligned - Black - Medium.pdf", unaltered,
            // from Apple Design Resources:
            // https://devimages-cdn.apple.com/design/resources/download/Logo-Sign-in-with-Apple.dmg
            // and its White twin, the same file with its two fills swapped.
            mark = UIImageView()
        }
        label = StyledLabel(style: TextStyles.cloudProviderButton, color: provider == .apple ? Palette.cloudAppleInk : Palette.startText, lines: 1)
        glass = provider == .apple ? nil : UIVisualEffectView(effect: UIGlassEffect(style: .regular))
        super.init(frame: .zero)
        accessibilityIdentifier = identifier
        isAccessibilityElement = true
        accessibilityLabel = title
        accessibilityTraits = .button
        layer.cornerCurve = .continuous
        // The logo file's own padding, in the fill's colour, stays inside the round ends.
        clipsToBounds = provider == .apple
        if let glass {
            glass.isUserInteractionEnabled = false
            addSubview(glass)
        }
        label.string = title
        spinner.hidesWhenStopped = true
        for view in [mark, label, spinner] as [UIView] {
            view.isUserInteractionEnabled = false
            addSubview(view)
        }
        // A pill of one height keeps its words at their size, as Apple's
        // own button does, so none is cut short.
        traitOverrides.followsTextSize = false
        applyColors()
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self]) { (self: Self, _) in self.applyColors() }
        addTarget(self, action: #selector(tapped), for: .touchUpInside)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    @objc func tapped() { onTap?() }

    /// Its sign-in running: the spinner where the mark was.
    var isBusy = false {
        didSet {
            mark.isHidden = isBusy
            if isBusy { spinner.startAnimating() } else { spinner.stopAnimating() }
            applyEnabled()
        }
    }

    /// Off while any sign-in runs: its mark and words half seen, but for
    /// the one running; the pill itself stays as it is (Apple's fill).
    override var isEnabled: Bool { didSet { applyEnabled() } }

    private func applyEnabled() {
        for view in [mark, label] { view.alpha = isEnabled || isBusy ? 1 : 0.5 }
        accessibilityTraits = isEnabled ? .button : [.button, .notEnabled]
    }

    /// Pressed: Start's pressed fill for Apple's, the glass dimmed as Scan
    /// QR code's is for the others, and the page's 0.99.
    override var isHighlighted: Bool {
        didSet {
            applyColors()
            transform = isHighlighted ? CGAffineTransform(scaleX: 0.99, y: 0.99) : .identity
        }
    }

    private func applyColors() {
        if provider == .apple {
            backgroundColor = UIColor(isHighlighted ? Palette.cloudApplePillPressed : Palette.cloudApplePill).resolvedColor(with: traitCollection)
            (mark as? UIImageView)?.image = .happy(traitCollection.userInterfaceStyle == .dark ? "SignInWithAppleLogo" : "SignInWithAppleLogoWhite")
        } else {
            backgroundColor = .clear
            glass?.alpha = isHighlighted ? 0.7 : 1
        }
        spinner.color = UIColor(ink).resolvedColor(with: traitCollection)
    }

    private var labelSize: CGSize { label.measurable.size(fitting: .greatestFiniteMagnitude) }

    override func sizeThatFits(_ size: CGSize) -> CGSize {
        CGSize(width: CloudProviderButtonLayout.width(label: labelSize, endMargin: provider.endMargin), height: CloudProviderButtonLayout.Metrics.height)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        layer.cornerRadius = bounds.height / 2
        if let glass {
            glass.frame = bounds
            glass.cornerConfiguration = .corners(radius: .fixed(Double(bounds.height / 2)))
        }
        let layout = CloudProviderButtonLayout(size: bounds.size, label: labelSize, endMargin: provider.endMargin)
        mark.setLayoutFrame(provider.mark == nil ? layout.logo : layout.mark)
        spinner.setLayoutFrame(layout.mark)
        label.setLayoutFrame(layout.label)
    }
}

/// A small capsule of words on a pill: "Last used" on the welcome's last
/// sign-in, "Beta" on the choice's Happy Cloud. 8 either side of the
/// words, 2 over and under.
final class CloudBadgeView: UIView {
    let label: StyledLabel

    init(_ title: String, fill: ColorToken = Palette.cloudBadge, ink: ColorToken = Palette.cloudBadgeInk) {
        label = StyledLabel(style: TextStyles.cloudBadge, color: ink, lines: 1)
        super.init(frame: .zero)
        label.string = title
        addSubview(label)
        isAccessibilityElement = true
        accessibilityLabel = title
        isUserInteractionEnabled = false
        backgroundColor = UIColor(fill)
        layer.cornerCurve = .continuous
        // Fixed, as the pills it sits on are.
        traitOverrides.followsTextSize = false
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func sizeThatFits(_ size: CGSize) -> CGSize {
        let words = label.measurable.size(fitting: .greatestFiniteMagnitude)
        return CGSize(width: ceil(words.width) + 16, height: ceil(words.height) + 4)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        layer.cornerRadius = bounds.height / 2
        label.setLayoutFrame(CGRect(x: 8, y: 2, width: bounds.width - 16, height: bounds.height - 4))
    }
}

extension CloudSignInProvider {
    /// The way as the phone keeps it (`CloudLastSignIn`).
    var method: CloudLastSignIn.Method {
        switch self {
        case .apple: .apple
        case .google: .google
        case .github: .github
        case .email: .email
        }
    }
}

/// A sign-in's mark (`CloudProviderMark`) in its square: filled, or
/// outlined with round ends, the ink resolved for light or dark.
final class CloudProviderMarkView: UIView {
    let mark: CloudProviderMark

    init(_ mark: CloudProviderMark) {
        self.mark = mark
        super.init(frame: .zero)
        isOpaque = false
        contentMode = .redraw
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self]) { (self: Self, _) in self.setNeedsDisplay() }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func draw(_ rect: CGRect) {
        guard let context = UIGraphicsGetCurrentContext() else { return }
        let target = mark.rect(in: bounds)
        let scale = target.width / mark.graphic.viewBox.width
        for layer in mark.graphic.fitted(into: target) {
            let color = UIColor(layer.color).resolvedColor(with: traitCollection).cgColor
            context.addPath(layer.path.cgPath)
            if let stroke = mark.stroke {
                context.setStrokeColor(color)
                context.setLineWidth(stroke * scale)
                context.setLineCap(.round)
                context.setLineJoin(.round)
                context.strokePath()
            } else {
                context.setFillColor(color)
                context.fillPath()
            }
        }
    }
}

/// Your servers, desktop's (CloudConnectScreen.tsx), as a phone has it:
/// the title and its line, then one list of the account's servers, those
/// already in this app first, each row with a chevron. It draws what the
/// connect flow says (`show`) and tells it taps (`CloudFlowDriver`): a
/// row, + for the name form, Try Again, Use another account in ⋯. No
/// scanner here (Steve, 2026-12-15): an invite is a link. The list is
/// read again when the screen or the app comes back (`tick`).
final class CloudServersViewController: CloudStageViewController {
    enum State: Equatable {
        case loading
        /// Not read: Try Again.
        case failed
        case servers([CloudFlowServer])
    }

    override var onboardingStep: AnalyticsEvent.OnboardingStep? { .servers }
    private(set) var state: State = .loading
    private var rows: [String: CloudServerRow] = [:]
    /// The rows as drawn: in this app first, then the ones to join.
    private var order: [String] = []
    private let spinner = UIActivityIndicatorView(style: .medium)
    /// Who is signed in, by the email the list came with: the ⋯ menu's title.
    private(set) var signedInAs = Strings.CloudConnect.signedIn
    /// The bar's +: Create your server.
    let create = UIBarButtonItem(systemItem: .add)
    /// The bar's ⋯: Use another account and Get help.
    let more = UIBarButtonItem(image: UIImage(systemName: "ellipsis"))
    private var pictures: [String: UIImage] = [:]
    private var loadingPictures: Set<String> = []
    /// Servers drawn as in this app whatever is on the phone (a preview's).
    var inApp: Set<String> = []
    /// It has been in front before.
    private var appeared = false

    init(context: AppContext) {
        super.init(context: context, scene: nil, title: Strings.CloudConnect.serversTitle, body: Strings.CloudConnect.serversMessage,
                   primary: Strings.HappyCloud.tryAgain)
        pinsActions = true
        // Try Again takes room only while it shows.
        keepsActionRoom = false
        header = .compact
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "cloud-servers"
        primary.accessibilityIdentifier = "cloud-servers-retry"
        primary.onTap = { [weak self] in
            Analytics.shared.controlUsed(.retry, on: .servers)
            self?.warn(nil)
            self?.driver?.send(.retry)
        }
        create.accessibilityIdentifier = "cloud-create"
        create.accessibilityLabel = Strings.CloudConnect.createServer
        create.primaryAction = UIAction(image: UIImage(systemName: "plus")) { [weak self] _ in
            Analytics.shared.controlUsed(.serversCreate, on: .servers)
            self?.warn(nil)
            self?.driver?.send(.createTapped)
        }
        more.accessibilityLabel = Strings.Start.more
        more.accessibilityIdentifier = "cloud-servers-more"
        more.menu = UIMenu(children: [UIDeferredMenuElement.uncached { [weak self] completion in
            MainActor.assumeIsolated {
                Analytics.shared.controlUsed(.more, on: .servers)
                completion(self?.moreItems() ?? [])
            }
        }])
        // ⋯ at the edge, where the welcome's is, and + inside it.
        navigationItem.rightBarButtonItems = [more, create]
        spinner.color = StartViewController.Colors.text
        content.addSubview(spinner)
        NotificationCenter.default.addObserver(self, selector: #selector(foregrounded), name: UIApplication.willEnterForegroundNotification, object: nil)
        draw()
    }

    /// In front again (back from an invite): read again.
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if appeared { driver?.tick(from: self) }
        appeared = true
    }

    /// Back from the browser, where an invite link may have added a server.
    @objc func foregrounded() {
        driver?.tick(from: self)
    }

    /// The list as the flow now has it, and whose it is.
    func show(_ state: State, account: CloudMe?) {
        if case .servers = state {
            let label = context.account.cloudDirectory?.entry(for: CloudScreens.account)?.label ?? account?.email
            signedInAs = label.flatMap { $0.isEmpty ? nil : Strings.CloudConnect.signedInAs($0) } ?? Strings.CloudConnect.signedIn
        }
        guard state != self.state else { return }
        self.state = state
        // Read again, or being read again: what was said of the last read is over.
        if state != .failed { warn(nil) }
        if isViewLoaded { draw() }
    }

    /// ⋯'s menu: who is signed in over Use another account, then Get help.
    /// Not private, so a test can read it without opening it.
    func moreItems() -> [UIMenuElement] {
        let another = UIAction(title: Strings.CloudConnect.useAnotherAccount, image: UIImage(systemName: "person.crop.circle.badge.plus")) { [weak self] _ in
            // Return to sign-in without revoking a saved session.
            Analytics.shared.controlUsed(.serversSignOut, on: .servers)
            self?.driver?.send(.anotherAccount)
        }
        another.accessibilityIdentifier = "cloud-another-account"
        let saved = CloudAccountMenu.items(context: context, from: self)
        return [UIMenu(title: signedInAs, options: .displayInline, children: saved.isEmpty ? [another] : saved), StartMenu.help(from: self)]
    }

    private func draw() {
        if state == .loading { spinner.startAnimating() } else { spinner.stopAnimating() }
        let listed: [CloudFlowServer] = if case .servers(let servers) = state { servers } else { [] }
        let visible = Set(listed.map(\.server.id))
        for id in Set(rows.keys).subtracting(visible) { rows.removeValue(forKey: id)?.removeFromSuperview() }
        var here: [String] = []
        var joinable: [String] = []
        // Those needing onboarding first, then the account's private server, then the rest; otherwise as listed.
        var onboarding: [String] = []
        var mine: [String] = []
        for listed in listed {
            let server = listed.server
            // Already on this phone (and not signed out there): listed first.
            let isHere = inApp.contains(server.id) || CloudScreens.connection(to: server, context: context) != nil
            let row = rows[server.id] ?? CloudServerRow()
            // A temporary server whose chat is open has no real name yet.
            let chatting = server.onboardingChatOpen == true
            // A private server's generated `@handle` means nothing to its person.
            let isPrivate = server.isPrivate == true
            row.picture.image = picture(server)
            row.configure(server, isHere: isHere) { [weak self] in
                Analytics.shared.controlUsed(.serversOpen, on: .servers)
                self?.warn(nil)
                self?.driver?.send(.serverTapped(listed))
            }
            if row.superview == nil { content.addSubview(row) }
            rows[server.id] = row
            if chatting { onboarding.append(server.id) } else if isPrivate { mine.append(server.id) }
            else if isHere { here.append(server.id) } else { joinable.append(server.id) }
        }
        order = onboarding + mine + here + joinable
        primary.isHidden = state != .failed
        // Nothing to make a server under until the list says how.
        create.isEnabled = state != .loading && state != .failed
        relayout()
    }

    /// The servers, or the spinner while they load. They start under the
    /// title and scroll with it (`pinsActions`).
    private func items(width: CGFloat, steady: Bool = false) -> [CloudColumnLayout.Item] {
        let list = steady ? [] : order.enumerated().map { index, id in
            CloudColumnLayout.Item(height: rows[id]?.height ?? CloudServerRowLayout.Metrics.height, gap: index == 0 ? 0 : 8)
        }
        return list + [
            .init(size: CGSize(width: 44, height: steady || spinner.isAnimating ? 44 : 0), gap: 12, centred: true),
        ]
    }

    override func contentHeight(width: CGFloat) -> CGFloat { CloudColumnLayout.stack(items(width: width), width: width).height }
    override func steadyContentHeight(width: CGFloat) -> CGFloat { CloudColumnLayout.stack(items(width: width, steady: true), width: width).height }

    override func layoutContent() {
        var frames = CloudColumnLayout.stack(items(width: content.bounds.width), width: content.bounds.width).frames[...]
        func next() -> CGRect { frames.popFirst() ?? .zero }
        for id in order { rows[id]?.setLayoutFrame(next()) }
        spinner.setLayoutFrame(next())
    }

    /// Its picture, else its ThumbHash, else the placeholder its name picks
    /// (as desktop's, and its home's once connected); the rest is fetched
    /// once, as the account signed in then, and the row updated.
    private func picture(_ server: CloudServer) -> UIImage {
        let side = CloudServerRowLayout.Metrics.picture
        let seed = server.name
        if pictures[server.id] == nil, !loadingPictures.contains(server.id) {
            loadingPictures.insert(server.id)
            Task { [weak self, account = CloudScreens.account] in
                var image: UIImage?
                if let picture = server.image, let data = try? await account?.image(picture) {
                    image = await Task.detached { AccountPictureImages.decode(data)?.picture as? UIImage }.value
                }
                if image == nil { image = await AvatarPlaceholderImages.image(seed: seed, side: side) }
                guard let self, let image else { return }
                pictures[server.id] = image
                rows[server.id]?.picture.image = image
            }
        }
        return pictures[server.id] ?? ThumbHashImages.image(server.image?.thumbhash)
            ?? AvatarPlaceholderImages.cached(seed: seed, side: side) ?? AvatarPlaceholderImages.pending(side: side)
    }
}

/// Create your server, desktop's step 0 (happy-desktop
/// CloudConnectScreen.tsx): the server's picture over the title, the
/// placeholder a new seed picks until one is set (Set server avatar), then
/// its name, as `@name`, checked as the person pauses typing, in a status
/// line whose room is always kept. Create tells the connect flow the name
/// (`CloudFlowDriver`), which makes, connects and opens the server; the
/// form spins meanwhile (`show(busy:)`) and says why a name wasn't taken
/// (`say`). The picture waits on the phone until the profile is saved
/// (`OnboardingPresenter.serverPictures`).
final class CloudCreateViewController: CloudStageViewController, UITextFieldDelegate {
    override var onboardingStep: AnalyticsEvent.OnboardingStep? { .createServer }
    let picture = CloudPictureSlot(seed: UUID().uuidString, round: false, add: Strings.CloudConnect.setServerPicture,
                                   change: Strings.CloudConnect.changeServerPicture, id: "cloud-create")
    let field = CloudField(prefix: "@", placeholder: Strings.CloudConnect.namePlaceholder)
    let status = CloudStageViewController.bodyLabel("")
    private var checking: Task<Void, Never>?
    /// The name is on its way: the flow is making the server.
    private(set) var busy = false

    /// `first`: the account has no server yet, and the words say so.
    init(context: AppContext, first: Bool = false) {
        super.init(context: context, scene: nil, title: Strings.CloudConnect.createTitle,
                   body: first ? Strings.CloudConnect.createFirstMessage : Strings.CloudConnect.createMessage, primary: Strings.CloudConnect.createAction)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "cloud-create-server"
        primary.accessibilityIdentifier = "cloud-create-save"
        primary.isEnabled = false
        picture.install(on: self)
        field.text.accessibilityIdentifier = "cloud-create-name"
        field.text.accessibilityLabel = Strings.CloudConnect.serverName
        field.text.returnKeyType = .done
        field.text.delegate = self
        field.text.addTarget(self, action: #selector(edited), for: .editingChanged)
        primary.onTap = { [weak self] in self?.submit() }
        status.accessibilityIdentifier = "cloud-create-status"
        for subview in [field, status] as [UIView] { content.addSubview(subview) }
    }

    override var typingField: UITextField? { field.text }

    override var artSide: CGFloat { CloudProfileLayout.Metrics.avatar }
    override var captionSize: CGSize { picture.captionSize }
    override func layoutArt(_ art: CGRect, caption: CGRect, shown: Bool) { picture.layout(art: art, caption: caption, shown: shown) }

    private var name: String { Strings.HappyCloud.bareName(field.text.text ?? "") }

    private func say(_ text: String, problem: Bool = false) {
        status.string = problem ? "" : text
        warn(problem ? text : nil)
        relayout()
    }

    /// Busy from Create until the server is open: the field and picture
    /// off, the keyboard down and Create spinning; let go of (a name not
    /// taken, no network), the field takes the keyboard again. A check
    /// still under way stops: once the server is made its own name is
    /// taken, so only the answer to Create speaks, and the line says where
    /// it is going.
    func show(first: Bool, busy: Bool) {
        bodyLabel.string = first ? Strings.CloudConnect.createFirstMessage : Strings.CloudConnect.createMessage
        let was = self.busy
        self.busy = busy
        primary.isLoading = busy
        field.text.isEnabled = !busy
        picture.isEnabled = !busy
        if busy, !was {
            checking?.cancel()
            checking = nil
            say(Strings.HappyCloud.connecting(HappyCloud.handle(name)))
            view.endEditing(true)
        }
        if !busy, was { say("") }
        if !busy, was, viewIfLoaded?.window != nil { field.text.becomeFirstResponder() }
    }

    func say(_ problem: CloudFlowProblem, why: (any Error)?) {
        let taken = problem == .taken ? Strings.CloudConnect.unavailable(.taken, name: name) : nil
        say(why.map(CloudScreens.problem) ?? taken ?? Strings.HappyCloud.unreachable, problem: true)
    }

    /// Create waits for no check: a valid name can be sent at once, and
    /// the server's answer to Create is the last word. Only a check that
    /// says the name is taken turns it off.
    @objc func edited() {
        checking?.cancel()
        say("")
        let name = name
        let valid = !name.isEmpty && HappyCloud.isValidName(name)
        primary.isEnabled = valid
        guard !name.isEmpty else { return }
        if valid { say(Strings.CloudConnect.checking) }
        checking = Task { [weak self] in
            guard valid else {
                try? await Task.sleep(for: CloudScreens.nameCheckDelay)
                if !Task.isCancelled { self?.say(Strings.CloudConnect.invalidName, problem: true) }
                return
            }
            guard let self, let answer = await CloudScreens.check(name, on: self), !busy, self.name == name else { return }
            switch answer {
            case .success(.available):
                say(Strings.CloudConnect.available(name))
            case .success(let answer):
                say(Strings.CloudConnect.unavailable(answer, name: name) ?? "", problem: true)
                primary.isEnabled = false
            // Not known: Create can still try.
            case .failure(let error): say(Strings.HappyCloud.failure(error), problem: true)
            }
        }
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        // Through the button, which runs it once.
        if primary.isEnabled { primary.tapped() }
        return false
    }

    /// The neutral hint's two lines are kept (Checking…, available), so
    /// typing never moves the page. Validation warnings are toasts.
    private func items(width: CGFloat, steady: Bool = false) -> [CloudColumnLayout.Item] {
        [
            .init(height: CloudField.height),
            .init(height: steady ? Self.statusRoom : Self.statusHeight(status, width: width), gap: 12),
        ]
    }

    override func contentHeight(width: CGFloat) -> CGFloat { CloudColumnLayout.stack(items(width: width), width: width).height }
    override func steadyContentHeight(width: CGFloat) -> CGFloat { CloudColumnLayout.stack(items(width: width, steady: true), width: width).height }

    override func layoutContent() {
        let frames = CloudColumnLayout.stack(items(width: content.bounds.width), width: content.bounds.width).frames
        field.setLayoutFrame(frames[0])
        status.setLayoutFrame(frames[1])
    }

    /// Create: the name, told to the flow.
    private func submit() {
        let name = name
        guard !busy else { return }
        Analytics.shared.controlUsed(.createServerCreate, on: .createServer)
        guard HappyCloud.isValidName(name) else { return say(Strings.CloudConnect.invalidName, problem: true) }
        warn(nil)
        driver?.send(.submitted(name))
    }
}

/// Connecting to a server: the robot, "Connecting to @name", a spinner;
/// where it failed, why, with Try Again and, over Your servers, Back to
/// servers. It draws what the connect flow says (`show`).
final class CloudConnectingViewController: CloudStageViewController {
    let server: CloudServer
    private let spinner = UIActivityIndicatorView(style: .large)

    init(context: AppContext, server: CloudServer) {
        self.server = server
        super.init(context: context, scene: .robot, title: Strings.HappyCloud.connecting(HappyCloud.handle(server.name)), body: Strings.HappyCloud.connectingBody,
                   primary: Strings.HappyCloud.tryAgain, secondary: Strings.CloudConnect.backToServers)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "cloud-connecting"
        primary.accessibilityIdentifier = "cloud-connect-again"
        primary.onTap = { [weak self] in self?.driver?.send(.retry) }
        secondary?.accessibilityIdentifier = "cloud-connect-back"
        secondary?.onTap = { [weak self] in self?.driver?.send(.back) }
        spinner.color = StartViewController.Colors.text
        content.addSubview(spinner)
    }

    override func contentHeight(width: CGFloat) -> CGFloat { 44 }
    override func layoutContent() {
        spinner.setLayoutFrame(CloudColumnLayout.stack([.init(size: CGSize(width: 44, height: content.bounds.height), centred: true)], width: content.bounds.width).frames[0])
    }

    func show(problem: String?, offersBack: Bool) {
        bodyLabel.alpha = problem == nil ? 1 : 0
        if problem == nil { spinner.startAnimating() } else { spinner.stopAnimating() }
        primary.isHidden = problem == nil
        secondary?.isHidden = problem == nil || !offersBack
        if isViewLoaded { relayout() }
        warn(problem)
    }
}

/// The app's own browser sheet, until it comes back to Happy's redirect
/// URI. `ephemeral` keeps Safari's cookies out (and asks nothing first).
@MainActor
enum CloudBrowser {
    static func authenticate(_ url: URL, anchor: ASWebAuthenticationPresentationContextProviding, ephemeral: Bool = false,
                             keep: (ASWebAuthenticationSession) -> Void) async throws -> URL {
        try await withCheckedThrowingContinuation { continuation in
            let session = ASWebAuthenticationSession(url: url, callback: .customScheme(OAuthRedirect.scheme)) { callback, error in
                if let callback { continuation.resume(returning: callback) }
                else if let error = error as? ASWebAuthenticationSessionError, error.code == .canceledLogin { continuation.resume(throwing: OAuthError.cancelled) }
                else { continuation.resume(throwing: error ?? OAuthError.invalidResponse) }
            }
            session.prefersEphemeralWebBrowserSession = ephemeral
            session.presentationContextProvider = anchor
            keep(session)
            if !session.start() { continuation.resume(throwing: OAuthError.invalidResponse) }
        }
    }

    static func anchor(_ view: UIView) -> ASPresentationAnchor {
        view.window ?? UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first!
    }
}

/// A server in Join a server's list, on glass over the gradient: its
/// picture, its name over `@name`, and Join, Joining, or Joined with a
/// check (`CloudServerRowLayout`). Onboarding's plugins step words its
/// own (Set Up, Connected).
final class CloudServerRow: UIView {
    /// `opens`: a chevron in the button's place, the whole row its action
    /// (Your servers, onboarding's AI rows).
    enum State { case join, joined, opens }

    private let glass = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterial))
    let picture = UIImageView()
    // Grown no further than the pill beside them, so a row keeps room for its words.
    let title = StyledLabel(style: TextStyle(.semiBold, size: 17, lineHeight: 22, maxScale: CloudStageLayout.Metrics.pillTextMaxScale), color: Palette.startText, lines: 1)
    let subtitle = StyledLabel(style: TextStyle(.regular, size: 15, lineHeight: 20, maxScale: CloudStageLayout.Metrics.pillTextMaxScale), color: Palette.startTextSecondary, lines: 1)
    let join: RoundButton
    private let joined = UIButton(type: .system)
    let chevron = UIImageView(image: UIImage(systemName: "chevron.forward", withConfiguration: UIImage.SymbolConfiguration(pointSize: 14, weight: .semibold)))
    private var tap: UITapGestureRecognizer?
    /// The whole row's action: a tap anywhere on it, and VoiceOver's
    /// activate (it is one button then).
    var onTap: (() -> Void)? {
        didSet {
            guard onTap != nil, tap == nil else { return }
            let tap = UITapGestureRecognizer(target: self, action: #selector(tapped))
            addGestureRecognizer(tap)
            self.tap = tap
            isAccessibilityElement = true
            accessibilityTraits = .button
        }
    }
    var state: State = .join {
        didSet { apply() }
    }
    /// Join's spoken name, "Join Acme": the button sets its own label from
    /// its title whenever it changes, so it is put back after.
    var joinLabel: String? {
        didSet { apply() }
    }
    /// Room for this many subtitle lines (`CloudServerRowLayout.height`).
    var subtitleLines = 1 {
        didSet { subtitle.numberOfLines = subtitleLines; setNeedsLayout() }
    }
    /// The button at its own width rather than Join's 104.
    var compactButton = false {
        didSet { setNeedsLayout() }
    }
    /// The picture's side, `CloudServerRowLayout.Metrics.picture` unless a list wants its own (the plugins step's larger logos).
    var pictureSide = CloudServerRowLayout.Metrics.picture {
        didSet { setNeedsLayout() }
    }

    /// In an account's card (`CloudAccountSection`), which draws the glass:
    /// the words wrap, never cut short, and grow with the person's text
    /// size, the height is `height(width:)`, and the row shows a finger on it.
    var isGrouped = false {
        didSet {
            guard isGrouped != oldValue else { return }
            glass.isHidden = isGrouped
            let scale = isGrouped ? CloudAccountSection.textMaxScale : CloudStageLayout.Metrics.pillTextMaxScale
            for label in [title, subtitle] {
                label.style.maxScale = scale
                label.numberOfLines = isGrouped ? 0 : label === title ? 1 : subtitleLines
            }
            setNeedsLayout()
        }
    }

    init(action: String = Strings.CloudConnect.join, done: String = Strings.CloudConnect.joined) {
        join = RoundButton(title: action, size: .small)
        join.label.style.maxScale = CloudStageLayout.Metrics.pillTextMaxScale
        super.init(frame: .zero)
        glass.clipsToBounds = true
        glass.layer.cornerRadius = 22
        glass.layer.cornerCurve = .continuous
        glass.isUserInteractionEnabled = false
        picture.contentMode = .scaleAspectFill
        picture.clipsToBounds = true
        picture.layer.cornerRadius = CloudServerRowLayout.Metrics.picture / 2
        var look = UIButton.Configuration.plain()
        look.image = UIImage(systemName: "checkmark", withConfiguration: UIImage.SymbolConfiguration(pointSize: 12, weight: .semibold))
        look.imagePadding = 4
        look.contentInsets = .zero
        look.attributedTitle = AttributedString(done, attributes: AttributeContainer([
            .font: UIFont(name: FontFace.regular.rawValue, size: 15) ?? .systemFont(ofSize: 15),
        ]))
        joined.configuration = look
        joined.tintColor = UIColor(Palette.startTextSecondary)
        joined.isUserInteractionEnabled = false
        joined.accessibilityLabel = done
        chevron.tintColor = UIColor(Palette.startTextSecondary).withAlphaComponent(0.6)
        chevron.contentMode = .center
        for view in [glass, picture, title, subtitle, join, joined, chevron] as [UIView] { addSubview(view) }
        apply()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func configure(_ server: CloudServer, isHere: Bool, open: @escaping () -> Void) {
        let chatting = server.onboardingChatOpen == true
        title.string = chatting ? Strings.CloudOnboardingChat.listedTitle : server.shownTitle
        subtitle.string = chatting ? Strings.CloudOnboardingChat.listedSubtitle
            : server.isPrivate == true ? Strings.CloudConnect.privateServerSubtitle : HappyCloud.handle(server.name)
        accessibilityIdentifier = isHere ? "cloud-open-\(server.name)" : "cloud-server-\(server.name)"
        accessibilityLabel = chatting ? Strings.CloudConnect.continueSetup(title.string) : "\(title.string), \(subtitle.string)"
        onTap = open
        if chatting {
            if join.title != Strings.CloudConnect.continueAction { join.title = Strings.CloudConnect.continueAction }
            join.onTap = open
            compactButton = true
            if state != .join { state = .join }
        } else if state != .opens { state = .opens }
    }

    @objc func tapped() {
        onTap?()
    }

    override func accessibilityActivate() -> Bool {
        guard onTap != nil else { return false }
        tapped()
        return true
    }

    /// Its height at the person's text size, for the list it is in.
    var height: CGFloat {
        CloudServerRowLayout.height(subtitleLines: subtitleLines, titleHeight: title.lineHeight, subtitleHeight: subtitle.lineHeight)
    }

    /// Its height in a card `width` wide, its words wrapped.
    func height(width: CGFloat) -> CGFloat { groupedLayout(width: width).height }

    /// The row with its words measured at the room beside the picture.
    private func groupedLayout(width: CGFloat) -> (frames: CloudServerRowLayout, height: CGFloat) {
        let button = buttonSize
        let lines = (title: title.lineHeight, subtitle: subtitle.lineHeight)
        let room = CloudServerRowLayout(width: width, button: button, minButton: minButton).title.width
        func measured(_ label: StyledLabel, _ line: CGFloat) -> CGFloat {
            max(line, ceil(label.sizeThatFits(CGSize(width: room, height: .greatestFiniteMagnitude)).height))
        }
        let titleHeight = measured(title, lines.title), subtitleHeight = measured(subtitle, lines.subtitle)
        return (CloudServerRowLayout(width: width, button: button, minButton: minButton, titleHeight: titleHeight, subtitleHeight: subtitleHeight),
                CloudServerRowLayout.height(titleHeight: titleHeight, subtitleHeight: subtitleHeight))
    }

    private func press(_ pressed: Bool) {
        guard isGrouped, onTap != nil else { return }
        let ground = pressed ? UIColor(Palette.startText).withAlphaComponent(0.1) : .clear
        if pressed { backgroundColor = ground } else {
            UIView.animate(withDuration: 0.3, delay: 0, options: [.allowUserInteraction, .beginFromCurrentState]) { self.backgroundColor = ground }
        }
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        super.touchesBegan(touches, with: event)
        press(true)
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
        super.touchesEnded(touches, with: event)
        press(false)
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
        super.touchesCancelled(touches, with: event)
        press(false)
    }

    private func apply() {
        join.isHidden = state != .join
        if let joinLabel { join.accessibilityLabel = joinLabel }
        joined.isHidden = state != .joined
        chevron.isHidden = state != .opens
        setNeedsLayout()
    }

    /// The trailing button's room: compact, the pill as wide as its words.
    private var buttonSize: CGSize {
        let natural = ceil(join.label.sizeThatFits(CGSize(width: CGFloat.greatestFiniteMagnitude, height: 40)).width) + 2 * RoundButtonMetrics.of(.small).paddingHorizontal
        let size = switch state {
        case .joined: joined.sizeThatFits(CGSize(width: CGFloat.greatestFiniteMagnitude, height: 32))
        case .opens: CGSize(width: 16, height: 32)
        case .join: join.layout(width: compactButton ? natural : 0).size
        }
        return CGSize(width: size.width, height: max(32, size.height))
    }

    private var minButton: CGFloat { compactButton || state == .opens ? 0 : CloudServerRowLayout.Metrics.buttonWidth }

    override func layoutSubviews() {
        super.layoutSubviews()
        let button = buttonSize
        let minButton = minButton
        let lines = (title: title.lineHeight, subtitle: subtitle.lineHeight)
        var layout = CloudServerRowLayout(width: bounds.width, button: button, minButton: minButton, subtitleLines: subtitleLines,
                                          titleHeight: lines.title, subtitleHeight: lines.subtitle, picture: pictureSide)
        if isGrouped {
            layout = groupedLayout(width: bounds.width).frames
        // No subtitle: the name alone, centred. A shorter subtitle than its room: the name and it stay together, centred.
        } else if subtitle.string.isEmpty {
            layout = CloudServerRowLayout(width: bounds.width, button: button, minButton: minButton, subtitleLines: subtitleLines, usedLines: 0,
                                          titleHeight: lines.title, subtitleHeight: lines.subtitle, picture: pictureSide)
        } else if subtitleLines > 1 {
            let used = Int(ceil(subtitle.sizeThatFits(CGSize(width: layout.subtitle.width, height: .greatestFiniteMagnitude)).height / lines.subtitle - 0.25))
            layout = CloudServerRowLayout(width: bounds.width, button: button, minButton: minButton, subtitleLines: subtitleLines, usedLines: max(1, used),
                                          titleHeight: lines.title, subtitleHeight: lines.subtitle, picture: pictureSide)
        }
        glass.setLayoutFrame(bounds)
        picture.setLayoutFrame(layout.picture)
        title.setLayoutFrame(layout.title)
        subtitle.setLayoutFrame(layout.subtitle)
        join.setLayoutFrame(layout.button)
        joined.setLayoutFrame(layout.button)
        chevron.setLayoutFrame(layout.button)
    }
}

/// A large field on the gradient, with an optional prefix such as `@`.
final class CloudField: UIView {
    static let height: CGFloat = 58
    private let glass = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterial))
    private let prefix = UILabel()
    let text = UITextField()
    /// How much of its ink a locked field's prefix and words keep.
    static let lockedAlpha: CGFloat = 0.55
    /// Read-only, a value already held (the waitlist's handle once
    /// reserved): the prefix fades with the words.
    var locked = false {
        didSet {
            guard locked != oldValue else { return }
            let alpha = locked ? Self.lockedAlpha : 1
            prefix.textColor = UIColor(Palette.startTextSecondary).withAlphaComponent(alpha)
            text.textColor = UIColor(Palette.startText).withAlphaComponent(alpha)
        }
    }
    init(prefix: String?, placeholder: String) {
        super.init(frame: .zero)
        glass.clipsToBounds = true
        glass.layer.cornerRadius = 18
        glass.layer.cornerCurve = .continuous
        glass.isUserInteractionEnabled = false
        let font = UIFont(name: FontFace.regular.rawValue, size: 20) ?? .systemFont(ofSize: 20)
        self.prefix.text = prefix
        self.prefix.font = font
        self.prefix.textColor = UIColor(Palette.startTextSecondary)
        text.font = font
        text.textColor = UIColor(Palette.startText)
        text.attributedPlaceholder = NSAttributedString(string: placeholder, attributes: [.foregroundColor: UIColor(Palette.startTextSecondary).withAlphaComponent(0.5)])
        text.autocapitalizationType = .none
        text.autocorrectionType = .no
        text.spellCheckingType = .no
        text.keyboardType = .asciiCapable
        text.clearButtonMode = .whileEditing
        for view in [glass, self.prefix, text] as [UIView] { addSubview(view) }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func layoutSubviews() {
        super.layoutSubviews()
        glass.frame = bounds
        let prefixWidth = prefix.text == nil ? 0 : ceil(prefix.sizeThatFits(CGSize(width: CGFloat.greatestFiniteMagnitude, height: bounds.height)).width)
        prefix.frame = CGRect(x: 18, y: 0, width: prefixWidth, height: bounds.height)
        let x = prefixWidth > 0 ? prefix.frame.maxX + 1 : 18
        text.frame = CGRect(x: x, y: 0, width: bounds.width - x - 12, height: bounds.height)
    }
}

#if DEBUG
/// Each Happy Cloud screen under an account token, for the harness's
/// device screenshots (`-screen cloud -cloudScreen …`): `welcome`,
/// `expired`, `test`, `servers` (two of the preview's own), `serversKinds`
/// (a team's, the private one, one needing onboarding), `serversMany`
/// (five, two of them joined: taller than a phone's room), `connecting`
/// (Connecting over the list, never answered), `connectingLive` (the
/// same, asking through `http`: a server that never answers shows the
/// timeout), `empty` (none: Create your server takes the list's place),
/// `live` (the account's, under the token),
/// `create`, `email` and `code` (email's two steps,
/// the address in `name`), `invite` (the invite link in `name`, signed
/// out; `inviteSignedIn` under the token), `start`, `startInstall` and
/// `startWelcome` (the first screen and what its two buttons open), and
/// `setupWait` (Continue setup on your computer; a server's with `name`
/// set, its handle). `http` is where the welcome's
/// sign-ins and the invite's requests go. On
/// `email`, `send` taps Send code once the address is in, and `code` is
/// then typed into the code step, as a person would: the phone's run
/// against scripts/cloud-email-mock, where UI tests can't drive it.
///
/// The connect flow's screens (the list, the name forms, Connecting, the
/// waitlist) are the flow's own, brought up by its driver with the
/// network stood in for (`CloudFlowDriver.loads`, `creates`, `asks`) and
/// walked there by the taps a person would make.
public enum CloudScreensPreview {
    @MainActor
    public static func make(context: AppContext, token: String, screen: String, name: String?,
                            http: any HTTPTransport = NoRedirectURLSessionTransport(), send: Bool = false, code: String? = nil) -> UINavigationController {
        let account = CloudAccount.preview(token: token, expiresAt: nil, http: http)
        let driver = CloudScreens.driver(for: context)
        CloudScreens.account = screen == "expired" || screen == "invite" ? nil : account
        let welcome = CloudWelcomeViewController(context: context, expired: screen == "expired")
        welcome.http = http
        let navigation = UINavigationController(rootViewController: welcome)
        let server = CloudServer(id: "preview", name: name ?? "acme", url: "", role: .owner, displayName: "Acme")
        let list = [server, CloudServer(id: "preview-2", name: "globex-labs", url: "", role: .member, displayName: "Globex Labs")]
        let me = CloudMe(id: "preview", name: "Alex Rivera", email: "alex@example.com")
        /// The flow's first screen over `under`, its list `servers` (nil: the account's).
        func begin(_ servers: [CloudServer]?, waitlist: Bool = false, over under: UIViewController? = nil) {
            if let servers { driver.loads = { (.home(.init(waitlist: waitlist, servers: servers.map { CloudFlowServer($0) }, account: me)), nil) } }
            navigation.setViewControllers([under ?? welcome, driver.begin()], animated: false)
        }
        /// `event`, once the list is read.
        func listed(_ event: CloudFlowDriver.Model.Event) {
            Task { @MainActor in
                _ = await driver.read()
                driver.send(event)
            }
        }
        switch screen {
        case "test": navigation.pushViewController(CloudTestSignInViewController(context: context), animated: false)
        // The onboarding chat, played on the phone (`OnboardingChatFake`):
        // an account with no server and the chat on. `chat` is a whole
        // conversation; the others hold one state (`chatError` sends a
        // message that doesn't go through). Complete then connects, never
        // answered.
        // A list with a server and one whose chat is open, that chat tapped:
        // Back shows, to the list.
        case "chatFromList":
            let fake = OnboardingChatFake(scene: .text)
            driver.chats = fake
            driver.chatPending = .memory()
            let temporary = CloudFlowServer(fake.temporary)
            driver.loads = { (.home(.init(waitlist: false, servers: [CloudFlowServer(server), temporary], chat: true, chats: [temporary], account: me)), nil) }
            navigation.setViewControllers([welcome, driver.begin()], animated: false)
            listed(.serverTapped(temporary))
        case "chat", "chatWorking", "chatText", "chatOptions", "chatNone", "chatCompletable", "chatReconnecting", "chatInvalid", "chatCommitFails":
            let scene = OnboardingChatFake.Scene(rawValue: screen == "chat" ? "talk" : screen.dropFirst(4).lowercased()) ?? .talk
            driver.chats = OnboardingChatFake(scene: scene, named: name ?? "acme")
            driver.chatPending = .memory()
            driver.limit = nil
            driver.asks = { _ in
                try? await Task.sleep(for: .seconds(3600))
                return (.failed, nil)
            }
            driver.loads = { (.home(.init(waitlist: false, servers: [], chat: true, account: me)), nil) }
            navigation.setViewControllers([welcome, driver.begin()], animated: false)
            // An answer typed as soon as the field shows, for the scenes about sending.
            if scene == .reconnecting || scene == .invalid || scene == .commitFails {
                Task { @MainActor in
                    for _ in 0..<100 {
                        try? await Task.sleep(for: .milliseconds(100))
                        guard let chat = navigation.topViewController as? CloudOnboardingChatViewController, chat.text.superview?.alpha == 1 else { continue }
                        try? await Task.sleep(for: .milliseconds(600))
                        chat.text.text = scene == .invalid ? "Acme!!" : "Acme"  // localization: ignore (preview harness)
                        _ = chat.textFieldShouldReturn(chat.text)
                        return
                    }
                }
            }
        case "servers": begin(list)
        // Each kind of row: a team's, the account's private one, one whose onboarding is open (listed in that order, shown first to last the other way).
        case "serversKinds":
            begin([server,
                CloudServer(id: "preview-me", name: "me-k3m7q2xz", url: "", role: .owner, isPrivate: true),
                CloudServer(id: "preview-chat", name: "new-k3m7q2xz4w5n6p8r", url: "", role: .owner, onboardingChatOpen: true),
            ])
        case "serversMany":
            begin(["core", "test", "hello", "hello2", "globex-labs"].map { CloudServer(id: "preview-\($0)", name: $0, url: "", role: .member) })
            (navigation.topViewController as? CloudServersViewController)?.inApp = ["preview-core", "preview-test"]
        case "empty": begin([])
        case "live": begin(nil)
        case "create":
            begin(list)
            listed(.createTapped)
            if let name {
                DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
                    guard let create = navigation.topViewController as? CloudCreateViewController else { return }
                    create.field.text.text = name
                    create.edited()
                }
            }
        case "connecting", "connectingLive":
            // Live: it asks at once, through `http` (a server that never answers shows the timeout).
            if screen == "connecting" {
                driver.limit = nil
                driver.asks = { _ in
                    try? await Task.sleep(for: .seconds(3600))
                    return (.failed, nil)
                }
            }
            begin(list)
            listed(.serverTapped(CloudFlowServer(server)))
        case "profile", "profileFilled", "profilePhoto":
            let profile = CloudProfileViewController(context: context, handle: server.shownTitle, prefill: screen == "profile" ? nil : name ?? "Alex Rivera", seed: server.name) { _, _ in
                try await Task.sleep(for: .seconds(2))
                return true
            }
            navigation.pushViewController(profile, animated: false)
            if screen == "profilePhoto" { profile.choose(CloudProfileViewController.previewPhoto()) }
        case "email", "code":
            let email = CloudEmailViewController(context: context, http: http)
            navigation.pushViewController(email, animated: false)
            if let name {
                DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
                    email.field.text.text = name
                    email.edited()
                    guard send else { return }
                    email.primary.tapped()
                    Task {
                        var waited = 0
                        while !(navigation.topViewController is CloudEmailCodeViewController), waited < 100 {
                            try? await Task.sleep(for: .milliseconds(100))
                            waited += 1
                        }
                        guard let step = navigation.topViewController as? CloudEmailCodeViewController, let code else { return }
                        try? await Task.sleep(for: .seconds(1))
                        step.field.text.text = code
                        step.edited()
                    }
                }
            }
            if screen == "code" {
                let step = CloudEmailCodeViewController(context: context, email: name ?? "you@example.com", http: http, sentAt: Date())
                navigation.pushViewController(step, animated: false)
                // A code typed into it, as a person would: a wrong one shows its toast.
                if let code {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
                        step.field.text.text = code
                        step.edited()
                    }
                }
            }
        case "invite", "inviteSignedIn":
            let invite = CloudInviteViewController(context: context, link: name.flatMap(URL.init(string:)).flatMap(CloudInviteLink.init(url:)) ?? .invalid)
            invite.http = http
            navigation.setViewControllers([invite], animated: false)
        case "start", "connect":
            let connect = StartViewController(context: context, role: .intro)
            if screen == "connect" { connect.onClose = {} }
            navigation.setViewControllers([connect], animated: false)
        case "startComputer", "startWelcome", "startInstall":
            let setup = StartViewController(context: context, role: .setup(screen == "startWelcome" ? .cloud : .computer))
            var stack: [UIViewController] = [StartViewController(context: context, role: .intro), setup]
            if screen == "startWelcome" { stack.append(welcome) }
            if screen == "startInstall" { stack.append(InstallDesktopViewController(context: context, picked: true)) }
            navigation.setViewControllers(stack, animated: false)
        // An account with no server: the waitlist, to reserve a handle.
        // Typed: a handle typed and free; Keyboard: the same, being typed;
        // Reserve: typed, then Reserve tapped with the keyboard up;
        // Joined: reserved, on the waitlist (its row tapped on Your
        // servers); JoinedConnected: the same on a phone with a
        // connection already, so nothing to set up. The API is stood in for.
        case "waitlist", "waitlistTyped", "waitlistKeyboard", "waitlistReserve", "waitlistJoined", "waitlistJoinedConnected":
            let joined = screen.hasPrefix("waitlistJoined")
            driver.connected = { screen == "waitlistJoinedConnected" }
            driver.availability = { _ in .available }
            driver.creates = { name in
                try? await Task.sleep(for: .milliseconds(600))
                return (.created(CloudFlowServer(CloudServer(id: "preview", name: name, url: "", role: .owner))), nil)
            }
            // Kept nowhere: the preview's server isn't one.
            driver.asks = { _ in (.admitted(.waitlisted, .kept("preview")), nil) }
            // Over the first screen, as signing in leaves it.
            begin(joined ? [server] : [], waitlist: true, over: StartViewController(context: context, role: .setup(.cloud)))
            if joined { listed(.serverTapped(CloudFlowServer(server))) }
            if screen == "waitlistTyped" || screen == "waitlistKeyboard" || screen == "waitlistReserve" {
                DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
                    guard let waitlist = navigation.topViewController as? CloudWaitlistViewController else { return }
                    if screen != "waitlistTyped" { waitlist.field.text.becomeFirstResponder() }
                    waitlist.field.text.text = name ?? "acme"
                    waitlist.edited()
                    guard screen == "waitlistReserve" else { return }
                    DispatchQueue.main.asyncAfter(deadline: .now() + 2) { waitlist.primary.tapped() }
                }
            }
        // The wait for a computer's setup (`SetupWait`), alone: a pairing's.
        case "setupWait":
            let step = OnboardingNoticeViewController.setupWait(context: context)
            step.navigationItem.hidesBackButton = true
            navigation.setViewControllers([step], animated: false)
        default: break
        }
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        return navigation
    }
}
#endif
#endif
