#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import OSLog
import UIKit

/// A server in Happy Cloud's connect flow: one of the account's
/// (`GET /v1/servers`), or, with `kept`, a waitlisted server kept on this
/// phone and opened on its own (the switcher's Waitlist row), which is
/// asked through its own connection and has no account behind it.
struct CloudFlowServer: Equatable, Sendable {
    var server: CloudServer
    /// The kept connection's ID.
    var kept: String?

    init(_ server: CloudServer, kept: String? = nil) {
        self.server = server
        self.kept = kept
    }
}

/// What an admission hands back for the server: the token the server
/// answered to, which keeps it waitlisted or signs the phone in to it (no
/// other is asked for); for a kept server, its connection.
enum CloudFlowPass: Equatable, Sendable {
    case token(OAuthAccess, OAuthGrant)
    case kept(String)
}

/// Happy Cloud's connect flow on this phone: the one owner of the `Flow`
/// (`CloudFlow`, the model every client runs:
/// `packages/happy-cloud-flow`). From the sign-in finishing to a server
/// opened, or held on the waitlist, every screen is drawn from
/// `flow.screen` and nothing else:
///
/// - every tap and every network answer is an event (`send`); the screens
///   render what they are told and send events, and never navigate each
///   other or decide where to go from a callback;
/// - the effects `step` returns are run here (`CloudFlowWork`): the list
///   read, the server made, asked and signed in to, kept, opened; each
///   answer comes back as an event under its ticket, so one that arrives
///   for a screen the person left, or an account they signed out of,
///   changes nothing;
/// - `flow.screen` is mapped to the navigation stack (`plan`, `arrange`).
///
/// Which screen is which:
///
/// | `flow.screen` | on the stack |
/// | --- | --- |
/// | `signedOut` | the welcome |
/// | `loading` | the sign-in still spinning where it was made, else Your servers, loading |
/// | `loadFailed`, `list` | Your servers |
/// | `naming`, `creating` | the name form, over Your servers when the account has one: Reserve server handle (`CloudWaitlistViewController`) or Create your server (`CloudCreateViewController`), as the list's `waitlist` says |
/// | `connecting`, `entering`, `failed` | Connecting (`CloudConnectingViewController`), over the list; a handle just reserved keeps its form, spinning, while the server is first asked |
/// | `reserved` | You're on the waitlist (`CloudWaitlistViewController`, joined) |
/// | `banned` | This server is unavailable |
/// | `closed`, `entered` | nothing: off screen, or the server open |
///
/// Back is the navigation's own: the pop comes first and is then told to
/// the model (`left`), whose answer is where the pop already went (the
/// list under a server's screen, read again). A name on its way is given
/// back first, so one Back leaves the form whether or not it had been
/// sent. Where Back signs out (Your servers, a first name form) the
/// flow's screens are gone with it, and the flow is off screen.
///
/// Out of the model, around it: the sign-in itself (`CloudScreens.signedIn`
/// tells the model when one finishes), invites and the scanner (pushed
/// over Your servers and left alone there), the name check while typing,
/// and Create your profile, inside `enter`.
@MainActor
final class CloudFlowDriver: CloudFlowWork {
    typealias Server = CloudFlowServer
    typealias Name = String
    typealias Pass = CloudFlowPass
    typealias Account = CloudMe
    typealias Step = CloudFlowRunner<CloudFlowDriver>.Step

    let context: AppContext
    private(set) lazy var runner: CloudFlowRunner<CloudFlowDriver> = {
        let runner = CloudFlowRunner(work: self)
        runner.onStep = { [weak self] in self?.stepped($0) }
        return runner
    }()
    var flow: Model.Flow { runner.flow }
    var screen: Model.Screen { runner.screen }

