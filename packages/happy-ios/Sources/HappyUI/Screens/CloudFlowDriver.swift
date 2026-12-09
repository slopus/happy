#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import OSLog
import UIKit

/// A server in Happy Cloud's connect flow: one of the account's
/// (`GET /v1/servers`), or, with `kept`, a waitlisted server kept on this
/// phone and opened on its own (the switcher's Waitlist row), asked
/// through its own connection with no account behind it.
struct CloudFlowServer: Equatable, Sendable {
    var server: CloudServer
    /// The kept connection's ID.
    var kept: String?

    init(_ server: CloudServer, kept: String? = nil) {
        self.server = server
        self.kept = kept
    }
}

/// What an admission hands back: the token the server answered to, which
/// keeps it waitlisted or signs the phone in (no other is asked for); for
/// a kept server, its connection.
enum CloudFlowPass: Equatable, Sendable {
    case token(OAuthAccess, OAuthGrant)
    case kept(String)
}

/// An answer that didn't come within its time limit.
struct CloudFlowTimedOut: Error {}

/// Happy Cloud's connect flow on this phone: the one owner of the `Flow`
/// (`CloudFlow`, the model every client runs: `packages/happy-cloud-flow`).
/// Every tap and every answer goes to `step` on the main actor (`send`),
/// its effects are run here, each answer under its ticket within a time
/// limit, and the navigation stack is arranged to match `flow.screen`.
/// The screens draw what they are told and send taps. An answer for a
/// screen the person left carries a ticket nobody waits for, and changes
/// nothing; so does the second of an answer and its time limit.
///
/// Back is the navigation's own: once a flow screen has been popped (an
/// edge swipe let go of halfway pops nothing) the model is told, and its
/// answer is where the pop went. Where Back signs out (Your servers, a
/// first name form) the flow is off screen with it.
///
/// Around the model, not in it: the sign-in itself (`signedIn`), invites
/// and the scanner (pushed over Your servers and left alone there), the
/// name check while typing, and Create your profile, inside `enter`.
@MainActor
final class CloudFlowDriver {
    typealias Model = CloudFlow<CloudFlowServer, String, CloudFlowPass, CloudMe>
    /// What an effect's work answered, and why it didn't go through (the screen's words).
    typealias Answer = (result: Model.Result, why: (any Error)?)

    let context: AppContext
    private(set) var flow = Model.Flow.start
    var screen: Model.Screen { flow.screen }
    /// Each answer's time limit; `enter` has none, as it may wait on the
    /// person (Create your profile) and limits each of its requests.
    var limit: Duration? = .seconds(30)
    /// How a server is signed in to: the cloud's own; a test's stand-in.
    var makeFlow: (String) throws -> ServerSignInFlow = { try ServerSignInFlow.cloud($0) }
    /// Where the welcome's own sign-ins go; a test's fake accounts.
    var signInHTTP: (any HTTPTransport)?
    /// The harness's stand-ins: the list, the create, the server's answer,
    /// the name check, and whether the phone has a usable connection.
    var loads: (() async -> Answer)?
    var creates: ((String) async -> Answer)?
    var asks: ((CloudFlowServer) async -> Answer)?
    var availability: ((String) async throws -> CloudAccount.Availability)?
    var connected: (() -> Bool)?

    private static let log = Logger(subsystem: "engineering.happy", category: "cloud-flow")
    private var events: [(Model.Event, (any Error)?)] = []
    private var stepping = false
    private var loaded: [CheckedContinuation<Void, Never>] = []
    /// The connection each server was signed in, or kept, as.
    private var entered: [String: String] = [:]
    private var keptAs: [String: String] = [:]

    init(context: AppContext) {
        self.context = context
    }

