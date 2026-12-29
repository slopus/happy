#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import UIKit

/// One of the account's servers, or, with `kept`, a waitlisted server
/// kept on this phone (the switcher's row), asked through its connection.
struct CloudFlowServer: Equatable, Sendable {
    var server: CloudServer
    var kept: String?

    init(_ server: CloudServer, kept: String? = nil) {
        self.server = server
        self.kept = kept
    }
}

/// The token a server answered to, or a kept server's connection.
enum CloudFlowPass: Equatable, Sendable {
    case token(OAuthAccess, OAuthGrant)
    case kept(String)
}

/// Happy Cloud's connect flow: runs the shared model (`CloudFlow`), its
/// effects, each answer under its ticket and time limit, and arranges the
/// navigation stack to match `flow.screen`. Screens draw and send taps; a
/// popped screen is told to the model as Back. The sign-in, invites, the
/// scanner and the name check are outside the model.
@MainActor
final class CloudFlowDriver {
    typealias Model = CloudFlow<CloudFlowServer, String, CloudFlowPass, CloudMe>
    typealias Answer = (result: Model.Result, why: (any Error)?)

    let context: AppContext
    private(set) var flow = Model.Flow.start
    var screen: Model.Screen { flow.screen }
    /// `enter` has none: it may wait on Create your profile.
    var limit: Duration? = .seconds(30)
    // Stand-ins for previews and tests.
    var makeFlow: (String) throws -> ServerSignInFlow = { try ServerSignInFlow.cloud($0) }
    var loads: (() async -> Answer)?
    var creates: ((String) async -> Answer)?
    /// The onboarding chat's API; nil: the account's.
    var chats: (any OnboardingChatAPI)?
    /// Where an answer on its way is kept across launches.
    var chatPending: OnboardingChatPendingStore = .standard
    var asks: ((CloudFlowServer) async -> Answer)?
    var availability: ((String) async throws -> CloudAccount.Availability)?
    var connected: (() -> Bool)?

    private var events: [(Model.Event, (any Error)?)] = []
    private var stepping = false
    private var loaded: [CheckedContinuation<Void, Never>] = []
    /// Each server's connection, once signed in or kept.
    private var entered: [String: String] = [:]
    /// The server an invite was just taken for.
    private var invited: String?

    init(context: AppContext) {
        self.context = context
    }

