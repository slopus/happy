#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// A flow that adds an account and ends by opening it, or (onboarding's
/// Exit) leaves one for another: the coordinator puts the new account's
/// root in place under it, then dismisses it if it was presented, or
/// dissolves into the new root if it was pushed. The flow doesn't dismiss
/// or pop itself once the account it added is open.
@MainActor
protocol AccountAddingFlow: UIViewController {}

/// Owns the window's navigation stack and swaps its root when the account
/// signs in or out. Deep links (`happy://terminal?…`) land here too.
@MainActor
public final class AppCoordinator {
    public let window: UIWindow
    public let context: AppContext
    private lazy var navigation = BrowserNavigationController(context: context)
    /// The window's root: the stack alone on an iPhone; on an iPad the
    /// split view, whose columns or compact stack hold it (docs/IPAD.md).
    private lazy var shell = ShellViewController(context: context, phone: navigation)
    /// The session the root was built for; nil while signed out, unset
    /// before the first state arrives.
    private var shownSession: ObjectIdentifier??
    private var shownServerConfirmationID: AccountSummary.ID?
    private var shownAgentConnectionID: String?
    /// A link from outside, waiting for the stored accounts.
    private var pendingLink: String?
    /// An entity or file link from outside, waiting for the stored accounts.
    private var pendingInstanceLink: String?
    /// A Happy Cloud link (an invite, the servers), waiting for the stored accounts.
    private var pendingCloudLink: CloudLink?
    /// Links a screen hands over to open as links from outside open (`openHappyLink`).
    private var linkRequests: NSObjectProtocol?
    /// What an instance link opens once its connection is home. `pushed`:
    /// a tapped push's agent rather than a link's.
    private var instanceTarget: (connection: String, link: HappyLink, pushed: Bool)?
    /// The Happy Cloud server on screen that turned its account away, and
    /// its screen over home while it is up (`showServerAccess`).
    private struct Refusal: Equatable { let id: String; let access: CloudServer.Access }
    private var shownRefusal: Refusal?
    private weak var accessScreen: UIViewController?
    /// A tapped push's agent that home doesn't list, being asked for on
    /// its server (`openPushedAgent`).
    private var pushedAgent: (round: Int, task: Task<Void, Never>, watches: [Watch])?
    private var pushedAgentRounds = 0
    /// The session a tapped notification named, until a signed-in home can
    /// open it.
    private var notificationSessionID: String?
    /// A tapped Happy Cloud push, waiting for the stored connections.
    private var notificationPush: CloudPushNotification?
    private var accountRestored = false
    private var backgrounded = false
    private var switchingForNotification = false
    private var lookingUpNotification = false
    /// Decides the language of the screens about to be built, holding the
    /// window's touches meanwhile; a newer root replaces a pending one.
    private let language: ScreensLanguage

    public init(window: UIWindow, context: AppContext) {
        self.window = window
        self.context = context
        language = ScreensLanguage(holding: window)
    }