    /// A tap, or an answer. One sent while another is taken (from an
    /// effect) is taken right after it.
    func send(_ event: Model.Event, why: (any Error)? = nil) {
        events.append((event, why))
        guard !stepping else { return }
        stepping = true
        defer { stepping = false }
        while !events.isEmpty {
            let (event, why) = events.removeFirst()
            let before = flow
            let effects: [Model.Effect]
            (flow, effects) = Model.step(before, event)
            for effect in effects { run(effect, from: before.screen) }
            if flow != before { stepped(event, why: why) }
        }
    }

    private func run(_ effect: Model.Effect, from before: Model.Screen) {
        switch effect {
        case .load(let ticket): answer(ticket, limit) { await self.load() }
        case .create(let name, let ticket): answer(ticket, limit) { await self.create(name) }
        case .ask(let server, let ticket): answer(ticket, limit) { await self.ask(server) }
        case .enter(let server, let pass, let ticket): answer(ticket, nil) { await self.enter(server, with: pass) }
        case .keep(let server, let pass, let ticket):
            var home: Model.Home?
            if case .connecting(let under, _, _) = before { home = under }
            answer(ticket, limit) { await self.keep(server, with: pass, under: home) }
        case .open(let server): open(server)
        case .signOut: CloudScreens.account = nil
        case .close: close()
        }
    }

    private func answer(_ ticket: Model.Ticket, _ limit: Duration?, _ work: @escaping @MainActor () async -> Answer) {
        if let limit {
            Task {
                try? await Task.sleep(for: limit)
                send(.answer(ticket, .failed), why: CloudFlowTimedOut())
            }
        }
        Task {
            let (result, why) = await work()
            send(.answer(ticket, result), why: why)
        }
    }

    // MARK: Coming on screen, and going

    /// The flow's first screen, for whoever opened it to push or present.
    func begin() -> UIViewController {
        offScreen()
        send(.opened(account: CloudScreens.account != nil))
        placed = shown
        return shown.last ?? welcomeScreen()
    }

    /// The flow's first screen in the place of every Happy Cloud step in
    /// `controller`'s navigation (an invite's sign-in, an invite refused).
    func begin(inPlaceOf controller: UIViewController) {
        guard let navigation = controller.navigationController else { return }
        offScreen()
        attached = navigation
        send(.opened(account: CloudScreens.account != nil))
    }

    /// A kept waitlisted server's own screen (the switcher's row), for
    /// whoever opened it to present; nil when `id` isn't one.
    func beginKept(_ id: String) -> UIViewController? {
        let connections = context.account.agentConnections
        guard connections.isWaitlisted(id), let name = HappyCloud.serverName(connections.server(for: id)) else { return nil }
        offScreen()
        send(.openedKept(CloudFlowServer(CloudServer(id: id, name: name, url: "", role: .owner), kept: id)))
        placed = shown
        return shown.last
    }

    /// Off screen without a choice made: whatever it waited for is nobody's.
    func offScreen() {
        if screen != .closed { send(.dismissed) }
        shown = []
        placed = []
        attached = nil
    }

    /// `navigation` is going away: the flow with it, when it is the flow's.
    func leaving(_ navigation: UINavigationController) {
        if navigation === self.navigation { offScreen() }
    }

    // MARK: The sign-in, which is not the model's

    /// A sign-in finished on `controller`: the list is read while the
    /// sign-in still spins there, and this returns once it has been. On a
    /// welcome that isn't the flow's (an invite's), the flow starts in its place.
    func signedIn(method: CloudLastSignIn.Method?, on controller: UIViewController) async {
        if case .signedOut = screen, controller.navigationController != nil, controller.navigationController === shown.last?.navigationController {
            send(.signedIn)
        } else {
            begin(inPlaceOf: controller)
        }
        while case .loading = screen { await withCheckedContinuation { loaded.append($0) } }
        // Who signed in: the email the list names, and the way; never the session.
        var home: Model.Home?
        switch screen {
        case .signedOut: return
        case .list(let listed, _), .naming(let listed, _): home = listed
        default: break
        }
        CloudLastSignIn.remember(email: home?.account?.email, method: method)
        Analytics.shared.cloudSignedIn(listed: home?.servers.count, provider: method)
    }

