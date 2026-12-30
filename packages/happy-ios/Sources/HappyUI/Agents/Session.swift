#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import UIKit

/// One paired computer's V2, shared by every screen that shows it:
/// the store, the client its conversations use, and the pictures it has
/// read. The store's snapshots arrive here off the main thread's work and
/// are handed to whoever watches.
@MainActor
final class Session {
    let accountID: String
    private(set) var computerName: String
    /// The installation's health `instanceId`: what a link copied out of
    /// Happy names (`happy://<instanceId>/…`). Nil for an older daemon,
    /// which gets no such link.
    private(set) var instanceId: String?
    /// A Happy Cloud server's: its Chief of Staff can be renamed but never
    /// archived, and it reads onboarding, the person's permissions and
    /// what each vault lets them do (`followCloud`).
    let isCloud: Bool
    /// The team server's origin; nil for a paired computer.
    let server: String?
    /// What it set up for, kept so a screen inside a conversation can
    /// open Settings.
    private(set) weak var context: AppContext?
    private weak var connections: AgentConnections?
    private(set) lazy var onboarding = OnboardingDriver(client: client, id: accountID, server: server, setup: setup, connections: connections)
    /// The connection's wait for its computer's setup (`SetupWait`): a
    /// pairing's. A server marked by an older build has its mark cleared
    /// (`OnboardingDriver`).
    private let setup: OnboardingDriver.Setup?
    static let agentCallsChanged = Notification.Name("Session.agentCallsChanged")
    private(set) var agentOffer: AgentVoiceOffer?
    private(set) var voicePlugins: [AgentVoiceOffer] = []
    var voicePreference: AgentVoicePreference? { AgentVoicePreference(server: server, userId: home.userId) }
    var legacyVoice: Bool { isCloud && voicePreference?.legacy == true }
    var offersAgentCalls: Bool { isCloud && voicePreference != nil && !legacyVoice && agentOffer != nil }
    var canCallFromHome: Bool { !isCloud || legacyVoice || offersAgentCalls }
    var voiceRoute: String { legacyVoice ? Strings.AgentVoicePlugin.legacyRoute : agentOffer?.name ?? Strings.AgentVoicePlugin.unavailable }