    public func start() {
        ThemeController.apply(from: context, to: window)
        window.rootViewController = shell
        window.tintColor = UIColor(Palette.headerTint)
        window.makeKeyAndVisible()
        context.account.onChange = { [weak self] state in
            self?.show(state)
        }
        linkRequests = NotificationCenter.default.addObserver(forName: Self.openLinkRequested, object: window, queue: .main) { [weak self] note in
            let invite = note.userInfo?["invite"] as? CloudInviteLink
            let text = note.userInfo?["link"] as? String
            MainActor.assumeIsolated {
                if let invite { self?.open(.invite(invite)) }
                else if let text {
                    self?.pendingInstanceLink = text
                    self?.openPendingInstanceLink()
                }
            }
        }
        // language.tsx reloads the app after a new language; here the
        // screens are built again in it, from the root, as a reload leaves
        // them.
        language.takeChoices { [weak self] changed in self?.languageChosen(changed: changed) }
        // A stored account flips to signed in before restore() starts
        // syncing, so home appears without a flash of Welcome; without one,
        // Welcome appears as soon as restore() finds nothing.
        // Where a computer is a home of its own, the profile chosen last
        // opens; with none, a paired computer rather than Welcome.
        let v2 = Preference(variant: context.variant)
        context.account.fallsBackToAgentConnection = true
        Analytics.shared.follow(context.account)
        Task { @MainActor [weak self] in
            guard let account = self?.context.account else { return }
            // The Happy account's filter showed a computer's V2: that
            // computer is home now, from the first screen.
            await account.restore(openingAgentConnection: v2.takeFilterChoice(), preferred: v2.agentConnectionID)
            // Analytics waits for every signed-in account's opt-out, read off the main thread.
            Task { await Analytics.shared.accountsRestored() }
            self?.show(account.state)
            self?.accountRestored = true
            self?.openPendingLink()
            self?.openPendingInstanceLink()
            self?.openPendingCloudLink()
            self?.openNotificationSession()
            self?.openNotificationAgent()
        }
    }

    /// Opens the session a tapped notification names (`app/_layout.tsx`
    /// `handleNotificationResponse`, then `navigateToSession`). A session in
    /// another signed-in account's store switches to that account first;
    /// one in no store opens in the active account, as happy-app navigates
    /// regardless. A tap that launched the app waits for the stored account.
    public func openSession(fromNotification sessionId: String) {
        notificationSessionID = sessionId
        openNotificationSession()
    }

    private func openNotificationSession() {
        guard let sessionId = notificationSessionID else { return }
        let account = context.account
        // A root being decided opens it once it is in.
        guard !language.isDeciding else { return }
        guard let active = account.session, shell.stack.first is LegacyHomeViewController else {
            // Signed out once restored: there is nothing to open it in.
            if accountRestored, account.session == nil { notificationSessionID = nil }
            return
        }
        guard !lookingUpNotification else { return }
        lookingUpNotification = true
        Task { @MainActor [weak self] in
            let owner: AccountSummary.ID?
            do { owner = try await account.accountHoldingSession(sessionId) }
            catch { owner = nil } // Keep the active-account fallback on lookup failure.
            guard let self else { return }
            self.lookingUpNotification = false
            guard self.notificationSessionID == sessionId,
                  account.session === active,
                  !self.language.isDeciding,
                  self.shell.stack.first is LegacyHomeViewController else {
                self.openNotificationSession()
                return
            }
            if let owner, owner != active.keys.anonID {
                // restore() holds the account controller through the first sync,
                // so the switch waits for it. show() opens the session once the
                // owner's home is the root.
                guard self.accountRestored, !self.switchingForNotification else { return }
                self.switchingForNotification = true
                Task { @MainActor [weak self] in
                    do {
                        try await account.switchAccount(to: owner)
                    } catch {
                        if self?.notificationSessionID == sessionId {
                            self?.notificationSessionID = nil
                            self?.showNotificationSession(sessionId)
                        }
                    }
                    self?.switchingForNotification = false
                }
                return
            }
            self.notificationSessionID = nil
            self.showNotificationSession(sessionId)
        }
    }

    /// Home, then the chat. Nothing changes when that chat is already on top.
    private func showNotificationSession(_ sessionId: String) {
        let open = { [weak self] in
            guard let self else { return }
            // Another root began meanwhile: it opens the chat once it is in.
            guard !self.language.isDeciding else {
                if self.notificationSessionID == nil { self.notificationSessionID = sessionId }
                return
            }
            guard let session = self.context.account.session,
                  let home = self.shell.stack.first as? LegacyHomeViewController else { return }
            if let chat = self.shell.topViewController as? LegacyChatViewController, chat.sessionId == sessionId { return }
            self.shell.presentedViewController?.dismiss(animated: false)
            let chat = Screens.make(.session(id: sessionId), context: self.context, session: session)
            self.shell.setStack([home, chat], animated: true)
        }
        // A new root may still be animating in after an account switch.
        if let transition = shell.stackTransition {
            transition.animate(alongsideTransition: nil) { _ in open() }
        } else {
            open()
        }
    }