    /// An invite's own sign-in finished over the flow's welcome: the flow
    /// is signed in too, and reads its list there.
    func signedInElsewhere() {
        guard case .signedOut = screen, shown.last?.navigationController != nil else { return }
        send(.signedIn)
    }

    /// A step outside the model (an invite's Connecting) found the session
    /// ended: the welcome, saying so.
    func sessionEnded(noticedOn controller: UIViewController) {
        CloudScreens.account = nil
        begin(inPlaceOf: controller)
        (shown.last as? CloudWelcomeViewController)?.sayExpired()
    }

    // MARK: flow.screen → the navigation stack

    /// The model's screens as the flow now has them, bottom to top.
    private(set) var shown: [UIViewController] = []
    /// Those last put on the stack (or handed to whoever opened the flow).
    private var placed: [UIViewController] = []
    private weak var attached: UINavigationController?
    /// The screen the flow's first lies over; nil where it is its navigation's first.
    private weak var floor: UIViewController?
    /// Back is being told to the model: the stack waits until it has answered.
    private var popping = false
    /// The flow's own Back button was tapped: what is arranged next leaves as a pop.
    private var goesBack = false
    private var arranging: Task<Void, Never>?

    var navigation: UINavigationController? {
        placed.lazy.compactMap(\.navigationController).first ?? shown.lazy.compactMap(\.navigationController).first ?? attached
    }

    private func stepped(_ event: Model.Event, why: (any Error)?) {
        if case .signedOut = screen {
            switch event {
            case .answer(_, .expired), .sessionEnded: Analytics.shared.cloudSignInOffered(again: true)
            case .anotherAccount: Analytics.shared.cloudSignInOffered(again: false)
            default: break
            }
        }
        shown = plan()
        var answered = false, expired = event == .sessionEnded
        if case .answer(_, let result) = event { (answered, expired) = (true, result == .expired) }
        for controller in shown { draw(controller, why: why, answered: answered, expired: expired) }
        if case .loading = screen {} else {
            let waiting = loaded
            loaded = []
            for continuation in waiting { continuation.resume() }
        }
        if shown.isEmpty {
            placed = []
            attached = nil
        }
        guard !shown.isEmpty, !popping else { return }
        if case .back = event { goesBack = true }
        arrange()
    }

    /// One of the flow's screens came on screen: its navigation is the flow's.
    func appeared(_ controller: UIViewController) {
        guard shows(controller), let navigation = controller.navigationController else { return }
        attached = navigation
        let stack = navigation.viewControllers
        if let first = stack.firstIndex(where: { shows($0) }) { floor = first > 0 ? stack[first - 1] : nil }
    }

    func shows(_ controller: UIViewController) -> Bool {
        shown.contains { $0 === controller } || placed.contains { $0 === controller }
    }