    func setLegacyVoice(_ enabled: Bool) {
        guard isCloud, let preference = voicePreference else { return }
        preference.legacy = enabled
        NotificationCenter.default.post(name: Self.agentCallsChanged, object: self)
        if !enabled { Task { await engine.calls.refreshOffers() } }
    }
    private var callsFollowing: Task<Void, Never>?
    private var cloudFollowing: Task<Void, Never>?
    private var vaultsFollowing: Task<Void, Never>?
    /// The server's home cards, in memory only (`HomeCards`): read as home
    /// opens (`readHomeCards`) and again when the server says they changed.
    let homeCards: HomeCards
    private var homeCardsFollowing: Task<Void, Never>?
    /// The GenUI Forms waiting on the person here (`FormInbox`): connected
    /// to the server's routes only once its health says
    /// `capabilities.genuiForms`; with nothing connected the tray and its
    /// records stay away and the inline cards are as they were.
    let forms: FormInbox
    private var formsFollowing: Task<Void, Never>?
    /// What the person's teams let them do on a cloud server; nil until
    /// read, and kept nil if the read fails, so `gate` shows nothing it
    /// would refuse.
    private(set) var permissions: Permissions?
    /// What each vault lets the person do, by Surface ID (cloud only).
    private(set) var vaultAccesses: [String: VaultAccess] = [:]
    /// Each vault's name as a cluster last listed it.
    private(set) var vaultNames: [String: String] = [:]
    private var accessWatchers: [UUID: () -> Void] = [:]
    /// What the controls permissions decide follow: a computer gates nothing.
    var gate: RoleGate { isCloud ? .cloud(permissions) : .open }
    /// The widgets' scripts running for this server.
    let scripts: WidgetScripts
    /// What their pictures are read and their web pages drawn with.
    let widgetPages: WidgetPages
    let engine: SyncEngine
    let client: AgentClient
    let store: Store
    let images: Images
    /// The models the composer's pickers offer.
    let models: ModelState
    /// What new work starts on: the person's preferences on this computer
    /// (`ModelPreferences`) over its catalog; nil until the catalog is read.
    var newWorkMode: AgentWire.Mode? { models.catalog?.startMode(ModelPreferences(home.settings)) }
    /// What this computer last showed, for opening on it offline.
    let offline: OfflineFile?
    /// The pictures, recordings and files its conversations showed, kept
    /// on this phone for good (`MediaLibrary`).
    let media: MediaLibrary?
    /// The composers' drafts, kept on this phone beside the computer's copy.
    let drafts: Drafts
    /// Colours the code blocks its conversations show.
    let syntax = CodeSyntaxService()
    /// Builds and colours the diffs its tool calls and workspaces show.
    let diffDocuments = DiffDocumentCache()
    let diffSyntax = DiffSyntaxService()
    /// The conversations read ahead and kept, so they open drawn.
    let warm: WarmChats
    /// Where the reader left each conversation, to open there again while
    /// the app runs, as desktop keeps it; none for one left at its newest.
    var scrollPlaces: [String: AgentChatUltraList.Place] = [:]
    /// The Spaces the person joined, as an `@` last read them
    /// (`MentionPlacesFeed`): kept while the app runs.
    var mentionSpaces: (read: Date, spaces: [SpaceApp])?
    /// The person's settings for this phone.
    let localSettings: LocalSettings
    /// What this computer's placeholder picture is picked by, when it has
    /// none of its own (`AvatarPlaceholder`).
    let placeholderSeed: String
    /// What the person's own placeholder is picked by (`PersonSeed`): their
    /// team user once the computer says it is in a team, else this
    /// computer's seed as theirs.
    var personSeed: String { PersonSeed.seed(userId: home.userId, otherwise: "person:" + placeholderSeed) }
    /// The person's own name and picture on this computer.
    var profile: ProfileSource {
        if let madeProfile { return madeProfile }
        let source = ProfileSource(client: client, engine: engine, placeholderSeed: personSeed)
        source.servesStatus = { [weak self] in self?.home.serves("userStatus") == true }
        source.settings = localSettings
        madeProfile = source
        return source
    }
    private var madeProfile: ProfileSource?
    /// A Happy Cloud server's plugins, read while a screen watches.
    private(set) lazy var plugins = PluginsModel(client: client, store: store)
    /// The names and faces of the people in viewers' slots.
    private(set) lazy var viewerPeople = ViewerPeople(client: client, engine: engine)
    private(set) var snapshot = Snapshot()
    private var watchers: [UUID: (Snapshot) -> Void] = [:]
    /// Readable, not settable, so a test can say the follow was let go of
    /// rather than take `stop`'s word for it.
    private(set) var following: Task<Void, Never>?
    private var observers: [NSObjectProtocol] = []
    private var connectionObservation: AccountsObservation?
    /// `AgentConnections.registersForPush`, as last seen.
    private var registersForPush = false
    /// Whether its account was among the phone's, as last seen.
    private var wasListed = false
    private var connectionFollowing: Task<Void, Never>?
    /// What home lists for this computer (`SidebarRows`), as it last came.
    private(set) var home = HomeSnapshot()
    /// The channels and DMs home lists, as links in messages read them.
    private var channels: [String: References.Channel] = [:]
    /// The server's quests home lists, by ID, as named (`Quest`);
    /// nil while its `quests` flag is off.
    private var quests: [String: String]?
    private var links = false
    /// Automata named by what was opened from (the inbox, a search), by
    /// agent, for a chat opened before home has read them.
    var namedAutomata: [String: Automaton] = [:]
    /// The name this server's Chief of Staff goes by, said wherever the
    /// screens would say "Chief of Staff": the bootstrap's, else the one
    /// last heard here (`ChiefOfStaffName`), else the generic words.
    var chiefName: String {
        home.chiefOfStaffName ?? ChiefOfStaffName.kept(for: accountID) ?? Strings.CloudOnboarding.chiefOfStaff
    }
    private var homeWatchers: [UUID: (HomeSnapshot) -> Void] = [:]
    private var connectionStatus: ConnectionStatus = .connecting
    /// Whether the phone has a way out at all (`NetworkPath`).
    private var networkPath = NetworkPath.shared.isSatisfied
    private var networkMoves = NetworkPath.shared.moves
    private var networkWatch: NetworkPathWatch?
    /// What the network check found while the stream is down
    /// (`Connectivity`); nil while it is up or nothing was found.
    private(set) var connectivity: ConnectivityProblem?
    private var diagnosing: Task<Void, Never>?
    /// When the stream last went down; nil while it is up.
    private var awaySince: Date?
    /// The link as it is (`headerState(status:snapshot:network:)`), and as
    /// headers show it: home's title and every chat's subtitle watch
    /// `link` (`watchHeader`), so they change together, debounced.
    private(set) var headerState: Strings.HeaderStatus.State = .connecting
    let link = LinkIndicator(wanted: .connecting)