    /// How a server is signed in to: the cloud's own; a test's stand-in.
    var makeFlow: (String) throws -> ServerSignInFlow = { try ServerSignInFlow.cloud($0) }
    /// Where the welcome's own sign-ins go; a test's fake accounts.
    var signInHTTP: (any HTTPTransport)?
    /// Stand-ins for the network, for the harness's screenshots: the list,
    /// the create and the server's answer.
    var loads: (() async -> Answer)?
    var creates: ((String) async -> Answer)?
    var asks: ((CloudFlowServer) async -> Answer)?
    /// Stand-ins the name forms and the waitlist are made with: the name
    /// check while typing, and whether the phone has a connection it can
    /// use (`CloudWaitlistViewController.hasUsableConnection`).
    var availability: ((String) async throws -> CloudAccount.Availability)?
    var connected: (() -> Bool)?

    private static let log = Logger(subsystem: "engineering.happy", category: "cloud-flow")

    init(context: AppContext) {
        self.context = context
    }

    /// A tap from one of the flow's screens.
    func send(_ event: Model.Event) { runner.send(event) }

    // MARK: Coming on screen

    /// The flow comes on screen: its first screen, for whoever opened it
    /// to push or present. A flow still up from before is over.
    func begin() -> UIViewController {
        offScreen()
        runner.send(.opened(account: CloudScreens.account != nil))
        // Handed over: where it is put is where the flow lives (`appeared`).
        placed = shown
        return shown.last ?? welcomeScreen()
    }

    /// The flow comes on screen in the place of every Happy Cloud step in
    /// `controller`'s navigation (an invite's sign-in that wasn't its
    /// consent's, an invite refused): the same first screen, there.
    func begin(inPlaceOf controller: UIViewController) {
        guard let navigation = controller.navigationController else { return }
        offScreen()
        attached = navigation
        runner.send(.opened(account: CloudScreens.account != nil))
    }

    /// A kept waitlisted server's own screen (the switcher's row), for
    /// whoever opened it to present; nil when `id` isn't one.
    func beginKept(_ id: String) -> UIViewController? {
        let connections = context.account.agentConnections
        guard connections.isWaitlisted(id), let name = HappyCloud.serverName(connections.server(for: id)) else { return nil }
        offScreen()
        runner.send(.openedKept(CloudFlowServer(CloudServer(id: id, name: name, url: "", role: .owner), kept: id)))
        placed = shown
        return shown.last
    }

    /// The flow is off screen without a choice made (Close, another flow
    /// in its place): whatever it waited for is nobody's now.
    func offScreen() {
        switch screen {
        case .closed, .entered: break
        default: runner.send(.dismissed)
        }
        shown = []
        placed = []
        attached = nil
    }

    /// `navigation` is going away (its Close, or put away whole over a new
    /// account's home or for a link): the flow with it, when it is the
    /// flow's.
    func leaving(_ navigation: UINavigationController) {
        guard navigation === self.navigation else { return }
        offScreen()
    }

    // MARK: The sign-in, which is not the model's

    /// The account changed (`CloudScreens.account`) and not by the flow:
    /// something outside it let the session go (an invite for another
    /// email) or signed in as someone else, under the flow's screens.
    /// What they showed was the old account's: the flow starts again
    /// where it is, as the model has another flow taking this one's
    /// place. A sign-in on the flow's own welcome is told by `signedIn`.
    func accountChanged() {
        guard !signingOut else { return }
        switch screen {
        case .closed, .entered, .signedOut: return
        // A kept server's screens have no account under them.
        case .connecting(nil, _, _), .entering(nil, _, _), .failed(nil, _), .reserved(nil, _, _), .banned(nil, _): return
        default: break
        }
        // Nowhere on screen any more: nothing to start again.
        guard shown.contains(where: { $0.navigationController != nil }) else { return offScreen() }
        runner.send(.dismissed)
        runner.send(.opened(account: CloudScreens.account != nil))
    }

    /// A sign-in finished on `controller` and the account is held: the
    /// list is read while the sign-in still spins there, and this returns
    /// once it has been (or couldn't be). On a welcome that isn't the
    /// model's (an invite's), the flow starts in its place.
    func signedIn(method: CloudLastSignIn.Method?, on controller: UIViewController) async {
        switch screen {
        // On the flow's welcome, or a step over it.
        case .signedOut where controller.navigationController != nil && controller.navigationController === shown.last?.navigationController:
            runner.send(.signedIn)
        // The account changing began the read already (`accountChanged`).
        case .loading: break
        default: begin(inPlaceOf: controller)
        }
        guard case .loading(let ticket) = screen else { return }
        label = (ticket, method)
        await withCheckedContinuation { loaded.append($0) }
    }