    /// The screens `flow.screen` is, reusing the ones already there.
    private func plan() -> [UIViewController] {
        let top = shown.last
        // Your servers under a server's screen or the name form, where the account has a server.
        func over(_ home: Model.Home?, _ screen: UIViewController) -> [UIViewController] {
            home?.servers.isEmpty == false ? [listScreen(), screen] : [screen]
        }
        switch screen {
        case .closed, .entered:
            return []
        case .signedOut:
            return [welcomeScreen()]
        case .loading:
            // Signed in on the welcome: it spins there until the list is read.
            let welcome: UIViewController? = top as? CloudWelcomeViewController
            return [welcome ?? listScreen()]
        case .loadFailed, .list:
            return [listScreen()]
        case .naming(let home, _), .creating(let home, _, _):
            if home.waitlist { return over(home, (top as? CloudWaitlistViewController).flatMap { $0.reserved == nil ? $0 : nil } ?? waitlistForm(home)) }
            return over(home, top as? CloudCreateViewController ?? made(CloudCreateViewController(context: context, first: home.servers.isEmpty)))
        case .connecting(let home, let server, _), .keeping(let home, let server, _):
            // A handle just reserved: its form stays, spinning, until the server is kept or not.
            if let form = top as? CloudWaitlistViewController, form.reserved == nil { return over(home, form) }
            return over(home, connectingScreen(server))
        case .entering(nil, _, _) where top is CloudWaitlistViewController:
            // A kept server let in: its own screen stays until it opens.
            return [top].compactMap { $0 }
        case .entering(let home, let server, _), .failed(let home, let server):
            return over(home, connectingScreen(server))
        case .reserved(let home, let server, _):
            return over(home, waitlistScreen(server))
        case .banned(let home, _):
            // Banned never asks again: Back to servers is all it offers.
            return over(home, top as? CloudServerAccessViewController ?? made(CloudServerAccessViewController(
                context: context, access: .banned, check: { .banned }, answered: { _, _ in }, back: { [weak self] _ in self?.send(.back) })))
        }
    }

    private func made<T: CloudFullscreenViewController>(_ controller: T) -> T {
        controller.driver = self
        (controller as? CloudCreateViewController)?.availability = availability
        return controller
    }

    private func welcomeScreen() -> CloudWelcomeViewController {
        if let welcome = shown.lazy.compactMap({ $0 as? CloudWelcomeViewController }).first { return welcome }
        let welcome = made(CloudWelcomeViewController(context: context))
        if let signInHTTP { welcome.http = signInHTTP }
        return welcome
    }

    private func listScreen() -> CloudServersViewController {
        shown.lazy.compactMap { $0 as? CloudServersViewController }.first ?? made(CloudServersViewController(context: context))
    }

    private func waitlistForm(_ home: Model.Home) -> CloudWaitlistViewController {
        let form = made(CloudWaitlistViewController(context: context, email: home.account?.email))
        form.availability = availability
        form.connected = connected
        return form
    }

    private func connectingScreen(_ server: CloudFlowServer) -> CloudConnectingViewController {
        if let connecting = shown.last as? CloudConnectingViewController, connecting.server.id == server.server.id { return connecting }
        return made(CloudConnectingViewController(context: context, server: server.server))
    }