    /// A tap or an answer; one sent from an effect is taken after this one.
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
            for effect in effects { run(effect) }
            if flow != before { stepped(event, why: why) }
        }
    }

    private func run(_ effect: Model.Effect) {
        switch effect {
        case .load(let ticket): answer(ticket, limit) { await self.load() }
        // Each create effect is one create the person asked for: its key is
        // made here, once, and every send of that create carries it.
        case .create(let name, let ticket):
            let key = CloudAccount.idempotencyKey()
            answer(ticket, limit) { await self.create(name, idempotencyKey: key) }
        case .createChat(let ticket):
            let key = CloudAccount.idempotencyKey()
            answer(ticket, limit) { await self.createChat(idempotencyKey: key) }
        case .ask(let server, let ticket): answer(ticket, limit) { await self.ask(server) }
        case .enter(let server, let pass, let ticket): answer(ticket, nil) { await self.enter(server, with: pass) }
        case .keep(let server, let pass, let ticket):
            let email = screen.home?.account?.email
            answer(ticket, limit) { await self.keep(server, with: pass, email: email) }
        case .open(let server): open(server)
        case .signOut: CloudScreens.account = nil; entered = [:]; invited = nil
        case .close: close()
        }
    }

    private func answer(_ ticket: Model.Ticket, _ limit: Duration?, _ work: @escaping @MainActor () async -> Answer) {
        if let limit {
            Task {
                try? await Task.sleep(for: limit)
                send(.answer(ticket, .failed))
            }
        }
        let owner = CloudScreens.account
        Task {
            guard CloudScreens.account === owner else { return }
            let (result, why) = await work()
            send(.answer(ticket, result), why: why)
        }
    }

    /// The grouped picker already has a validated, read-only snapshot. Enter
    /// the existing list state only after a tap. Loading a normal flow with
    /// an empty home would otherwise automatically start the first chat.
    private weak var groups: CloudGroupsViewController?

    func begin(from groups: CloudGroupsViewController, entry: CloudDirectory.Entry, home: Model.Home, server: CloudFlowServer?) {
        guard let navigation = groups.navigationController, navigation.topViewController === groups,
              navigation.transitionCoordinator == nil, let owner = entry.session,
              context.account.cloudDirectory?.contains(entry) == true, home.account?.id == entry.me.id, !home.servers.isEmpty,
              server.map({ home.servers.contains($0) }) ?? true else { return }
        offScreen()
        CloudScreens.account = owner
        self.groups = groups
        attached = navigation
        placed = [groups]
        shown = [groups]
        flow.screen = .list(home, reload: nil)
        send(server.map(Model.Event.serverTapped) ?? .createTapped)
    }

    /// Its sign-in is Can’t access a computer?'s (`CloudScreens.setUpHere`).
    private var setsUpHere = false

    func begin(setsUpHere: Bool = false) -> UIViewController {
        offScreen()
        self.setsUpHere = setsUpHere
        send(.opened(account: CloudScreens.account != nil))
        placed = shown
        return shown.last ?? welcomeScreen()
    }

    /// The flow in place of `controller`'s Happy Cloud steps (an invite's).
    func begin(inPlaceOf controller: UIViewController) {
        guard let navigation = controller.navigationController else { return }
        offScreen()
        attached = navigation
        send(.opened(account: CloudScreens.account != nil))
    }

    /// A kept waitlisted server's own screen; nil when `id` isn't one.
    func beginKept(_ id: String) -> UIViewController? {
        let connections = context.account.agentConnections
        guard connections.isWaitlisted(id), let name = HappyCloud.serverName(connections.server(for: id)) else { return nil }
        offScreen()
        send(.openedKept(CloudFlowServer(CloudServer(id: id, name: name, url: "", role: .owner), kept: id)))
        placed = shown
        return shown.last
    }

    func offScreen() {
        groups = nil
        setsUpHere = false
        entered = [:]
        invited = nil
        if screen != .closed { send(.dismissed) }
        shown = []
        placed = []
        attached = nil
    }

    func leaving(_ navigation: UINavigationController) {
        if navigation === self.navigation { offScreen() }
    }

    /// A sign-in finished on `controller`: returns once the list is read,
    /// so the sign-in spins until then.
    func signedIn(method: CloudLastSignIn.Method?, on controller: UIViewController) async {
        if case .signedOut = screen, controller.navigationController != nil, controller.navigationController === shown.last?.navigationController {
            send(.signedIn)
        } else {
            begin(inPlaceOf: controller)
        }
        let home = await read()
        if case .signedOut = screen {
            Analytics.shared.cloudSignInCancelled(provider: method)
            return
        }
        CloudLastSignIn.remember(email: home?.account?.email, method: method)
        Analytics.shared.cloudSignedIn(listed: home?.servers.count, provider: method)
    }

    /// An invite taken for `server`: the flow in the invite's place, which
    /// opens it from the list as a tap does.
    func join(_ server: CloudServer, inPlaceOf controller: UIViewController) async {
        begin(inPlaceOf: controller)
        guard let listed = await read()?.servers.first(where: { $0.server.id == server.id }) else { return }
        invited = server.id
        send(.serverTapped(listed))
    }

    /// The account's list once read; nil where there is none.
    func read() async -> Model.Home? {
        while case .loading = screen { await withCheckedContinuation { loaded.append($0) } }
        return screen.home
    }

    // MARK: flow.screen → the navigation stack

    /// The model's screens, bottom to top.
    private(set) var shown: [UIViewController] = []
    /// Those last put on the stack.
    private var placed: [UIViewController] = []
    private weak var attached: UINavigationController?
    /// The screen under the flow's first.
    private weak var floor: UIViewController?
    private var popping = false
    private var arranging = false

    var navigation: UINavigationController? {
        placed.lazy.compactMap(\.navigationController).first ?? shown.lazy.compactMap(\.navigationController).first ?? attached
    }

    private var isEntered: Bool {
        if case .entered = screen { return true }
        return false
    }

    private func stepped(_ event: Model.Event, why: (any Error)?) {
        if case .signedOut = screen {
            switch event {
            case .answer(_, .expired), .sessionEnded:
                // Under the chat, signed out of the account it was for: the chat is left unfinished.
                if shown.last is CloudOnboardingChatViewController { Analytics.shared.onboardingLeft(.interview, how: .signedOut) }
                Analytics.shared.cloudSignInOffered(again: true)
            case .anotherAccount:
                Analytics.shared.onboardingLeft(.servers, how: .signedOut)
                Analytics.shared.cloudSignInOffered(again: false)
            default: break
            }
        }
        // The outer picker replaces the single-account list beneath a
        // deliberate action, including a first create, waitlist or chat.
        if let groups, screen != .closed, !isEntered {
            let steps = plan().filter { !($0 is CloudServersViewController) && !($0 is CloudWelcomeViewController) }
            shown = [groups] + steps
        } else { shown = plan() }
        var answered = false, expired = event == .sessionEnded
        if case .answer(_, let result) = event { (answered, expired) = (true, result == .expired) }
        for controller in shown { draw(controller, why: why, answered: answered, expired: expired) }
        if case .loading = screen {} else {
            loaded.forEach { $0.resume() }
            loaded = []
        }
        if shown.isEmpty { (placed, attached) = ([], nil) }
        guard !shown.isEmpty, !popping else { return }
        arrange()
    }

    func appeared(_ controller: UIViewController) {
        guard shows(controller), let navigation = controller.navigationController else { return }
        attached = navigation
        let stack = navigation.viewControllers
        if let first = stack.firstIndex(where: { shows($0) }) { floor = first > 0 ? stack[first - 1] : nil }
    }

    func shows(_ controller: UIViewController) -> Bool {
        shown.contains { $0 === controller } || placed.contains { $0 === controller }
    }

    /// The screens `flow.screen` is, reusing those already there.
    private func plan() -> [UIViewController] {
        let top = shown.last
        func over(_ home: Model.Home?, _ screen: UIViewController) -> [UIViewController] {
            groups == nil && home?.servers.isEmpty == false ? [listScreen(), screen] : [screen]
        }
        switch screen {
        case .closed, .entered:
            return []
        case .signedOut:
            return [welcomeScreen()]
        case .loading:
            let welcome: UIViewController? = top as? CloudWelcomeViewController
            return [welcome ?? listScreen()]
        case .loadFailed, .list:
            return [listScreen()]
        case .creatingChat(let home, _):
            return over(home, chatScreen(nil))
        case .chatting(let home, let server):
            // Nothing but chats under it: Back signs out, so no list to show.
            let chat = chatScreen(server)
            return groups != nil || home.onlyChats ? [chat] : [listScreen(), chat]
        case .naming(let home, _), .creating(let home, _, _):
            if home.waitlist { return over(home, (top as? CloudWaitlistViewController).flatMap { $0.reserved == nil ? $0 : nil } ?? made(CloudWaitlistViewController(context: context, email: home.account?.email))) }
            return over(home, top as? CloudCreateViewController ?? made(CloudCreateViewController(context: context, first: home.servers.isEmpty)))
        case .connecting(let home, let server, _), .keeping(let home, let server, _):
            // A handle just reserved, or a server just made: its form stays, spinning.
            if let form = top as? CloudWaitlistViewController, form.reserved == nil { return over(home, form) }
            if let form = top as? CloudCreateViewController { return over(home, form) }
            // A chat just completed: Complete spins until the server's first step.
            if let chat = top as? CloudOnboardingChatViewController { return over(home, chat) }
            return over(home, connectingScreen(server))
        case .entering(let home, _, _) where top is CloudCreateViewController || top is CloudOnboardingChatViewController:
            return over(home, top!)
        case .entering(nil, _, _) where top is CloudWaitlistViewController:
            return [top].compactMap { $0 }
        case .entering(let home, let server, _), .failed(let home, let server):
            return over(home, connectingScreen(server))
        case .reserved(let home, let server, _):
            return over(home, waitlistScreen(server))
        case .banned(let home, _):
            return over(home, top as? CloudServerAccessViewController ?? made(CloudServerAccessViewController(context: context) { [weak self] _ in self?.send(.back) }))
        }
    }

    private func made<T: CloudFullscreenViewController>(_ controller: T) -> T {
        controller.driver = self
        (controller as? CloudWaitlistViewController)?.connected = connected
        return controller
    }

    private func welcomeScreen() -> CloudWelcomeViewController {
        shown.lazy.compactMap { $0 as? CloudWelcomeViewController }.first ?? made(CloudWelcomeViewController(context: context, setsUpHere: setsUpHere))
    }

    private func listScreen() -> CloudServersViewController {
        shown.lazy.compactMap { $0 as? CloudServersViewController }.first ?? made(CloudServersViewController(context: context))
    }

    private func connectingScreen(_ server: CloudFlowServer) -> CloudConnectingViewController {
        if let connecting = shown.last as? CloudConnectingViewController, connecting.server.id == server.server.id { return connecting }
        return made(CloudConnectingViewController(context: context, server: server.server))
    }

    /// The chat of `server`, or the one being made (nil); a screen's chat
    /// is one server's.
    private func chatScreen(_ server: CloudFlowServer?) -> CloudOnboardingChatViewController {
        if let chat = shown.last as? CloudOnboardingChatViewController, chat.server == nil || chat.server?.id == server?.server.id { return chat }
        let pending = chatPending
        let owner = context.account.cloudDirectory?.entry(for: CloudScreens.account)?.id
        let scoped = owner.map { id in
            OnboardingChatPendingStore(load: { pending.load(id + ":" + $0) }, save: { pending.save(id + ":" + $0, $1) })
        } ?? pending
        let chat = made(CloudOnboardingChatViewController(context: context, api: chats ?? CloudScreens.account ?? Self.signedOutChats, store: scoped))
        chat.hosts = { [weak self] server in try await self?.stepHost(for: server) }
        return chat
    }

    /// The chat's setup steps are done on its server, so the phone signs in
    /// to it while it chats (`CloudScreens.joinForChat`). Nil where it
    /// can't yet (a waitlisted server, a played chat): the cards then show
    /// what the transcript says, their actions dimmed.
    private func stepHost(for server: CloudServer) async throws -> (any SetupStepHost)? {
        if let make = CloudScreens.makeStepHost { return make(server) }
        guard chats == nil, let id = try await CloudScreens.joinForChat(server, context: context, makeFlow: makeFlow),
              let session = Session.session(for: id, context: context) else { return nil }
        entered[server.id] = id
        return ClientStepHost(client: session.client, context: context, handle: server.shownTitle, connection: id, engine: session.engine)
    }

    /// The API of a chat with no account: every call is the session ended.
    private static let signedOutChats: any OnboardingChatAPI = SignedOutChats()

    private func waitlistScreen(_ server: CloudFlowServer) -> CloudWaitlistViewController {
        if let waitlist = shown.last as? CloudWaitlistViewController, waitlist.reserved == nil || waitlist.reserved?.id == server.server.id { return waitlist }
        let email = server.kept.flatMap { id in
            let connections = context.account.agentConnections
            let key = connections.membership(for: id) == nil ? connections.server(for: id) ?? id : id
            return CloudScreens.waitlistEmails[key]
        }
        let waitlist = made(CloudWaitlistViewController(context: context, email: email, reserved: server.server, connection: server.kept ?? entered[server.server.id]))
        if server.kept != nil {
            Analytics.shared.cloudStepsOutsideFlow()
            let close = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak self] _ in
                Analytics.shared.controlUsed(.close, on: .waitlist)
                Analytics.shared.onboardingLeft(.waitlist, how: .close)
                self?.send(.back)
            })
            close.accessibilityIdentifier = "cloud-waitlist-close"
            waitlist.close = close
        }
        return waitlist
    }

    private func draw(_ controller: UIViewController, why: (any Error)?, answered: Bool, expired: Bool) {
        switch (controller, screen) {
        case (let welcome as CloudWelcomeViewController, .signedOut):
            welcome.signInEnded()
            if expired { welcome.sayExpired() }
        case (let list as CloudServersViewController, .loading), (let list as CloudServersViewController, .loadFailed):
            list.show(screen == .loadFailed ? .failed : .loading, account: nil)
            if let why { list.warn(CloudScreens.problem(why)) }
        case (let list as CloudServersViewController, .list(let home, _)):
            list.show(.servers(home.servers), account: home.account)
            if answered { list.warn(why.map { CloudScreens.problem($0) }) }
        case (let list as CloudServersViewController, _):
            if let home = screen.home { list.show(.servers(home.servers), account: home.account) }
        case (let chat as CloudOnboardingChatViewController, .creatingChat):
            chat.show(server: nil, offersBack: false)
        case (let chat as CloudOnboardingChatViewController, .chatting(let home, let server)):
            chat.show(server: server.server, offersBack: groups != nil || !home.onlyChats)
        case (let chat as CloudOnboardingChatViewController, _):
            chat.connecting()
        case (let form as CloudCreateViewController, .naming(let home, let problem)):
            form.show(first: home.servers.isEmpty, busy: false)
            // The chat off: the form, as if it had always been, without a word.
            if let problem, answered, !Self.quiet(why) { form.say(problem, why: why) }
        case (let form as CloudCreateViewController, _):
            // Made and being opened: still spinning, until the server's first step.
            form.show(first: screen.home?.servers.isEmpty ?? true, busy: true)
        case (let waitlist as CloudWaitlistViewController, .reserved(let home, let server, _)):
            if let email = home?.account?.email { waitlist.show(email: email, busy: false) }
            waitlist.join(server.server, connection: server.kept ?? entered[server.server.id])
        case (let waitlist as CloudWaitlistViewController, .naming(let home, let problem)):
            waitlist.show(email: home.account?.email, busy: false)
            if let problem, answered, !Self.quiet(why) { waitlist.say(problem, why: why) }
        case (let waitlist as CloudWaitlistViewController, _):
            waitlist.show(email: screen.home?.account?.email, busy: true)
        case (let connecting as CloudConnectingViewController, .failed(let home, let server)):
            connecting.show(problem: why.map { CloudScreens.problem($0) } ?? Strings.CloudConnect.timedOut(HappyCloud.handle(server.server.name)), offersBack: home != nil)
        case (let connecting as CloudConnectingViewController, _):
            connecting.show(problem: nil, offersBack: screen.home != nil)
        default: break
        }
    }

    /// A refusal the form doesn't speak of: the chat being off.
    private static func quiet(_ why: (any Error)?) -> Bool {
        (why as? OnboardingChatError) == .unavailable
    }

    /// Puts `shown` on the stack once no transition or sheet is moving.
    private func arrange() {
        guard let navigation else { return }
        attached = navigation
        guard !arranging else { return }
        arranging = true
        CloudScreens.whenStill(navigation) { [weak self] in
            self?.arranging = false
            self?.arrangeNow()
        }
    }

    private func arrangeNow() {
        guard let navigation = attached, !shown.isEmpty, !popping else { return }
        let old = navigation.viewControllers
        var base = Array(old.prefix { !($0 is CloudFlowScreen) || ($0 as? CloudWelcomeViewController)?.beforeComputer == true })
        var over: [UIViewController] = []
        if let first = old.firstIndex(where: { placed.contains($0) }), let last = old.lastIndex(where: { placed.contains($0) }) {
            base = Array(old[..<first])
            // What is over the flow stays; sign-in steps over the welcome go.
            over = Array(old[(last + 1)...])
            if old[last] is CloudWelcomeViewController, !(shown.last is CloudWelcomeViewController) { over = Array(over.drop { $0 is CloudSignInStep }) }
        }
        let stack = base + shown + over
        placed = shown
        floor = base.last
        guard stack != old else { return }
        if base.isEmpty, let first = stack.first, let was = old.first, first !== was,
           let close = (was as? CloudWaitlistViewController)?.close ?? was.navigationItem.leftBarButtonItem {
            if let waitlist = first as? CloudWaitlistViewController { waitlist.close = close } else { first.navigationItem.leftBarButtonItem = close }
        }
        let moves = stack.last !== old.last
        let animated = moves && navigation.view.window != nil
        if moves { navigation.view.window?.endEditing(true) }
        navigation.setViewControllers(stack, animated: animated)
    }

    /// `controller` left the stack: popped, it is Back to the model; a
    /// stack swapped whole takes the flow off screen, signing nobody out.
    func left(_ controller: UIViewController) {
        guard shown.last === controller, let navigation = attached, !navigation.viewControllers.contains(controller) else { return }
        let under = placed.firstIndex(of: controller).flatMap { $0 > 0 ? placed[$0 - 1] : floor }
        guard let under, navigation.topViewController === under else { return offScreen() }
        // A chat with no other servers, left once its Complete failed: the model's Back would sign out. Opened again, it is the chat.
        if let chat = controller as? CloudOnboardingChatViewController, !chat.offersBack { return offScreen() }
        popping = true
        for _ in 0..<3 where shown.last === controller { send(.back) }
        popping = false
        if case .signedOut = screen { return offScreen() }
        arrange()
    }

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
            let servers = home.servers.filter { $0.origin != nil }.map { CloudFlowServer($0) }
            let chats = servers.filter { $0.server.onboardingChatOpen == true }
            return (.home(Model.Home(waitlist: home.serverWaitlist ?? false, servers: servers, chat: home.onboardingChat ?? false, chats: chats,
                                     account: home.account)), nil)
        } catch CloudAccountError.signInRequired {
            return (.expired, nil)
        } catch {
            return (.failed, error)
        }
    }

    func create(_ name: String, idempotencyKey: String) async -> Answer {
        if let creates { return await creates(name) }
        guard let account = CloudScreens.account else { return (.expired, nil) }
        let form = shown.last as? CloudCreateViewController
        let asked = Date()
        do {
            let server = try await account.create(name, idempotencyKey: idempotencyKey)
            guard account === CloudScreens.account else { throw CancellationError() }
            Analytics.shared.cloudServerCreated(nil, started: asked)
            if let key = CloudScreens.cacheKey(for: server, context: context) {
                OnboardingPresenter.created.insert(key)
                if let form { OnboardingPresenter.serverPictures[key] = await form.picture.jpeg() }
            }
            return (.created(CloudFlowServer(server)), nil)
        } catch {
            Analytics.shared.cloudServerCreated(error, started: asked)
            if case CloudAccountError.signInRequired = error { return (.expired, nil) }
            guard case CloudAccountError.refused(let status, let code, _) = error, (400..<500).contains(status) else { return (.failed, error) }
            return (.rejected(status == 409 || code?.contains("taken") == true ? .taken : .refused), error)
        }
    }

    /// A temporary server for the onboarding chat, or the account's own
    /// whose chat is open. The chat off, or the waitlist's limit: the name
    /// form instead.
    func createChat(idempotencyKey: String) async -> Answer {
        let api: any OnboardingChatAPI
        if let chats { api = chats } else if let account = CloudScreens.account { api = account } else { return (.expired, nil) }
        do {
            return (.created(CloudFlowServer(try await api.createOnboardingChat(idempotencyKey: idempotencyKey))), nil)
        } catch CloudAccountError.signInRequired {
            return (.expired, nil)
        } catch let error as OnboardingChatError {
            return (.rejected(.refused), error)
        } catch CloudAccountError.refused(let status, _, _) where (400..<500).contains(status) {
            return (.rejected(.refused), nil)
        } catch {
            return (.failed, error)
        }
    }

    func ask(_ server: CloudFlowServer) async -> Answer {
        if let asks { return await asks(server) }
        do {
            // A kept server's sign-in ending is not the account's: never `expired`.
            if let kept = server.kept { return (.admitted(try await context.account.agentConnections.access(kept), .kept(kept)), nil) }
            guard let account = CloudScreens.account else { return (.expired, nil) }
            let admission = try await account.admission(to: server.server)
            guard account === CloudScreens.account else { throw CancellationError() }
            return (.admitted(admission.access, .token(admission.token.0, admission.token.1)), nil)
        } catch CloudAccountError.signInRequired where server.kept == nil {
            return (.expired, nil)
        } catch {
            if server.kept == nil { joinFailed(error, server) }
            return (.failed, error)
        }
    }

    func enter(_ server: CloudFlowServer, with pass: CloudFlowPass) async -> Answer {
        guard case .token(let access, let grant) = pass else {
            entered[server.server.id] = server.kept
            return (.ready, nil)
        }
        do {
            guard let controller = shown.last else { throw CloudScreens.NameNeeded() }
            let owner = CloudScreens.account
            let saved = try await CloudScreens.enter(server.server, access: access, grant: grant, context: context, on: controller, makeFlow: makeFlow)
            guard owner === CloudScreens.account else { throw CancellationError() }
            entered[server.server.id] = saved.id
            if saved.added, let key = CloudScreens.cacheKey(for: server.server, context: context), OnboardingPresenter.created.remove(key) == nil {
                Analytics.shared.cloudServerJoined(connection: saved.id, invite: invited == server.server.id)
            }
            return (.ready, nil)
        } catch {
            joinFailed(error, server)
            return (.failed, error)
        }
    }

    /// Joining `server` failed, past the person leaving it (its profile
    /// left unsaved, the flow gone).
    private func joinFailed(_ error: any Error, _ server: CloudFlowServer) {
        if error is CloudScreens.NameNeeded || error is CancellationError { return }
        if let key = CloudScreens.cacheKey(for: server.server, context: context), OnboardingPresenter.created.contains(key) { return }
        Analytics.shared.cloudServerJoinFailed(error, invite: invited == server.server.id)
    }

    func keep(_ server: CloudFlowServer, with pass: CloudFlowPass, email: String?) async -> Answer {
        guard case .token(let access, let grant) = pass else { return (.ready, nil) }
        let accounts = context.account
        let owner = CloudScreens.account
        do {
            guard let origin = server.server.origin else { throw ServerSignInError.invalidURL }
            let signedIn = try await makeFlow(origin).signedInWaitlisted(access: access, grant: grant)
            guard owner === CloudScreens.account else { throw CancellationError() }
            let id = try await accounts.addServer(signedIn, open: false, waitlisted: true, owner: owner, serverID: server.server.id).id
            guard owner === CloudScreens.account else { throw CancellationError() }
            entered[server.server.id] = id
            OnboardingCache.keepTitle(server.server.shownTitle, for: id)
            CloudScreens.waitlistEmails[accounts.agentConnections.membership(for: id) == nil ? signedIn.origin.value : id] = email
            return (.ready, nil)
        } catch {
            return (.failed, error)
        }
    }

    private func open(_ server: CloudFlowServer) {
        let context = context
        guard let top = navigation?.topViewController ?? shown.last else { return }
        guard let id = entered[server.server.id] else { return CloudScreens.finish(from: top, opened: false) }
        if server.kept != nil {
            let own = top.navigationController ?? top
            guard own.presentingViewController != nil else { return HomeAnnouncements.open(id, context: context) }
            return own.dismiss(animated: true) { HomeAnnouncements.open(id, context: context) }
        }
        Task {
            if (try? await CloudScreens.open(id, context: context, from: top)) == nil { CloudScreens.finish(from: top, opened: false) }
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
}

private extension CloudFlowDriver.Model.Screen {
    var home: CloudFlowDriver.Model.Home? {
        switch self {
        case .list(let home, _), .naming(let home, _), .creating(let home, _, _), .creatingChat(let home, _), .chatting(let home, _): home
        case .connecting(let home, _, _), .entering(let home, _, _), .keeping(let home, _, _), .failed(let home, _), .reserved(let home, _, _), .banned(let home, _): home
        default: nil
        }
    }
}
/// A chat's API with no account under it: the session ended.
private struct SignedOutChats: OnboardingChatAPI {
    func createOnboardingChat(idempotencyKey: String) async throws -> CloudServer { throw CloudAccountError.signInRequired }
    func onboardingChat(_ server: String, after cursor: String?, wait: Int) async throws -> OnboardingChatRead { throw CloudAccountError.signInRequired }
    func sendOnboardingChat(_ server: String, replyTo: String, reply: OnboardingChatReply) async throws -> OnboardingChatRead { throw CloudAccountError.signInRequired }
    func completeOnboardingChat(_ server: String) async throws -> CloudServer { throw CloudAccountError.signInRequired }
    func onboardingChatMedia(_ server: String, digest: String) async throws -> Data { throw CloudAccountError.signInRequired }
}
#endif