    /// Opens the chat of the agent a tapped Happy Cloud push names, on the
    /// connection signed in to its server as the member it was sent to
    /// (`CloudPushNotification.connection`), switched to first. With no
    /// such connection nothing opens, and nothing shown is put away. A tap
    /// that launched the app waits for the stored connections.
    public func openAgent(fromNotification push: CloudPushNotification) {
        notificationPush = push
        openNotificationAgent()
    }

    private func openNotificationAgent() {
        guard accountRestored, let push = notificationPush, shell.topViewController != nil else { return }
        let connections = context.account.agentConnections
        guard let id = push.connection(in: connections.accounts, member: { connections.pushMember(for: $0) }, open: connections.activeID) else {
            notificationPush = nil
            return
        }
        // Already in that chat: a second copy over it would only add a step back.
        if case .agentConnection(let shown) = context.account.state, shown.id == id, shell.presentedViewController == nil,
           let chat = shell.topViewController as? ChatViewController, chat.shownAgentId == push.agentId {
            notificationPush = nil
            return
        }
        guard clearedForLink(then: { [weak self] in self?.openNotificationAgent() }) else { return }
        notificationPush = nil
        open(HappyLink(.reference(HappyLink.Reference(kind: .agent, id: push.agentId))), onConnection: id, pushed: true)
    }

    /// Foreground/background, for the server's push suppression.
    public func appStateChanged(active: Bool) {
        Task { await context.account.agentConnections.setForeground(active) }
        // Back from the background: what the store and RevenueCat say now (launch asks on its own).
        if active, backgrounded { Offers.shared.foreground() }
        backgrounded = !active
        guard let session = context.account.session else { return }
        Task { await session.sendAppState(active ? "active" : "background") }
    }

    /// Opens a Happy link from outside the app, routed as a scanned code
    /// is (`HappyScan`). One that arrives before the stored accounts are
    /// read waits for them. A relay link asks first: a link can come from
    /// anywhere, and answering it hands a computer an account; an agent's
    /// link asks through its pairing screen.
    @discardableResult
    public func open(_ url: URL) -> Bool {
        // A sign-in's redirect belongs to its browser session, which takes
        // it before iOS opens the app; a stray one opens nothing.
        if OAuthRedirect.isCallback(url) { return true }
        // Google's redirect (its reversed client ID's scheme) goes to its
        // sign-in, which usually takes it in its own session first.
        if CloudGoogle.handle(url) { return true }
        // A Happy Cloud link: an invite, in either form
        // (`https://<web>/join#…`, `happy://cloud/join#…`), opens on its
        // invite; `happy://cloud/servers` on the account's servers. Both
        // stay in the app, Settings' Happy Cloud switch on or off; a newer
        // one takes the place of one still waiting or on screen.
        if let link = CloudLink(url: url) {
            open(link)
            return true
        }
        let text = url.absoluteString
        guard HappyCode(text) != .notHappy else {
            // An entity or file link: opened only on the installation it names.
            guard InstanceLinkRoute.route(text, connections: [], active: nil) != .notALink else { return false }
            pendingInstanceLink = text
            openPendingInstanceLink()
            return true
        }
        pendingLink = text
        openPendingLink()
        return true
    }

    /// A Happy Cloud link, from outside the app or (an invite) met inside
    /// it (a message, a document, the app's browser: `openCloudInvite`),
    /// on the one path, held in memory only. A consent given on an invite
    /// already open ends here, before anything moves.
    private func open(_ link: CloudLink) {
        CloudScreens.pendingJoin = nil
        pendingCloudLink = link
        openPendingCloudLink()
    }