    /// The notifications this session watches for, for the same reason.
    /// Nothing adds to it today; it is emptied by `stop` all the same, so
    /// that anything added later is covered by the same teardown.
    var watchedCount: Int { observers.count }

    private static var sessions: [String: Session] = [:]

    /// The session for a paired computer, made once and kept while the app runs.
    static func session(for accountID: String, context: AppContext) -> Session? {
        guard let engine = context.account.agentConnections.syncEngine(for: accountID) else {
            // A server signed out of: what was kept of it goes too.
            if sessions[accountID] != nil, context.account.agentConnections.signedOut(accountID) { forget(accountID) }
            return nil
        }
        if let existing = sessions[accountID] {
            if existing.engine === engine { return existing }
            // The same computer on a new engine. The old session's engine
            // is gone, so nothing it watches can say anything again: it is
            // stopped here rather than left to whenever the last screen
            // holding it is freed.
            existing.stop()
        }
        let session = Session(accountID: accountID, engine: engine, account: context.account)
        session.context = context
        sessions[accountID] = session
        return session
    }

    /// Forgets a computer that was unpaired, and what was kept of it — that
    /// computer's and nobody else's, since another may still be paired.
    ///
    /// A document previewed from it is not among them: preview files are
    /// not filed by computer, so there is no telling them apart. An open
    /// preview removes its own file when it closes, and what a crash left
    /// behind goes before the first preview of the next launch
    /// (`FilePreview`), so until then such leftovers stay in this app's
    /// caches.
    static func forget(_ accountID: String) {
        MediaLibrary.forget(namespace: "agent/\(accountID)")
        ChiefOfStaffName.forget(accountID)
        ClientToolPermissions.shared.forget(accountID)
        // Its folder can hold a large media cache: deleted off the main thread.
        guard let session = sessions.removeValue(forKey: accountID) else {
            Task.detached(priority: .utility) { OfflineFile.remove(accountID) }
            return
        }
        session.stop()
        // The store and the engine aren't the session's, so only an
        // unpairing stops them. The folder goes once the engine has closed
        // the database in it: deleted under an open SQLite file, every
        // later read and write of it is a disk I/O error.
        let store = session.store, engine = session.engine
        Task { await store.stop() }
        Task.detached(priority: .utility) {
            await engine.stop()
            OfflineFile.remove(accountID)
        }
    }

    /// What this session set going, stopped: the snapshots followed and
    /// the conversations read ahead, with the path monitor and the
    /// notifications `WarmChats` watches. Twice does nothing the second
    /// time, and a screen still holding the session simply stops hearing.
    func stop() {
        scripts.stop()
        widgetPages.running.stop()
        following?.cancel()
        following = nil
        // An isolated app might still be on screen during the transition
        // away from this account. Revoke its browser and controls at once.
        if snapshot.references.servesSpaces {
            snapshot.references.servesSpaces = false
            for watcher in watchers.values { watcher(snapshot) }
        }
        callsFollowing?.cancel()
        callsFollowing = nil
        cloudFollowing?.cancel()
        cloudFollowing = nil
        vaultsFollowing?.cancel()
        vaultsFollowing = nil
        homeCardsFollowing?.cancel()
        homeCardsFollowing = nil
        formsFollowing?.cancel()
        formsFollowing = nil
        if forms !== FormInbox.fixtures { forms.connect(nil) }
        diagnosing?.cancel()
        diagnosing = nil
        if isCloud { onboarding.stop() }
        connectionFollowing?.cancel()
        connectionFollowing = nil
        connectionObservation?.cancel()
        connectionObservation = nil
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
        observers.removeAll()
        warm.stop()
    }

