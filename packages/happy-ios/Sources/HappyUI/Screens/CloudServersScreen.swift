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
    /// Put away whole: the connect flow in it is off screen.
    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        if isBeingDismissed { CloudScreens.closing(self) }
    }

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
///    hour-long pass lasts.
/// 2. Your servers: the account's servers, one tap opening any; an account
///    with none goes to where its first is made instead. An invite is a
///    link, opened in the app on a screen of its own
///    (`CloudInviteViewController`), before any of these; the list loads
///    again when the app comes back.
///
/// From the sign-in finishing to a server opened, or held on the waitlist,
/// the screens are one state machine's (`CloudFlowDriver`, running
/// `CloudFlow`, the model every client shares): they render the flow and
/// send it taps, and nothing here routes between them. What is here is
/// what lies around the model: the account's session, the sign-in's end
/// (`signedIn`), invites' own steps (`replace`, `join`), and what the
/// model's effects and invites both do to a server (`enter`, `open`).
///
/// The account menu's and Settings' Connect start at the first screen's
/// toggle between Happy Cloud and Self Hosted (`StartViewController`). Back from
/// Your servers signs the account out, so Continue can use another. A
/// server shows as `@name`. Only the last sign-in's email and way are kept
/// on the phone (`CloudLastSignIn`), never its session.
/// docs/SERVER-SIGN-IN.md, "Happy Cloud".
@MainActor
enum CloudScreens {
    /// The account's session, in memory only, while it lasts. One let go
    /// (signed out, Back, another sign-in) is revoked at the API. Whoever
    /// it is changing ends any consent to join an invite (`pendingJoin`):
    /// that was given for the sign-in then under way. The flow hears of
    /// every change (`CloudFlowDriver.accountChanged`). The same account
    /// signing in again, told by the sessions' own identity
    /// (`CloudAccount.isSameAccount`), is not another account: its screens
    /// stay, and only the old session's refusals go
    /// (`CloudFlowDriver.signedInAgain`).
    static var account: CloudAccount? {
        didSet {
            guard oldValue !== account else { return }
            pendingJoin = nil
            if let oldValue { Task { await oldValue.signOut() } }
            if let oldValue, let account, account.isSameAccount(as: oldValue) {
                current?.signedInAgain(replacing: oldValue)
            } else {
                current?.accountChanged()
            }
        }
    }

    /// The session to ask under for what `account` began: the one now
    /// held where it is the same account signed in again, else `account`.
    static func session(for account: CloudAccount) -> CloudAccount {
        guard let now = self.account, now !== account, now.isSameAccount(as: account) else { return account }
        return now
    }
    /// The name Apple gave this sign-in, which it gives only the first
    /// time: what "What's your name?" offers. In memory only.
    static var appleName: String?
    /// Where an invite opened from a link asks what it offers; a test's
    /// fake API.
    static var inviteHTTP: any HTTPTransport = NoRedirectURLSessionTransport()
    /// How an invite's Connecting signs in to its server: the cloud's own;
    /// a test's stand-in.
    static var inviteFlow: (String) throws -> ServerSignInFlow = { try ServerSignInFlow.cloud($0) }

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

    /// How many flows have begun. A step outside the model (an invite, its
    /// Connecting, Create your profile) made in an earlier one is over as
    /// soon as the next begins (a newer link, Happy Cloud opened again),
    /// before that one is even on screen: what it was waiting for then
    /// does nothing (`isCurrent`). The model's own screens need none of
    /// this: their answers carry tickets.
    private(set) static var flow = 0

    /// The connect flow's one driver.
    private static var current: CloudFlowDriver?