    /// The Cloud flow over whatever is shown, as the account menu's
    /// Connect opens it: on the invite, which is shown before any sign-in;
    /// or, for `happy://cloud/servers`, on the account's servers, loaded
    /// then (the one just joined in a browser among them), the welcome
    /// while the account is signed out.
    private func openPendingCloudLink() {
        guard accountRestored, pendingCloudLink != nil, shell.topViewController != nil else { return }
        guard clearedForLink(then: { [weak self] in self?.openPendingCloudLink() }),
              let link = pendingCloudLink, let top = linkHost else { return }
        pendingCloudLink = nil
        AccountAdding.connectToCloud(context: context, from: top, invite: link.invite)
    }

    /// An entity or file link from outside: on the connection whose
    /// installation it names (`InstanceLinkRoute`), switched to first, and
    /// on no other.
    private func openPendingInstanceLink() {
        guard accountRestored, pendingInstanceLink != nil, shell.topViewController != nil else { return }
        guard clearedForLink(then: { [weak self] in self?.openPendingInstanceLink() }),
              let text = pendingInstanceLink, let top = linkHost else { return }
        pendingInstanceLink = nil
        let connections = context.account.agentConnections
        switch InstanceLinkRoute.route(text, connections: connections.accounts, active: connections.activeID) {
        case .notALink:
            break
        case .notOpened:
            Alerts.show(Strings.InstanceLinks.notOpenedTitle, Strings.InstanceLinks.notOpened, on: top)
        case .unknownInstance:
            Alerts.show(Strings.InstanceLinks.unknownTitle, Strings.InstanceLinks.unknown, on: top)
        case .open(let id, let link):
            open(link, onConnection: id)
        }
    }

    /// `link` on the connection `id`, which becomes the one shown first.
    private func open(_ link: HappyLink, onConnection id: String, pushed: Bool = false) {
        stopPushedAgent()
        instanceTarget = (id, link, pushed)
        if case .agentConnection(let shown) = context.account.state, shown.id == id { return openInstanceTarget() }
        let account = context.account
        Task { @MainActor [weak self] in
            do {
                if !account.showsAgentConnections { await account.setShowsAgentConnections(true) }
                try await account.switchAccount(to: id)
            } catch {
                self?.instanceTarget = nil
                if let top = self?.linkHost { Alerts.show(Strings.InstanceLinks.unknownTitle, error.localizedDescription, on: top) }
            }
        }
    }

    /// The linked entity, pushed over its connection's home once that is
    /// the root. An artifact, a conversation or a settings page opens;
    /// anything else (a workspace, a file, a service) shows that
    /// connection's home.
    private func openInstanceTarget() {
        guard instanceTarget != nil else { return }
        // A switch from a deeper screen swaps the stack with an animation, and
        // until it ends the stack still starts with the screen that is
        // leaving: the new home is the root only then.
        if let transition = shell.stackTransition {
            transition.animate(alongsideTransition: nil) { [weak self] _ in self?.openInstanceTarget() }
            return
        }
        guard let target = instanceTarget, case .agentConnection(let shown) = context.account.state, shown.id == target.connection,
              shell.agentHome != nil, let session = Session.session(for: target.connection, context: context) else { return }
        instanceTarget = nil
        shell.presentedViewController?.dismiss(animated: false)
        if case .settings(let page) = target.link.target, let top = shell.topViewController {
            return SettingsLinks.open(page, options: target.link.providerOptions, session: session, from: top)
        }
        guard case .reference(let reference) = target.link.target, let navigation = shell.topViewController?.navigationController else { return }
        switch reference.kind {
        case .artifact:
            var artifact = Artifact(id: reference.id, version: reference.version ?? 1, type: "", title: "", followsLatest: reference.version == nil)
            artifact.pinned = reference.version != nil
            navigation.openArtifact(artifact, session: session, on: navigation)
        case .agent:
            if target.pushed, !session.lists(agent: reference.id) {
                return openPushedAgent(reference.id, session: session, connection: target.connection)
            }
            let row = session.snapshot.allRows.first { ($0.kind == .space || $0.kind == .session) && $0.agentId == reference.id }
            navigation.pushViewController(ChatViewController(session: session, agentId: reference.id, title: row?.label ?? "", spaceId: row?.spaceId, intro: nil), animated: true)
        default:
            break
        }
    }