    /// A sign-in finished on a step outside the model, which goes on
    /// itself (an invite's Sign in to join): where the flow's welcome
    /// lies under it, the flow is signed in too, and reads its list
    /// there.
    func signedInElsewhere() {
        guard case .signedOut = screen, shown.last?.navigationController != nil else { return }
        runner.send(.signedIn)
    }

    /// The session was found ended by a step that isn't the model's (an
    /// invite's Connecting, a server's access screen): the welcome, which
    /// says so, in the place of every Happy Cloud step there.
    func sessionEnded(noticedOn controller: UIViewController) {
        saysExpired = true
        defer { saysExpired = false }
        signOut()
        begin(inPlaceOf: controller)
    }

    /// The sign-in whose list is being read: its way, for the label the
    /// next sign-in offers (`CloudLastSignIn`), kept under the load's
    /// ticket so no other answer names it.
    private var label: (ticket: Model.Ticket, method: CloudLastSignIn.Method?)?
    private var loaded: [CheckedContinuation<Void, Never>] = []
    private var signingOut = false
    private var saysExpired = false

    // MARK: Steps

    private func stepped(_ step: Step) {
        if case .answer(let ticket, let result) = step.event, let label, label.ticket == ticket, step.changed {
            self.label = nil
            // Who signed in: the email the list names, and the way; never the session.
            switch result {
            case .home(let home):
                CloudLastSignIn.remember(email: home.account?.email, method: label.method)
                Analytics.shared.cloudSignedIn(listed: home.servers.count, provider: label.method)
            case .expired: break
            default:
                CloudLastSignIn.remember(email: nil, method: label.method)
                Analytics.shared.cloudSignedIn(listed: nil, provider: label.method)
            }
        }
        // An answer nobody waited for, a tap the screen doesn't offer: nothing to draw.
        guard step.changed else { return }
        if case .signedOut = step.after.screen {
            switch step.event {
            case .answer(_, .expired): Analytics.shared.cloudSignInOffered(again: true)
            case .anotherAccount: Analytics.shared.cloudSignInOffered(again: false)
            default: break
            }
        }
        shown = plan(step)
        update(step)
        if case .loading = screen {} else {
            let waiting = loaded
            loaded = []
            for continuation in waiting { continuation.resume() }
        }
        // Off screen, or the server open: none of the stack is the flow's any more.
        if shown.isEmpty {
            placed = []
            attached = nil
        }
        guard !shown.isEmpty, !holds else { return }
        if case .back = step.event { goesBack = true }
        arrange()
    }

    // MARK: flow.screen → the navigation stack

    /// The model's screens as the flow now has them, bottom to top.
    private(set) var shown: [UIViewController] = []
    /// Those last put on the stack (or handed to whoever opened the flow).
    private var placed: [UIViewController] = []
    /// The navigation the flow lives in.
    private weak var attached: UINavigationController?
    /// The screen the flow's first lies over (where Happy Cloud was opened
    /// from); nil where it is its navigation's first.
    private weak var floor: UIViewController?
    /// Back is being told to the model: the stack waits until it has answered.
    private var holds = false
    /// What is arranged next is where a Back button of the flow's own
    /// went (Back to servers): it leaves as a pop.
    private var goesBack = false
    private var arranging: Task<Void, Never>?

    var navigation: UINavigationController? {
        placed.lazy.compactMap(\.navigationController).first ?? shown.lazy.compactMap(\.navigationController).first ?? attached
    }

    /// One of the flow's screens came on screen: its navigation is the
    /// flow's.
    func appeared(_ controller: UIViewController) {
        guard shows(controller), let navigation = controller.navigationController else { return }
        attached = navigation
        let stack = navigation.viewControllers
        if let first = stack.firstIndex(where: { shows($0) }) { floor = first > 0 ? stack[first - 1] : nil }
    }