    /// The connect flow for `context`: one for the app. A test's own
    /// context gets its own, and the one before it is over.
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
    static func first(context: AppContext, invite: CloudInviteLink? = nil) -> UIViewController {
        CloudAccount.forgetKeptGrant(backend: SecurityKeychainBackend())
        flow += 1
        pendingJoin = nil
        // An account whose session ended here is signed in to again.
        Analytics.shared.cloudSignInOffered(again: account.map { !$0.isLive() } ?? false)
        // A flow still up from before is over, before anything changes under it.
        let driver = driver(for: context)
        driver.offScreen()
        if let account, !account.isLive() { self.account = nil }
        // The invite's own screen, outside the model.
        if let invite { return CloudInviteViewController(context: context, link: invite) }
        return driver.begin()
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

    /// `isShown`, in the flow now going: whether what a step outside the
    /// model (an invite, its Connecting, Create your profile) was waiting
    /// for may still show anything or switch servers. Otherwise it
    /// arrived for a screen the person has left.
    static func isCurrent(_ controller: UIViewController) -> Bool {
        if let stage = controller as? CloudStageViewController, stage.flow != flow { return false }
        return isShown(controller)
    }

    /// Signed in, on `controller`: the invite whose Sign in to join opened
    /// this sign-in, taken now; else the flow goes on from its sign-in
    /// (`CloudFlowDriver.signedIn`): the list is read while the sign-in
    /// still spins, and Your servers, or where an account with none makes
    /// its first, takes the place of the welcome and every sign-in step.
    ///
    /// A sign-in that finishes after its step has left the screen (the
    /// flow closed, or a link took its place while a code was being
    /// checked) signs nobody in: its session is let go, and neither the
    /// account nor a consent given on the newer screen is touched.
    static func signedIn(_ account: CloudAccount, method: CloudLastSignIn.Method?, context: AppContext, from controller: UIViewController) async {
        guard isShown(controller) else {
            Task { await account.signOut() }
            return
        }
        // Read before the account changes, which ends it.
        let join = pendingJoin.flatMap { $0.belongs(to: controller) ? $0 : nil }
        let driver = driver(for: context)
        self.account = account
        pendingJoin = nil
        if let join {
            // An invite's sign-in doesn't list the servers: it says nothing of a new account.
            Analytics.shared.cloudSignedIn(listed: nil, provider: method)
            // The label the next sign-in offers, by the one read an invite's sign-in has.
            Task { CloudLastSignIn.remember(email: try? await account.me().email, method: method) }
            driver.signedInElsewhere()
            return replace(from: controller, with: CloudInviteViewController(context: context, link: .invite(join.invite), joining: join.offer))
        }
        await driver.signedIn(method: method, on: controller)
    }

    /// The account's session was found ended by a step outside the model
    /// (an invite's Connecting, a server's access screen): the welcome,
    /// which says so over Continue, in the flow's place. Heard by a step
    /// the person has left, or for a session another has replaced, it
    /// signs nobody out under the screen they are on now.
    static func signedOut(context: AppContext, from controller: UIViewController, under ended: CloudAccount) {
        guard isCurrent(controller) else { return }
        // Another session since (the same account's, or another's): this
        // one's end signs nobody out.
        guard ended === account else { return }
        Analytics.shared.cloudSignInOffered(again: true)
        driver(for: context).sessionEnded(noticedOn: controller)
    }

    /// Your servers, from a step outside the model that is done with (an
    /// invite refused, a server that won't have the account): the list
    /// under it where the flow has one there, else the flow in the place
    /// of every step.
    static func servers(context: AppContext, from controller: UIViewController) {
        let driver = driver(for: context)
        guard let navigation = controller.navigationController else { return }
        if let top = driver.shown.last, navigation.viewControllers.contains(where: { $0 === top }) {
            navigation.popToViewController(top, animated: true)
            return
        }
        driver.begin(inPlaceOf: controller)
    }

    /// A step outside the model done for good (an invite's sign-in, an
    /// invite taken): `screen` takes the place of every Happy Cloud screen
    /// above `kept`, or above the flow's own screens where it has some
    /// there (Your servers, say), or of all of them, coming in as a push.
    /// Back never returns to a step that is over. Where it is the flow's
    /// first screen, the flow's Close goes with it. A field's keyboard
    /// goes down with the push, and a sign-in sheet (Apple's, Google's,
    /// GitHub's) still on its way out is let go first, so the two never
    /// move at once.
    static func replace(from controller: UIViewController, with screen: UIViewController, keeping kept: UIViewController? = nil) {
        guard let navigation = controller.navigationController else { return }
        let go = {
            // Gone while this waited (Back, or another flow in its place):
            // nothing takes the place of a step that isn't there.
            guard navigation.viewControllers.contains(where: { $0 === controller }) else { return }
            // Built first, so the keyboard and the push start together.
            screen.loadViewIfNeeded()
            navigation.view.window?.endEditing(true)
            let old = navigation.viewControllers
            var stack: [UIViewController]
            if let kept, let index = old.firstIndex(where: { $0 === kept }) { stack = Array(old[...index]) }
            else if let index = old.lastIndex(where: { current?.shows($0) == true }) { stack = Array(old[...index]) }
            else { stack = Array(old.prefix { !isStep($0) }) }
            if stack.isEmpty, let was = old.first, let close = close(of: was) { wear(close, on: screen) }
            stack.append(screen)
            navigation.setViewControllers(stack, animated: true)
        }
        guard navigation.presentedViewController != nil || navigation.transitionCoordinator != nil else { return go() }
        // The cover going and `screen` coming are one move: what the flow
        // holds isn't let go in between.
        let cover = cover()
        Task { @MainActor in
            var waited = 0
            while navigation.presentedViewController != nil || navigation.transitionCoordinator != nil, waited < 40 {
                try? await Task.sleep(for: .milliseconds(50))
                waited += 1
            }
            go()
            cover.release()
        }
    }

    /// What has taken the flow's screen out of the person's sight and
    /// will put something there, outside the flow (`CloudCover`): until
    /// each has let go, the flow's screen counts as covered
    /// (`CloudFlowDriver.covered`).
    fileprivate(set) static var covers = 0

    /// A cover over the flow's screen, held from now until `release`:
    /// the scanner from its presentation until what it read has gone
    /// where it goes, a pasted link from its prompt on, a replace waiting
    /// for a sheet to go before it puts its screen up.
    static func cover() -> CloudCover {
        covers += 1
        return CloudCover()
    }

    /// The Close `controller` wears as its navigation's first screen (the
    /// sheet's, a kept server's), which goes with the flow to whatever
    /// screen is first next. The waitlist's own X, which is Back, isn't one.
    static func close(of controller: UIViewController) -> UIBarButtonItem? {
        if let waitlist = controller as? CloudWaitlistViewController { return waitlist.close }
        return controller.navigationItem.leftBarButtonItem
    }

    /// `controller` wears `close` at its top left; nil: its own Back again.
    static func wear(_ close: UIBarButtonItem?, on controller: UIViewController) {
        if let waitlist = controller as? CloudWaitlistViewController { waitlist.close = close } else { controller.navigationItem.leftBarButtonItem = close }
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
    /// pushed flow returns to where it began. Either way the flow is off
    /// screen.
    static func finish(from controller: UIViewController, opened: Bool) {
        guard let navigation = controller.navigationController else { return }
        current?.leaving(navigation)
        guard !opened, !navigation.isBeingDismissed else { return }
        if navigation.presentingViewController != nil { navigation.dismiss(animated: true); return }
        if let start = navigation.viewControllers.last(where: { !isStep($0) }) { navigation.popToViewController(start, animated: true) }
    }

    /// `navigation` is closing (the flow's Close) or has been put away:
    /// the flow with it.
    static func closing(_ navigation: UINavigationController) {
        current?.leaving(navigation)
    }

    /// A cover went: the flow takes what it held, if nothing else covers it.
    fileprivate static func uncovered() {
        current?.uncovered()
    }

    /// `controller` is leaving its stack, or has. Popped off the flow's
    /// stack (Back, the edge swipe), the flow hears it as the pop begins
    /// (`CloudFlowDriver.left`).
    static func left(_ controller: UIViewController) {
        current?.left(controller)
    }

    /// One of the flow's steps, rather than where it started (the first
    /// screen, Connect's too).
    static func isStep(_ controller: UIViewController) -> Bool {
        controller is CloudFlowScreen
    }

    /// Opens a server already on this phone, as Continue does, and ends
    /// the flow over it.
    static func open(_ id: String, context: AppContext, from controller: UIViewController) async throws {
        let accounts = context.account
        if !accounts.showsAgentConnections { await accounts.setShowsAgentConnections(true) }
        accounts.cancelAddingAccount()
        let opened = accounts.agentConnections.activeID != id
        let switched = Analytics.shared.accountSwitch()
        try await accounts.switchAccount(to: id)
        switched()
        finish(from: controller, opened: opened)
    }

    /// The connection already on this phone (and not signed out there) to
    /// `server`, by its address alone: what Your servers lists first. It
    /// doesn't say whose it is, so nothing opens by it: a tap asks the
    /// server as this account and signs in as the member its token names.
    /// A waitlisted one isn't (`AgentConnections.usable`).
    static func connection(to server: CloudServer, context: AppContext) -> String? {
        guard let origin = server.origin, let existing = HappyCloud.connection(to: origin, in: context.account.agentConnections.usable),
              !existing.revoked else { return nil }
        return existing.id
    }

    /// The server isn't kept without the member's name.
    struct NameNeeded: Error {}

    /// Each kept waitlisted server's account email, by origin: what its
    /// waitlist says it will write to. Only on this phone.
    static var waitlistEmails: [String: String] {
        get { UserDefaults.standard.dictionary(forKey: "happy.cloud.waitlistEmails.v1") as? [String: String] ?? [:] }
        set { UserDefaults.standard.set(newValue, forKey: "happy.cloud.waitlistEmails.v1") }
    }

    /// The kept waitlisted server `id`'s screen, full screen over
    /// `controller` with Close (the switcher's row): the flow's own
    /// (`CloudFlowDriver.beginKept`), asking the server itself through
    /// its kept connection. Let in, it goes and the server opens as any
    /// connection; banned, it says so.
    static func presentWaitlist(for id: String, context: AppContext, over controller: UIViewController) {
        var host = controller
        while let next = host.presentedViewController, !next.isBeingDismissed { host = next }
        // Its session ended (an earlier build took the waitlist's refusal
        // for a sign-out): it can't be asked. Happy Cloud's sign-in lists
        // it, to keep it again or open it once let in.
        if context.account.agentConnections.signedOut(id) {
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

    /// Signs this phone in to `server` with the token the server let in
    /// (`access`, `grant`: no other is asked for) and saves the
    /// connection, not opened: the model's `enter`, and an invite's
    /// Connecting after it asked. A server that wants the member's
    /// profile first pushes Create your profile over `controller`, which
    /// saves their name and any picture; then the server is saved.
    /// `from` is the screen the person is then on (the profile, or
    /// `controller`). Back on the profile throws `NameNeeded`; a failure
    /// after the name was saved goes back to `controller` to say so.
    ///
    /// The connection is the member's the token names: one already on
    /// this phone is used again only when it is to this server as that
    /// member (`AgentConnections.addServer`), so another person's saved
    /// session there, or a signed-out one, is never opened in its place.
    ///
    /// Each request has its time limit (`inTime`), the profile's name and
    /// picture too, so Continue never spins (and holds Back) without end.
    /// The person is never hurried: `clock`, the model's limit for the
    /// whole `enter`, is stopped while Create your profile waits for them
    /// and started again when Continue saves. `asking` hears the profile
    /// as it is pushed.
    ///
    /// `mayAct` says whether what this is for may act now, asked after
    /// every wait and right before each request, the profile's push (at
    /// the push itself, after its keyboard's wait) and the store: true, go
    /// on; false, something covers it, and it waits for that to go; a
    /// throw, nobody waits for it any more, and it does nothing more.
    /// `store` saves the connection (`AccountController.addServer`, not
    /// opened), with the check it is to make right before it stores.
    ///
    /// What the server is to be told as it lands (joined here and from
    /// where, its name, its profile made here, a picture that didn't
    /// upload) is handed back (`Landing`), for the caller to `record` once
    /// the sign-in is taken: an invite's at once, the connect flow's only
    /// when the model takes `enter`'s answer.
    static func enter(_ server: CloudServer, access: OAuthAccess, grant: OAuthGrant, context: AppContext, on controller: UIViewController,
                      makeFlow: (String) throws -> ServerSignInFlow = { try ServerSignInFlow.cloud($0) }, clock: CloudFlowClock? = nil,
                      asking: ((CloudProfileViewController) -> Void)? = nil,
                      mayAct: @escaping @MainActor @Sendable () throws -> Bool = { true },
                      store: (@MainActor (ServerSignInFlow.SignedIn) async throws -> (id: String, added: Bool))? = nil) async throws -> (id: String, added: Bool, from: UIViewController, landing: Landing) {
        guard let origin = server.origin else { throw ServerSignInError.invalidURL }
        let flow = try makeFlow(origin)
        let handle = HappyCloud.handle(server.name)
        let accounts = context.account
        // Held under a cover before a call: the person's time, not the limit's.
        let proceed: @MainActor @Sendable () async throws -> Void = {
            guard try !mayAct() else { return }
            let paused = clock?.isRunning == true
            if paused { clock?.stop() }
            defer { if paused { clock?.start() } }
            while try !mayAct() { try await Task.sleep(for: .milliseconds(50)) }
        }
        let store: @MainActor (ServerSignInFlow.SignedIn) async throws -> (id: String, added: Bool) = store ?? { signedIn in try await inTime(handle) { try await accounts.addServer(signedIn, open: false) } }
        let signedIn = try await inTime(handle) { try await flow.signedIn(access: access, grant: grant, installation: .recorded) }
        try await proceed()
        // This member new to the phone, the server there under another account
        // or not: a join, which ends where the server lands it (`OnboardingFlow.joined`),
        // and whose onboarding's Exit goes back to what was open (`cameFrom`).
        var landing = Landing(title: (server.title, signedIn.origin.value))
        let connections = context.account.agentConnections
        let member = signedIn.record.userId
        if member == nil || !connections.accounts.contains(where: { $0.server == signedIn.origin.value && connections.userId(for: $0.id) == member }) {
            landing.joined = (signedIn.origin.value, context.account.showsAgentConnections ? connections.activeID.map { .connection($0) } ?? .nothing : .nothing)
        }
        // Its onboarding read first: the server opens on its first step, never on an empty wait.
        guard signedIn.needsProfile else {
            await flow.readOnboarding(for: signedIn)
            try await proceed()
            let (id, added) = try await store(signedIn)
            return (id, added, controller, landing)
        }
        guard isShown(controller), let navigation = controller.navigationController else { throw NameNeeded() }
        let suggested = await flow.suggestedName(for: signedIn)
        // Nobody may wait for it any more (its limit passed while the name was read).
        try await proceed()
        guard isShown(controller) else { throw NameNeeded() }
        let saved = Saved()
        let screen = CloudProfileViewController(
            context: context, handle: server.title, prefill: appleName ?? suggested, seed: server.name
        ) { name, photo in
            // Continue: the person has answered, and the save is the flow's own time.
            clock?.start()
            do {
                try await proceed()
                let named = try await inTime(handle) { try await flow.saveProfile(name, for: signedIn) }
                saved.signedIn = named
                guard let photo else { return true }
                try await proceed()
                return (try? await inTime(handle) { try await flow.saveProfilePhoto(photo, for: named) }) != nil
            } catch {
                // Back to the person, who is told why.
                clock?.stop()
                throw error
            }
        }
        return try await withCheckedThrowingContinuation { continuation in
            // Answered once, whatever comes after: the screen dismissed while it saved, then the save.
            let resume: @MainActor (Result<(id: String, added: Bool, from: UIViewController, landing: Landing), any Error>) -> Void = { result in
                guard !saved.resumed else { return }
                saved.resumed = true
                continuation.resume(with: result)
            }
            // Continue spins on until the server is open, or this failed.
            screen.finished = { photoSaved in
                guard let photoSaved, let named = saved.signedIn else { return resume(.failure(NameNeeded())) }
                appleName = nil
                var landed = landing
                landed.profiled = named.origin.value
                landed.photoFailed = !photoSaved
                do {
                    try await proceed()
                    await flow.readOnboarding(for: named)
                    try await proceed()
                    let (id, added) = try await store(named)
                    resume(.success((id, added, screen, landed)))
                    await opened(id, over: screen, accounts: accounts)
                } catch {
                    if navigation.viewControllers.contains(controller) { navigation.popToViewController(controller, animated: true) }
                    resume(.failure(error))
                }
            }
            // The push itself, once its keyboard is on its way: asked
            // again there, as it may have waited. Covered then, it goes
            // once the cover has.
            let push: @MainActor (UINavigationController) -> Void = { navigation in
                do {
                    guard isShown(controller) else { throw NameNeeded() }
                    guard try mayAct() else {
                        Task { @MainActor in
                            do {
                                try await proceed()
                                guard isShown(controller) else { throw NameNeeded() }
                                navigation.pushViewController(screen, animated: true)
                            } catch {
                                resume(.failure(error))
                            }
                        }
                        return
                    }
                    navigation.pushViewController(screen, animated: true)
                } catch {
                    resume(.failure(error))
                }
            }
            // Waiting on the person: the flow's limit stands still.
            clock?.stop()
            asking?(screen)
            pushTyping(screen, on: navigation, show: { push($0) })
        }
    }

    /// What a server signed in to tells its onboarding as it lands
    /// (`OnboardingFlow`): joined on this phone, and what was open then
    /// (where Exit goes back to); its profile made as it was joined; a
    /// picture that didn't upload, said once the person has landed.
    /// Written by `record` once the sign-in is taken, never before.
    struct Landing {
        /// The server's name, by its address: what a restart shows of it.
        var title: (title: String, server: String)?
        var joined: (server: String, cameFrom: OnboardingFlow.CameFrom)?
        var profiled: String?
        var photoFailed = false

        @MainActor func record() {
            if let title { OnboardingCache.keepTitle(title.title, for: title.server) }
            if let joined {
                OnboardingFlow.joined.insert(joined.server)
                OnboardingFlow.cameFrom[joined.server] = joined.cameFrom
            }
            if let profiled { OnboardingFlow.profiled.insert(profiled) }
            if photoFailed { photoNotePending = true }
        }
    }

    /// Create your profile's Continue spins on from the name saved until
    /// the server it saved is open over it (the model's `open`, an
    /// invite's `join`), or the step has left the screen: this waits for
    /// that, never without end.
    private static func opened(_ id: String, over screen: UIViewController, accounts: AccountController) async {
        for _ in 0..<200 where isShown(screen) && accounts.agentConnections.activeID != id {
            try? await Task.sleep(for: .milliseconds(25))
        }
    }

    /// What Create your profile saved, read once it is done, and whether
    /// the sign-in has been answered.
    private final class Saved: @unchecked Sendable {
        var signedIn: ServerSignInFlow.SignedIn?
        var resumed = false
    }

    /// An invite's server, joined: asked whether the account may use it
    /// with a token from the accounts API (no browser), signed in to with
    /// that token, saved and opened (`enter`, `open`), the flow ending
    /// over it. One that isn't open to the account yet, waitlisted or
    /// banned, throws `Unavailable` and nothing is signed in; the caller
    /// shows its screen (`CloudServerAccessViewController`).
    ///
    /// When `controller` has left the screen by the time the server
    /// answers (its flow closed, or another link took its place), the
    /// server is still kept but nothing opens over what the person is
    /// looking at now.
    ///
    /// The connect flow's own servers don't come through here: the model
    /// asks, enters and opens them itself (`CloudFlowDriver`).
    static func join(_ server: CloudServer, account: CloudAccount, context: AppContext, on controller: UIViewController,
                     makeFlow: (String) throws -> ServerSignInFlow = { try ServerSignInFlow.cloud($0) }) async throws -> (id: String, added: Bool) {
        guard server.origin != nil else { throw ServerSignInError.invalidURL }
        let admission = try await inTime(HappyCloud.handle(server.name)) { try await account.admission(to: server) }
        let (access, grant) = admission.token
        guard admission.access == .active else { throw Unavailable(access: admission.access, server: server) }
        let entered = try await enter(server, access: access, grant: grant, context: context, on: controller, makeFlow: makeFlow)
        // An invite's sign-in is taken as it is made: its Connecting is outside the model.
        entered.landing.record()
        guard isCurrent(entered.from) else { return (entered.id, entered.added) }
        try await open(entered.id, context: context, from: entered.from)
        return (entered.id, entered.added)
    }

    /// How long typing pauses before a server name is judged: its rules and
    /// whether it is free are said only once the person stops, as desktop's.
    nonisolated static let nameCheckDelay: Duration = .milliseconds(800)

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
    static func inTime<T: Sendable>(_ server: String, _ operation: @escaping @Sendable () async throws -> T) async throws -> T {
        let once = Once<T>()
        return try await withCheckedThrowingContinuation { continuation in
            once.continuation = continuation
            Task {
                do { once.finish(.success(try await operation())) } catch { once.finish(.failure(error)) }
            }
            Task {
                try? await Task.sleep(for: connectLimit)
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

    /// Why a server's sign-in, or the list's read, failed, in words.
    static func problem(_ error: any Error) -> String {
        switch error {
        case is NameNeeded: Strings.ServerSignIn.nameNeeded
        case let error as Unavailable: error.access == .banned ? Strings.HappyCloud.bannedTitle : Strings.HappyCloud.waitlistedTitle
        case let error as TimedOut: Strings.CloudConnect.timedOut(error.server)
        case is CloudFlowTimedOut: Strings.HappyCloud.unreachable
        case let error as CloudAccountError: Strings.HappyCloud.failure(error)
        // Happy Cloud's API out of reach, or its session's refresh: the
        // account stays signed in, to try again.
        case OAuthError.network, is URLError: Strings.HappyCloud.unreachable
        default: Strings.ServerSignIn.failure(error)
        }
    }
}

/// One thing outside the flow over its screen (`CloudScreens.cover`),
/// until it lets go: once, however often it is told. The last to let go
/// gives the flow what it held, at once.
@MainActor
final class CloudCover {
    private var held = true

    fileprivate init() {}

    func release() {
        guard held else { return }
        held = false
        CloudScreens.covers -= 1
        CloudScreens.uncovered()
    }
}

/// The gradient, under a bar that shows it through, for every Cloud screen.
@MainActor
class CloudFullscreenViewController: UIViewController {
    private let gradient = GrainGradientView(palette: StartViewController.Colors.grain)
    let toast = WarningToastView()
    /// The getting-in step this screen is (`onboarding_step_viewed`), if any.
    var onboardingStep: AnalyticsEvent.OnboardingStep? { nil }
    /// The kept connection the step is about, if any.
    var onboardingConnection: String? { nil }
    /// The connect flow this screen is one of (`CloudFlowDriver`): it
    /// draws the screen and hears its taps. Nil for a step outside the
    /// model (an invite, a sign-in step, Create your profile).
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
        if let step = onboardingStep { Analytics.shared.onboardingStepViewed(step, on: self, connection: onboardingConnection) }
        driver?.appeared(self)
    }

    /// Popped (Back, the edge swipe): the flow hears it as the pop begins,
    /// as it hears every tap, so nothing it then answers lands on the
    /// screen going. An edge swipe is Back once the finger lets go and it
    /// goes on; one let go of halfway, which comes back, is none.
    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        guard isMovingFromParent else { return }
        guard let coordinator = transitionCoordinator, coordinator.isInteractive else { return CloudScreens.left(self) }
        coordinator.notifyWhenInteractionChanges { [weak self] context in
            guard let self, !context.isCancelled else { return }
            CloudScreens.left(self)
        }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        toast.hide(animated: false)
        Analytics.shared.onboardingStepLeft(self)
        // Gone from its stack some other way (swapped whole for a new home, a link): the flow hears that too.
        CloudScreens.left(self)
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
final class CloudWelcomeViewController: CloudFullscreenViewController, CloudFlowScreen, ASWebAuthenticationPresentationContextProviding {
    /// Desktop's Cloud slides: the Happy Cloud mark in liquid metal, then 🤖, 🔒, ✨, 👐.
    static let slides = StartGalleryView.cloudSlides

    let context: AppContext
    private static let log = Logger(subsystem: "engineering.happy", category: "cloud-sign-in")
    private var expired: Bool
    private let scroll = UIScrollView()
    let gallery = StartGalleryView(slides: CloudWelcomeViewController.slides, interval: StartGalleryView.cloudInterval)
    let appleButton = CloudProviderButton(.apple, title: Strings.CloudConnect.apple, identifier: "cloud-apple")
    let google = CloudProviderButton(.google, title: Strings.CloudConnect.google, identifier: "cloud-google")
    let github = CloudProviderButton(.github, title: Strings.CloudConnect.github, identifier: "cloud-github")
    let email = CloudProviderButton(.email, title: Strings.CloudEmail.action, identifier: "cloud-email")
    /// The last sign-in this phone keeps (`CloudLastSignIn`): "Last used"
    /// on its way's pill, and the email step filled in with its email.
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
        didSet {
            for button in [appleButton, google, github, email] {
                button.isBusy = button.provider == signingIn
                button.isEnabled = signingIn == nil
            }
        }
    }
    /// Signed in, the pill spinning until the welcome goes; should the
    /// welcome come back instead, that sign-in is over.
    private var signedIn = false
    /// Where the test account's and email's sign-ins go; the tests' fake
    /// accounts.
    var http: any HTTPTransport = NoRedirectURLSessionTransport()

    override var onboardingStep: AnalyticsEvent.OnboardingStep? { .signIn }

    init(context: AppContext, expired: Bool = false) {
        self.context = context
        self.expired = expired
        super.init(nibName: nil, bundle: nil)
        followsTextSize()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "cloud-welcome"
        navigationItem.rightBarButtonItem = StartMenu.helpButton(from: self, identifier: "cloud-welcome-more")
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.showsVerticalScrollIndicator = false
        scroll.alwaysBounceVertical = false
        view.addSubview(scroll)
        appleButton.onTap = { [weak self] in Task { await self?.signInWithApple() } }
        google.onTap = { [weak self] in Task { await self?.signInWithGoogle() } }
        github.onTap = { [weak self] in Task { await self?.signInWithGitHub() } }
        email.onTap = { [weak self] in
            guard let self, signingIn == nil else { return }
            warn(nil)
            CloudScreens.pushTyping(CloudEmailViewController(context: context, http: http, email: last?.email), on: navigationController)
        }
        gallery.onArtTap = { [weak self] in self?.logoTapped(at: Date()) }
        lastUsed.accessibilityIdentifier = "cloud-last-used"
        for subview in [gallery, appleButton, google, github, email, lastUsed] as [UIView] { scroll.addSubview(subview) }
        reference.install(in: view)
        showLast()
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
                       reference: StartViewController.Reference) -> CloudWelcomeLayout {
        CloudWelcomeLayout(
            size: size,
            safeArea: safeArea,
            button: buttons[0].sizeThatFits(.zero),
            google: buttons[1].sizeThatFits(.zero),
            secondary: buttons[2].sizeThatFits(.zero),
            tertiary: buttons[3].sizeThatFits(.zero),
            slides: slides,
            dots: dots,
            startGallery: reference.layout(size: size, safeArea: safeArea).gallery.minY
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
                                 slides: gallery.slides, dots: gallery.dotsSize, reference: reference)
        scroll.frame = view.bounds
        scroll.contentSize = CGSize(width: view.bounds.width, height: insets.top + layout.start.contentHeight + insets.bottom)
        gallery.setLayoutFrame(layout.start.gallery)
        gallery.apply(layout.start)
        appleButton.setLayoutFrame(layout.button)
        google.setLayoutFrame(layout.google)
        github.setLayoutFrame(layout.secondary)
        email.setLayoutFrame(layout.tertiary)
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
    /// throughout; none while another runs. Cancelling it says nothing.
    func signIn(with provider: CloudSignInProvider, _ attempt: @MainActor () async throws -> CloudAccount) async {
        guard signingIn == nil else { return }
        signingIn = provider
        warn(nil)
        do {
            let account = try await attempt()
            signedIn = true
            await CloudScreens.signedIn(account, method: provider.method, context: context, from: self)
            return
        } catch OAuthError.cancelled {
        } catch let error as ASAuthorizationError where provider == .apple {
            if error.code != .canceled {
                Self.log.error("Sign in with Apple failed: \(error.code.rawValue, privacy: .public)")
                Analytics.shared.cloudSignInFailed(error, provider: provider.method)
                warn(Strings.CloudConnect.appleFailed)
            }
        } catch {
            Analytics.shared.cloudSignInFailed(error, provider: provider.method)
            warn(Strings.HappyCloud.failure(error))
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
        guard viewIfLoaded?.window != nil else {
            expired = true
            return
        }
        warn(Strings.CloudConnect.expired)
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor { CloudBrowser.anchor(view) }
}

/// One Happy Cloud step after the welcome: the gradient, optional art, a
/// title, a line under it, what the step holds, and its actions at the
/// bottom (`CloudStageLayout`). The connect flow's own steps are drawn by
/// it and tell it their taps (`driver`); Back on one is told to it too. A
/// step outside it that signs the account out on Back (an invite's
/// Connecting with no list under it) sets `signsOutOnBack`.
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
    /// The flow it was made in (`CloudScreens.flow`), for a step outside
    /// the model (`CloudScreens.isCurrent`).
    let flow = CloudScreens.flow
    let scroll: UIScrollView = CloudStageScroll()
    let art: StateSceneView?
    let titleLabel: StyledLabel
    let bodyLabel: StyledLabel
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
    /// Whether the art showed where the keyboard last rested: held while a
    /// finger drags it, so it never comes or goes under the finger.
    private var restingArtShown: Bool?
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
    /// Back (or the edge swipe) to the step before signs the account out:
    /// an invite's Connecting with no list under it. Only Back: giving
    /// way to the next step, or the flow ending over the server, keeps
    /// it. The connect flow's own screens never set it: their Back is the
    /// flow's (`CloudFlowDriver.left`).
    var signsOutOnBack = false
    /// The screen under this one when it last came in, which Back returns to.
    private weak var under: UIViewController?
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
    /// only the bar and the actions stay. Set before the view loads.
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
    /// Where the pinned actions start in the view; the view's bottom
    /// without any shown.
    private var actionsTop: CGFloat?
    /// Where the scrolled list starts to fade under the line, with `pinsActions`.
    private var listTop: CGFloat = 0
    /// The header scrolls with a raised list (very large text).
    private var headerScrolls = false
    /// The art stays with the keyboard up, scrolling up with the words,
    /// where it would otherwise go (the waitlist's ticket).
    var keepsArt = false
    /// A centred line under the actions, the last thing on the step. Set
    /// before the view loads.
    var footnote: StyledLabel?
    /// A letter's art and title top, where the screen before had its own
    /// (`CloudStageLayout`'s `letter`); nil: under the bar.
    var letterAnchors: (art: CGRect, title: CGFloat)? { nil }

    init(context: AppContext, scene: StateScene?, title: String, body: String, primary: String, secondary: String? = nil, secondaryDisplay: RoundButtonDisplay = .inverted,
         tertiary: String? = nil) {
        self.context = context
        art = scene.map { StateSceneView(scene: $0, size: CloudStageLayout.Metrics.scene, replayLabel: title) }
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
        // Every step's ⋯ with Get help, as the welcome's, where the step has
        // nothing there already (onboarding's Exit); a step with its own replaces it.
        if navigationItem.rightBarButtonItem == nil {
            navigationItem.rightBarButtonItem = StartMenu.helpButton(from: self, identifier: "cloud-step-more")
        }
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.alwaysBounceVertical = true
        // Its keyboard mode is the step's keyboard's (`CloudStageKeyboard`).
        scroll.keyboardDismissMode = .interactive
        scroll.delegate = self
        view.addSubview(scroll)
        // A list scrolls alone, under its art, title and line (`pinsActions`).
        for subview in [art, titleLabel, bodyLabel].compactMap({ $0 }) { (pinsActions ? view : scroll).addSubview(subview) }
        scroll.addSubview(content)
        for subview in [primary, secondary, tertiary, footnote].compactMap({ $0 }) { (pinsActions ? view : scroll).addSubview(subview) }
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
        if let stack = navigationController?.viewControllers, let index = stack.firstIndex(of: self) { under = index > 0 ? stack[index - 1] : nil }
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
        // Back leaves the screen under this one on top; a step replacing
        // this one, or the coordinator's new home, doesn't.
        guard signsOutOnBack, isMovingFromParent, let under, navigationController?.topViewController === under else { return }
        // Only once Back has really gone back: an edge swipe let go of
        // halfway stays. Only the sign-in this step had: another begun
        // meanwhile isn't this Back's.
        let account = CloudScreens.account
        if let coordinator = transitionCoordinator {
            coordinator.animate(alongsideTransition: nil) { context in
                if !context.isCancelled, CloudScreens.account === account { CloudScreens.account = nil }
            }
        } else {
            CloudScreens.account = nil
        }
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
    }

    func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) {
        // A drag that never moved the keyboard hears no notification.
        guard followsGuide, let top = guideTop, let keyboardTop, abs(top - keyboardTop) < 1 else { return }
        followsGuide = false
    }

    // MARK: Layout

    /// The art's side: the scene's, or a step's own art's.
    var artSide: CGFloat { art == nil ? 0 : CloudStageLayout.Metrics.scene }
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

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let size = view.bounds.size
        let safeArea = LayoutInsets(view.safeAreaInsets)
        let column = CloudStageLayout.column(size: size, safeArea: safeArea)
        let primaryShown = !primary.isHidden || primaryReplacement != nil
        let primaryPlaced = primaryShown || keepsActionRoom
        var actions: [CloudStageLayout.Action] = []
        if primaryPlaced { actions.append(.init(height: primary.layout(width: column).size.height)) }
        if let secondary, !secondary.isHidden || keepsActionRoom {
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
        let layout = CloudStageLayout(
            size: size, safeArea: safeArea, keyboardTop: keyboardLine.map { $0 - accessoryRoom }, keyboardViewportTop: followsGuide ? guideTop : keyboardTop,
            art: artSide, caption: captionSize,
            title: titleLabel.measurable,
            body: bodyLabel.string.isEmpty ? .fixed(.zero) : bodyLabel.measurable,
            content: Measurable { [unowned self] width in CGSize(width: width, height: contentHeight(width: width)) },
            steadyBody: steadyBodyLabel?.measurable,
            steadyContent: Measurable { [unowned self] width in CGSize(width: width, height: steadyContentHeight(width: width)) },
            titleLine: titleLabel.lineHeight, bodyLine: bodyLabel.lineHeight,
            pinsActions: pinsActions,
            header: header,
            keepsArt: keepsArt,
            artHeld: keyboardDrop == nil ? nil : restingArtShown,
            letterArt: letterAnchors?.art,
            letterTitle: letterAnchors?.title,
            scrollsHeader: scrollsHeader,
            actions: actions
        )
        if keyboardDrop == nil { restingArtShown = layout.artShown }
        scroll.frame = view.bounds
        scroll.contentSize = CGSize(width: size.width, height: layout.contentHeight)
        scroll.contentInset.bottom = layout.keyboardInset
        scroll.verticalScrollIndicatorInsets.bottom = layout.keyboardInset + layout.pinnedInset
        // Once each time the keyboard settles somewhere new: the action
        // stays in sight, and a finger's scroll after that is left alone.
        if !pinsActions, !followsGuide, draggedTop == nil, scrolledForKeyboard != keyboardAnchor {
            scrolledForKeyboard = keyboardAnchor
            if !scroll.isDragging { scroll.contentOffset.y = layout.keyboardOffset }
        }
        // Very large text: a raised list's header scrolls with it.
        let headerHost: UIView = pinsActions && !layout.headerScrolls ? view : scroll
        for subview in [art, titleLabel, bodyLabel].compactMap({ $0 }) where subview.superview !== headerHost { headerHost.addSubview(subview) }
        headerScrolls = layout.headerScrolls
        art?.setLayoutFrame(layout.art)
        art?.alpha = layout.artShown ? 1 : 0
        layoutArt(layout.art, caption: layout.caption, shown: layout.artShown)
        titleLabel.setLayoutFrame(layout.title)
        bodyLabel.setLayoutFrame(layout.body)
        content.setLayoutFrame(layout.content)
        layoutContent()
        var frames = layout.actions[...]
        if primaryPlaced, let frame = frames.popFirst() {
            primary.setLayoutFrame(Self.pill(frame, primary))
            primaryReplacement?.setLayoutFrame(frame)
        }
        if let secondary, !secondary.isHidden || keepsActionRoom, let frame = frames.popFirst() { secondary.setLayoutFrame(Self.pill(frame, secondary)) }
        if let tertiary, !tertiary.isHidden || keepsActionRoom, let frame = frames.popFirst() { tertiary.setLayoutFrame(frame) }
        if let footnote, footnoteShown, let frame = frames.popFirst() { footnote.setLayoutFrame(frame) }
        actionsTop = pinsActions ? [primaryShown ? primary.frame : nil, secondary.flatMap { $0.isHidden ? nil : $0.frame }].compactMap { $0?.minY }.min() ?? size.height : nil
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
    /// under the line.
    private func placeFade() {
        // A letter tucks under the bar unfaded.
        let actionsTop = actionsTop ?? (raisesHeader && header != .letter ? scroll.bounds.height + 44 : nil)
        guard let actionsTop, scroll.bounds.height > 0 else {
            if scroll.layer.mask != nil { scroll.layer.mask = nil }
            return
        }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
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
        let stops = [0, listTop, listTop + soft, max(0, actionsTop - 44), max(0, actionsTop - 12), height]
        var floor: CGFloat = 0
        fade.locations = stops.map { stop in
            floor = max(floor, min(height, max(0, stop)))
            return NSNumber(value: Double(floor / height))
        }
        CATransaction.commit()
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
        guard !login.isEmpty, !password.isEmpty else { return warn(Strings.HappyCloud.testMissing) }
        warn(nil)
        do {
            let account = try await CloudAccount.signIn(login: login, password: password, http: http)
            form.password.text.text = nil
            view.endEditing(true)
            await CloudScreens.signedIn(account, method: nil, context: context, from: self)
        } catch {
            Analytics.shared.cloudSignInFailed(error, provider: nil)
            warn(Strings.HappyCloud.failure(error))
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
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (self: Self, _) in self.applyColors() }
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
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (self: Self, _) in self.setNeedsDisplay() }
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
/// already in this app first, each row with a chevron. One tap on a row
/// does it all, and none of it here: the tap is told to the connect flow
/// (`CloudFlowDriver`), which puts Connecting over the list, asks the
/// server as this account (never with a sign-in kept from before) and
/// opens it, asking a profile first if the server wants one; a waitlisted
/// server's reservation, joined (`CloudWaitlistViewController`), and a
/// banned one's screen come over the list the same way.
///
/// The screen draws what the flow says (`show`): the list as `GET
/// /v1/servers` gave it, the spinner while it is first read, Try Again
/// where it couldn't be. It reads nothing itself and goes nowhere itself.
/// An account with no server never sees an empty list: the flow has the
/// name form in the list's place. The bar's + asks the flow for that form
/// over the list (Reserve server handle while the list says servers start
/// on the waitlist, else Create your server); its ⋯ beside it says who is
/// signed in, by the email the list came with, over Use another account
/// and Get help. Scan QR code, pinned at the bottom as the first screen's
/// is under Start, is the app's one scanner (`HappyScan`), its ⋯ taking a
/// pasted link: an invite opens over the list (`CloudInviteViewController`),
/// so Back and Not now come back here; a computer's or a team server's
/// code goes where it goes from any other scan; anything else says why.
/// The list scrolls between the header and it. The flow reads the list
/// again whenever the screen comes back in front or the app comes back
/// (`tick`), so a server joined from an invite link in the browser shows up.
final class CloudServersViewController: CloudStageViewController {
    /// What the flow has of the list.
    enum State: Equatable {
        case loading
        /// Not read: Try Again.
        case failed
        case servers([CloudFlowServer])
    }

    override var onboardingStep: AnalyticsEvent.OnboardingStep? { .servers }
    private(set) var state: State = .loading
    private var servers: [CloudFlowServer] {
        if case .servers(let servers) = state { servers } else { [] }
    }
    private var rows: [String: CloudServerRow] = [:]
    /// The rows as drawn: in this app first, then the ones to join.
    private var order: [String] = []
    private let spinner = UIActivityIndicatorView(style: .medium)
    /// Who is signed in, by the email the list came with: the ⋯ menu's title.
    private(set) var signedInAs = Strings.CloudConnect.signedIn
    /// Scan QR code: the step's pinned second action.
    var scan: RoundButton { secondary! }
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
                   primary: Strings.HappyCloud.tryAgain, secondary: Strings.Onboarding.scanButton, secondaryDisplay: .filled)
        pinsActions = true
        // Try Again takes room only while it shows: Scan QR code rests at the bottom.
        keepsActionRoom = false
        header = .compact
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "cloud-servers"
        primary.accessibilityIdentifier = "cloud-servers-retry"
        primary.onTap = { [weak self] in
            self?.warn(nil)
            self?.driver?.send(.retry)
        }
        // The first screen's Scan QR code: regular glass, the gradient's text.
        scan.accessibilityIdentifier = "cloud-servers-scan"
        scan.glass = .regular
        scan.label.color = Palette.startText
        scan.spinner.color = StartViewController.Colors.text
        scan.onTap = { [weak self] in self?.scanCode() }
        create.accessibilityIdentifier = "cloud-create"
        create.accessibilityLabel = Strings.CloudConnect.createServer
        create.primaryAction = UIAction(image: UIImage(systemName: "plus")) { [weak self] _ in
            self?.warn(nil)
            self?.driver?.send(.createTapped)
        }
        more.accessibilityLabel = Strings.Start.more
        more.accessibilityIdentifier = "cloud-servers-more"
        more.menu = UIMenu(children: [UIDeferredMenuElement.uncached { [weak self] completion in
            MainActor.assumeIsolated { completion(self?.moreItems() ?? []) }
        }])
        // ⋯ at the edge, where the welcome's is, and + inside it.
        navigationItem.rightBarButtonItems = [more, create]
        spinner.color = StartViewController.Colors.text
        content.addSubview(spinner)
        NotificationCenter.default.addObserver(self, selector: #selector(foregrounded), name: UIApplication.willEnterForegroundNotification, object: nil)
        draw()
    }

    /// In front again (back from an invite or the scanner): time to read
    /// the list again. Not as it first comes in: it comes with a read.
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
            signedInAs = account?.email.flatMap { $0.isEmpty ? nil : Strings.CloudConnect.signedInAs($0) } ?? Strings.CloudConnect.signedIn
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
            // Signs this account out and goes back to the sign-in; the servers already joined stay.
            self?.driver?.send(.anotherAccount)
        }
        another.accessibilityIdentifier = "cloud-another-account"
        return [UIMenu(title: signedInAs, options: .displayInline, children: [another]), StartMenu.help(from: self)]
    }

    private func draw() {
        if state == .loading { spinner.startAnimating() } else { spinner.stopAnimating() }
        let listed = servers
        let visible = Set(listed.map(\.server.id))
        for id in Set(rows.keys).subtracting(visible) { rows.removeValue(forKey: id)?.removeFromSuperview() }
        var here: [String] = []
        var joinable: [String] = []
        for listed in listed {
            let server = listed.server
            // Already on this phone (and not signed out there): listed first.
            let isHere = inApp.contains(server.id) || CloudScreens.connection(to: server, context: context) != nil
            let row = rows[server.id] ?? CloudServerRow()
            row.title.string = server.title
            row.subtitle.string = HappyCloud.handle(server.name)
            row.picture.image = picture(server)
            // Its id says whether it is here already; a tap opens it either way.
            row.accessibilityIdentifier = isHere ? "cloud-open-\(server.name)" : "cloud-server-\(server.name)"
            row.accessibilityLabel = "\(server.title), \(HappyCloud.handle(server.name))"
            row.onTap = { [weak self] in
                self?.warn(nil)
                self?.driver?.send(.serverTapped(listed))
            }
            if row.state != .opens { row.state = .opens }
            if row.superview == nil { content.addSubview(row) }
            rows[server.id] = row
            if isHere { here.append(server.id) } else { joinable.append(server.id) }
        }
        order = here + joinable
        primary.isHidden = state != .failed
        // Nothing to make a server under until the list says how.
        create.isEnabled = state != .loading && state != .failed
        relayout()
    }

    /// The app's scanner; its ⋯ takes a pasted link instead. It covers
    /// the list from the moment it is asked for until what it read has
    /// gone where it goes (an invite pushed over the list), or it is
    /// closed: the scanner is gone before its code comes back, and the
    /// list must not move in between (`CloudScreens.cover`).
    private func scanCode() {
        Analytics.shared.onboardingStepViewed(.pair)
        let paste = ScannerWay(title: Strings.Start.enterLink, symbol: "link") { [weak self] in self?.pasteLink() }
        let cover = CloudScreens.cover()
        Task { [weak self] in
            defer { cover.release() }
            guard let self else { return }
            await HappyScan.scan(intent: .addAccount, context: context, on: self, otherWays: [paste], invite: { [weak self] in self?.openInvite($0) })
        }
    }

    /// A link, pasted: an invite's or any other code's. Covers the list
    /// as the scanner does, from its prompt until the link has gone where
    /// it goes.
    private func pasteLink() {
        let cover = CloudScreens.cover()
        Task { [weak self] in
            defer { cover.release() }
            guard let self else { return }
            // As Enter link's (`AccountAdding.enterLink`).
            let under = Analytics.shared.onboardingStepArrival(self)
            Analytics.shared.onboardingStepViewed(.pair)
            let text = await Alerts.prompt(Strings.Start.enterLinkTitle, Strings.CloudConnect.pasteLinkMessage, placeholder: "https://…",
                                           confirmTitle: Strings.Common.continueAction, on: self)
            guard let text = text?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else {
                return Analytics.shared.onboardingStepResumed(self, arrival: under)
            }
            if await HappyScan.open(text, intent: .addAccount, context: context, on: self, start: .pasteLink, invite: { [weak self] in self?.openInvite($0) }) == .ended {
                Analytics.shared.onboardingStepResumed(self, arrival: under)
            }
        }
    }

    /// A scanned or pasted code, where `HappyScan` sends it, an invite
    /// over this list.
    func opened(_ text: String, start: PairingStart) async {
        await HappyScan.open(text, intent: .addAccount, context: context, on: self, start: start, invite: { [weak self] in self?.openInvite($0) })
    }

    /// The invite over the list, signed in as the list is, so it offers
    /// Join: a step of its own, outside the flow, over the screen the
    /// scanner was opened from. A scan that comes back once the list is
    /// no longer in front (the flow went on, or away) opens nothing.
    func openInvite(_ link: CloudInviteLink) {
        guard CloudScreens.isCurrent(self), navigationController?.topViewController === self else { return }
        warn(nil)
        CloudScreens.pendingJoin = nil
        navigationController?.pushViewController(CloudInviteViewController(context: context, link: link), animated: true)
    }

    /// The servers, or the spinner while they load. They start under the
    /// title and scroll with it while Scan QR code stays put (`pinsActions`).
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
/// line whose room is always kept. Create, once the name is free, tells
/// the connect flow the name (`CloudFlowDriver`), and that is all the
/// screen does about it: the flow makes the server with the person as its
/// owner, puts Connecting over Your servers, signs in (Create your profile
/// first) and opens the server, whose onboarding walks the creator
/// through, ending in the Chief of Staff (`OnboardingFlow.created`). The
/// picture waits on the phone until that profile is saved
/// (`OnboardingFlow.serverPictures`).
///
/// While the flow makes it the button spins and the field is off
/// (`show(busy:)`); Back still leaves. A name the API wouldn't take, or
/// didn't answer for, comes back to the form, which says so (`say`). A
/// server made whose sign-in fails says so on Connecting, with Try Again
/// and Back to servers: never Create again, which would make it twice.
/// One made on the waitlist after all is on its reservation, joined.
final class CloudCreateViewController: CloudStageViewController, UITextFieldDelegate {
    override var onboardingStep: AnalyticsEvent.OnboardingStep? { .createServer }
    let picture = CloudPictureSlot(seed: UUID().uuidString, round: false, add: Strings.CloudConnect.setServerPicture,
                                   change: Strings.CloudConnect.changeServerPicture, id: "cloud-create")
    let field = CloudField(prefix: "@", placeholder: Strings.CloudConnect.namePlaceholder)
    let status = CloudStageViewController.bodyLabel("")
    private var checking: Task<Void, Never>?
    /// The name check's stand-in (a preview's, a test's); the account's otherwise.
    var availability: ((String) async throws -> CloudAccount.Availability)?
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
        drawBusy()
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

    /// The form as the flow has it: whether the account has a server
    /// yet, and whether the name is on its way.
    func show(first: Bool, busy: Bool) {
        bodyLabel.string = first ? Strings.CloudConnect.createFirstMessage : Strings.CloudConnect.createMessage
        guard busy != self.busy else { return }
        self.busy = busy
        if isViewLoaded { drawBusy() }
    }

    private func drawBusy() {
        primary.isLoading = busy
        field.text.isEnabled = !busy
        picture.isEnabled = !busy
    }

    /// The name wasn't taken on: another account's, the API's own
    /// refusal, or no answer (`why`, in its words).
    func say(_ problem: CloudFlowProblem, why: (any Error)?) {
        let text: String = switch (problem, why) {
        case (_, let why?): CloudScreens.problem(why)
        case (.taken, nil): Strings.CloudConnect.unavailable(.taken, name: name) ?? Strings.HappyCloud.unreachable
        case (_, nil): Strings.HappyCloud.unreachable
        }
        say(text, problem: true)
    }

    @objc func edited() {
        checking?.cancel()
        primary.isEnabled = false
        say("")
        let name = name
        guard !name.isEmpty else { return }
        let valid = HappyCloud.isValidName(name)
        if valid { say(Strings.CloudConnect.checking) }
        checking = Task { [weak self, availability, account = CloudScreens.account] in
            try? await Task.sleep(for: CloudScreens.nameCheckDelay)
            guard !Task.isCancelled else { return }
            guard valid else {
                self?.say(Strings.CloudConnect.invalidName, problem: true)
                return
            }
            let answer: Result<CloudAccount.Availability, any Error>
            do {
                if let availability { answer = .success(try await availability(name)) }
                else if let account { answer = .success(try await account.availability(name)) }
                // Nobody to ask: nothing said, never "checking" with nothing asked.
                else {
                    self?.say("")
                    return
                }
            } catch { answer = .failure(error) }
            guard !Task.isCancelled, let self, self.name == name else { return }
            switch answer {
            case .success(.available):
                say(Strings.CloudConnect.available(name))
                primary.isEnabled = true
            case .success(let answer): say(Strings.CloudConnect.unavailable(answer, name: name) ?? "", problem: true)
            // The session ended: the flow's sign-in, which says so.
            case .failure(CloudAccountError.signInRequired):
                say("")
                driver?.sessionEnded(under: account)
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
        guard HappyCloud.isValidName(name) else { return say(Strings.CloudConnect.invalidName, problem: true) }
        warn(nil)
        driver?.send(.submitted(name))
    }
}

/// Connecting to a server: the robot, "Connecting to @name", a spinner;
/// where it failed, why, with Try Again and, over Your servers, Back to
/// servers.
///
/// In the connect flow (`CloudFlowDriver`) it only draws what the flow
/// says (`show`): the server is asked, signed in to and opened by the
/// flow, and Try Again and Back to servers are told to it.
///
/// An invite's server, which is outside the flow, connects here itself
/// (`init(context:account:server:)`): a token for it from the accounts
/// API, no browser, then its home (`CloudScreens.join`).
final class CloudConnectingViewController: CloudStageViewController {
    /// The account an invite's server is joined as; nil in the flow.
    private let account: CloudAccount?
    let server: CloudServer
    private let startsAtOnce: Bool
    private let spinner = UIActivityIndicatorView(style: .large)
    /// How an invite's server is signed in to: the cloud's own; a test's stand-in.
    var makeFlow: (String) throws -> ServerSignInFlow = CloudScreens.inviteFlow
    private var started = false
    private var problem: String?
    /// Back to servers is offered with a failure: there is a list under it.
    private var offersBack = false

    /// The flow's: drawn by it, and nothing more.
    init(context: AppContext, server: CloudServer) {
        account = nil
        self.server = server
        startsAtOnce = false
        super.init(context: context, scene: .robot, title: Strings.HappyCloud.connecting(HappyCloud.handle(server.name)), body: Strings.HappyCloud.connectingBody,
                   primary: Strings.HappyCloud.tryAgain, secondary: Strings.CloudConnect.backToServers)
    }

    /// An invite's: it joins `server` as `account` itself.
    init(context: AppContext, account: CloudAccount, server: CloudServer, startsAtOnce: Bool = true) {
        self.account = account
        self.server = server
        self.startsAtOnce = startsAtOnce
        super.init(context: context, scene: .robot, title: Strings.HappyCloud.connecting(HappyCloud.handle(server.name)), body: Strings.HappyCloud.connectingBody,
                   primary: Strings.HappyCloud.tryAgain, secondary: Strings.CloudConnect.backToServers)
    }

    /// The invite's server joined, or let in off its waitlist: Connecting
    /// in the step's place, over the servers' list where there is one, so
    /// Back never returns to a step that is done. With no list under it,
    /// its Back signs the account out.
    static func replace(_ step: UIViewController, context: AppContext, account: CloudAccount, server: CloudServer) {
        let connecting = CloudConnectingViewController(context: context, account: account, server: server)
        let list = step.navigationController?.viewControllers.last { $0 is CloudServersViewController }
        connecting.signsOutOnBack = list == nil
        CloudScreens.replace(from: step, with: connecting, keeping: list)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "cloud-connecting"
        primary.accessibilityIdentifier = "cloud-connect-again"
        primary.onTap = { [weak self] in self?.again() }
        secondary?.accessibilityIdentifier = "cloud-connect-back"
        secondary?.onTap = { [weak self] in self?.backToServers() }
        spinner.color = StartViewController.Colors.text
        content.addSubview(spinner)
        draw()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard account != nil, startsAtOnce, !started else { return }
        started = true
        Task { await connect() }
    }

    override func contentHeight(width: CGFloat) -> CGFloat { 44 }
    override func layoutContent() {
        spinner.setLayoutFrame(CloudColumnLayout.stack([.init(size: CGSize(width: 44, height: content.bounds.height), centred: true)], width: content.bounds.width).frames[0])
    }

    /// Connecting (`problem` nil), or why it failed, with Try Again and,
    /// where there is a list to go back to, Back to servers.
    func show(problem: String?, offersBack: Bool) {
        self.problem = problem
        self.offersBack = offersBack
        if isViewLoaded { draw() }
        warn(problem)
    }

    private func draw() {
        bodyLabel.alpha = problem == nil ? 1 : 0
        if problem == nil { spinner.startAnimating() } else { spinner.stopAnimating() }
        primary.isHidden = problem == nil
        secondary?.isHidden = problem == nil || !offersBack
        relayout()
    }

    private func again() {
        guard account != nil else {
            driver?.send(.retry)
            return
        }
        Task { await connect() }
    }

    private func backToServers() {
        guard account != nil else {
            driver?.send(.back)
            return
        }
        guard let navigation = navigationController,
              let list = navigation.viewControllers.last(where: { $0 is CloudServersViewController }) else { return }
        navigation.popToViewController(list, animated: true)
    }

    /// An invite's server: its token for this account, then the server
    /// kept and opened as the member it names (`CloudScreens.join`). Try
    /// Again does this again and nothing before it: an invite taken on
    /// the way here is not taken twice. Once the person has left this
    /// step (the flow closed, another link in its place) what comes back
    /// shows nothing and ends nothing.
    private func connect() async {
        guard let first = account else { return }
        // Back to the list where there is one; without, Back signs out.
        show(problem: nil, offersBack: !signsOutOnBack)
        // Refused because the same account signed in again meanwhile:
        // asked again under the new session.
        var account = CloudScreens.session(for: first)
        do {
            let (id, added): (String, Bool)
            while true {
                do {
                    (id, added) = try await CloudScreens.join(server, account: account, context: context, on: self, makeFlow: makeFlow)
                    break
                } catch CloudAccountError.signInRequired where CloudScreens.session(for: account) !== account {
                    account = CloudScreens.session(for: account)
                }
            }
            if added { Analytics.shared.cloudServerJoined(connection: id, invite: true) }
        } catch CloudAccountError.signInRequired {
            CloudScreens.signedOut(context: context, from: self, under: account)
        } catch let unavailable as CloudScreens.Unavailable {
            guard CloudScreens.isCurrent(self) else { return }
            CloudServerAccessViewController.replace(self, context: context, account: account, unavailable: unavailable)
        } catch {
            show(problem: CloudScreens.problem(error), offersBack: !signsOutOnBack)
        }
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
    /// (Your servers, onboarding's AI rows); `opening`: that action
    /// running, the chevron kept and a spinner in its place only once it
    /// has run `spinnerDelay`, so a quick open shows nothing.
    enum State { case join, joining, joined, opens, opening }

    static let spinnerDelay: Duration = .milliseconds(350)

    private let glass = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterial))
    let picture = UIImageView()
    // Grown no further than the pill beside them, so a row keeps room for its words.
    let title = StyledLabel(style: TextStyle(.semiBold, size: 17, lineHeight: 22, maxScale: CloudStageLayout.Metrics.pillTextMaxScale), color: Palette.startText, lines: 1)
    let subtitle = StyledLabel(style: TextStyle(.regular, size: 15, lineHeight: 20, maxScale: CloudStageLayout.Metrics.pillTextMaxScale), color: Palette.startTextSecondary, lines: 1)
    let join: RoundButton
    private let joined = UIButton(type: .system)
    let chevron = UIImageView(image: UIImage(systemName: "chevron.forward", withConfiguration: UIImage.SymbolConfiguration(pointSize: 14, weight: .semibold)))
    let spinner = UIActivityIndicatorView(style: .medium)
    /// `opening`'s wait before the spinner shows.
    private var spinning: Task<Void, Never>?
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
    /// Off: dimmed, and a tap does nothing.
    var isEnabled = true {
        didSet {
            guard isEnabled != oldValue else { return }
            alpha = isEnabled ? 1 : 0.5
            accessibilityTraits = isEnabled ? .button : [.button, .notEnabled]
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
        spinner.color = UIColor(Palette.startTextSecondary)
        spinner.hidesWhenStopped = true
        for view in [glass, picture, title, subtitle, join, joined, chevron, spinner] as [UIView] { addSubview(view) }
        apply()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    @objc func tapped() {
        guard isEnabled else { return }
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

    private func apply() {
        join.isHidden = state != .join && state != .joining
        join.isLoading = state == .joining
        if let joinLabel { join.accessibilityLabel = joinLabel }
        joined.isHidden = state != .joined
        if state != .opening {
            spinning?.cancel()
            spinning = nil
            spinner.stopAnimating()
        } else if spinning == nil, !spinner.isAnimating {
            spinning = Task { [weak self] in
                try? await Task.sleep(for: Self.spinnerDelay)
                guard let self, !Task.isCancelled else { return }
                spinning = nil
                spinner.startAnimating()
                chevron.isHidden = true
            }
        }
        chevron.isHidden = !(state == .opens || state == .opening && !spinner.isAnimating)
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        // Compact, the pill as wide as its words.
        let natural = ceil(join.label.sizeThatFits(CGSize(width: CGFloat.greatestFiniteMagnitude, height: 40)).width) + 2 * RoundButtonMetrics.of(.small).paddingHorizontal
        let buttonSize = switch state {
        case .joined: joined.sizeThatFits(CGSize(width: CGFloat.greatestFiniteMagnitude, height: 32))
        case .opens, .opening: CGSize(width: 16, height: 32)
        case .join, .joining: join.layout(width: compactButton ? natural : 0).size
        }
        let button = CGSize(width: buttonSize.width, height: max(32, buttonSize.height))
        let minButton = compactButton || state == .opens || state == .opening ? 0 : CloudServerRowLayout.Metrics.buttonWidth
        let lines = (title: title.lineHeight, subtitle: subtitle.lineHeight)
        var layout = CloudServerRowLayout(width: bounds.width, button: button, minButton: minButton, subtitleLines: subtitleLines,
                                          titleHeight: lines.title, subtitleHeight: lines.subtitle, picture: pictureSide)
        // No subtitle: the name alone, centred. A shorter subtitle than its room: the name and it stay together, centred.
        if subtitle.string.isEmpty {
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
        // Centred where the chevron was, a little wider than its room.
        spinner.setLayoutFrame(layout.button.insetBy(dx: -2, dy: 0))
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
/// `expired`, `test`, `servers` (two of the preview's own), `serversMany`
/// (five, two of them joined: taller than a phone's room), `connecting`
/// (Connecting over the list, never answered), `connectingLive` (the
/// same, asking through `http`: a server that never answers shows the
/// timeout), `empty` (none: Create your server takes the list's place),
/// `live` (the account's, under the token),
/// `create`, `email` and `code` (email's two steps,
/// the address in `name`), and `invite` (the invite link in `name`, signed
/// out; `inviteSignedIn` under the token). `http` is where the welcome's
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
        driver.offScreen()
        driver.signInHTTP = http
        driver.loads = nil
        driver.creates = nil
        driver.asks = nil
        driver.availability = nil
        driver.connected = nil
        driver.runner.limits = CloudFlowLimits()
        CloudScreens.account = screen == "expired" || screen == "invite" ? nil : account
        let welcome = CloudWelcomeViewController(context: context, expired: screen == "expired")
        welcome.http = http
        let navigation = UINavigationController(rootViewController: welcome)
        let server = CloudServer(id: "preview", name: name ?? "acme", url: "", role: .owner, displayName: "Acme")
        let list = [server, CloudServer(id: "preview-2", name: "globex-labs", url: "", role: .member, displayName: "Globex Labs")]
        let me = CloudMe(id: "preview", name: "Alex Rivera", email: "alex@example.com")
        typealias Model = CloudFlowDriver.Model
        /// The list the flow reads: `servers`, and whether a server made now starts on the waitlist.
        func lists(_ servers: [CloudServer], waitlist: Bool = false) {
            driver.loads = { CloudFlowAnswer(.home(Model.Home(waitlist: waitlist, servers: servers.map { CloudFlowServer($0) }, account: me))) }
        }
        /// The flow's first screen, over `under`.
        func begin(over under: UIViewController? = nil) {
            navigation.setViewControllers([under ?? welcome, driver.begin()], animated: false)
        }
        /// `tap`, once the flow is on `ready`'s screen.
        func once(_ ready: @escaping (Model.Screen) -> Bool, _ tap: @escaping @MainActor () -> Void) {
            Task { @MainActor in
                var waited = 0
                while !ready(driver.screen), waited < 100 {
                    try? await Task.sleep(for: .milliseconds(20))
                    waited += 1
                }
                tap()
            }
        }
        func listed(_ screen: Model.Screen) -> Bool {
            if case .list = screen { true } else { false }
        }
        switch screen {
        case "test": navigation.pushViewController(CloudTestSignInViewController(context: context), animated: false)
        case "servers":
            lists(list)
            begin()
        case "serversMany":
            lists(["core", "test", "hello", "hello2", "globex-labs"].map { CloudServer(id: "preview-\($0)", name: $0, url: "", role: .member) })
            begin()
            (navigation.topViewController as? CloudServersViewController)?.inApp = ["preview-core", "preview-test"]
        case "empty":
            lists([])
            begin()
        case "live": begin()
        case "create":
            lists(list)
            begin()
            once(listed) { driver.send(.createTapped) }
            if let name {
                DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
                    guard let create = navigation.topViewController as? CloudCreateViewController else { return }
                    create.field.text.text = name
                    create.edited()
                }
            }
        case "connecting", "connectingLive":
            // Live: it asks at once, through `http` (a server that never answers shows the timeout).
            lists(list)
            if screen == "connecting" {
                driver.runner.limits.ask = nil
                driver.asks = { _ in
                    try? await Task.sleep(for: .seconds(3600))
                    return CloudFlowAnswer(.failed)
                }
            }
            begin()
            once(listed) { driver.send(.serverTapped(CloudFlowServer(server))) }
        case "profile", "profileFilled", "profilePhoto":
            let profile = CloudProfileViewController(context: context, handle: server.title, prefill: screen == "profile" ? nil : name ?? "Alex Rivera", seed: server.name) { _, _ in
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
        // The first screen, on each side of its toggle; Connect's, with Close;
        // and what each side's Start opens.
        case "start", "startComputer", "connect":
            let start = StartViewController(context: context, way: screen == "startComputer" ? .computer : .cloud)
            if screen == "connect" { start.onClose = {} }
            navigation.setViewControllers([start], animated: false)
        case "startWelcome":
            navigation.setViewControllers([StartViewController(context: context), welcome], animated: false)
        // An account with no server: the waitlist, to reserve a handle.
        // Typed: a handle typed and free; Keyboard: the same, being typed;
        // Reserve: typed, then Reserve tapped with the keyboard up;
        // Joined: reserved, on the waitlist (its row tapped on Your
        // servers); JoinedConnected: the same on a phone with a
        // connection already, so nothing to set up. The API is stood in for.
        case "waitlist", "waitlistTyped", "waitlistKeyboard", "waitlistReserve", "waitlistJoined", "waitlistJoinedConnected":
            let joined = screen.hasPrefix("waitlistJoined")
            lists(joined ? [server] : [], waitlist: true)
            driver.connected = { screen == "waitlistJoinedConnected" }
            driver.availability = { _ in .available }
            driver.creates = { name in
                try? await Task.sleep(for: .milliseconds(600))
                return CloudFlowAnswer(.created(CloudFlowServer(CloudServer(id: "preview", name: name, url: "", role: .owner))))
            }
            // Kept nowhere: the preview's server isn't one.
            driver.asks = { _ in CloudFlowAnswer(.admitted(.waitlisted, .kept("preview"))) }
            // Over the first screen, as signing in leaves it.
            begin(over: StartViewController(context: context))
            if joined { once(listed) { driver.send(.serverTapped(CloudFlowServer(server))) } }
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
        case "startInstall":
            navigation.setViewControllers([StartViewController(context: context, way: .computer), InstallDesktopViewController(context: context)], animated: false)
        default: break
        }
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        return navigation
    }
}
#endif
#endif