    /// A tapped push's agent that home doesn't list. A push is taken from
    /// whoever holds the relay token, and one shown a while ago may name an
    /// agent since gone, so its server is asked (`PushedAgent`). Its chat
    /// opens once the server says it is there, or its row comes (home read
    /// after the tap, from a closed app), or the server says neither in
    /// time. It never opens once the server says it has no such agent and
    /// home has been read without it: home stays as it is, with no
    /// nameless empty chat over it.
    private func openPushedAgent(_ agentId: String, session: Session, connection: String) {
        stopPushedAgent()
        pushedAgentRounds += 1
        let round = pushedAgentRounds
        var gone = false
        let heard: (_ answer: PushedAgent.Answer?, _ last: Bool) -> Void = { [weak self, weak session] answer, last in
            guard let self, let session, pushedAgent?.round == round else { return }
            var title: String?
            switch answer {
            case .there(let name)?: title = name
            case .unknown?: break
            case .gone?, nil:
                if answer == .gone { gone = true }
                if !session.lists(agent: agentId) {
                    // Said gone, and home read without it (or never read in time): nothing opens.
                    if gone, last || session.homeRead { stopPushedAgent() }
                    return
                }
            }
            stopPushedAgent()
            guard case .agentConnection(let shown) = context.account.state, shown.id == connection else { return }
            // Opened by hand meanwhile.
            if let chat = shell.topViewController as? ChatViewController, chat.shownAgentId == agentId, shell.presentedViewController == nil { return }
            shell.presentedViewController?.dismiss(animated: false)
            guard let navigation = shell.topViewController?.navigationController else { return }
            let row = session.snapshot.allRows.first { ($0.kind == .space || $0.kind == .session) && $0.agentId == agentId }
            navigation.pushViewController(ChatViewController(session: session, agentId: agentId, title: row?.label ?? title ?? "", spaceId: row?.spaceId, intro: nil), animated: true)
        }
        let client = session.client
        let task = Task { @MainActor in
            let started = ContinuousClock.now
            let answer = await PushedAgent.ask(agentId, client: client)
            guard !Task.isCancelled else { return }
            heard(answer, false)
            guard answer == .gone else { return }
            // Home not read yet: its row may still come, for so long.
            try? await Task.sleep(until: started + PushedAgent.limit)
            guard !Task.isCancelled else { return }
            heard(.gone, true)
        }
        pushedAgent = (round, task, [])
        // Each calls back at once with what is there now: nothing is, or this was never reached.
        let watches = [session.watchHome { _ in heard(nil, false) }, session.watch { _ in heard(nil, false) }]
        if pushedAgent?.round == round { pushedAgent?.watches = watches } else { watches.forEach { $0.invalidate() } }
    }

    private func stopPushedAgent() {
        guard let waiting = pushedAgent else { return }
        pushedAgent = nil
        waiting.task.cancel()
        waiting.watches.forEach { $0.invalidate() }
    }

    private func openPendingLink() {
        guard accountRestored, pendingLink != nil, shell.topViewController != nil else { return }
        guard clearedForLink(then: { [weak self] in self?.openPendingLink() }),
              let text = pendingLink, let top = linkHost else { return }
        pendingLink = nil
        let route = HappyScan.route(text, intent: .connect, context: context)
        Task { @MainActor in
            switch route {
            case .connectComputer, .confirmConnectComputer, .connectComputerSwitching, .newAccountForComputer, .linkDevice:
                let terminal = if case .linkDevice = route { false } else { true }
                // Names the account the computer gets, when one here takes it.
                guard await Alerts.confirm(
                    terminal ? Strings.Modals.authenticateTerminal : Strings.SettingsAccount.linkNewDevice,
                    HappyScan.confirmation(for: route, context: context),
                    confirmTitle: Strings.Common.continueAction,
                    on: top
                ) else { return }
            case .connectAgent, .signInToServer, .problem:
                break
            }
            await HappyScan.open(text, intent: .connect, context: context, on: top, start: .openedLink)
        }
    }