    private init(accountID: String, engine: SyncEngine, account: AccountController) {
        media = MediaLibrary.agent(accountID)
        self.accountID = accountID
        connections = account.agentConnections
        computerName = account.agentConnections.accounts.first { $0.id == accountID }?.name ?? Strings.agentConnection
        instanceId = account.agentConnections.accounts.first { $0.id == accountID }?.instanceId
        placeholderSeed = account.agentConnections.placeholderSeed(for: accountID) ?? accountID
        server = account.agentConnections.server(for: accountID)
        isCloud = HappyCloud.isCloud(server)
        setup = OnboardingDriver.Setup(
            wait: { [weak account] in account?.agentConnections.accounts.first { $0.id == accountID }?.setup },
            heard: { [weak account] in account?.agentConnections.heardSetup($0, for: accountID) },
            end: { [weak account] in account?.agentConnections.endSetupWait(accountID) }
        )
        self.engine = engine
        self.localSettings = account.localSettings
        let client = engine.client
        self.client = client
        let offline = engine.offline
        self.offline = offline
        Task.detached(priority: .utility) { OfflineFile.removeLegacy(accountID) }
        let reread: @Sendable () async -> Void = { [widgets = engine.widgets] in await widgets.resync() }
        widgetPages = WidgetPages(
            client: client,
            files: WidgetBytes(offline: offline) { try await client.widgetMedia($0, index: $1, digest: $2) },
            styles: WidgetPageStyles(WidgetTexts(offline: offline, in: .pageStyles, download: { try await client.widgetPageStyles($0) }, reread: reread))
        )
        scripts = WidgetScripts(preambles: WidgetTexts(
            offline: offline, in: .preambles,
            download: { try await client.widgetPreamble($0) },
            reread: reread
        ))
        store = engine.spaces
        images = Images(client: client, offline: offline, cloud: isCloud)
        warm = WarmChats(client: client, store: store, syntax: syntax, persistence: engine)
        warm.groupsToolCalls = { [localSettings] in localSettings.groupsToolCalls }
        warm.showsThinking = { [localSettings] in localSettings.showsThinking }
        warm.bubbles = { [localSettings] in localSettings.alwaysBubbles }
        warm.server = server
        warm.instanceId = instanceId
        models = ModelState(client: client, offline: offline, store: store, cloud: isCloud)
        drafts = Drafts(offline: offline)
        models.load()
        homeCards = HomeCards(client: client)
        forms = FormInbox.fixtures ?? FormInbox()
        warm.agentFace = { [weak self] in self?.agentFace($0) }
        warm.automaton = { [weak self] agentId in self.flatMap { $0.home.automata[agentId] ?? $0.home.automataArchived[agentId] } }
        let updates = store.updates
        following = Task { [weak self] in
            for await snapshot in updates {
                guard let self else { return }
                // Back after a gap: the pictures it couldn't read then.
                if snapshot.live, !self.snapshot.live { images.retryFailed() }
                var snapshot = snapshot
                // Its links name the person's channels and DMs too, as home lists them.
                snapshot.references.chats = self.channels
                snapshot.references.quests = self.quests
                snapshot.references.genUIServed.links = self.links
                self.snapshot = snapshot
                for watcher in self.watchers.values { watcher(snapshot) }
            }
        }
        networkWatch = NetworkPath.shared.watch { [weak self, engine] satisfied in
            MainActor.assumeIsolated {
                guard let self else { return }
                let back = satisfied && !self.networkPath
                let moves = NetworkPath.shared.moves
                let moved = satisfied && moves != self.networkMoves
                self.networkPath = satisfied
                // A move heard while there is no way out waits for one: gone
                // and back on cellular before this ran is a move still.
                if satisfied { self.networkMoves = moves }
                // Another way out is checked afresh on the next try.
                self.connectivity = nil
                self.diagnosing?.cancel(); self.diagnosing = nil
                self.updateHeaderState()
                // Off Wi-Fi onto cellular: the stream says live over a way
                // that may be gone, so it is opened again now.
                if moved || (back && self.isCloud) { Task { await engine.moved() } }
                // Back from airplane mode: reconnect, and send what waited, now.
                else if back { Task { await engine.reconnect() } }
            }
        }
        registersForPush = account.agentConnections.registersForPush(accountID)
        connectionObservation = account.observeAccounts { [weak self, weak account] _ in
            guard let self, let account else { return }
            // Signed out or removed, with nobody on its screens to say so:
            // no widget's page goes on for whoever that was.
            let listed = account.agentConnections.accounts.contains { $0.id == accountID }
            if (wasListed && !listed) || account.agentConnections.signedOut(accountID) { widgetPages.running.endAll() }
            wasListed = listed
            // Signing in again to the same server as the same person can
            // replace the grant without replacing the engine or home.
            if isCloud, onboarding.revision != account.agentConnections.signInRevision(for: accountID) {
                let presenter = onboarding.presenter, top = onboarding.flow.top
                onboarding.stop()
                onboarding = OnboardingDriver(client: client, id: accountID, server: server, setup: setup, connections: connections)
                onboarding.send(.opened())
                onboarding.presenter = presenter
                onboarding.send(.shown(top))
                read([.onboarding])
            }
            // A pairing registers for push once its computer has said
            // whose it is, which can be after it came up.
            let registers = account.agentConnections.registersForPush(accountID)
            if registers, !registersForPush { registersForPush = true; renewPush() }
            computerName = account.agentConnections.accounts.first { $0.id == accountID }?.name ?? computerName
            instanceId = account.agentConnections.accounts.first { $0.id == accountID }?.instanceId
            warm.instanceId = instanceId
            receive(status: account.agentConnections.accounts.first { $0.id == accountID }?.status ?? .paused)
        }
        connectionFollowing = Task { [weak self, engine] in
            for await snapshot in await engine.snapshots() {
                guard !Task.isCancelled, let self else { return }
                receive(home: snapshot)
            }
        }
        if isCloud { followCloud() }
        followHomeCards()
        followForms()
        // AgentConnections owns foreground/background and account switching.
        // Opening an offscreen account's settings never starts another stream.
    }