    private func waitlistScreen(_ server: CloudFlowServer) -> CloudWaitlistViewController {
        // The form that reserved it turns into its reservation, in place.
        if let waitlist = shown.last as? CloudWaitlistViewController, waitlist.reserved == nil || waitlist.reserved?.id == server.server.id { return waitlist }
        let email = server.kept.flatMap { context.account.agentConnections.server(for: $0) }.flatMap { CloudScreens.waitlistEmails[$0] }
        let waitlist = made(CloudWaitlistViewController(context: context, email: email, reserved: server.server, connection: server.kept ?? keptAs[server.server.id]))
        waitlist.connected = connected
        if server.kept != nil {
            Analytics.shared.cloudStepsOutsideFlow()
            // Presented on its own, with Close.
            let close = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak self] _ in self?.send(.back) })
            close.accessibilityIdentifier = "cloud-waitlist-close"
            waitlist.close = close
        }
        return waitlist
    }

    /// `controller` told what the flow now says; `why`, what an answer said.
    private func draw(_ controller: UIViewController, why: (any Error)?, answered: Bool, expired: Bool) {
        switch (controller, screen) {
        case (let welcome as CloudWelcomeViewController, .signedOut):
            // Back on the welcome after its own sign-in: that sign-in is over.
            welcome.signInEnded()
            if expired { welcome.sayExpired() }
        case (let list as CloudServersViewController, .loading), (let list as CloudServersViewController, .loadFailed):
            list.show(screen == .loadFailed ? .failed : .loading, account: nil)
            if let why { list.warn(CloudScreens.problem(why)) }
        case (let list as CloudServersViewController, .list(let home, _)):
            list.show(.servers(home.servers), account: home.account)
            // A read that failed leaves it as it was and says why; one that answered ends what the last one said.
            if answered { list.warn(why.map { CloudScreens.problem($0) }) }
        case (let list as CloudServersViewController, _):
            if let home = screen.home { list.show(.servers(home.servers), account: home.account) }
        case (let form as CloudCreateViewController, .naming(let home, let problem)):
            form.show(first: home.servers.isEmpty, busy: false)
            if let problem, answered { form.say(problem, why: why) }
        case (let form as CloudCreateViewController, .creating(let home, _, _)):
            form.show(first: home.servers.isEmpty, busy: true)
        case (let waitlist as CloudWaitlistViewController, .reserved(let home, let server, _)):
            if let email = home?.account?.email { waitlist.show(email: email, busy: false) }
            waitlist.join(server.server, connection: server.kept ?? keptAs[server.server.id])
        case (let waitlist as CloudWaitlistViewController, .naming(let home, let problem)):
            waitlist.show(email: home.account?.email, busy: false)
            if let problem, answered { waitlist.say(problem, why: why) }
        case (let waitlist as CloudWaitlistViewController, _):
            waitlist.show(email: screen.home?.account?.email, busy: true)
        case (let connecting as CloudConnectingViewController, .failed(let home, let server)):
            connecting.show(problem: why.map { CloudScreens.problem($0) } ?? Strings.CloudConnect.timedOut(HappyCloud.handle(server.server.name)), offersBack: home != nil)
        case (let connecting as CloudConnectingViewController, _):
            connecting.show(problem: nil, offersBack: screen.home != nil)
        default: break
        }
    }

    /// Puts `shown` on the stack once nothing else moves there (a
    /// transition, a sign-in's sheet on its way out). What it puts is what
    /// the flow says then.
    private func arrange() {
        guard let navigation else { return }
        attached = navigation
        guard navigation.presentedViewController != nil || navigation.transitionCoordinator != nil else { return arrangeNow() }
        guard arranging == nil else { return }
        arranging = Task { [weak self, weak navigation] in
            for _ in 0..<40 {
                guard let navigation, navigation.presentedViewController != nil || navigation.transitionCoordinator != nil else { break }
                try? await Task.sleep(for: .milliseconds(50))
            }
            self?.arranging = nil
            self?.arrangeNow()
        }
    }

    private func arrangeNow() {
        let back = goesBack
        goesBack = false
        guard let navigation = attached, !shown.isEmpty, !popping else { return }
        let old = navigation.viewControllers
        var base = Array(old.prefix { !CloudScreens.isStep($0) })
        var over: [UIViewController] = []
        if let first = old.firstIndex(where: { placed.contains($0) }), let last = old.lastIndex(where: { placed.contains($0) }) {
            base = Array(old[..<first])
            // Anything over the flow's screens (an invite, Create your profile,
            // Set up Happy) stays; a sign-in's own steps over the welcome go with it.
            over = Array(old[(last + 1)...])
            if old[last] is CloudWelcomeViewController, !(shown.last is CloudWelcomeViewController) { over = Array(over.drop { $0 is CloudSignInStep }) }
        }
        let stack = base + shown + over
        placed = shown
        floor = base.last
        guard stack != old else { return }
        // Where the flow's first screen is its navigation's first, the sheet's Close goes with it.
        if base.isEmpty, let first = stack.first, let was = old.first, first !== was, let close = CloudScreens.close(of: was) {
            if stack.contains(was) { CloudScreens.wear(nil, on: was) }
            CloudScreens.wear(close, on: first)
        }
        let moves = stack.last !== old.last
        let animated = moves && navigation.view.window != nil
        if moves { navigation.view.window?.endEditing(true) }
        if moves, back, let top = old.last, !stack.contains(top) {
            // The flow's own Back button: what was on top leaves as a pop does.
            navigation.setViewControllers(stack + [top], animated: false)
            navigation.popViewController(animated: animated)
        } else {
            navigation.setViewControllers(stack, animated: animated)
        }
    }

    // MARK: Back

    /// `controller` left its navigation's stack. Back (or a finished edge
    /// swipe) on the flow's top screen is told to the model until it shows
    /// another screen: a name on its way is given back first, then the
    /// form is left. A stack swapped whole (a new home, a link) takes the
    /// flow off screen and signs nobody out.
    func left(_ controller: UIViewController) {
        guard shown.last === controller, let navigation = attached, !navigation.viewControllers.contains(controller) else { return }
        let under = placed.firstIndex(of: controller).flatMap { $0 > 0 ? placed[$0 - 1] : floor }
        guard let under, navigation.topViewController === under else { return offScreen() }
        popping = true
        for _ in 0..<3 where shown.last === controller { send(.back) }
        popping = false
        // Gone with that Back (Your servers', a first name form's): signed out, and off screen.
        if case .signedOut = screen { return offScreen() }
        arrange()
    }

    /// Time to ask again, from a screen on top: it appeared, its timer
    /// fired, the app came back.
    func tick(from controller: UIViewController) {
        guard shown.last === controller, controller.navigationController?.topViewController === controller,
              controller.viewIfLoaded?.window != nil else { return }
        send(.tick)
    }

    // MARK: The effects

    func load() async -> Answer {
        if let loads { return await loads() }
        guard let account = CloudScreens.account else { return (.expired, nil) }
        do {
            let home = try await account.home()
            // A server whose name the app can't make an address of isn't one it can open.
            let servers = home.servers.filter { $0.origin != nil }.map { CloudFlowServer($0) }
            return (.home(Model.Home(waitlist: home.serverWaitlist ?? false, servers: servers, account: home.account)), nil)
        } catch CloudAccountError.signInRequired {
            return (.expired, nil)
        } catch {
            return (.failed, error)
        }
    }

    func create(_ name: String) async -> Answer {
        if let creates { return await creates(name) }
        guard let account = CloudScreens.account else { return (.expired, nil) }
        let form = shown.last as? CloudCreateViewController
        let asked = Date()
        do {
            let server = try await account.create(name)
            Analytics.shared.cloudServerCreated(nil, started: asked)
            if let origin = server.origin {
                OnboardingFlow.created.insert(origin)
                // The picture chosen on Create your server waits on the phone until the profile is saved.
                if let form { OnboardingFlow.serverPictures[origin] = await form.picture.jpeg() }
            }
            return (.created(CloudFlowServer(server)), nil)
        } catch {
            Analytics.shared.cloudServerCreated(error, started: asked)
            if case CloudAccountError.signInRequired = error { return (.expired, nil) }
            // Another account's name (409), the API's own refusal, or not answered.
            guard case CloudAccountError.refused(let status, let code, _) = error, (400..<500).contains(status) else { return (.failed, error) }
            return (.rejected(status == 409 || code?.contains("taken") == true ? .taken : .refused), error)
        }
    }

    func ask(_ server: CloudFlowServer) async -> Answer {
        if let asks { return await asks(server) }
        do {
            // A kept server's own sign-in ending is not the account's: `failed`, never `expired`.
            if let kept = server.kept { return (.admitted(try await context.account.agentConnections.access(kept), .kept(kept)), nil) }
            guard let account = CloudScreens.account else { return (.expired, nil) }
            let admission = try await account.admission(to: server.server)
            return (.admitted(admission.access, .token(admission.token.0, admission.token.1)), nil)
        } catch CloudAccountError.signInRequired where server.kept == nil {
            return (.expired, nil)
        } catch {
            return (.failed, error)
        }
    }

    func enter(_ server: CloudFlowServer, with pass: CloudFlowPass) async -> Answer {
        guard case .token(let access, let grant) = pass else {
            // Kept on the phone already, and its own answer let it in.
            entered[server.server.id] = server.kept
            return (.ready, nil)
        }
        do {
            guard let controller = shown.last else { throw CloudScreens.NameNeeded() }
            let saved = try await CloudScreens.enter(server.server, access: access, grant: grant, context: context, on: controller, makeFlow: makeFlow)
            entered[server.server.id] = saved.id
            // A server new here is joined; one made here is created, not joined.
            if saved.added, let origin = server.server.origin, !OnboardingFlow.created.contains(origin) {
                Analytics.shared.cloudServerJoined(connection: saved.id, invite: false)
            }
            return (.ready, nil)
        } catch {
            return (.failed, error)
        }
    }

    func keep(_ server: CloudFlowServer, with pass: CloudFlowPass, under home: Model.Home?) async -> Answer {
        // A kept server is kept already.
        guard case .token(let access, let grant) = pass else { return (.ready, nil) }
        let accounts = context.account
        do {
            guard let origin = server.server.origin else { throw ServerSignInError.invalidURL }
            let signedIn = try makeFlow(origin).keptWaitlisted(access: access, grant: grant)
            keptAs[server.server.id] = try await Self.unhurried { try await accounts.addServer(signedIn, open: false, waitlisted: true).id }
            // What a restart shows of it: its name, and the address its waitlist names.
            OnboardingCache.keepTitle(server.server.title, for: signedIn.origin.value)
            CloudScreens.waitlistEmails[signedIn.origin.value] = home?.account?.email
            return (.ready, nil)
        } catch {
            Self.log.error("keeping waitlisted \(server.server.name, privacy: .public) failed: \(String(describing: error), privacy: .public)")
            return (.failed, error)
        }
    }

    private func open(_ server: CloudFlowServer) {
        let context = context
        guard let top = navigation?.topViewController ?? shown.last else { return }
        guard let id = entered[server.server.id] else { return CloudScreens.finish(from: top, opened: false) }
        if server.kept != nil {
            // Its own screen goes, and the server opens as any connection, on its onboarding's next step.
            let own = top.navigationController ?? top
            guard own.presentingViewController != nil else { return HomeAnnouncements.open(id, context: context) }
            return own.dismiss(animated: true) { HomeAnnouncements.open(id, context: context) }
        }
        Task {
            do {
                try await Self.unhurried { try await CloudScreens.open(id, context: context, from: top) }
            } catch {
                // Saved, and in the switcher; the flow is over either way.
                Self.log.error("opening \(server.server.name, privacy: .public) failed: \(String(describing: error), privacy: .public)")
                CloudScreens.finish(from: top, opened: false)
            }
        }
    }

    private func close() {
        guard let navigation, let first = navigation.viewControllers.firstIndex(where: { placed.contains($0) }) else { return }
        if first > 0 {
            navigation.popToViewController(navigation.viewControllers[first - 1], animated: true)
        } else if navigation.presentingViewController != nil, !navigation.isBeingDismissed {
            if navigation is CloudNavigationController { context.account.cancelAddingAccount() }
            navigation.dismiss(animated: true)
        }
    }

    /// The account controller may be busy for a moment (another switch):
    /// what is saved waits its turn rather than being dropped.
    private static func unhurried<T>(_ operation: @MainActor () async throws -> T) async throws -> T {
        for _ in 0..<19 {
            do { return try await operation() } catch AccountSwitchError.operationInProgress { try await Task.sleep(for: .milliseconds(250)) }
        }
        return try await operation()
    }
}

private extension CloudFlow.Screen {
    /// The account's list a server's screen or the name form lies over.
    var home: Home? {
        switch self {
        case .list(let home, _), .naming(let home, _), .creating(let home, _, _): home
        case .connecting(let home, _, _), .entering(let home, _, _), .keeping(let home, _, _), .failed(let home, _), .reserved(let home, _, _), .banned(let home, _): home
        default: nil
        }
    }
}
#endif