    /// Swaps the root only when the account changes. While signed in, home
    /// stays the root and swaps its own content, so screens pushed over it
    /// stay put when a computer arrives.
    private func show(_ state: AccountController.State) {
        // Each account keeps its own theme; logout clears it to adaptive.
        ThemeController.apply(from: context, to: window)
        let session: AccountSession?
        if case .signedIn(let value) = state { session = value } else { session = nil }
        let identity = session.map(ObjectIdentifier.init)
        let pending = context.account.pendingServerConfirmation
        let agentConnectionID = context.account.agentConnections.activeID
        // A call is bound to the connection on screen, else to the signed-in Happy account.
        CallController.shared.connectionDidChange(to: agentConnectionID ?? session.map(CallController.binding))
        showServerAccess()
        if let shownSession, shownSession == identity, shownServerConfirmationID == pending?.id, shownAgentConnectionID == agentConnectionID { return }
        let animated = shownSession != nil
        shownSession = .some(identity)
        shownServerConfirmationID = pending?.id
        shownAgentConnectionID = agentConnectionID
        requestRoot(session: session, pending: pending, animated: animated)
    }

    /// The Happy Cloud server on screen turned its account away, banned
    /// (`AgentConnections.refusals`; a waitlisted one is never the one on
    /// screen, `AgentConnections.waitlisted`): its screen over home, the
    /// one joining shows, asked again (`AgentConnections.access`) until it
    /// lets the account in, which puts it away and connects. Back to
    /// servers puts it away for Happy Cloud's servers, until the server
    /// says something else; another account on screen puts it away too.
    /// The account stays signed in throughout.
    private func showServerAccess() {
        let connections = context.account.agentConnections
        let refusal = connections.activeID.flatMap { id in
            connections.signedOut(id) ? nil : connections.refusals[id].flatMap { $0 == .banned ? Refusal(id: id, access: $0) : nil }
        }
        guard refusal != shownRefusal else { return }
        shownRefusal = refusal
        let present = { [weak self] in
            guard let self, let refusal, self.shownRefusal == refusal else { return }
            let screen = CloudServerAccessViewController(context: context, access: refusal.access, check: {
                try await connections.access(refusal.id)
            }, answered: { [weak self] _, _ in
                self?.showServerAccess()
            }, back: { [weak self] screen in
                screen.navigationController?.dismiss(animated: true) {
                    guard let self, let top = self.shell.topViewController else { return }
                    AccountAdding.connectToCloud(context: self.context, from: top)
                }
            })
            let navigation = CloudAccessNavigationController(rootViewController: screen)
            navigation.modalPresentationStyle = .fullScreen
            accessScreen = navigation
            var host: UIViewController = shell
            while let next = host.presentedViewController, !next.isBeingDismissed { host = next }
            host.present(navigation, animated: true)
        }
        if let shown = accessScreen, shown.presentingViewController != nil {
            accessScreen = nil
            shown.dismiss(animated: true) { present() }
        } else {
            present()
        }
    }

    /// The account's root in the account's language (text/index.ts at
    /// launch), decided and decoded off the main thread before it is built.
    /// The account's root is installed whatever the decision; in the
    /// language in use when the account's can't be decided.
    private func requestRoot(session: AccountSession?, pending: AccountSummary?, animated: Bool) {
        // Read here, on main; the account's settings are read off it.
        let deviceLanguages = Locale.preferredLanguages
        language.request(
            for: session,
            resolve: { await Self.resolvedLanguage(for: session, deviceLanguages: deviceLanguages) },
            install: { [weak self] in self?.install(session: session, pending: pending, animated: animated) }
        )
    }