    /// What a cloud server says of the person, read at once and again on
    /// each event that may change it: onboarding (`Onboarding.refreshEvents`),
    /// permissions (`team.*`, `member.*`; `Permissions.refreshEvents`);
    /// everything on a resync. A reconnect reads the permissions and
    /// onboarding again too (`reconnected`).
    private func followCloud() {
        let store = store, engine = engine
        observers.append(NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
            Task { await engine.calls.refreshOffers() }
        })
        callsFollowing = Task { [weak self] in
            for await state in await engine.calls.states() {
                guard !Task.isCancelled, let self else { return }
                guard state.agentOffer != self.agentOffer || state.voicePlugins != self.voicePlugins else { continue }
                self.agentOffer = state.agentOffer
                self.voicePlugins = state.voicePlugins
                NotificationCenter.default.post(name: Self.agentCallsChanged, object: self)
            }
        }
        // The vaults and what the person may do in each, as the engine reads them.
        vaultsFollowing = Task { [weak self] in
            for await vaults in await engine.vaultLists() {
                guard !Task.isCancelled, let self else { return }
                if let vaults { adopt(vaults: vaults.map(\.record)) }
            }
        }
        cloudFollowing = Task { [weak self] in
            let (events, awaitingOpen) = await store.accountEvents()
            var covered: String?
            if let self {
                let user = connections?.userId(for: accountID)
                let revision = onboarding.revision
                let first = await engine.takeOpeningAccount(for: user)
                guard !Task.isCancelled else { return }
                // The grant set is authoritative. The settings catalog and
                // teams are only in the dedicated permissions response.
                if revision == onboarding.revision, let first {
                    if awaitingOpen { covered = first.cursor }
                    if let grants = first.permissions, permissions == nil { adopt(grants) }
                    read([.permissions, .onboarding], initial: first.onboarding)
                } else {
                    read([.permissions, .onboarding])
                }
            }
            for await event in events {
                guard !Task.isCancelled, let self else { return }
                if let first = covered {
                    covered = nil
                    if case .resync(from: first, stale: false, replays: false) = event { continue }
                }
                guard case .event(let envelope) = event, let type = envelope["type"]?.stringValue else {
                    read([.onboarding, .permissions])
                    continue
                }
                var parts: Set<CloudPart> = []
                if Onboarding.refreshEvents.contains(where: { type == $0 || ($0.hasSuffix(".") && type.hasPrefix($0)) }) { parts.insert(.onboarding) }
                if Permissions.refreshEvents.contains(where: { type == $0 || ($0.hasSuffix(".") && type.hasPrefix($0)) }) { parts.insert(.permissions) }
                if type == NotificationConsent.event, registersForPush {
                    let consent = envelope["payload"]?["consent"]?.stringValue.flatMap(NotificationConsent.init(rawValue:))
                    NotificationConsentFollow.follow(connection: accountID, client: client, consent: consent)
                }
                read(parts)
            }
        }
    }

    private enum CloudPart { case onboarding, permissions }

    /// Home opened (each launch, each switch to this server): its cards are
    /// read afresh.
    func readHomeCards() {
        homeCards.load()
    }

    /// The cards again whenever the server says they changed, and after a
    /// gap in which it may have.
    private func followHomeCards() {
        let store = store
        homeCardsFollowing = Task { [weak self] in
            let events = await store.events(matching: HomeCards.refreshEvents, onResume: true)
            for await _ in events {
                guard !Task.isCancelled, let self else { return }
                homeCards.load()
            }
        }
    }
    /// GenUI Forms from the server, once its health says it serves them:
    /// its `form.*` events go to the inbox as they come, and after a gap
    /// in the stream everything is read again. A server that starts
    /// serving them while the app runs is heard at the next gap.
    private func followForms() {
        guard forms !== FormInbox.fixtures else { return }
        let store = store, client = client, forms = forms
        formsFollowing = Task { @MainActor in
            let events = await store.events(matching: ["form."], onResume: true)
            var transport = await Self.formTransport(client)
            if let transport { forms.connect(transport) }
            for await event in events {
                guard !Task.isCancelled else { return }
                switch event {
                case .event(let envelope):
                    transport?.heard(type: envelope["type"]?.stringValue ?? "", payload: envelope["payload"] ?? .null)
                case .resync:
                    if transport != nil { forms.refresh(); continue }
                    transport = await Self.formTransport(client)
                    if let transport, !Task.isCancelled { forms.connect(transport) }
                }
            }
        }
    }

    /// The server's forms routes, when its health says it serves them.
    private static func formTransport(_ client: AgentClient) async -> ClientFormTransport? {
        guard (try? await client.health())?.capabilities?.genuiForms == true else { return nil }
        return ClientFormTransport(client: client)
    }

    /// A protected settings page gaining focus checks current grants.
    func refreshPermissions() {
        guard isCloud else { return }
        read([.permissions])
    }
    /// One read of each part at a time; asked again meanwhile, it reads
    /// once more when that lands.
    private var reading: Set<CloudPart> = []
    private var readAgain: Set<CloudPart> = []
    private var wasLive = false

    private func reconnected() {
        renewPush()
        guard isCloud else { return }
        // Consent given on another device: this phone asks iOS now that it shows.
        if registersForPush { NotificationConsentFollow.follow(connection: accountID, client: client) }
        // Back in the foreground, too: a sign-in on another phone moves
        // onboarding (`mobileApp`, `notifications`) without an event.
        if wasLive { read([.onboarding, .permissions]) }
        wasLive = true
    }

    /// This phone's push registration on the server, where it takes one
    /// (`CloudPush`): renewed quietly where notifications are allowed, and
    /// for a pairing only once its computer has said whose it is. It never
    /// completes onboarding's `notifications` step: only that step's card does.
    private func renewPush() {
        guard registersForPush, let push = SettingsHooks.cloudPush else { return }
        let client = client
        let connection = accountID
        let cloud = isCloud
        Task { _ = try? await push.register(connection: connection, client: client, ask: false, cloud: cloud) }
    }

    private func read(_ parts: Set<CloudPart>, initial: Onboarding? = nil) {
        let client = client
        for part in parts {
            guard !reading.contains(part) else { readAgain.insert(part); continue }
            reading.insert(part)
            Task { [weak self] in
                switch part {
                case .onboarding:
                    try? await self?.onboarding.read(initial: initial)
                case .permissions:
                    // A failed read keeps what was read: a dropped link
                    // isn't a permission taken away, and nothing is shown it
                    // never had.
                    if let read = try? await client.permissions(), let self, cloudFollowing != nil,
                       !readAgain.contains(.permissions), read != permissions { adopt(read) }
                }
                guard let self else { return }
                reading.remove(part)
                if readAgain.remove(part) != nil { read([part]) }
            }
        }
    }

    /// What `userId` is on the server, its owner flag and its teams by
    /// name (`GET /v0/members` and `GET /v0/teams`, cloud only), read each
    /// time a profile opens, as teams change. Nil where it can't be read,
    /// or for someone the server doesn't list; their teams are none
    /// where only the teams can't be.
    func standing(of userId: String) async -> TeamStanding? {
        guard isCloud else { return nil }
        let client = client
        async let teams = try? client.teams()
        guard let member = (try? await client.members())?.first(where: { $0.userId == userId }) else { return nil }
        guard let teams = await teams else { return TeamStanding(owner: member.owner) }
        return TeamStanding(member, teams: teams)
    }

    private func adopt(_ permissions: Permissions) {
        self.permissions = permissions
        Analytics.shared.permissionsRead(connection: accountID, owner: permissions.owner)
        for watcher in accessWatchers.values { watcher() }
    }

    /// The sidebar item of the vault `id`: a Happy Agent keeps it as a Surface.
    func vaultItem(_ id: String) -> String { isCloud ? Vaults.item(id) : "surface:\(id)" }

    private func adopt(vaults surfaces: [AgentWire.Surface]) {
        let next = Dictionary(surfaces.filter { $0.type == "vault" }.map { ($0.id, $0.vaultAccess) }, uniquingKeysWith: { first, _ in first })
        let names = Dictionary(surfaces.map { ($0.id, $0.name) }, uniquingKeysWith: { first, _ in first })
        guard next != vaultAccesses || names != vaultNames else { return }
        vaultAccesses = next
        vaultNames = names
        for watcher in accessWatchers.values { watcher() }
    }

    /// What `surfaceId`'s vault lets the person do. On a cloud server, one
    /// not yet read is read-only, never locked: it opens, and offers no
    /// change it may be refused.
    func vaultAccess(_ surfaceId: String) -> VaultAccess {
        guard isCloud else { return VaultAccess() }
        return vaultAccesses[surfaceId] ?? VaultAccess(level: .read)
    }

    /// Calls `watch` whenever the permissions, or a vault's access or name, change.
    func watchAccess(_ watch: @escaping () -> Void) -> Watch {
        let id = UUID()
        accessWatchers[id] = watch
        return Watch { [weak self] in self?.accessWatchers.removeValue(forKey: id) }
    }

    /// Calls `watch` with every snapshot from now on, starting with the current one.
    func watch(_ watch: @escaping (Snapshot) -> Void) -> Watch {
        let id = UUID()
        watchers[id] = watch
        watch(snapshot)
        return Watch { [weak self] in self?.watchers.removeValue(forKey: id) }
    }

    /// Home's header (`LinkState.home`): what is not the network's to fix
    /// (a pairing to redo, a sign-in that ended) home's notice says, in its
    /// own words.
    static func headerState(snapshot: HomeSnapshot, network: Bool = true, problem: ConnectivityProblem? = nil) -> Strings.HeaderStatus.State {
        .home(snapshot, network: network, problem: problem)
    }

    /// The stream down after a try: once it has stayed down
    /// `Connectivity.checkAfter`, the network is checked, again on each
    /// retry once the last check has aged (`Connectivity.freshFor`). An
    /// ordinary reconnect is back before then and says only "connecting…".
    /// A computer reached directly that doesn't answer may just be asleep,
    /// so only a Happy Cloud server's link says the network blocks it.
    private func diagnose(_ snapshot: HomeSnapshot) {
        guard !snapshot.live else {
            diagnosing?.cancel(); diagnosing = nil
            HappyCore.Connectivity.shared.connected()
            connectivity = nil
            awaySince = nil
            return
        }
        guard snapshot.reconnecting else { return }
        let since = awaySince ?? .now
        awaySince = since
        guard networkPath, diagnosing == nil else { return }
        let cloud = isCloud
        diagnosing = Task { [weak self] in
            let delay = HappyCore.Connectivity.checkDelay(awaySince: since, now: .now)
            if delay > 0 { try? await Task.sleep(for: .seconds(delay)) }
            guard !Task.isCancelled, self?.home.live == false else { return }
            let found = await HappyCore.Connectivity.shared.diagnose()
            guard let self, !Task.isCancelled else { return }
            diagnosing = nil
            guard !home.live else { return }
            let shown: ConnectivityProblem? = found == .blocked && !cloud ? nil : found
            guard shown != connectivity else { return }
            connectivity = shown
            updateHeaderState()
        }
    }

    private func updateHeaderState() {
        let next = Self.headerState(snapshot: home, network: networkPath, problem: connectivity)
        guard next != headerState else { return }
        headerState = next
        link.want(next)
    }

    /// The pairing's own check, as `AgentConnections` says it (or a test).
    func receive(status: ConnectionStatus) {
        connectionStatus = status
        updateHeaderState()
    }

    /// What home lists, now and as it changes: the rows a screen finds its
    /// chat's among, as home draws them.
    func watchHome(_ watch: @escaping (HomeSnapshot) -> Void) -> Watch {
        let id = UUID()
        homeWatchers[id] = watch
        watch(home)
        return Watch { [weak self] in self?.homeWatchers.removeValue(forKey: id) }
    }

    /// A snapshot from the engine (or a test standing in for it).
    func receive(home snapshot: HomeSnapshot) {
        if snapshot.live, !home.live { images.retryFailed(); reconnected() }
        let automata = snapshot.automata != home.automata || snapshot.automataArchived != home.automataArchived
        let lost = snapshot.lostContent.subtracting(home.lostContent)
        let memberChanged = home.userId != snapshot.userId
        home = snapshot
        if memberChanged && isCloud { NotificationCenter.default.post(name: Self.agentCallsChanged, object: self) }
        scripts.follow(snapshot.widgets)
        widgetPages.running.follow(snapshot.widgets)
        // Out of the person's reach: no event ends a run they no longer
        // see, so what was read of its conversation is dropped.
        warm.home(snapshot)
        for agentId in lost { warm.forget(agentId) }
        if automata { warm.automataChanged() }
        let channels = References.Channel.all(in: snapshot.allRows)
        let quests = snapshot.quests.map { Dictionary($0.map { ($0.id, $0.name) }, uniquingKeysWith: { first, _ in first }) }
        if channels != self.channels || quests != self.quests || snapshot.links != links {
            self.channels = channels
            self.quests = quests
            links = snapshot.links
            self.snapshot.references.chats = channels
            self.snapshot.references.quests = quests
            self.snapshot.references.genUIServed.links = links
            for watcher in watchers.values { watcher(self.snapshot) }
        }
        ChiefOfStaffName.keep(snapshot.chiefOfStaffName, for: accountID)
        madeProfile?.placeholderSeed = personSeed
        diagnose(snapshot)
        updateHeaderState()
        for watch in homeWatchers.values { watch(snapshot) }
    }

    /// What headers show of the link, now and on every change (`link`).
    func watchHeader(_ watch: @escaping (Strings.HeaderStatus.State) -> Void) -> Watch {
        link.watch(watch)
    }
}