    /// Whether `controller` is one of the model's screens.
    func shows(_ controller: UIViewController) -> Bool {
        shown.contains { $0 === controller } || placed.contains { $0 === controller }
    }

    /// The screens `flow.screen` is, reusing the ones already there.
    private func plan(_ step: Step? = nil) -> [UIViewController] {
        switch screen {
        case .closed, .entered:
            return []
        case .signedOut:
            return [welcomeScreen()]
        case .loading:
            // Signed in on the welcome (or a step over it): it spins there until the list is read.
            if let welcome = shown.last as? CloudWelcomeViewController { return [welcome] }
            return [listScreen()]
        case .loadFailed, .list:
            return [listScreen()]
        case .naming(let home, _), .creating(let home, _, _):
            return under(home) + [formScreen(home)]
        case .connecting(let home, let server, _):
            // A handle just reserved: its form stays, spinning, until the server says where the account stands.
            if let form = shown.last as? CloudWaitlistViewController, form.reserved == nil { return under(home) + [form] }
            return under(home) + [connectingScreen(server)]
        case .entering(nil, _, _) where shown.last is CloudWaitlistViewController:
            // A kept server let in is in already: its own screen stays until it goes.
            return [shown.last].compactMap { $0 }
        case .entering(let home, let server, _), .failed(let home, let server):
            return under(home) + [connectingScreen(server)]
        case .reserved(let home, let server, _):
            return under(home) + [waitlistScreen(server)]
        case .banned(let home, let server):
            return under(home) + [bannedScreen(server)]
        }
    }

    /// Your servers under a server's screen or the name form, where the
    /// account has a server: what Back comes back to.
    private func under(_ home: Model.Home?) -> [UIViewController] {
        guard let home, !home.servers.isEmpty else { return [] }
        return [listScreen()]
    }

    private func existing<T: UIViewController>(_ type: T.Type) -> T? {
        shown.lazy.compactMap { $0 as? T }.first
    }

    private func welcomeScreen() -> CloudWelcomeViewController {
        if let welcome = existing(CloudWelcomeViewController.self) { return welcome }
        let welcome = CloudWelcomeViewController(context: context, expired: saysExpired)
        if let signInHTTP { welcome.http = signInHTTP }
        welcome.driver = self
        return welcome
    }

    private func listScreen() -> CloudServersViewController {
        if let list = existing(CloudServersViewController.self) { return list }
        let list = CloudServersViewController(context: context)
        list.driver = self
        return list
    }

    private func formScreen(_ home: Model.Home) -> UIViewController {
        if home.waitlist {
            if let form = shown.last as? CloudWaitlistViewController, form.reserved == nil { return form }
            let form = CloudWaitlistViewController(context: context, email: home.account?.email)
            form.driver = self
            form.availability = availability
            form.connected = connected
            return form
        }
        if let form = shown.last as? CloudCreateViewController { return form }
        let form = CloudCreateViewController(context: context, first: home.servers.isEmpty)
        form.driver = self
        form.availability = availability
        return form
    }

    private func connectingScreen(_ server: CloudFlowServer) -> CloudConnectingViewController {
        if let connecting = shown.last as? CloudConnectingViewController, connecting.driver === self, connecting.server.id == server.server.id { return connecting }
        let connecting = CloudConnectingViewController(context: context, server: server.server)
        connecting.driver = self
        return connecting
    }