    /// The window's screens again, from the root, in the language the
    /// Language page chose; nothing else changes. Only ever for the account
    /// the screens are now: a choice made in another's never gets here
    /// (`ScreensLanguage.choose`).
    private func languageChosen(changed: Bool) {
        guard changed else {
            // A notification's chat waited for this.
            openNotificationSession()
            return
        }
        install(session: context.account.session, pending: context.account.pendingServerConfirmation, animated: false)
    }

    /// The account's `preferredLanguage` and the device's languages, as
    /// text/index.ts resolves them; the device's alone while signed out, or
    /// when the account's settings don't answer within a second.
    private nonisolated static func resolvedLanguage(for session: AccountSession?, deviceLanguages: [String]) async -> String {
        var preferred: String?
        if let settings = session?.settingsFeed {
            preferred = await withTaskGroup(of: String??.self) { group in
                group.addTask {
                    for await snapshot in settings.snapshots() { return .some(AccountSettings(snapshot).preferredLanguage) }
                    return nil
                }
                group.addTask {
                    try? await Task.sleep(for: .seconds(1))
                    return nil
                }
                let first = await group.next() ?? nil
                group.cancelAll()
                return first ?? nil
            }
        }
        return AppLanguage.resolve(preferred: preferred, deviceLanguages: deviceLanguages)
    }

    private func install(session: AccountSession?, pending: AccountSummary?, animated: Bool) {
        // A swipe back under way (from settings, say) ends first.
        if let transition = shell.stackTransition {
            transition.animate(alongsideTransition: nil) { [weak self] _ in self?.install(session: session, pending: pending, animated: animated) }
            return
        }
        let root: UIViewController
        if let direct = context.account.agentConnections.active {
            root = AgentHomeViewController(context: context, id: direct.id)
        } else if let pending {
            root = AccountServerConfirmationViewController(context: context, account: pending)
        } else if let session {
            root = LegacyHomeViewController(context: context, session: session)
        } else {
            // Nothing paired or signed in: the first screen, whose Start
            // scans any code.
            root = StartViewController(context: context)
        }
        // V2' settings stays on top while the profile it chose
        // takes over underneath. Anything presented goes with the old root,
        // and so does settings once a flow pushed over it or presented from
        // it (pairing, signing in, signing out) caused the change.
        let current = shell.stack
        let settings = current.count == 2 ? current.last as? SettingsViewController : nil
        // A confirmation already going counts as gone.
        let presented = shell.presentedViewController.flatMap { $0.isBeingDismissed ? nil : $0 }
        let kept = settings.flatMap { settings in
            presented == nil && (context.account.agentConnections.active != nil || session != nil) ? settings : nil
        }
        // A flow that added this account, full screen over the old home,
        // goes away over the new one: the old home is never seen between.
        let addingFlow = presented.flatMap { $0 is AccountAddingFlow ? $0 : nil }
        if addingFlow == nil { shell.presentedViewController?.dismiss(animated: false) }
        // One pushed on the stack ends as a switch does, in a dissolve, not
        // a push forward.
        let pushedFlow = presented == nil && current.last is AccountAddingFlow
        let stack = [root] + [kept].compactMap { $0 }
        if let addingFlow {
            UIView.performWithoutAnimation {
                shell.setStack(stack, animated: false)
                shell.view.layoutIfNeeded()
            }
            addingFlow.dismiss(animated: animated)
        } else if animated, kept == nil, current.count == 1 || shell.isExpanded || pushedFlow, shell.view.window != nil {
            // Beside the sidebar, the whole split dissolves into the new
            // account's: its home in the sidebar, nothing open beside it.
            // Home itself on screen: the new one dissolves in where it is, so
            // the header and the toolbar stay put and only what's in them
            // changes. A push here read as going somewhere, not as switching.
            UIView.transition(with: shell.crossfadeView, duration: Self.rootCrossfade, options: [.transitionCrossDissolve, .allowUserInteraction]) {
                UIView.performWithoutAnimation {
                    self.shell.setStack(stack, animated: false)
                    self.shell.view.layoutIfNeeded()
                }
            }
        } else {
            // Under settings it swaps unseen; from deeper, back to the new home.
            shell.setStack(stack, animated: animated && kept == nil)
            // Unseen, it is still whole: a root under another screen loads
            // its view only once back or the edge swipe starts, so the bar
            // items it sets then (the account switcher, settings) come in
            // after the bar's transition has begun, and only show once it
            // ends. Loaded now, home fills its bar and list while it waits.
            if kept != nil { root.loadViewIfNeeded() }
        }
        NotificationCenter.default.post(name: Self.rootDidChange, object: window)
        openPendingLink()
        openPendingInstanceLink()
        openPendingCloudLink()
        openNotificationSession()
        openNotificationAgent()
        openInstanceTarget()
    }

