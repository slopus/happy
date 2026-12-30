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
    /// How many Happy Cloud links have come, and how many of them `lists`
    /// were read after, so answer.
    private var cloudLinks = 0
    private var answeredCloudLinks = 0
    /// Links a screen hands over to open as links from outside open (`openHappyLink`).
    private var linkRequests: NSObjectProtocol?
    /// What an instance link opens once its connection is home.
    private var instanceTarget: (connection: String, link: HappyLink)?
    /// The Happy Cloud server on screen that turned its account away, and
    /// its screen over home while it is up (`showServerAccess`).
    private struct Refusal: Equatable { let id: String; let access: CloudServer.Access }
    private var shownRefusal: Refusal?
    private weak var accessScreen: UIViewController?
    /// The session a tapped notification named, until a signed-in home can
    /// open it.
    private var notificationSessionID: String?
    /// A tapped Happy Cloud push, waiting for the stored connections.
    private var notificationPush: CloudPushNotification?
    private var notificationChannel: NotificationRouting.MessagingTarget?
    private var switchingForChannel = false
    private var accountRestored = false
    /// The subscription's link to a Happy account: the servers it goes
    /// through, and its picker (`SubscriptionServerViewController`).
    private var linkAccounts: AccountsObservation?
    private var linkObservation: SubscriptionObservation?
    private var backgrounded = false
    private var switchingForNotification = false
    private var lookingUpNotification = false
    /// What agents may do in the app, for the server on screen (`followClientTools`).
    private var clientTools: ClientToolScreens?
    /// Decides the language of the screens about to be built, holding the
    /// window's touches meanwhile; a newer root replaces a pending one.
    private let language: ScreensLanguage
    /// The accounts' lists the root with no server open was decided by.
    private var lists = Landing.Lists()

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
        KeyboardHeightWatch.shared.start(in: window)
        context.account.onChange = { [weak self] state in
            self?.show(state)
        }
        linkRequests = NotificationCenter.default.addObserver(forName: Self.openLinkRequested, object: window, queue: .main) { [weak self] note in
            let invite = note.userInfo?["invite"] as? CloudInviteLink
            let text = note.userInfo?["link"] as? String
            MainActor.assumeIsolated {
                Landing.superseded()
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
        context.account.agentConnections.openingAgent = { [weak self] id in self?.openingAgent(on: id) }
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
            self?.startSubscriptionLink()
            // Kept waitlisted servers asked, quietly: one let in is announced on home.
            if let context = self?.context { HomeAnnouncements.recheck(context: context) }
            self?.openPendingLink()
            self?.openPendingInstanceLink()
            self?.openPendingCloudLink()
            self?.openNotificationSession()
            self?.openNotificationAgent()
            self?.openNotificationChannel()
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

    public func openChannel(fromNotification target: NotificationRouting.MessagingTarget) {
        notificationChannel = target
        openNotificationChannel()
    }

    private func openNotificationChannel() {
        guard accountRestored, !language.isDeciding, let target = notificationChannel else { return }
        let account = context.account
        let connections = account.agentConnections
        guard let destination = target.connection(in: connections.accounts, userId: { connections.userId(for: $0) }, open: connections.activeID) else {
            notificationChannel = nil
            return
        }
        if case .agentConnection(let active) = account.state, active.id == destination {
            guard let home = shell.agentHome, home.connectionID == active.id,
                  let session = Session.session(for: active.id, context: context) else { return }
            notificationChannel = nil
            if let shown = shell.topViewController as? ChannelViewController, shown.channelId == target.channelId { return }
            shell.presentedViewController?.dismiss(animated: false)
            shell.setStack([home, ChannelViewController(session: session, channelId: target.channelId)], animated: true)
        } else if !switchingForChannel {
            switchingForChannel = true
            Task { @MainActor [weak self] in
                defer {
                    self?.switchingForChannel = false
                    self?.openNotificationChannel()
                }
                do {
                    if !account.showsAgentConnections { await account.setShowsAgentConnections(true) }
                    try await account.switchAccount(to: destination)
                } catch {
                    if self?.notificationChannel == target { self?.notificationChannel = nil }
                }
            }
        }
    }

    private func openNotificationSession() {
        guard let sessionId = notificationSessionID else { return }
        let account = context.account
        // A root being decided opens it once it is in.
        guard !language.isDeciding else { return }
        guard let active = account.session, shell.legacyHome != nil else {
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
                  self.shell.legacyHome != nil else {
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
                  let home = self.shell.legacyHome else { return }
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

    /// An optional hint for the first Cloud read. Navigation still uses
    /// the routes below, including all of their usual checks.
    private func openingAgent(on id: String) -> String? {
        let connections = context.account.agentConnections
        guard !connections.isWaitlisted(id) else { return nil }
        if let push = notificationPush,
           push.connection(in: connections.accounts, member: { connections.pushMember(for: $0) }, open: connections.activeID) == id {
            return push.agentId
        }
        if let target = instanceTarget, target.connection == id,
           case .reference(let reference) = target.link.target, reference.kind == .agent { return reference.id }
        if let text = pendingInstanceLink,
           case .open(let target, let link) = InstanceLinkRoute.route(text, connections: connections.accounts, active: connections.activeID),
           target == id, case .reference(let reference) = link.target, reference.kind == .agent { return reference.id }
        return nil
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
        open(HappyLink(.reference(HappyLink.Reference(kind: .agent, id: push.agentId))), onConnection: id)
    }

    /// Foreground/background, for the server's push suppression.
    public func appStateChanged(active: Bool) {
        context.account.cloudDirectory?.setForeground(active)
        Task { await context.account.agentConnections.setForeground(active) }
        if active, accountRestored { HomeAnnouncements.recheck(context: context) }
        // Back from the background: what the store and RevenueCat say now (launch asks on its own).
        if active, backgrounded { Offers.shared.foreground() }
        // What waited while something else was on screen.
        if active, accountRestored { askSubscriptionServer() }
        backgrounded = !active
        guard let session = context.account.session else { return }
        Task { await session.sendAppState(active ? "active" : "background") }
    }

    /// The signed-in servers are read: the subscription's credits can be
    /// linked to their account, now and after each sign-in.
    private func startSubscriptionLink() {
        let link = Offers.shared.link
        link.servers = context.account.agentConnections
        linkObservation = link.observe { [weak self] in self?.askSubscriptionServer() }
        // Back home from a chat.
        shell.didShow = { [weak self] in self?.askSubscriptionServer() }
        link.launch()
        linkAccounts = context.account.observeAccounts { _ in link.serversChanged() }
    }

    /// Asks which server gets the subscription's credits, once, and only
    /// over a home or Support Happy with nothing else up: never over a
    /// chat, a call, a step or the keyboard. Until then Support Happy
    /// offers it.
    private func askSubscriptionServer() {
        let link = Offers.shared.link
        guard link.prompt != nil else { return }
        // After whatever the same turn is putting up.
        DispatchQueue.main.async { [weak self] in
            guard let self, let choice = link.prompt, !context.isRootPending, window.windowScene?.activationState == .foregroundActive,
                  window.rootViewController === shell, shell.presentedViewController == nil, shell.stackTransition == nil,
                  CallController.shared.state == .idle, !Self.isTyping(in: window), let top = shell.topViewController,
                  top is SupportViewController || top is MainPanelPlaceholderViewController || top === shell.agentHome || top === shell.legacyHome else { return }
            SubscriptionServerViewController.present(choice, link: link, from: top)
        }
    }

    private static func isTyping(in view: UIView) -> Bool {
        view.isFirstResponder && view is UIKeyInput || view.subviews.contains(where: isTyping)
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
        // (`https://<name>.<web>/join#…`, `https://<join>/#…`, `https://<web>/join#…`, `happy://cloud/join#…`), opens on its
        // invite; `happy://cloud/servers` on the account's servers. Both
        // stay in the app, Settings' Happy Cloud switch on or off; a newer
        // one takes the place of one still waiting or on screen.
        if let link = CloudLink(url: url) {
            routeExternal(link.invite == nil ? .cloud : .invite) { [weak self] in self?.open(link) }
            return true
        }
        let text = url.absoluteString
        guard HappyCode(text) != .notHappy else {
            // An entity or file link: opened only on the installation it names.
            guard InstanceLinkRoute.route(text, connections: [], active: nil) != .notALink else { return false }
            routeExternal(.sharedLink) { [weak self] in
                self?.pendingInstanceLink = text
                self?.openPendingInstanceLink()
            }
            return true
        }
        let route = HappyScan.route(text, intent: .connect, context: context)
        routeExternal(OnboardingScan.destination(route, start: .openedLink)) { [weak self] in
            self?.pendingLink = text
            self?.openPendingLink()
        }
        return true
    }

    /// A cold launch has no chosen flow yet. On a warm launch, ask over
    /// the actual step, including a walk presented over an existing home.
    private func routeExternal(_ destination: OnboardingScan?, perform: @escaping @MainActor () -> Void) {
        Landing.superseded()
        if let scanner = HappyScan.topmost(in: window) as? QRScannerViewController {
            scanner.closeForLink { [weak self] in self?.routeExternal(destination, perform: perform) }
            return
        }
        guard accountRestored, !context.isRootPending, let destination, let screen = onboardingHost,
              let source = OnboardingScan.source(screen, context: context), source.requiresSwitch(to: destination) else { return perform() }
        // Clear a menu over this step without dismissing the step itself.
        if let overlay = screen.presentedViewController, !overlay.isBeingDismissed {
            screen.dismiss(animated: true) { [weak self] in self?.routeExternal(destination, perform: perform) }
            return
        }
        Task { @MainActor [weak self] in
            guard let self, await OnboardingScan.allows(destination, from: screen, context: context), self.onboardingHost === screen else { return }
            perform()
        }
    }

    private var onboardingHost: UIViewController? {
        var host = shell.topViewController
        var presented = shell.presentedViewController
        while let next = presented, !next.isBeingDismissed {
            if let stack = next as? UINavigationController { host = stack.topViewController }
            presented = next.presentedViewController
        }
        return host
    }

    /// Keep a presented walk or Add Account in place. In particular, a
    /// computer request needs that walk's own driver. A new code replaces
    /// a pending approval sheet just as it does outside onboarding.
    private func hostForCode(then retry: @escaping @MainActor () -> Void) -> UIViewController? {
        if let navigation = shell.presentedViewController as? UINavigationController,
           !navigation.isBeingDismissed, let host = navigation.topViewController,
           !(host is PhonePairingViewController), !(host is ComputerSignInViewController),
           OnboardingScan.isNeutral(host) || OnboardingScan.source(host, context: context) != nil {
            if navigation.presentedViewController != nil {
                navigation.dismiss(animated: true, completion: retry)
                return nil
            }
            return host
        }
        return clearedForLink(then: retry) ? linkHost : nil
    }

    /// A Happy Cloud link, from outside the app or (an invite) met inside
    /// it (a message, a document, the app's browser: `openCloudInvite`),
    /// on the one path, held in memory only. A consent given on an invite
    /// already open ends here, before anything moves.
    private func open(_ link: CloudLink) {
        CloudScreens.pendingJoin = nil
        pendingCloudLink = link
        cloudLinks += 1
        openPendingCloudLink()
    }

    /// The Cloud flow over whatever is shown, as the account menu's
    /// Connect opens it: on the invite, which is shown before any sign-in;
    /// or, for `happy://cloud/servers`, where the accounts belong, their
    /// lists read then (the server just joined in a browser among them),
    /// or the sign-in.
    private func openPendingCloudLink() {
        guard accountRestored, !context.isRootPending, pendingCloudLink != nil, shell.topViewController != nil else { return }
        guard clearedForLink(then: { [weak self] in self?.openPendingCloudLink() }),
              let link = pendingCloudLink, let top = linkHost else { return }
        pendingCloudLink = nil
        if case .server(let name) = link { return openCloudServer(name, from: top) }
        AccountAdding.connectToCloud(context: context, from: top, invite: link.invite)
    }

    /// A Happy Cloud server's link (`CloudLink.server`): the server, when
    /// it is on this phone, switched to. Kept waitlisted, it is asked its
    /// access first: let in, it opens on its onboarding's next step, else
    /// its waitlist shows. Not here (or its session ended), Happy Cloud's
    /// flow opens on the account's servers.
    private func openCloudServer(_ name: String, from top: UIViewController) {
        let connections = context.account.agentConnections
        guard let id = connection(toCloudServer: name) else {
            return AccountAdding.connectToCloud(context: context, from: top)
        }
        let context = context
        Task { @MainActor in
            if connections.isWaitlisted(id), (try? await connections.access(id)) != .active {
                return CloudScreens.presentWaitlist(for: id, context: context, over: top)
            }
            guard connections.activeID != id || !context.account.showsAgentConnections else { return HomeAnnouncements.opened(id) }
            HomeAnnouncements.open(id, context: context)
        }
    }

    private func connection(toCloudServer name: String) -> String? {
        let connections = context.account.agentConnections
        let origin = HappyCloud.server(named: name)
        let here = connections.accounts.filter { $0.server == origin && !connections.signedOut($0.id) }
        return (here.first { $0.id == connections.activeID } ?? here.first)?.id
    }

    /// Whether `pendingCloudLink` only asks for where the accounts belong,
    /// which a root just decided by their lists already is. Signed out, it
    /// is the sign-in it asks for.
    private var isLandingLink: Bool {
        guard context.account.isSignedInToCloud else { return false }
        return switch pendingCloudLink {
        case .servers: true
        case .server(let name): connection(toCloudServer: name) == nil
        case .invite, nil: false
        }
    }

    /// An entity or file link from outside: on the connection whose
    /// installation it names (`InstanceLinkRoute`), switched to first, and
    /// on no other.
    private func openPendingInstanceLink() {
        guard accountRestored, !context.isRootPending, pendingInstanceLink != nil, shell.topViewController != nil else { return }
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
        case .unknownServer(let name):
            // Never on another server: Happy Cloud's flow, to sign in or join.
            let context = context
            Task { @MainActor in
                guard await Alerts.confirm(Strings.InstanceLinks.unknownTitle, Strings.InstanceLinks.unknownServer(HappyCloud.handle(name)),
                                           confirmTitle: Strings.InstanceLinks.signIn, on: top) else { return }
                AccountAdding.connectToCloud(context: context, from: top)
            }
        case .open(let id, let link):
            // A waitlisted server opens nothing yet: its waitlist, or once let in, its next step.
            if let name = link.server, connections.isWaitlisted(id) { return openCloudServer(name, from: top) }
            open(link, onConnection: id)
        }
    }

    /// `link` on the connection `id`, which becomes the one shown first.
    private func open(_ link: HappyLink, onConnection id: String) {
        instanceTarget = (id, link)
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
    /// the root. An artifact, a conversation, a quest or a settings page opens;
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
        show(target.link, session: session)
    }

    /// `link`'s screen over the connection on screen, nothing presented over it.
    private func show(_ link: HappyLink, session: Session) {
        if case .settings(let page) = link.target, let top = shell.topViewController {
            return SettingsLinks.open(page, options: link.providerOptions, setting: link.setting, session: session, from: top)
        }
        if case .message(let message) = link.target, let top = shell.topViewController {
            return top.openMessage(message, rows: session.snapshot.allRows, session: session)
        }
        // A vault's file or folder, from its shared link.
        if case .file(let file) = link.target, let vault = file.target.vaultId, let top = shell.topViewController {
            return VaultLinks.open(surfaceId: vault, path: file.path, session: session, from: top)
        }
        guard case .reference(let reference) = link.target, let navigation = shell.topViewController?.navigationController else { return }
        switch reference.kind {
        case .space:
            navigation.present(SpaceViewController(session: session, id: reference.id, preview: reference.preview), animated: true)
        case .artifact:
            var artifact = Artifact(id: reference.id, version: reference.version ?? 1, type: "", title: "", followsLatest: reference.version == nil)
            artifact.pinned = reference.version != nil
            navigation.openArtifact(artifact, session: session, on: navigation)
        case .agent:
            if let top = shell.topViewController, ServerDocumentScreens.open(reference.id, session: session, from: top) { return }
            let row = session.snapshot.allRows.first { ($0.kind == .space || $0.kind == .session) && $0.agentId == reference.id }
            navigation.pushViewController(ChatViewController(session: session, agentId: reference.id, title: row?.label ?? "", spaceId: row?.spaceId, intro: nil), animated: true)
        case .channel:
            navigation.pushViewController(ChannelViewController(session: session, channelId: reference.id), animated: true)
        case .quest:
            // Not from `references`: just switched to, the server's quests may not be read yet; its conversation finds out.
            guard session.isCloud, let top = shell.topViewController else { break }
            ServerDocumentScreens.openQuest(reference.id, session: session, from: top)
        case .folder:
            FolderLinks.open(reference.id, session: session, shell: shell)
        case .surface, .vault:
            // A vault, a channel or a DM, or what a Surface kept as an artifact.
            shell.topViewController?.openReference(.init(kind: reference.kind.rawValue, id: reference.id), references: session.snapshot.references,
                                                    rows: session.snapshot.allRows, session: session)
        case .user:
            guard UserProfileViewController.offered(session) else { break }
            let name = session.snapshot.references.users[reference.id] ?? ""
            navigation.pushViewController(UserProfileViewController(session: session, user: TeamUser(id: reference.id, name: name)), animated: true)
        default:
            break
        }
    }

    private func openPendingLink() {
        guard accountRestored, !context.isRootPending, pendingLink != nil, shell.topViewController != nil else { return }
        guard let top = hostForCode(then: { [weak self] in self?.openPendingLink() }), let text = pendingLink else { return }
        pendingLink = nil
        Task { @MainActor in
            await HappyScan.open(text, intent: .connect, context: context, on: top, start: .openedLink)
        }
    }

    /// Swaps the root only when the account changes. While signed in, home
    /// stays the root and swaps its own content, so screens pushed over it
    /// stay put when a computer arrives.
    private func show(_ state: AccountController.State) {
        // Each account keeps its own theme; logout clears it to adaptive.
        // The open server's settings decide from there on.
        ThemeController.apply(from: context, to: window)
        ThemeController.follow(context)
        let session: AccountSession?
        if case .signedIn(let value) = state { session = value } else { session = nil }
        let identity = session.map(ObjectIdentifier.init)
        let pending = context.account.pendingServerConfirmation
        let agentConnectionID = context.account.agentConnections.activeID
        // A call is bound to the connection on screen, else to the signed-in Happy account.
        CallController.shared.connectionDidChange(to: agentConnectionID ?? session.map(CallController.binding))
        // A let-in server opened, its onboarding with it: its notice is done.
        if let agentConnectionID { HomeAnnouncements.opened(agentConnectionID) }
        showServerAccess()
        followClientTools(agentConnectionID)
        if let shownSession, shownSession == identity, shownServerConfirmationID == pending?.id, shownAgentConnectionID == agentConnectionID { return }
        let animated = shownSession != nil
        shownSession = .some(identity)
        shownServerConfirmationID = pending?.id
        shownAgentConnectionID = agentConnectionID
        requestRoot(session: session, pending: pending, animated: animated)
    }

    /// Agents act only through the server on screen: its tools come with
    /// it and go when another is.
    private func followClientTools(_ connection: String?) {
        let session = connection.flatMap { Session.session(for: $0, context: context) }
        guard session !== clientTools?.session else { return }
        clientTools?.detach()
        clientTools = session.map { session in
            ClientToolScreens(session: session, shell: shell, window: window, environment: context.account.agentConnections.environment) { [weak self] link in self?.show(link, session: session) }
        }
    }

    /// The Happy Cloud server on screen turned its account away, banned
    /// (`AgentConnections.refusals`; a waitlisted one is never the one on
    /// screen, `AgentConnections.waitlisted`): its screen over home. Back to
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
            let screen = CloudServerAccessViewController(context: context, back: { [weak self] screen in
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
        let deviceChoice = AppLanguage.deviceChoice()
        let opensNothing = session == nil && pending == nil && context.account.agentConnections.active == nil
        // A link waits for the root (`install`), as at launch.
        context.isRootPending = true
        // Somebody is here already: the first screen's experiment is only for who starts on it.
        if !opensNothing || context.account.isSignedInToCloud { context.welcome.settle(asked: false) }
        language.request(
            for: session,
            resolve: { [weak self] in
                if opensNothing { await self?.decideLanding() }
                return await Self.resolvedLanguage(for: session, deviceChoice: deviceChoice, deviceLanguages: deviceLanguages)
            },
            install: { [weak self] in self?.install(session: session, pending: pending, animated: animated) }
        )
    }

    /// With no server open, what the root waits for while the launch screen
    /// (or the home that is going) stays: the accounts' lists, or a new
    /// install's first screen, each for a short time.
    private func decideLanding() async {
        GrainGradientView.prepare()
        ConnectViewController.prepare()
        if context.account.isSignedInToCloud {
            answeredCloudLinks = cloudLinks
            lists = await Landing.read(context, within: Landing.still)
            // A servers link that came meanwhile may be for a server joined
            // after its account answered: once more. One that comes during
            // that stays pending, and opens over the root.
            guard answeredCloudLinks != cloudLinks, isLandingLink else { return }
            answeredCloudLinks = cloudLinks
            lists = await Landing.read(context, within: Landing.still)
        } else if context.welcome.isOpen {
            await Analytics.shared.flagsAnswered(within: WelcomeAssignment.wait)
            context.welcome.settle()
        }
    }

    /// The window's screens again, from the root, in the language the
    /// Language page chose; nothing else changes. Only ever for the account
    /// the screens are now: a choice made in another's never gets here
    /// (`ScreensLanguage.choose`).
    private func languageChosen(changed: Bool) {
        guard changed else {
            // A notification's chat waited for this.
            openNotificationSession()
            openNotificationChannel()
            return
        }
        install(session: context.account.session, pending: context.account.pendingServerConfirmation, animated: false)
    }

    /// This phone's choice of language (`AppLanguage.deviceChoice`), else
    /// the account's `preferredLanguage`, else the device's languages, as
    /// text/index.ts resolves them; the device's alone while signed out, or
    /// when the account's settings don't answer within a second.
    private nonisolated static func resolvedLanguage(for session: AccountSession?, deviceChoice: String?, deviceLanguages: [String]) async -> String {
        if let deviceChoice { return AppLanguage.resolve(preferred: AppLanguage.selection(deviceChoice), deviceLanguages: deviceLanguages) }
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
        // Another may have been asked for while this one waited.
        context.isRootPending = language.isDeciding
        let root: UIViewController
        if let direct = context.account.agentConnections.active {
            root = AgentHomeViewController(context: context, id: direct.id)
        } else if let pending {
            root = AccountServerConfirmationViewController(context: context, account: pending)
        } else if let session {
            root = LegacyHomeViewController(context: context, session: session)
        } else {
            // No server open. A queued link opens over it.
            root = Landing.screen(Landing.place(context, lists), context: context, lists: lists)
            if isLandingLink, answeredCloudLinks == cloudLinks { pendingCloudLink = nil }
            let isUnderLink = pendingCloudLink != nil || pendingInstanceLink != nil || pendingLink != nil
            (root as? StartViewController)?.isUnderLink = isUnderLink
            (root as? CloudWelcomeViewController)?.isUnderLink = isUnderLink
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
            // Your servers can be presented over a required setup step.
            // Dismissing from that step would remove just the picker and
            // leave the previous server's setup covering the new home.
            (addingFlow.presentingViewController ?? addingFlow).dismiss(animated: animated)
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
        openNotificationChannel()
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
