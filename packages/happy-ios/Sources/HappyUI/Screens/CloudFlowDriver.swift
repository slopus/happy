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
///   read, the server made, asked, signed in to, kept, opened; each
///   answer comes back as an event under its ticket, so one that arrives
///   for a screen the person left, or an account they signed out of,
///   changes nothing;
/// - what an effect's work fetched or learned (the picture a server was
///   made with, the connection it was saved as, that it was joined) is
///   written only when the model takes its answer (`accepted`), never as
///   it arrives;
/// - while something outside the flow covers its screen (an invite, the
///   scanner, Set up Happy on my machine, a sheet or an alert), or the
///   stack is moving, answers and ticks wait (`covered`), and are given to
///   the model once its screen is on top again;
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
/// | `connecting`, `entering`, `keeping`, `failed` | Connecting (`CloudConnectingViewController`), over the list; a handle just reserved keeps its form, spinning, until the server is kept |
/// | `reserved` | You're on the waitlist (`CloudWaitlistViewController`, joined) |
/// | `banned` | This server is unavailable |
/// | `closed`, `entered` | nothing: off screen, or the server open |
///
/// Back is the navigation's own, told to the model as the pop begins
/// (`left`; an edge swipe once the finger lets go, and not at all when it
/// goes back), so an answer that comes during the pop's animation is
/// already nobody's. The model's answer is where the pop went (the list
/// under a server's screen, read again). A name on its way is given back
/// first, so one Back leaves the form whether or not it had been sent.
/// Where Back signs out (Your servers, a first name form) the flow's
/// screens are gone with it, and the flow is off screen.
///
/// Out of the model, around it: the sign-in itself (`CloudScreens.signedIn`
/// tells the model when one finishes), invites and the scanner (pushed
/// over Your servers and left alone there), the name check while typing
/// (which tells the model when it finds the session ended), and Create
/// your profile, inside `enter`.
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
        runner.onAccepted = { [weak self] in self?.accepted($0, $1, why: $2) }
        runner.covered = { [weak self] in self?.covered ?? false }
        runner.onHold = { [weak self] in self?.watchCover() }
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
    /// Where what the person saw is reported: a server made (or not, and
    /// why), and one joined; a test's own.
    var reportCreated: @MainActor (_ error: (any Error)?, _ started: Date) -> Void = { Analytics.shared.cloudServerCreated($0, started: $1) }
    var reportJoined: @MainActor (_ connection: String) -> Void = { Analytics.shared.cloudServerJoined(connection: $0, invite: false) }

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
    /// place, and the new flow's first screen takes the old one's screens'
    /// place on the same stack at once, under whatever lies over them (the
    /// invite that let the session go). None of the old account's screens
    /// is left behind there. A sign-in on the flow's own welcome is told
    /// by `signedIn`.
    func accountChanged() {
        // What the last account made here, it made: another's tap on it is a join.
        madeHere = []
        guard !signingOut else { return }
        switch screen {
        case .closed, .entered, .signedOut: return
        // A kept server's screens have no account under them.
        case .connecting(nil, _, _), .entering(nil, _, _), .keeping(nil, _, _), .failed(nil, _), .reserved(nil, _, _), .banned(nil, _): return
        default: break
        }
        // Nowhere on screen any more: nothing to start again.
        guard let navigation, placed.contains(where: { $0.navigationController === navigation }) else { return offScreen() }
        restarting = true
        runner.send(.dismissed)
        runner.send(.opened(account: CloudScreens.account != nil))
        restarting = false
        attached = navigation
        arrange()
    }

    /// The same account signed in again in `old`'s place (told by the
    /// sessions' own identity, `CloudScreens.account`): not another
    /// account. Its screens stay, and what was held for it stays; only the
    /// old session's refusals go (`CloudFlowRunner.renewed`). Calls still
    /// out under the old session that it refuses are asked again under the
    /// new one, inside the same effect (`session`).
    func signedInAgain(replacing old: CloudAccount) {
        if acting === old { acting = CloudScreens.account }
        runner.renewed()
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
        signingOut = true
        CloudScreens.account = nil
        signingOut = false
        begin(inPlaceOf: controller)
    }

    /// A name check started under `account` found the session ended: the
    /// flow hears it (held while covered, like an answer) only while that
    /// sign-in is still the one there. After another sign-in began, it
    /// speaks for nobody.
    func sessionEnded(under account: CloudAccount?) {
        guard account === CloudScreens.account else { return }
        runner.send(.sessionEnded)
    }

    /// The sign-in whose list is being read: its way, for the label the
    /// next sign-in offers (`CloudLastSignIn`), kept under the load's
    /// ticket so no other answer names it.
    private var label: (ticket: Model.Ticket, method: CloudLastSignIn.Method?)?
    private var loaded: [CheckedContinuation<Void, Never>] = []
    private var signingOut = false
    /// The session the flow acts as: the one its list was read under, or
    /// the same account's next (`signedInAgain`). Only it is signed out
    /// by the flow (`signOut`).
    private weak var acting: CloudAccount?
    private var saysExpired = false
    /// The account changed under the flow's screens: it is starting again
    /// in their place (`accountChanged`).
    private var restarting = false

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
        // A create takes the picture its form had as it was sent, whatever
        // is on screen when it answers.
        // A list read is under the session held as it is asked.
        for case .load in step.effects { acting = CloudScreens.account }
        for case .create(_, let ticket) in step.effects {
            creations[ticket] = Creation(picture: (shown.last as? CloudCreateViewController)?.picture.captured(), asked: Date())
        }
        switch step.event {
        // Taken or not, what its work kept for the model to take is over.
        case .answer(let ticket, _): forget(ticket)
        // Every wait is over, and what was made was another flow's.
        case .dismissed:
            creations = [:]
            entries = [:]
            keeps = [:]
            madeHere = []
        case .opened, .openedKept: madeHere = []
        default: break
        }
        // An answer nobody waited for, a tap the screen doesn't offer: nothing to draw.
        guard step.changed else { return }
        if case .signedOut = step.after.screen {
            switch step.event {
            case .answer(_, .expired), .sessionEnded: Analytics.shared.cloudSignInOffered(again: true)
            case .anotherAccount: Analytics.shared.cloudSignInOffered(again: false)
            default: break
            }
        }
        // A sign-in's own list read, answered: its steps over the welcome
        // (the address, the code just used) are done, wherever the flow goes.
        if case .answer(let ticket, _) = step.event, step.before.screen == .loading(ticket), shown.last is CloudWelcomeViewController {
            signInDone = true
        }
        shown = plan(step)
        update(step)
        if case .loading = screen {} else {
            let waiting = loaded
            loaded = []
            for continuation in waiting { continuation.resume() }
        }
        // Create your profile, for an `enter` no longer waited for, goes with it.
        dropProfiles()
        // Off screen, or the server open: none of the stack is the flow's any more.
        if shown.isEmpty, !restarting {
            placed = []
            attached = nil
        }
        guard !shown.isEmpty, !takingBack, !restarting else { return }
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
    private var takingBack = false
    /// What is arranged next is where a Back button of the flow's own
    /// went (Back to servers): it leaves as a pop.
    private var goesBack = false
    /// A sign-in's list read has answered: the sign-in's steps over the
    /// welcome go with the next arrangement, even where the welcome stays.
    private var signInDone = false
    private var arranging: Task<Void, Never>?

    var navigation: UINavigationController? {
        placed.lazy.compactMap(\.navigationController).first ?? shown.lazy.compactMap(\.navigationController).first ?? attached
    }

    /// One of the flow's screens came on screen: its navigation is the
    /// flow's, and what waited for it to be on top is given to the model.
    func appeared(_ controller: UIViewController) {
        guard shows(controller), let navigation = controller.navigationController else { return }
        attached = navigation
        let stack = navigation.viewControllers
        if let first = stack.firstIndex(where: { shows($0) }) { floor = first > 0 ? stack[first - 1] : nil }
        if runner.holding { runner.release() }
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
        case .connecting(let home, let server, _), .keeping(let home, let server, _):
            // A handle just reserved: its form stays, spinning, until the server is kept as waitlisted, or not.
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
                switch step.event {
                case .answer(_, .expired), .sessionEnded: welcome.sayExpired()
                default: break
                }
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
                case .naming(let home, _), .creating(let home, _, _), .connecting(let home?, _, _), .entering(let home?, _, _), .keeping(let home?, _, _),
                     .failed(let home?, _), .reserved(let home?, _, _), .banned(let home?, _):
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
                case .creating(let home, _, _), .connecting(let home?, _, _), .keeping(let home?, _, _):
                    waitlist.show(email: home.account?.email, busy: true)
                case .reserved(let home, let server, _):
                    if let email = home?.account?.email { waitlist.show(email: email, busy: false) }
                    waitlist.join(server.server, connection: server.kept ?? keptAs[server.server.id])
                    // A kept server whose own sign-in ended: signed out, Sign In before the waitlist.
                    let ended = server.kept.map { context.account.agentConnections.signedOut($0) } ?? false
                    waitlist.showSignedOut(ended ? HappyCloud.handle(server.server.name) : nil) { [weak self, weak waitlist] in
                        guard let waitlist else { return }
                        self?.signInAgain(from: waitlist)
                    }
                default: break
                }
            case let connecting as CloudConnectingViewController:
                switch screen {
                case .connecting(let home, _, _), .entering(let home, _, _), .keeping(let home, _, _):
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
        guard let navigation = attached, !shown.isEmpty, !takingBack else { return }
        let old = navigation.viewControllers
        let mine: (UIViewController) -> Bool = { controller in self.placed.contains { $0 === controller } }
        var base: [UIViewController]
        var over: [UIViewController] = []
        if let first = old.firstIndex(where: mine), let last = old.lastIndex(where: mine) {
            base = Array(old[..<first])
            over = Array(old[(last + 1)...])
            // Signed in: the sign-in's own steps over the welcome (the
            // address, its code) go with it, and so do they once the list
            // the sign-in read has answered, whatever it said: the code
            // they hold is used. Anything else over the flow's screens (an
            // invite, Create your profile, Set up Happy) is not the
            // flow's to move.
            if old[last] is CloudWelcomeViewController, signInDone || !(shown.last is CloudWelcomeViewController) {
                over = Array(over.drop { $0 is CloudSignInStep })
            }
        } else {
            // Not there yet: in the place of every Happy Cloud step.
            base = Array(old.prefix { !CloudScreens.isStep($0) })
        }
        signInDone = false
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

    // MARK: What covers the flow

    /// Whether the flow's screen is out of the person's sight or on its
    /// way. Two kinds of thing cover it:
    ///
    /// - What says so (`CloudScreens.cover`): the scanner, from the moment
    ///   it is asked for until what it read has gone where it goes; a
    ///   pasted link, from its prompt on; a step about to take the flow's
    ///   place as soon as a sheet has gone (`CloudScreens.replace`). These
    ///   hand over between two screens, where what is on screen says
    ///   nothing for a moment (the scanner gone, the invite not pushed
    ///   yet), so the flow's screen is never on top in between.
    /// - What is on screen: something outside the flow over it (an invite
    ///   or Set up Happy pushed over it, a sheet, an alert, anything any
    ///   code presents), the stack moving (a push, a pop, an edge swipe
    ///   under a finger), the screen not on its stack yet. These stay up
    ///   for as long as they are seen, and only the screen says when they
    ///   are gone.
    ///
    /// Answers and ticks wait meanwhile (`CloudFlowRunner.covered`), so
    /// nothing moves, saves or opens under or over what the person is
    /// looking at. What lies over the flow's screen as part of it doesn't
    /// cover it: the sign-in's own steps over the welcome, and Create
    /// your profile inside `enter`.
    var covered: Bool {
        switch screen {
        case .closed, .entered: return false
        default: break
        }
        guard let top = shown.last else { return false }
        guard CloudScreens.covers == 0 else { return true }
        guard let navigation = top.navigationController, navigation.transitionCoordinator == nil else { return true }
        var root: UIViewController = navigation
        while let parent = root.parent { root = parent }
        guard navigation.presentedViewController == nil, root.presentedViewController == nil else { return true }
        let stack = navigation.viewControllers
        guard let at = stack.lastIndex(where: { $0 === top }) else { return true }
        let over = stack[(at + 1)...].contains { over in
            !(top is CloudWelcomeViewController && over is CloudSignInStep) && !profiles.values.contains { $0.screen === over }
        }
        // What is on top (the flow's screen, or what is part of it) in the window.
        return over || stack.last?.viewIfLoaded?.window == nil
    }

    private var watching: Task<Void, Never>?

    /// A cover said it has gone (`CloudCover.release`): what waited for
    /// the flow's screen is given to the model now, unless something else
    /// covers it still.
    func uncovered() {
        if runner.holding, !covered { runner.release() }
    }

    /// Something waits for the flow's screen to be on top: it is looked
    /// for until it is (or the flow is dismissed, which drops what waited).
    /// A flow screen appearing gives it over at once (`appeared`); this
    /// finds the rest: a sheet or an alert put away, a transition settled.
    private func watchCover() {
        guard watching == nil else { return }
        watching = Task { @MainActor [weak self] in
            while let driver = self, driver.runner.holding {
                if !driver.covered { driver.runner.release() }
                guard driver.runner.holding else { break }
                try? await Task.sleep(for: .milliseconds(50))
            }
            self?.watching = nil
        }
    }

    // MARK: Back, and leaving

    /// `controller` is leaving its navigation's stack: told as the pop
    /// begins (`CloudFullscreenViewController.viewWillDisappear`; an edge
    /// swipe once the finger has let go and it goes on, never when it
    /// goes back), and again once it is gone. Back (or the edge swipe) on
    /// the model's top screen is told to the model at once, until it shows
    /// another screen: a name on its way is given back first, then the
    /// form is left. So an answer arriving while the pop still animates is
    /// already nobody's, and it waits until the stack is still anyway
    /// (`covered`). Where that Back signed the account out, the flow's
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
            takingBack = true
            var backs = 0
            while shown.last === controller, backs < 3 {
                runner.send(.back)
                backs += 1
            }
            takingBack = false
            back = true
        } else if case .loading = screen, let welcome = shown.last as? CloudWelcomeViewController, controller is CloudSignInStep,
                  let at = navigation.viewControllers.lastIndex(where: { $0 === welcome }),
                  navigation.viewControllers[(at + 1)...].allSatisfy({ $0 is CloudSignInStep }) {
            // Back from the sign-in step that was spinning, to the step
            // under it of the welcome's own sign-in (or the welcome): that
            // sign-in is called off. A step taken off by a replace, or one
            // of an invite's own sign-in, leaves something else over the
            // welcome, and is no Back.
            runner.send(.back)
            back = true
        }
        guard let top = shown.last else {
            placed = []
            return
        }
        let stack = navigation.viewControllers
        if stack.contains(where: { $0 === top }) {
            placed = shown
            return
        }
        // Swapped whole with something not the flow's on top (Create your
        // profile, an invite), none of the flow's screens left there: off
        // screen, so nothing it then answers comes back over the new stack.
        if !back, !placed.isEmpty, !stack.contains(where: { controller in placed.contains { $0 === controller } }) { return offScreen() }
        // Being put there by the flow itself (`arrange`).
        guard back else { return }
        // Gone with that Back (Your servers', a first name form's): signed out, and off screen.
        if case .signedOut = screen { return offScreen() }
        // The model's screen isn't where the pop went: it comes in there.
        arrange()
    }

    /// Time to ask again, from the flow's screen: it appeared, its timer
    /// fired, the app came back. While something covers it, the tick
    /// waits until it is on top again (`covered`).
    /// Sign In on a kept server signed out: its sheet goes, and Happy
    /// Cloud's sign-in comes up where it was, whose list keeps it again.
    private func signInAgain(from controller: UIViewController) {
        let context = context
        guard let sheet = controller.navigationController, let host = sheet.presentingViewController else {
            return AccountAdding.connectToCloud(context: context, from: controller)
        }
        CloudScreens.closing(sheet)
        sheet.dismiss(animated: true) { AccountAdding.connectToCloud(context: context, from: host) }
    }

    func tick(from controller: UIViewController) {
        guard shown.last === controller else { return }
        runner.send(.tick)
    }

    // MARK: The effects (`CloudFlowWork`)

    /// `call` under the account's session. Refused because that session
    /// was replaced by the same account's next (`signedInAgain`), it is
    /// asked again under the new one: a refused call made nothing, a
    /// create included. Refused by the session still held, or after
    /// another account's sign-in, it is `signInRequired`.
    private func session<T>(_ call: (CloudAccount) async throws -> T) async throws -> T {
        guard var account = CloudScreens.account else { throw CloudAccountError.signInRequired }
        while true {
            do {
                return try await call(account)
            } catch CloudAccountError.signInRequired {
                let now = CloudScreens.session(for: account)
                guard now !== account else { throw CloudAccountError.signInRequired }
                account = now
            }
        }
    }

    func load() async -> Answer {
        if let loads { return await loads() }
        do {
            let home = try await session { try await $0.home() }
            // A server whose name the app can't make an address of isn't one it can open.
            let servers = home.servers.filter { $0.origin != nil }.map { CloudFlowServer($0) }
            return CloudFlowAnswer(.home(Model.Home(waitlist: home.serverWaitlist, servers: servers, account: home.account)))
        } catch CloudAccountError.signInRequired {
            return CloudFlowAnswer(.expired)
        } catch {
            return CloudFlowAnswer(.failed, why: error)
        }
    }

    /// What a create was sent with: its form's picture as it was then, and
    /// when, for the model to take with the server it made.
    private struct Creation {
        var picture: Task<Data?, Never>?
        var asked: Date
    }
    private var creations: [Model.Ticket: Creation] = [:]
    /// Servers made in this flow, by the account signed in: connecting to
    /// one is no join. Over with the flow, and when the account changes.
    private var madeHere: Set<String> = []

    func create(_ name: String, ticket: Model.Ticket) async -> Answer {
        if let creates { return await creates(name) }
        do {
            return CloudFlowAnswer(.created(CloudFlowServer(try await session { try await $0.create(name) })))
        } catch CloudAccountError.signInRequired {
            return CloudFlowAnswer(.expired)
        } catch {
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
        // A kept server's own sign-in ending is not the account's: `failed`,
        // never `expired`, and no token is asked for it. Its screen offers
        // signing in again (`CloudWaitlistViewController.signedOut`).
        // What it answers is only read here: it changes the kept server
        // (`AgentConnections.apply`) once the model takes it (`accepted`).
        if let kept = server.kept {
            do {
                return CloudFlowAnswer(.admitted(try await context.account.agentConnections.readAccess(kept), .kept(kept)))
            } catch {
                return CloudFlowAnswer(.failed, why: error)
            }
        }
        do {
            let admission = try await session { try await $0.admission(to: server.server) }
            return CloudFlowAnswer(.admitted(admission.access, .token(admission.token.0, admission.token.1)))
        } catch CloudAccountError.signInRequired {
            return CloudFlowAnswer(.expired)
        } catch {
            return CloudFlowAnswer(.failed, why: error)
        }
    }

    /// What an `enter` saved, by its ticket, until the model takes its
    /// answer: the server, the connection it was saved as, whether it was
    /// new here, and what its onboarding is to be told.
    private struct Entry {
        var server: String
        var connection: String
        var added: Bool
        var landing: CloudScreens.Landing?
    }
    private var entries: [Model.Ticket: Entry] = [:]
    /// The connection each server was saved as, for `open`: written when
    /// the model takes `enter`'s answer.
    private var entered: [String: String] = [:]
    /// What each `keep` saved, by its ticket: the kept connection, and
    /// what a restart shows of it, written when the model takes its answer.
    private struct Kept {
        var connection: String
        var origin: String
        var title: String
        var email: String?
    }
    private var keeps: [Model.Ticket: Kept] = [:]
    /// The connection each waitlisted server was kept as: written when the
    /// model takes `keep`'s answer.
    private var keptAs: [String: String] = [:]
    /// Create your profile, for each `enter` that asked the person.
    private struct AskedProfile {
        weak var screen: CloudProfileViewController?
    }
    private var profiles: [Model.Ticket: AskedProfile] = [:]
    /// What is saved on the phone, one after another in the order the
    /// model said: a keep is done before a later sign-in to the same
    /// server is saved, so a server let in is never left waitlisted.
    private var saving: Task<Void, Never>?

    /// Whether work for `ticket`'s answer may act now (a request, a
    /// screen put up, a write), asked after every wait and right before
    /// it acts: true while the flow still waits for that answer and
    /// nothing covers it or is held ahead of it; false while something
    /// does, and the work waits for it to go (covered is not abandoned);
    /// a throw once the flow waits for it no more, and the work does
    /// nothing more.
    private func mayAct(for ticket: Model.Ticket) throws -> Bool {
        guard screen.waits == ticket else { throw CancellationError() }
        return !covered && !runner.holding
    }

    /// Until work for `ticket`'s answer may act (`mayAct`). Held under a
    /// cover before its call, the time is the person's: the limit's clock
    /// stands still until the work goes on (one limit for one ticket).
    private func writing(for ticket: Model.Ticket) async throws {
        guard try !mayAct(for: ticket) else { return }
        let clock = runner.clock(for: ticket)
        let paused = clock?.isRunning == true
        if paused { clock?.stop() }
        defer { if paused { clock?.start() } }
        while try !mayAct(for: ticket) { try await Task.sleep(for: .milliseconds(50)) }
    }

    /// The store found the flow's screen covered right before it stored.
    private struct Covered: Error {}

    /// Stores what `ticket`'s answer is for: once the work may act
    /// (`writing`), and checked again by the store itself right before
    /// it stores, with no wait between the two (the check `store` is
    /// given). Covered there, it waits and goes again; the account
    /// controller busy with another switch, it waits its turn. It ends
    /// when nobody waits for the answer any more, with nothing stored.
    private func storing<T>(for ticket: Model.Ticket, _ store: (@escaping @MainActor @Sendable () throws -> Void) async throws -> T) async throws -> T {
        while true {
            try await writing(for: ticket)
            do {
                return try await store { [weak self] in
                    guard let self, try mayAct(for: ticket) else { throw Covered() }
                }
            } catch is Covered {
                continue
            } catch AccountSwitchError.operationInProgress {
                try await Task.sleep(for: .milliseconds(250))
            }
        }
    }

    private func save(_ job: @escaping @MainActor () async -> Void) {
        let before = saving
        saving = Task { @MainActor in
            await before?.value
            await job()
        }
    }

    func enter(_ server: CloudFlowServer, with pass: CloudFlowPass, ticket: Model.Ticket, clock: CloudFlowClock) async -> Answer {
        switch pass {
        case .kept(let id):
            // Kept on the phone already, and its own answer let it in.
            entries[ticket] = Entry(server: server.server.id, connection: id, added: false)
            return CloudFlowAnswer(.ready)
        case .token(let access, let grant):
            guard let controller = shown.last else { return CloudFlowAnswer(.failed, why: CloudScreens.NameNeeded()) }
            do {
                let accounts = context.account
                let handle = HappyCloud.handle(server.server.name)
                let saved = try await CloudScreens.enter(
                    server.server, access: access, grant: grant, context: context, on: controller, makeFlow: makeFlow,
                    clock: clock, asking: { [weak self] in self?.profiles[ticket] = AskedProfile(screen: $0) },
                    mayAct: { [weak self] in
                        guard let self else { throw CancellationError() }
                        return try mayAct(for: ticket)
                    },
                    store: { [weak self] signedIn in
                        guard let self else { throw CancellationError() }
                        // A keep the model asked for first is stored first.
                        await saving?.value
                        return try await storing(for: ticket) { check in
                            try await CloudScreens.inTime(handle) { try await accounts.addServer(signedIn, open: false, storing: check) }
                        }
                    })
                entries[ticket] = Entry(server: server.server.id, connection: saved.id, added: saved.added, landing: saved.landing)
                return CloudFlowAnswer(.ready)
            } catch {
                return CloudFlowAnswer(.failed, why: error)
            }
        }
    }

    func keep(_ server: CloudFlowServer, with pass: CloudFlowPass, under home: Model.Home?, ticket: Model.Ticket) async -> Answer {
        // A kept server is kept already.
        guard case .token(let access, let grant) = pass else { return CloudFlowAnswer(.ready) }
        guard let origin = server.server.origin else { return CloudFlowAnswer(.failed, why: ServerSignInError.invalidURL) }
        let email = home?.account?.email
        let context = context
        let makeFlow = makeFlow
        return await withCheckedContinuation { continuation in
            save { [weak self] in
                do {
                    guard let self else { throw CancellationError() }
                    let signedIn = try makeFlow(origin).keptWaitlisted(access: access, grant: grant)
                    let id = try await storing(for: ticket) { check in
                        try await context.account.addServer(signedIn, open: false, waitlisted: true, storing: check).id
                    }
                    // What a restart shows of it (its name, and the address its waitlist names)
                    // is written when the model takes this answer.
                    keeps[ticket] = Kept(connection: id, origin: signedIn.origin.value, title: server.server.title, email: email)
                    continuation.resume(returning: CloudFlowAnswer(.ready))
                } catch {
                    Self.log.error("keeping waitlisted \(server.server.name, privacy: .public) failed: \(String(describing: error), privacy: .public)")
                    continuation.resume(returning: CloudFlowAnswer(.failed, why: error))
                }
            }
        }
    }

    /// The model took `ticket`'s answer: what its work fetched or saved
    /// is written now, and only now. A create's server is listed as made
    /// here with the picture its form had as it was sent; a sign-in's
    /// connection is the one `open` opens, and a server new here is
    /// joined (one made in the flow is created, not joined); a keep's
    /// connection is the reservation's. An answer the model didn't wait
    /// for never gets here (`forget`).
    private func accepted(_ ticket: Model.Ticket, _ result: Model.Result, why: (any Error)?) {
        if let creation = creations.removeValue(forKey: ticket) {
            switch result {
            case .created(let server):
                reportCreated(nil, creation.asked)
                madeHere.insert(server.server.id)
                if let origin = server.server.origin {
                    OnboardingFlow.created.insert(origin)
                    // The picture chosen on Create your server waits on the phone until the profile is saved.
                    if let picture = creation.picture { Task { OnboardingFlow.serverPictures[origin] = await picture.value } }
                }
            case .expired: reportCreated(CloudAccountError.signInRequired, creation.asked)
            default: reportCreated(why ?? CloudFlowTimedOut(), creation.asked)
            }
        }
        if let entry = entries.removeValue(forKey: ticket), result == .ready {
            entered[entry.server] = entry.connection
            entry.landing?.record()
            // A server new here is joined; one made here is created, not joined.
            if entry.added, !madeHere.contains(entry.server) { reportJoined(entry.connection) }
        }
        if let kept = keeps.removeValue(forKey: ticket), result == .ready, case .keeping(_, let server, ticket) = screen {
            keptAs[server.server.id] = kept.connection
            // What a restart shows of it: its name, and the address its waitlist names
            // (this account's, as its list said; none, not another's).
            OnboardingCache.keepTitle(kept.title, for: kept.origin)
            CloudScreens.waitlistEmails[kept.origin] = kept.email
        }
        // A kept server's own answer, taken: what it said is its state on the phone now
        // (let in, it can be opened and switched to).
        if case .admitted(let access, .kept(let id)) = result {
            context.account.agentConnections.apply(access, to: id)
        }
    }

    /// `ticket`'s answer came, taken or not: what its work kept for the
    /// model is over.
    private func forget(_ ticket: Model.Ticket) {
        creations[ticket] = nil
        entries[ticket] = nil
        keeps[ticket] = nil
    }

    /// Create your profile, where the flow no longer waits for the `enter`
    /// that asked it (its limit passed while saving, the account changed
    /// under it): it goes, and its `enter` with it.
    private func dropProfiles() {
        for (ticket, asked) in profiles where screen.waits != ticket {
            profiles[ticket] = nil
            guard let profile = asked.screen, let navigation = profile.navigationController else { continue }
            navigation.setViewControllers(navigation.viewControllers.filter { $0 !== profile }, animated: navigation.topViewController === profile)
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

    /// Signs out the session the flow acts as, and no other: one another
    /// sign-in has replaced is not the flow's to end.
    func signOut() {
        guard let acting, CloudScreens.account === acting else { return }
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