    private func waitlistScreen(_ server: CloudFlowServer) -> CloudWaitlistViewController {
        // The form that reserved it turns into its reservation, in place.
        if let waitlist = shown.last as? CloudWaitlistViewController, waitlist.reserved == nil || waitlist.reserved?.id == server.server.id { return waitlist }
        let connections = context.account.agentConnections
        let email = server.kept.flatMap { connections.server(for: $0) }.flatMap { CloudScreens.waitlistEmails[$0] }
        let waitlist = CloudWaitlistViewController(context: context, email: email, reserved: server.server, connection: server.kept ?? keptAs[server.server.id])
        waitlist.driver = self
        waitlist.connected = connected
        if server.kept != nil {
            // No sign-in brought it here.
            Analytics.shared.cloudStepsOutsideFlow()
            // Presented on its own, with Close.
            let close = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak self] _ in self?.send(.back) })
            close.accessibilityIdentifier = "cloud-waitlist-close"
            waitlist.close = close
        }
        return waitlist
    }

    private var bannedServer: String?

    private func bannedScreen(_ server: CloudFlowServer) -> CloudServerAccessViewController {
        if let banned = shown.last as? CloudServerAccessViewController, bannedServer == server.server.id { return banned }
        bannedServer = server.server.id
        // Banned never asks again: Back to servers is all it offers.
        let banned = CloudServerAccessViewController(context: context, access: .banned, check: { .banned }, answered: { _, _ in },
                                                     back: { [weak self] _ in self?.send(.back) })
        banned.driver = self
        return banned
    }

    /// Each screen told what the flow now says.
    private func update(_ step: Step) {
        let screen = screen
        let why = step.why
        for controller in shown {
            switch controller {
            case let welcome as CloudWelcomeViewController:
                guard case .signedOut = screen else { continue }
                // Back on the welcome after its own sign-in: that sign-in is over.
                welcome.signInEnded()
                if case .answer(_, .expired) = step.event { welcome.sayExpired() }
            case let list as CloudServersViewController:
                switch screen {
                case .loading: list.show(.loading, account: nil)
                case .loadFailed:
                    list.show(.failed, account: nil)
                    if let why { list.warn(CloudScreens.problem(why)) }
                case .list(let home, _):
                    list.show(.servers(home.servers), account: home.account)
                    // A read that failed leaves it as it was and says why; one that answered ends what the last one said.
                    if case .answer = step.event { list.warn(why.map { CloudScreens.problem($0) }) }
                case .naming(let home, _), .creating(let home, _, _), .connecting(let home?, _, _), .entering(let home?, _, _), .failed(let home?, _),
                     .reserved(let home?, _, _), .banned(let home?, _):
                    list.show(.servers(home.servers), account: home.account)
                default: break
                }
            case let form as CloudCreateViewController:
                switch screen {
                case .naming(let home, let problem):
                    form.show(first: home.servers.isEmpty, busy: false)
                    if let problem, case .answer = step.event { form.say(problem, why: why) }
                case .creating(let home, _, _): form.show(first: home.servers.isEmpty, busy: true)
                default: break
                }
            case let waitlist as CloudWaitlistViewController:
                switch screen {
                case .naming(let home, let problem):
                    waitlist.show(email: home.account?.email, busy: false)
                    if let problem, case .answer = step.event { waitlist.say(problem, why: why) }
                case .creating(let home, _, _), .connecting(let home?, _, _):
                    waitlist.show(email: home.account?.email, busy: true)
                case .reserved(let home, let server, _):
                    if let email = home?.account?.email { waitlist.show(email: email, busy: false) }
                    waitlist.join(server.server, connection: server.kept ?? keptAs[server.server.id])
                default: break
                }
            case let connecting as CloudConnectingViewController:
                switch screen {
                case .connecting(let home, _, _), .entering(let home, _, _):
                    connecting.show(problem: nil, offersBack: home != nil)
                case .failed(let home, let server):
                    let problem = why.map { CloudScreens.problem($0) } ?? Strings.CloudConnect.timedOut(HappyCloud.handle(server.server.name))
                    connecting.show(problem: problem, offersBack: home != nil)
                default: break
                }
            default: break
            }
        }
    }

    /// Puts `shown` on the stack, once nothing else is moving there: a
    /// transition under way, or a sign-in's sheet still on its way out,
    /// is let finish first, so the two never move at once. What it puts
    /// is what the flow says then, not when it was asked.
    private func arrange() {
        guard let navigation else { return }
        attached = navigation
        guard navigation.presentedViewController != nil || navigation.transitionCoordinator != nil else { return arrangeNow() }
        guard arranging == nil else { return }
        arranging = Task { @MainActor [weak self, weak navigation] in
            var waited = 0
            while let navigation, navigation.presentedViewController != nil || navigation.transitionCoordinator != nil, waited < 40 {
                try? await Task.sleep(for: .milliseconds(50))
                waited += 1
            }
            self?.arranging = nil
            self?.arrangeNow()
        }
    }

    private func arrangeNow() {
        let back = goesBack
        goesBack = false
        guard let navigation = attached, !shown.isEmpty, !holds else { return }
        let old = navigation.viewControllers
        let mine: (UIViewController) -> Bool = { controller in self.placed.contains { $0 === controller } }
        var base: [UIViewController]
        var over: [UIViewController] = []
        if let first = old.firstIndex(where: mine), let last = old.lastIndex(where: mine) {
            base = Array(old[..<first])
            over = Array(old[(last + 1)...])
            // Signed in: the sign-in's own steps over the welcome (the
            // address, its code) go with it. Anything else over the
            // flow's screens (an invite, Create your profile, Set up
            // Happy) is not the flow's to move.
            if old[last] is CloudWelcomeViewController, !(shown.last is CloudWelcomeViewController) {
                over = Array(over.drop { $0 is CloudSignInStep })
            }
        } else {
            // Not there yet: in the place of every Happy Cloud step.
            base = Array(old.prefix { !CloudScreens.isStep($0) })
        }
        let stack = base + shown + over
        placed = shown
        floor = base.last
        guard stack.count != old.count || zip(stack, old).contains(where: { $0 !== $1 }) else { return }
        // Where the flow's first screen is its navigation's first, the
        // flow's Close goes with it; a screen that was first and now has
        // one under it is back to its own Back.
        if base.isEmpty, let first = stack.first, let was = old.first, first !== was, let close = CloudScreens.close(of: was) {
            if stack.contains(where: { $0 === was }) { CloudScreens.wear(nil, on: was) }
            CloudScreens.wear(close, on: first)
        }
        let moves = stack.last !== old.last
        let animated = moves && navigation.view.window != nil
        // Built first, so the keyboard and the push start together.
        if moves { stack.last?.loadViewIfNeeded() }
        let window = navigation.view.window
        if moves, back, let top = old.last, !stack.contains(where: { $0 === top }) {
            // Back: what was on top leaves as Back's pop does, over where the flow now is.
            window?.endEditing(true)
            navigation.setViewControllers(stack + [top], animated: false)
            navigation.popViewController(animated: animated)
        } else if moves, animated {
            // The keyboard goes down as the push starts moving, however
            // long the screen coming in takes to draw first.
            navigation.setViewControllers(stack, animated: true)
            guard let coordinator = navigation.transitionCoordinator else { window?.endEditing(true); return }
            coordinator.animate(alongsideTransition: { _ in window?.endEditing(true) })
        } else {
            if moves { window?.endEditing(true) }
            navigation.setViewControllers(stack, animated: animated)
        }
    }

    // MARK: Back, and leaving

    /// `controller` left its navigation's stack. Back (or the edge swipe)
    /// on the model's top screen is told to the model, until it shows
    /// another screen: a name on its way is given back first, then the
    /// form is left. Where that Back signed the account out, the flow's
    /// screens went with it and the flow is off screen; anywhere else the
    /// pop went where the model now is (the list under a server's screen).
    ///
    /// Only Back is Back: it leaves the screen that was under this one on
    /// top. A stack swapped whole for something else (the coordinator's
    /// new home, a link) takes the flow off screen and signs nobody out.
    func left(_ controller: UIViewController) {
        guard let navigation = attached, !navigation.viewControllers.contains(where: { $0 === controller }) else { return }
        var back = false
        if shown.last === controller {
            let under = placed.firstIndex { $0 === controller }.flatMap { $0 > 0 ? placed[$0 - 1] : floor }
            guard let under, navigation.topViewController === under else { return offScreen() }
            holds = true
            var backs = 0
            while shown.last === controller, backs < 3 {
                runner.send(.back)
                backs += 1
            }
            holds = false
            back = true
        } else if case .loading = screen, let welcome = shown.last as? CloudWelcomeViewController, controller is CloudSignInStep,
                  navigation.viewControllers.contains(where: { $0 === welcome }) {
            // Back from the sign-in step that was spinning: that sign-in is called off.
            runner.send(.back)
            back = true
        }
        guard let top = shown.last else {
            placed = []
            return
        }
        if navigation.viewControllers.contains(where: { $0 === top }) {
            placed = shown
            return
        }
        // Being put there by the flow itself (`arrange`).
        guard back else { return }
        // Gone with that Back (Your servers', a first name form's): signed out, and off screen.
        if case .signedOut = screen { return offScreen() }
        // The model's screen isn't where the pop went: it comes in there.
        arrange()
    }

    /// Time to ask again, from a screen that is on top: it appeared, its
    /// timer fired, the app came back.
    func tick(from controller: UIViewController) {
        guard shown.last === controller, controller.navigationController?.topViewController === controller,
              controller.viewIfLoaded?.window != nil else { return }
        runner.send(.tick)
    }

    // MARK: The effects (`CloudFlowWork`)

    func load() async -> Answer {
        if let loads { return await loads() }
        guard let account = CloudScreens.account else { return CloudFlowAnswer(.expired) }
        do {
            let home = try await account.home()
            // A server whose name the app can't make an address of isn't one it can open.
            let servers = home.servers.filter { $0.origin != nil }.map { CloudFlowServer($0) }
            return CloudFlowAnswer(.home(Model.Home(waitlist: home.serverWaitlist, servers: servers, account: home.account)))
        } catch CloudAccountError.signInRequired {
            return CloudFlowAnswer(.expired)
        } catch {
            return CloudFlowAnswer(.failed, why: error)
        }
    }

    func create(_ name: String) async -> Answer {
        if let creates { return await creates(name) }
        guard let account = CloudScreens.account else { return CloudFlowAnswer(.expired) }
        let asked = Date()
        do {
            let server = try await account.create(name)
            Analytics.shared.cloudServerCreated(nil, started: asked)
            if let origin = server.origin {
                OnboardingFlow.created.insert(origin)
                // The picture chosen on Create your server waits on the phone until the profile is saved.
                if let form = shown.last as? CloudCreateViewController { OnboardingFlow.serverPictures[origin] = await form.picture.jpeg() }
            }
            return CloudFlowAnswer(.created(CloudFlowServer(server)))
        } catch CloudAccountError.signInRequired {
            Analytics.shared.cloudServerCreated(CloudAccountError.signInRequired, started: asked)
            return CloudFlowAnswer(.expired)
        } catch {
            Analytics.shared.cloudServerCreated(error, started: asked)
            return CloudFlowAnswer(Self.rejection(error), why: error)
        }
    }

    /// Why a name wasn't taken on: another account's, the API's own
    /// refusal, or not answered.
    static func rejection(_ error: any Error) -> Model.Result {
        guard case CloudAccountError.refused(let status, let code, _) = error, (400..<500).contains(status) else { return .failed }
        return .rejected(status == 409 || code?.contains("taken") == true ? .taken : .refused)
    }

    func ask(_ server: CloudFlowServer) async -> Answer {
        if let asks { return await asks(server) }
        if let kept = server.kept {
            do {
                return CloudFlowAnswer(.admitted(try await context.account.agentConnections.access(kept), .kept(kept)))
            } catch {
                return CloudFlowAnswer(.failed, why: error)
            }
        }
        guard let account = CloudScreens.account else { return CloudFlowAnswer(.expired) }
        do {
            let admission = try await account.admission(to: server.server)
            return CloudFlowAnswer(.admitted(admission.access, .token(admission.token.0, admission.token.1)))
        } catch CloudAccountError.signInRequired {
            return CloudFlowAnswer(.expired)
        } catch {
            return CloudFlowAnswer(.failed, why: error)
        }
    }

    /// The connection each server was saved as, for `open`.
    private var entered: [String: String] = [:]
    /// The connection each waitlisted server was kept as.
    private var keptAs: [String: String] = [:]
    /// What is saved on the phone, one after another in the order the
    /// model said: a keep is done before a later sign-in to the same
    /// server is saved, so a server let in is never left waitlisted.
    private var saving: Task<Void, Never>?

    private func save(_ job: @escaping @MainActor () async -> Void) {
        let before = saving
        saving = Task { @MainActor in
            await before?.value
            await job()
        }
    }

    func enter(_ server: CloudFlowServer, with pass: CloudFlowPass) async -> Answer {
        switch pass {
        case .kept(let id):
            // Kept on the phone already, and its own answer let it in.
            entered[server.server.id] = id
            return CloudFlowAnswer(.ready)
        case .token(let access, let grant):
            guard let controller = shown.last else { return CloudFlowAnswer(.failed, why: CloudScreens.NameNeeded()) }
            do {
                let saved = try await CloudScreens.enter(server.server, access: access, grant: grant, context: context, on: controller, makeFlow: makeFlow,
                                                         before: { [weak self] in await self?.saving?.value })
                entered[server.server.id] = saved.id
                // A server new here is joined.
                if saved.added { Analytics.shared.cloudServerJoined(connection: saved.id, invite: false) }
                return CloudFlowAnswer(.ready)
            } catch {
                return CloudFlowAnswer(.failed, why: error)
            }
        }
    }

    func keep(_ server: CloudFlowServer, with pass: CloudFlowPass, under home: Model.Home?) {
        // A kept server is kept already.
        guard case .token(let access, let grant) = pass, let origin = server.server.origin else { return }
        let email = home?.account?.email
        let context = context
        let makeFlow = makeFlow
        save { [weak self] in
            do {
                let signedIn = try makeFlow(origin).keptWaitlisted(access: access, grant: grant)
                OnboardingCache.keepTitle(server.server.title, for: signedIn.origin.value)
                // The address its waitlist names: this account's, as its list said.
                if let email { CloudScreens.waitlistEmails[signedIn.origin.value] = email }
                let id = try await Self.unhurried { try await context.account.addServer(signedIn, open: false, waitlisted: true).id }
                guard let self else { return }
                keptAs[server.server.id] = id
                if let waitlist = shown.last as? CloudWaitlistViewController, waitlist.reserved?.id == server.server.id { waitlist.connection = id }
            } catch {
                Self.log.error("keeping waitlisted \(server.server.name, privacy: .public) failed: \(String(describing: error), privacy: .public)")
            }
        }
    }

    func open(_ server: CloudFlowServer) {
        let context = context
        let top = navigation?.topViewController ?? shown.last
        let id = entered[server.server.id]
        let kept = server.kept != nil
        save {
            guard let top else { return }
            guard let id else { return CloudScreens.finish(from: top, opened: false) }
            if kept {
                // Its own screen goes, and the server opens as any connection, on its onboarding's next step.
                let own = top.navigationController ?? top
                guard own.presentingViewController != nil else { return HomeAnnouncements.open(id, context: context) }
                own.dismiss(animated: true) { HomeAnnouncements.open(id, context: context) }
                return
            }
            do {
                try await Self.unhurried { try await CloudScreens.open(id, context: context, from: top) }
            } catch {
                // Saved, and in the switcher; the flow is over either way.
                Self.log.error("opening \(server.server.name, privacy: .public) failed: \(String(describing: error), privacy: .public)")
                CloudScreens.finish(from: top, opened: false)
            }
        }
    }

    func signOut() {
        signingOut = true
        defer { signingOut = false }
        CloudScreens.account = nil
    }

    func close() {
        guard let navigation else { return }
        let stack = navigation.viewControllers
        // Back took it already: nothing of the flow is there.
        guard let first = stack.firstIndex(where: { controller in placed.contains { $0 === controller } }) else { return }
        if first > 0 {
            navigation.popToViewController(stack[first - 1], animated: true)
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
#endif