    /// Posted, with the window as its object, once an account's screens
    /// are its root. Whatever was shown over the old ones went with them,
    /// so a flow that changed the account says what it did after this.
    static let rootDidChange = Notification.Name("AppCoordinator.rootDidChange")

    /// Posted by a screen, with its window as the object and the link as
    /// `userInfo["link"]`, for a Happy link to open as one from outside
    /// does (`openHappyLink`); or a Happy Cloud invite link, already read,
    /// as `userInfo["invite"]` (`openCloudInvite`).
    static let openLinkRequested = Notification.Name("AppCoordinator.openLinkRequested")

    /// How long one home takes to dissolve into the next on a switch. A
    /// dissolve is already the reduced-motion form, so it stays.
    static let rootCrossfade: TimeInterval = 0.28

    /// Where a link from outside opens: on top of the window's stack, once
    /// `clearedForLink` has put away anything over it.
    private var linkHost: UIViewController? {
        shell.presentedViewController?.dismiss(animated: false)
        return shell.topViewController
    }

    /// True when nothing is shown over the stack. Otherwise it (a QR sheet,
    /// a scanner, an alert, an open ⋯ menu) is put away, animated, and
    /// `then` runs once it has gone. A menu dismissed without its animation
    /// went on animating after the pairing push had taken its bar button
    /// away, and UIKit stopped the app (SIGTRAP in
    /// `-[_UIContextMenuPresentation dismiss]`, a link arriving while the
    /// install screen's ⋯ was open).
    private func clearedForLink(then: @escaping @MainActor () -> Void) -> Bool {
        guard let presented = shell.presentedViewController else { return true }
        if presented.isBeingDismissed {
            if let coordinator = presented.transitionCoordinator {
                coordinator.animate(alongsideTransition: nil) { _ in then() }
            } else {
                DispatchQueue.main.async { then() }
            }
            return false
        }
        shell.dismiss(animated: true) { then() }
        return false
    }

    /// The title of happy-app's UIKit headers (react-native-screens 4.22.0
    /// RNSScreenStackHeaderConfig.mm 41, 480-505): `headerTitleStyle`'s
    /// IBMPlexSans-SemiBold at the default 17, made with `scaleMultiplier`
    /// 1, so it never scales; a font and a colour, nothing more. Screens
    /// with happy-app's own header (Header.tsx, OnboardingHeader) draw a
    /// 16pt title view instead.
    static var nativeTitleAttributes: [NSAttributedString.Key: Any] {
        [
            .font: LegacyFonts.font(.semiBold, size: TextStyles.nativeHeaderTitle.size),
            .foregroundColor: UIColor(Palette.headerTint),
        ]
    }

    /// Clear, over each screen's own background (`HeaderBar`).
    static func applyAppearance(to bar: UINavigationBar) {
        HeaderBar.apply(to: bar)
    }
}
#endif