/// Stops watching at `invalidate`, or when it is let go of, whichever comes
/// first, and exactly once. The cancel always runs on the main actor.
///
/// Not `isolated deinit`. That aborts on the iOS 26.3 simulator runtime
/// whenever a screen holding one is freed: libmalloc's "pointer being freed
/// was not allocated", in `TaskLocal::StopLookupScope::~StopLookupScope`
/// under `swift_task_deinitOnExecutor`. It is the runtime's hop to the
/// actor that fails, not this code: clean main (829dab29f) aborts the same
/// way, and the same build is fine on 26.5. Whether a 26.3 device does it
/// too is untested; this avoids the hop either way.
///
/// A `@MainActor` class does not promise its deinit runs on the main actor:
/// the last reference can go anywhere, so the deinit says where it is.
@MainActor
final class Watch {
    private var cancel: (@MainActor @Sendable () -> Void)?

    init(_ cancel: @escaping @MainActor @Sendable () -> Void) { self.cancel = cancel }

    func invalidate() {
        // Taken before it is called, so a cancel that lets this watch go
        // (`deinit` below) finds nothing left to call.
        let cancel = cancel
        self.cancel = nil
        cancel?()
    }

    /// Nonisolated, and the only thing left holding the object, so reading
    /// the cancel races with nothing. The cancel itself is `Sendable` and
    /// main-actor, and it never names the watch, so handing it on is safe.
    deinit {
        guard let cancel else { return }
        if Thread.isMainThread {
            MainActor.assumeIsolated { cancel() }
        } else {
            DispatchQueue.main.async { cancel() }
        }
    }
}

extension Session {
    /// The picture beside an agent's bubbles in its conversation: the Chief
    /// of Staff's, as its row wears it; nil for every other agent.
    func agentFace(_ agentId: String) -> Row.Mark? {
        let row = snapshot.allRows.first { $0.isHappy && $0.agentId == agentId } ?? home.allRows.first { $0.isHappy && $0.agentId == agentId }
        return row?.mark ?? (snapshot.happyAgentId == agentId ? .happy : nil)
    }

    /// What members' own agents are called and wear in channels: the
    /// server's Chief of Staff's name and picture.
    var channelAgent: ChannelAgent {
        let row = home.allRows.first { $0.isHappy } ?? snapshot.allRows.first { $0.isHappy }
        return ChannelAgent(name: home.chiefOfStaffName ?? ChiefOfStaffName.kept(for: accountID), mark: row?.mark ?? .happy)
    }
}
#endif
