import Foundation
import GRDB
import HappyCrypto
import HappyStore
import HappyWire

/// Only this controller opens sessions. Account transitions are serialized
/// across suspension points, and only the active session runs sync.
@MainActor
public final class AccountController {
    public enum State {
        case signedOut
        case signedIn(AccountSession)
        case agentConnection(AgentConnection)
    }

    public private(set) var state: State = .signedOut {
        didSet { onChange?(state) }
    }
    public var onChange: ((State) -> Void)?
    /// Candidate server for onboarding/add-account; sessions use the registry.
    public let serverConfig: ServerConfig
    public let clientID: String
    /// Settings of the active account. This instance is replaced on a
    /// switch; read it again after account observations rather than retaining
    /// it across account transitions.
    public private(set) var localSettings: LocalSettings
    public private(set) var isAddingAccount = false
    public let agentConnections: AgentConnections
    /// With no Happy account to open (none chosen at launch, or the last
    /// one signed out), a paired computer opens instead of Welcome, at once.
    /// Set by builds
    /// where a computer is a home of its own (`Preference.isAvailable`).
    public var fallsBackToAgentConnection = false
    /// Paired computers are offered at all. Off (the Direct connection
    /// experiment, off), they stay paired and stored but are neither listed
    /// nor opened, so turning it on again brings them back. Set before
    /// `restore`; afterwards through `setShowsComputers`.
    public var showsAgentConnections = true

    private let accountCredentialStore: AccountCredentialStore
    private let rnServerImport: @Sendable () -> ImportedAccountServer
    private let configuredStoreDirectory: URL?
    /// Frozen after the one background bootstrap. A failed setup keeps this
    /// controller in memory, matching the composition root's former nil URL.
    private var storageDirectory: URL?
    private var storagePreparation: Task<URL?, Never>?
    private let transport: HTTPTransport
    private let connector: WebSocketConnector
    private let appState: @Sendable () async -> String
    private let deliveryActivity: @Sendable (Bool) async -> Void
    private let settingsFactory: ((String) -> KeyValueStore)?
    private var settingsStores: [String: LocalSettings] = [:]
    private var memoryStores: [String: LocalStore] = [:]
    private var registry = AccountRegistry() {
        // An account being removed never comes back, whatever an operation
        // that began before its removal sets.
        didSet {
            guard !removing.isEmpty, registry.entries.contains(where: { removing.contains($0.id) }) else { return }
            registry = registry.removing(removing)
        }
    }
    public let cloudDirectory: CloudDirectory?
    public var cliShareAccess: KeychainShareAccessStore?
    private var registryLoaded = false
    /// Accounts signed out or disconnected whose cleanup hasn't finished:
    /// never listed, whatever the Keychain or a stale registry still says.
    private var removing: Set<String> = []
    private var removals: [String: Task<Void, Error>] = [:]
    private var removalsLoading: Task<Void, Never>?
    private let removalJournal = AccountRemovalJournal()
    private let pushQueue: PushUnregisterQueue
    private var busy = false
    /// The account a switch was asked for last: a switch asked for while
    /// another is under way waits for it, and a newer one supersedes it.
    private var switchTarget: AccountSummary.ID?
    private var observers: [UUID: AccountsObserver] = [:]
    private var cancelProfileObservation: (() -> Void)?
    // Internal injection seams exercise the actual suspension and I/O paths.
    var registryWriter = AccountRegistryWriter()
    var prepareAccountStorage: @Sendable (URL?) throws -> Void = AccountStorageDirectory.prepare
    var readRegistryDisplays: @Sendable ([AccountRegistryEntry], [String: LocalStore], URL?) throws -> [String: AccountDisplay?] = AccountController.readDisplays
    var prepareSessionDirectory: @Sendable (URL, String) throws -> Void = AccountSession.prepareDirectory
    /// Where a removal's cleanup stands once it is written down; a test
    /// holds it here to stand for the app killed straight after.
    var holdRemoval: @Sendable () async -> Void = {}
    /// Every Happy account session opened, as it opens; a test closes them
    /// all to stand for the app killed, which closes their databases.
    var sessionOpened: (AccountSession) -> Void = { _ in }
    /// How every account's pictures are fetched.
    var pictureFetch: AccountPictures.Fetch = { [downloader = PictureDownloader()] url, limit in
        await downloader.data(url, limit: limit)
    }
    private var pictureCaches: [AccountSummary.ID: AccountPictures] = [:]
    private var registryRevision: UInt64 = 0
    private var profileGeneration: UInt64 = 0
    private var profileGenerations: [String: UInt64] = [:]
    private var profileObservationGeneration: UInt64 = 0
    private var profileDirty = false
    private var profilePersistenceTask: Task<Void, Never>?

    public init(
        serverConfig: ServerConfig,
        clientID: String,
        credentialStore: CredentialStore,
        storeDirectory: URL?,
        localSettings: KeyValueStore = InMemoryKeyValueStore(),
        accountCredentialStore: AccountCredentialStore? = nil,
        agentConnectionCredentialStore: any AgentConnectionCredentialStore = InMemoryAgentConnectionCredentialStore(),
        cloudDirectory: CloudDirectory? = nil,
        agentTransport: @escaping @Sendable (AgentConnectionCredentials) -> any AgentTransport = { AgentHTTPTransport(address: $0.address, port: $0.port, publicUrl: $0.publicUrl, tailcatAvailable: $0.tailcatAvailable != false) },
        rnServerImport: @escaping @Sendable () -> ImportedAccountServer = { RNServerConfigImporter.readFromDocuments() },
        localSettingsFactory: ((String) -> KeyValueStore)? = nil,
        transport: HTTPTransport = URLSessionTransport(),
        connector: WebSocketConnector = URLSessionWebSocketConnector(),
        appState: @escaping @Sendable () async -> String = AccountSession.Dependencies.alwaysActive,
        deliveryActivity: @escaping @Sendable (Bool) async -> Void = AccountSession.Dependencies.noDeliveryActivity,
        pushUnregisterStore: any PushUnregisterStore = InMemoryPushUnregisterStore()
    ) {
        self.cloudDirectory = cloudDirectory
        self.serverConfig = serverConfig
        self.clientID = clientID
        self.accountCredentialStore = accountCredentialStore ?? InMemoryAccountCredentialStore(sharedStore: credentialStore)
        self.rnServerImport = rnServerImport
        self.configuredStoreDirectory = storeDirectory
        self.localSettings = LocalSettings(storage: localSettings)
        self.settingsFactory = localSettingsFactory
        self.transport = transport
        self.connector = connector
        self.appState = appState
        self.deliveryActivity = deliveryActivity
        pushQueue = PushUnregisterQueue(store: pushUnregisterStore, transport: transport, clientID: clientID)
        self.agentConnections = AgentConnections(credentials: agentConnectionCredentialStore, directory: storeDirectory, makeTransport: agentTransport)
        self.agentConnections.onChange = { [weak self] in
            guard let self else { return }
            self.notifyAccounts()
            // The one open put on the waitlist: it closes, as if it were gone.
            if case .agentConnection = self.state, let account = self.agentConnections.active, account.waitlisted == true {
                return self.closeWaitlisted(account.id)
            }
            if case .agentConnection = self.state, let account = self.agentConnections.active { self.state = .agentConnection(account) }
        }
    }

    public var session: AccountSession? {
        if case .signedIn(let session) = state { return session }
        return nil
    }

    /// Whether the signed-in account is a legacy one, whose key can be
    /// shown and handed to another device; false with none signed in.
    public var sessionIsLegacy: Bool {
        guard let id = session?.keys.anonID else { return false }
        return registry.entries.first { $0.id == id }?.origin != .madeForComputer
    }

    /// The Happy account a computer's code goes to when it doesn't ask for
    /// a new one: the one in use, else the one used last (the registry's
    /// active one, kept while an agent connection is shown), else the one
    /// added last. Nil with none signed in, or none whose server is
    /// confirmed: then a computer's code makes one.
    public var accountForComputer: AccountSummary? {
        let ready = accounts.filter { !$0.isAgentConnection && $0.serverConfirmed }
        return ready.first(where: \.isActive) ?? ready.first { $0.id == registry.activeID } ?? ready.last
    }

    public var accounts: [AccountSummary] {
        let legacy = registry.entries.sorted { $0.addedOrder < $1.addedOrder }.map { entry in
            let display = entry.display
            var summary = AccountSummary(id: entry.id, serverURL: entry.serverURL,
                           name: display?.name, username: display?.username,
                           avatarURL: display?.avatarURL, avatarThumbhash: display?.avatarThumbhash,
                           isActive: session?.keys.anonID == entry.id,
                           usesSharedItem: entry.location == .shared,
                           serverConfirmed: entry.serverConfirmed)
            summary.origin = entry.origin
            summary.computerName = display?.computerName
            return summary
        }
        guard showsAgentConnections else { return legacy }
        // A waitlisted server isn't one to switch to (`agentConnections.waitlisted`).
        return legacy + agentConnections.usable.sorted { $0.addedAt < $1.addedAt }.map { account in
            var value = AccountSummary(id: account.id, serverURL: URL(string: "http://server.tailcat")!, name: account.name, avatarThumbhash: account.thumbhash, isActive: agentConnections.activeID == account.id, usesSharedItem: false)
            value.isAgentConnection = true; value.connectionStatus = account.status.title
            return value
        }
    }

    /// The selected account whose RN server file needs manual confirmation.
    /// It has no AccountSession and never uses its credentials on the network.
    public var pendingServerConfirmation: AccountSummary? {
        guard session == nil else { return nil }
        return accounts.first { $0.id == registry.activeID && !$0.serverConfirmed }
    }

    /// The pictures of a signed-in account, active or not, kept in its own
    /// directory; nil for an account that isn't signed in here.
    public func pictures(for id: AccountSummary.ID) -> AccountPictures? {
        guard registry.entries.contains(where: { $0.id == id }) else { return nil }
        if let pictures = pictureCaches[id] { return pictures }
        // Registry entries are published only after bootstrap has resolved.
        let directory = storageDirectory.map {
            AccountSession.accountDirectory(directory: $0, id: id).appendingPathComponent("pictures", isDirectory: true)
        }
        let pictures = AccountPictures(owner: id, directory: directory, fetch: pictureFetch)
        pictureCaches[id] = pictures
        return pictures
    }

    /// Delivers a snapshot now and on inventory, active-account or profile
    /// changes. Retain the token for as long as the switcher needs updates.
    public func observeAccounts(_ handler: @escaping ([AccountSummary]) -> Void) -> AccountsObservation {
        let id = UUID()
        let observation = AccountsObservation { [weak self] in
            Task { @MainActor [weak self] in self?.observers.removeValue(forKey: id) }
        }
        observers[id] = AccountsObserver(observation: observation, handler: handler)
        handler(accounts)
        return observation
    }

    private func notifyAccounts() {
        let snapshot = accounts
        for observer in Array(observers.values) {
            guard let token = observer.observation, !token.isCancelled else { continue }
            observer.handler(snapshot)
        }
    }

    /// The signed-in account whose store holds `sessionId`, so a tapped
    /// notification opens in the account it came from: the active account
    /// first, then the others in added order. Inactive stores are read with
    /// GRDB's read-only configuration, like `AccountDisplay.read`. Accounts
    /// waiting for server confirmation have no session to open and are
    /// skipped. Nil when no store holds it.
    public func accountHoldingSession(_ sessionId: String) async throws -> AccountSummary.ID? {
        let activeStore = session?.store
        let activeID = session?.keys.anonID
        let others = registry.entries
            .filter { $0.serverConfirmed && $0.id != activeID }
            .sorted { $0.addedOrder < $1.addedOrder }
        let memoryStores = self.memoryStores
        let directory = storageDirectory
        return try await Task.detached {
            var lookupError: (any Error)?
            if let activeStore {
                do { if try activeStore.session(id: sessionId) != nil { return activeID } }
                catch { lookupError = error }
            }
            for entry in others {
                if let store = memoryStores[entry.id] {
                    do { if try store.session(id: sessionId) != nil { return entry.id } }
                    catch { lookupError = lookupError ?? error }
                    continue
                }
                guard let directory else { continue }
                let url = AccountSession.accountDirectory(directory: directory, id: entry.id).appendingPathComponent("store.sqlite")
                guard FileManager.default.fileExists(atPath: url.path) else { continue }
                do {
                    if try await Self.readSession(id: sessionId, at: url) { return entry.id }
                } catch {
                    lookupError = lookupError ?? error
                }
            }
            if let lookupError { throw lookupError }
            return nil
        }.value
    }

    /// Each signed-in Happy account's stored `analyticsOptOut` setting, the
    /// open one from its store and the rest from their files. One whose settings
    /// can't be read counts as opted out; one with no store yet has none.
    public func analyticsOptOuts() async -> [AccountSummary.ID: Bool] {
        let activeStore = session?.store
        let activeID = session?.keys.anonID
        let ids = registry.entries.map(\.id)
        let memoryStores = self.memoryStores
        let directory = storageDirectory
        return await Task.detached {
            var out: [AccountSummary.ID: Bool] = [:]
            for id in ids {
                let snapshot: SettingsSnapshot?
                if id == activeID, let activeStore {
                    snapshot = try? activeStore.settingsSnapshot()
                } else if let store = memoryStores[id] {
                    snapshot = try? store.settingsSnapshot()
                } else if let url = directory.map({ AccountSession.accountDirectory(directory: $0, id: id).appendingPathComponent("store.sqlite") }) {
                    guard FileManager.default.fileExists(atPath: url.path) else { out[id] = false; continue }
                    snapshot = try? await LocalStore.settingsSnapshot(at: url)
                } else {
                    snapshot = SettingsSnapshot()
                }
                out[id] = snapshot.map { AccountSettings($0).analyticsOptOut } ?? true
            }
            return out
        }.value
    }

    /// Read-only connections can meet the previous pool's final checkpoint
    /// while it removes WAL sidecars. Busy handling covers SQL locks; one
    /// bounded reopen also covers the sidecar-open race.
    private nonisolated static func readSession(id: String, at url: URL) async throws -> Bool {
        var configuration = Configuration()
        configuration.readonly = true
        configuration.busyMode = .timeout(2)
        for attempt in 0..<2 {
            do {
                return try await DatabaseQueue(path: url.path, configuration: configuration).read { db in
                    try SessionRecord.exists(db, key: id)
                }
            } catch {
                guard attempt == 0, let error = error as? DatabaseError,
                      [.SQLITE_BUSY, .SQLITE_LOCKED, .SQLITE_CANTOPEN].contains(error.resultCode) else { throw error }
                try await Task.sleep(for: .milliseconds(10))
            }
        }
        return false
    }

    /// Presents onboarding without logging out. Cancel leaves the current
    /// account and session intact. signIn adds and activates the result.
    public func beginAddingAccount() { isAddingAccount = true }
    public func cancelAddingAccount() { isAddingAccount = false }

    /// Switching quickly never fails for it: this waits for whatever is
    /// under way, and a newer switch asked for meanwhile supersedes this
    /// one (`CancellationError`), so the last choice is the one that opens.
    public func switchAccount(to id: AccountSummary.ID) async throws {
        switchTarget = id
        while busy { try? await Task.sleep(for: .milliseconds(5)) }
        guard switchTarget == id else { throw CancellationError() }
        switchTarget = nil
        busy = true
        defer { finishOperation() }
        if showsAgentConnections, agentConnections.usable.contains(where: { $0.id == id }) {
            try await activateAgentConnection(id)
            return
        }
        let values = try await reconcile()
        guard let entry = registry.entries.first(where: { $0.id == id }), let value = values[id] else {
            throw AccountSwitchError.unknownAccount
        }
        guard session?.keys.anonID != id else { return }
        let next = entry.serverConfirmed ? try await makeSession(value.credentials, entry: entry) : nil
        var updated = registry
        updated.activeID = id
        updated = try await persistRegistry(updated, preservingProfilesSince: profileGeneration)
        if let next {
            try await activate(next, registry: updated)
        } else {
            try await selectUnconfirmed(registry: updated)
        }
    }

    /// Settles a pending imported server without probing or sending a token
    /// first. Session creation is gated on the validated, persisted choice.
    public func confirmServer(_ url: URL, for id: AccountSummary.ID) async throws {
        guard !busy else { throw AccountSwitchError.operationInProgress }
        busy = true
        defer { finishOperation() }
        let url = try ServerConfig.validate(url.absoluteString)
        let values = try await reconcile()
        guard let index = registry.entries.firstIndex(where: { $0.id == id }),
              let value = values[id] else { throw AccountSwitchError.unknownAccount }
        var updated = registry
        updated.entries[index].serverURL = url
        updated.entries[index].serverConfirmed = true
        updated.activeID = id
        updated = try await persistRegistry(updated, preservingProfilesSince: profileGeneration)
        registry = updated
        let next = try await makeSession(value.credentials, entry: updated.entries[index])
        try await activate(next, registry: registry)
    }

    public var authService: AuthService {
        AuthService(api: HappyAPI(serverURL: authenticationServerURL, clientID: clientID, transport: transport))
    }

    private var authenticationServerURL: URL {
        isAddingAccount ? serverConfig.serverURL : (session?.api.serverURL ?? serverConfig.serverURL)
    }

    public func checkServer(_ url: URL) async -> ServerCheckResult {
        await ServerProbe(transport: transport).check(url)
    }

    /// A directory membership can be saved just to drive an unfinished
    /// setup chat. With no explicit selection, ask in Your servers. Older
    /// pairings without a directory still need the automatic fallback.
    private var fallbackConnections: [AgentConnection] {
        agentConnections.usable.filter { connection in
            guard let owner = agentConnections.membership(for: connection.id)?.accountID else { return true }
            return cloudDirectory?.entries.contains { $0.id == owner } != true
        }
    }

    private var fallbackConnection: AgentConnection? {
        let candidates = fallbackConnections
        return candidates.first(where: { !$0.revoked }) ?? candidates.first
    }

    /// `openingAgentConnection`: a paired computer opens rather than the Happy
    /// account chosen last, `preferred` if it is one (carrying over the
    /// filter that showed a computer's V2 over the account's home).
    public func restore(openingAgentConnection: Bool = false, preferred: String? = nil) async {
        guard session == nil, !busy else { return }
        busy = true
        defer { finishOperation() }
        _ = await prepareStorageDirectory()
        try? await cloudDirectory?.restore()
        do {
            try await agentConnections.restore()
            if openingAgentConnection, showsAgentConnections, agentConnections.active == nil {
                let chosen = agentConnections.usable.first { $0.id == preferred && !$0.revoked }
                if let computer = chosen ?? fallbackConnections.first(where: { !$0.revoked }) { try await agentConnections.select(computer.id) }
            }
            if showsAgentConnections, let active = agentConnections.active {
                // Launched while locked (by Siri or a car): the Happy
                // accounts' items are readable only unlocked, the agent
                // connection's after the first unlock. It opens all the
                // same, and the accounts are read once the phone unlocks.
                do { _ = try await reconcile() } catch { reconcileWhenUnlocked() }
                localSettings = settings(for: active.id)
                state = .agentConnection(active)
                notifyAccounts()
                return
            }
        } catch { }
        // A Happy account opens, not the connection the launch's tunnel was for.
        agentConnections.startup?.keep(nil)
        await restoreLegacy()
        // Nothing chosen opens: a paired computer does, unless the person
        // left them all.
        if fallsBackToAgentConnection, showsAgentConnections, !agentConnections.left, case .signedOut = state, pendingServerConfirmation == nil, let computer = fallbackConnection {
            try? await activateAgentConnection(computer.id)
        }
    }

    private func restoreLegacy() async {
        do {
            let values = try await reconcile()
            guard let id = registry.activeID,
                  let entry = registry.entries.first(where: { $0.id == id }), let value = values[id] else { return }
            if entry.serverConfirmed {
                let next = try await makeSession(value.credentials, entry: entry)
                try await activate(next, registry: registry)
            } else {
                try await selectUnconfirmed(registry: registry)
            }
        } catch {
            // A locked Keychain or an unreadable cache never deletes credentials.
        }
    }

    private var unlockWatch: NSObjectProtocol?
    /// UIKit's `protectedDataDidBecomeAvailableNotification`, by name: this
    /// module imports no UIKit.
    static let protectedDataAvailable = Notification.Name("UIApplicationProtectedDataDidBecomeAvailable")

    /// The Happy accounts read again once the phone is unlocked, for the
    /// switcher, unless something read them first.
    private func reconcileWhenUnlocked() {
        guard unlockWatch == nil else { return }
        unlockWatch = NotificationCenter.default.addObserver(forName: Self.protectedDataAvailable, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, let watch = self.unlockWatch else { return }
                NotificationCenter.default.removeObserver(watch)
                self.unlockWatch = nil
                Task { @MainActor in
                    // An operation under way reads them itself.
                    guard !self.registryLoaded, !self.busy else { return }
                    self.busy = true
                    defer { self.finishOperation() }
                    guard (try? await self.reconcile()) != nil else { return }
                    self.notifyAccounts()
                }
            }
        }
    }

    /// Adds/reauthenticates and activates; other signed-in accounts survive.
    /// `origin` is how a new account came here; one signed in again keeps
    /// the origin it had.
    public func signIn(_ credentials: Credentials, origin: AccountOrigin = .legacy) async throws {
        guard !busy else { throw AccountSwitchError.operationInProgress }
        let id = try accountID(credentials)
        // Signed in again while its sign-out was still being cleaned up:
        // that ends first, then it is an account like any other.
        if removing.contains(id) {
            _ = try? await removals[id]?.value
            guard !busy else { throw AccountSwitchError.operationInProgress }
            removals.removeValue(forKey: id)
            removing.remove(id)
            removalJournal.finish(id)
        }
        busy = true
        defer { finishOperation() }
        _ = try await reconcile()
        let generation = profileGeneration
        let existing = registry.entries.first { $0.id == id }
        guard existing?.serverConfirmed != false else { throw AccountSwitchError.serverNeedsConfirmation }
        let location = try existing?.location ?? (accountCredentialStore.sharedIsEmpty() ? .shared : .own)
        let entry = AccountRegistryEntry(id: id, serverURL: authenticationServerURL, location: location,
                                         addedOrder: existing?.addedOrder ?? nextOrder, display: existing?.display,
                                         origin: existing?.origin ?? origin)
        let next = try await makeSession(credentials, entry: entry)
        try accountCredentialStore.save(StoredAccountCredentials(credentials: credentials, serverURL: entry.serverURL), id: id, location: location)
        var updated = registry
        updated.entries.removeAll { $0.id == id }
        updated.entries.append(entry)
        updated.activeID = id
        updated = try await persistRegistry(updated, preservingProfilesSince: generation)
        isAddingAccount = false
        try await activate(next, registry: updated)
    }

    /// A new Happy account for a computer's code, as happy-app's first run
    /// makes one: the account is made on the server chosen, handed to the
    /// computer, and only once the computer has it kept here and made the
    /// active one (`signIn`). Anything short of that, a code already used
    /// included, keeps nothing: the accounts here and the active one stay
    /// as they were.
    public func addAccount(approvingTerminal publicKey: Data) async throws -> PairingOutcome {
        let wasAdding = isAddingAccount
        isAddingAccount = true
        var kept = false
        defer { if !kept { isAddingAccount = wasAdding } }
        let credentials = try await authService.createAccount()
        guard let secret = credentials.secretData else { throw CryptoError.invalidInput("credentials secret") }
        let api = HappyAPI(serverURL: serverConfig.serverURL, clientID: clientID, transport: transport, token: credentials.token)
        let outcome = try await LegacyPairingService(api: api, keys: AccountKeys(secret: secret)).approve(.terminal(publicKey: publicKey))
        guard outcome == .terminalConnected else { return outcome }
        try await signIn(credentials, origin: .madeForComputer)
        kept = true
        return outcome
    }

    /// Signs out the active account only. The next account by added order
    /// becomes active.
    public func signOut() async {
        if let id = agentConnections.activeID { try? await signOut(accountID: id); return }
        guard let id = session?.keys.anonID else {
            if !busy { localSettings.clear() }
            return
        }
        try? await signOut(accountID: id)
    }

    /// `beginSignOut`, then waits for the cleanup it left going. Throws what
    /// that cleanup ran into; the account is gone regardless, and the next
    /// launch finishes forgetting it.
    public func signOut(accountID id: AccountSummary.ID) async throws {
        try await beginSignOut(accountID: id).value
    }

    /// Signs a Happy account out, or disconnects an agent, at once and for
    /// good: it leaves `accounts` now, and if it was the one open, the next
    /// account opens in its place (an agent at once, a Happy account once
    /// its store is open, a few milliseconds), or nothing with none left.
    /// Nothing here waits on the network.
    ///
    /// What is slow goes on in the returned task, which nothing on screen
    /// waits for: the old session and socket stopped, the push token's
    /// removal queued for the server (`PushUnregisterQueue`), the Keychain
    /// item, store, pictures, folder and device settings deleted. It is
    /// written down first (`AccountRemovalJournal`), so a kill in the middle
    /// finishes at the next launch and the account never comes back.
    @discardableResult
    public func beginSignOut(accountID id: AccountSummary.ID) throws -> Task<Void, Error> {
        if agentConnections.accounts.contains(where: { $0.id == id }) { return disconnect(id) }
        guard let entry = registry.entries.first(where: { $0.id == id }) else { throw AccountSwitchError.unknownAccount }
        let wasActive = session.map { $0.keys.anonID == id } ?? (agentConnections.activeID == nil && registry.activeID == id)
        let removal = AccountRemoval(id: id, kind: .legacy, location: entry.location,
                                     serverURL: entry.serverConfirmed ? entry.serverURL : nil)
        // Written down before anything else: from this frame on, a kill
        // finishes it at the next launch rather than bringing it back.
        var journalFailure: Error?
        do { try removalJournal.add(removal) } catch { journalFailure = error }
        removing.insert(id)
        cliShareAccess?.remove(ShareAccess.relayPrefix + id)
        var updated = registry
        updated.entries.removeAll { $0.id == id }
        if wasActive { updated.activeID = updated.entries.min { $0.addedOrder < $1.addedOrder }?.id }
        registry = updated
        profileGenerations.removeValue(forKey: id)
        let pictures = pictureCaches.removeValue(forKey: id)
        let memoryStore = memoryStores[id]
        let handOff = wasActive ? self.handOff(from: id) : nil
        notifyAccounts()
        let cleanup = Task {
            var failure = journalFailure
            await holdRemoval()
            let old = await handOff?.value ?? nil
            // The inventory without it, before its credentials go.
            do { _ = try await persistRegistry(registry, preservingProfilesSince: profileGeneration) } catch { failure = failure ?? error }
            do {
                try await forgetHappyAccount(removal, session: old, pictures: pictures, store: memoryStore, openingStore: true)
            } catch {
                failure = failure ?? error
            }
            try finishRemoval(id, failure: failure)
        }
        removals[id] = cleanup
        return cleanup
    }

    /// Signed-out accounts' push tokens on their way to their servers.
    var pushUnregisters: PushUnregisterQueue { pushQueue }

    /// How long a removal waits for the old session to stop before its
    /// store is closed and its folder deleted anyway: a closed store refuses
    /// whatever a stuck request would still write.
    var teardownLimit: Duration = .seconds(10)

    /// Everything a Happy account's removal leaves for later, in an order a
    /// kill can interrupt anywhere and the next launch resume (`removal`
    /// says what it needs): the push token's removal kept for the server,
    /// the Keychain item, the session stopped, the store erased and closed,
    /// the folder and the device settings.
    private func forgetHappyAccount(_ removal: AccountRemoval, session old: AccountSession?, pictures: AccountPictures?,
                                    store: LocalStore?, openingStore: Bool) async throws {
        let id = removal.id
        var failure: Error?
        // The push token goes from the account's own server with the
        // account's own credentials (AuthContext.tsx `logout`), never to a
        // server the person hasn't confirmed; kept with what it needs
        // before the credentials go, and sent when it can be.
        if let serverURL = removal.serverURL, let location = removal.location, let pushToken = settings(for: id).registeredPushToken {
            var token = old?.credentials.token
            if token == nil { token = (try? await Self.credentials(of: id, at: location, in: accountCredentialStore))?.token }
            if let token {
                try? await pushQueue.enqueue(PendingPushUnregister(serverURL: serverURL, token: token, pushToken: pushToken), id: id)
            }
        }
        if let location = removal.location {
            let credentialStore = accountCredentialStore
            do { try await Task.detached { try credentialStore.remove(id: id, location: location) }.value } catch { failure = error }
        }
        if let old { await waitAtMost(teardownLimit) { await old.stop() } }
        // No picture is written once this returns, so none lands in the
        // directory being removed.
        await pictures?.close()
        let removedStore = old?.store ?? store
        do {
            try await Task.detached { [directory = storageDirectory] in
                try Self.eraseAccountFiles(id: id, store: removedStore, directory: directory, openingStore: openingStore)
            }.value
        } catch {
            // Never unlink a database whose erase or close failed.
            failure = failure ?? error
        }
        settings(for: id).clear()
        memoryStores.removeValue(forKey: id)
        if let failure { throw failure }
    }

    /// The agent's half of `beginSignOut`. Device tokens can't reach the
    /// connector's management routes, so nothing is sent: the phone forgets
    /// the agent, and the desktop's device list revokes it.
    private func disconnect(_ id: String) -> Task<Void, Error> {
        var journalFailure: Error?
        do { try removalJournal.add(AccountRemoval(id: id, kind: .agent)) } catch { journalFailure = error }
        let wasActive = agentConnections.activeID == id
        removing.insert(id)
        let teardown = agentConnections.forget(id)
        var handOff: Task<AccountSession?, Never>?
        if wasActive, case .agentConnection = state {
            if let next = fallbackConnections.first {
                agentConnections.open(next.id)
                localSettings = settings(for: next.id)
                state = .agentConnection(next)
            } else if registry.entries.contains(where: \.serverConfirmed) {
                // A Happy account opens instead, with no first screen
                // between, once its store is open.
                handOff = self.handOff(from: id)
            } else {
                localSettings = LocalSettings(storage: InMemoryKeyValueStore())
                state = .signedOut
            }
        }
        notifyAccounts()
        MediaLibrary.forget(namespace: "agent/\(id)")
        let cleanup = Task {
            var failure = journalFailure
            await holdRemoval()
            _ = await handOff?.value
            if let teardown {
                do { try await agentConnections.finishRemoval(teardown) } catch { failure = failure ?? error }
            }
            settings(for: id).clear()
            try finishRemoval(id, failure: failure)
        }
        removals[id] = cleanup
        return cleanup
    }

    /// The account `id` that was open has gone: the next Happy account by
    /// added order opens in its place, or one waiting for its server to be
    /// confirmed, or an agent, or nothing. Returns the session that was
    /// open, for the cleanup to stop once the new one shows.
    private func handOff(from id: String) -> Task<AccountSession?, Never> {
        // Nothing to open off the main thread and nothing else under way:
        // done in this call.
        if !busy, registry.entries.min(by: { $0.addedOrder < $1.addedOrder })?.serverConfirmed != true {
            let old = session?.keys.anonID == id ? session : nil
            if old != nil { stopProfileObservation() }
            showWithoutHappyAccount()
            return Task { old }
        }
        return Task {
            // A transition already under way ends first; nothing else
            // starts until this one has.
            while busy { try? await Task.sleep(for: .milliseconds(5)) }
            busy = true
            defer { finishOperation() }
            let old = session?.keys.anonID == id ? session : nil
            // Something else opened meanwhile: it stays.
            guard old != nil || session == nil && agentConnections.activeID == nil else { return nil }
            if old != nil { stopProfileObservation() }
            var next: AccountSession?
            if let following = registry.entries.min(by: { $0.addedOrder < $1.addedOrder }), following.serverConfirmed,
               let credentials = try? await Self.credentials(of: following.id, at: following.location, in: accountCredentialStore) {
                next = try? await makeSession(credentials, entry: following)
            }
            // A newer sign-out took this one too while it opened.
            if let opened = next, !registry.entries.contains(where: { $0.id == opened.keys.anonID }) {
                await opened.stop()
                next = nil
            }
            if let next {
                localSettings = settings(for: next.keys.anonID)
                state = .signedIn(next)
                observeProfile(of: next)
                notifyAccounts()
                await next.start()
            } else {
                showWithoutHappyAccount()
            }
            return old
        }
    }

    /// The open server's account was put on the waitlist: another
    /// connection opens in its place, else what launch would open (a Happy
    /// account, or the first screen). It stays kept, waitlisted.
    private func closeWaitlisted(_ id: String) {
        if let next = fallbackConnection {
            agentConnections.open(next.id)
            localSettings = settings(for: next.id)
            state = .agentConnection(next)
            notifyAccounts()
            return
        }
        agentConnections.open(nil)
        localSettings = LocalSettings(storage: InMemoryKeyValueStore())
        state = .signedOut
        notifyAccounts()
        Task { await self.restore() }
    }

    /// No Happy account to open in place of the one gone: with none left,
    /// an agent where computers are a home of their own (no first screen
    /// between); otherwise nothing, or the next waiting for its server to be
    /// confirmed (`pendingServerConfirmation`).
    private func showWithoutHappyAccount() {
        if registry.entries.isEmpty, fallsBackToAgentConnection, showsAgentConnections,
           let computer = fallbackConnection {
            agentConnections.open(computer.id)
            localSettings = settings(for: computer.id)
            state = .agentConnection(computer)
        } else {
            localSettings = LocalSettings(storage: InMemoryKeyValueStore())
            state = .signedOut
        }
        notifyAccounts()
    }

    /// The end of a removal: struck from the journal only once all of it
    /// went, so anything left is tried again at the next launch; the
    /// account stays hidden until then.
    private func finishRemoval(_ id: String, failure: Error?) throws {
        if let failure { throw failure }
        removals.removeValue(forKey: id)
        removing.remove(id)
        removalJournal.finish(id)
    }

    /// Removals a kill interrupted, read once per launch before any
    /// account is listed: hidden, and finished behind whatever opens.
    private func loadRemovals(directory: URL?) async {
        if let loading = removalsLoading { return await loading.value }
        let loading = Task {
            let journal = removalJournal
            let pending = await Task.detached {
                journal.configure(directory: directory)
                return journal.pending()
            }.value
            removing.formUnion(pending.map(\.id))
            agentConnections.hidden.formUnion(pending.filter { $0.kind == .agent }.map(\.id))
            for removal in pending where removals[removal.id] == nil {
                removals[removal.id] = resumeRemoval(removal)
            }
            await pushQueue.resume()
        }
        removalsLoading = loading
        await loading.value
    }

    private func resumeRemoval(_ removal: AccountRemoval) -> Task<Void, Error> {
        Task {
            switch removal.kind {
            case .legacy:
                // Nothing has its store open at launch, so it goes as it is.
                try await forgetHappyAccount(removal, session: nil, pictures: nil, store: nil, openingStore: false)
            case .agent:
                try await agentConnections.finishRemoval(AgentConnections.Teardown(id: removal.id, job: nil, engine: nil))
                settings(for: removal.id).clear()
            }
            try finishRemoval(removal.id, failure: nil)
        }
    }

    /// Erased, then closed before its files go: a reader still holding the
    /// store reads `LocalStoreError.closed`, never a file unlinked under it.
    private nonisolated static func eraseAccountFiles(id: String, store: LocalStore?, directory: URL?, openingStore: Bool) throws {
        #if DEBUG
        dispatchPrecondition(condition: .notOnQueue(.main))
        #endif
        if let store {
            try store.eraseAll()
            try store.close()
        } else if openingStore, let directory {
            let file = AccountSession.accountDirectory(directory: directory, id: id).appendingPathComponent("store.sqlite")
            if FileManager.default.fileExists(atPath: file.path) {
                let store = try LocalStore.open(at: file)
                try store.eraseAll()
                try store.close()
            }
        }
        if let directory {
            let accountDirectory = AccountSession.accountDirectory(directory: directory, id: id)
            if FileManager.default.fileExists(atPath: accountDirectory.path) {
                try FileManager.default.removeItem(at: accountDirectory)
            }
        }
    }

    /// One account's credentials, read off the main thread.
    private nonisolated static func credentials(of id: String, at location: CredentialLocation, in store: AccountCredentialStore) async throws -> Credentials? {
        try await Task.detached {
            switch location {
            case .shared: return try store.shared().flatMap { (try? accountID($0)) == id ? $0 : nil }
            case .own: return try store.ownAccounts()[id]?.credentials
            }
        }.value
    }

    private var nextOrder: Int { (registry.entries.map(\.addedOrder).max() ?? -1) + 1 }

    /// Reconciles only after every credential read succeeds. A missing item
    /// is different from a temporary Keychain access error.
    private func reconcile() async throws -> [String: StoredAccountCredentials] {
        let directory = await prepareStorageDirectory()
        let generation = profileGeneration
        var updated = registryLoaded ? registry : try await registryWriter.load(directory: directory)
        var shared = try accountCredentialStore.shared()
        var own = try accountCredentialStore.ownAccounts()
        var sharedID = shared.flatMap { try? accountID($0) }
        // Signed out, its Keychain item not deleted yet: never listed again.
        let removing = removing
        own = own.filter { !removing.contains($0.key) }
        if let id = sharedID, removing.contains(id) {
            shared = nil
            sharedID = nil
        }
        // A rollback can authenticate an account that already had an own
        // item. Keep only its shared credentials after a successful read.
        if let sharedID, own[sharedID] != nil {
            try accountCredentialStore.remove(id: sharedID, location: .own)
        }
        updated.entries.removeAll { entry in
            entry.location == .shared ? entry.id != sharedID : own[entry.id] == nil || entry.id == sharedID
        }
        // Preserve relative added order while keeping its persisted integers
        // bounded, including after recovery from a hand-edited registry.
        updated.entries.sort { $0.addedOrder < $1.addedOrder }
        for index in updated.entries.indices { updated.entries[index].addedOrder = index }
        var values = own
        var importedServer: ImportedAccountServer?
        if let shared, let sharedID {
            let known = updated.entries.first { $0.id == sharedID }
            if known == nil {
                // MMKV reads, replay and CRC validation belong off main. Busy
                // keeps account transitions serialized; the generation captured
                // above still merges profiles delivered during this await.
                let importServer = rnServerImport
                importedServer = await Task.detached(priority: .userInitiated) { importServer() }.value
            }
            let url: URL
            if let known {
                url = known.serverURL
            } else if case .confirmed(let importedURL) = importedServer {
                url = importedURL
            } else {
                // Placeholder only; serverConfirmed gates every session.
                url = ServerConfig.defaultServerURL
            }
            values[sharedID] = StoredAccountCredentials(credentials: shared, serverURL: url)
        }
        for id in values.keys.sorted() where !updated.entries.contains(where: { $0.id == id }) {
            let value = values[id]!
            updated.entries.append(AccountRegistryEntry(id: id, serverURL: value.serverURL,
                location: id == sharedID ? .shared : .own,
                addedOrder: (updated.entries.map(\.addedOrder).max() ?? -1) + 1,
                serverConfirmed: id != sharedID || importedServer != .needsConfirmation))
        }
        let entries = updated.entries
        let memoryStores = self.memoryStores
        let readDisplays = readRegistryDisplays
        let displays = try await Task.detached { try readDisplays(entries, memoryStores, directory) }.value
        for index in updated.entries.indices {
            if let display = displays[updated.entries[index].id] { updated.entries[index].display = display }
        }
        if !updated.entries.contains(where: { $0.id == updated.activeID }) {
            updated.activeID = updated.entries.min { $0.addedOrder < $1.addedOrder }?.id
        }
        updated = try await persistRegistry(updated, preservingProfilesSince: generation)
        let changed = registry != updated
        registry = updated
        registryLoaded = true
        if changed { notifyAccounts() }
        return values
    }

    private nonisolated static func readDisplays(
        entries: [AccountRegistryEntry], stores: [String: LocalStore], directory: URL?
    ) throws -> [String: AccountDisplay?] {
        #if DEBUG
        dispatchPrecondition(condition: .notOnQueue(.main))
        #endif
        var displays: [String: AccountDisplay?] = [:]
        for entry in entries {
            if let store = stores[entry.id] {
                displays[entry.id] = .some(try AccountDisplay.read(store))
            } else if let directory {
                // A temporary read failure keeps the cached presentation.
                do { displays[entry.id] = .some(try AccountDisplay.read(directory: directory, id: entry.id)) }
                catch { }
            }
        }
        return displays
    }

    private func mergingProfiles(into value: AccountRegistry, since generation: UInt64) -> AccountRegistry {
        var result = value.removing(removing)
        for index in result.entries.indices {
            let id = result.entries[index].id
            guard (profileGenerations[id] ?? 0) > generation,
                  let live = registry.entries.first(where: { $0.id == id }) else { continue }
            result.entries[index].display = live.display
        }
        return result
    }

    /// Critical operations publish only the value successfully persisted. A
    /// profile arriving during I/O is merged and saved again before returning.
    /// Only main allocates revisions, and busy defers routine requests. Thus a
    /// critical request cannot be rejected by a newer request; the rejection
    /// branch is defensive, while generation changes are the normal retry case.
    private func persistRegistry(_ value: AccountRegistry, preservingProfilesSince generation: UInt64) async throws -> AccountRegistry {
        let directory = await prepareStorageDirectory()
        while true {
            let updated = mergingProfiles(into: value, since: generation)
            let currentGeneration = profileGeneration
            registryRevision += 1
            let revision = registryRevision
            let written = try await registryWriter.save(updated, directory: directory, revision: revision)
            guard written, currentGeneration == profileGeneration else { continue }
            profileDirty = false
            return updated
        }
    }

    private func finishOperation() {
        busy = false
        scheduleProfilePersistence()
    }

    /// Profile publication is immediate; failures keep that cached display.
    /// During a transition the critical writer merges it into the candidate,
    /// rather than allowing an old inventory to supersede that transition.
    private func scheduleProfilePersistence() {
        guard profileDirty, !busy, profilePersistenceTask == nil else { return }
        let value = registry
        let generation = profileGeneration
        registryRevision += 1
        let revision = registryRevision
        let writer = registryWriter
        let directory = storageDirectory
        profilePersistenceTask = Task { [weak self] in
            let written = (try? await writer.save(value, directory: directory, revision: revision)) == true
            guard let self else { return }
            self.profilePersistenceTask = nil
            if written, generation == self.profileGeneration { self.profileDirty = false }
            // Retry only for a newer profile, not indefinitely on an I/O error.
            if generation != self.profileGeneration { self.scheduleProfilePersistence() }
        }
    }

    /// Waits for currently scheduled routine writes, useful at lifecycle/test
    /// boundaries. Critical operations already await their own persistence.
    func flushProfilePersistence() async {
        scheduleProfilePersistence()
        while let task = profilePersistenceTask { await task.value }
    }

    private func settings(for id: String) -> LocalSettings {
        if let value = settingsStores[id] { return value }
        let value = LocalSettings(storage: settingsFactory?(id) ?? InMemoryKeyValueStore())
        settingsStores[id] = value
        return value
    }

    /// All async storage entry points await this same immutable decision. Only
    /// initial setup failure falls back; subsequent registry I/O still throws.
    /// Internal so tests can hold the real bootstrap across concurrent callers.
    func prepareStorageDirectory() async -> URL? {
        let task: Task<URL?, Never>
        if let existing = storagePreparation {
            task = existing
        } else {
            let directory = configuredStoreDirectory
            let prepare = prepareAccountStorage
            task = Task.detached {
                do {
                    try prepare(directory)
                    return directory
                } catch {
                    return nil
                }
            }
            storagePreparation = task
        }
        let directory = await task.value
        storageDirectory = directory
        await agentConnections.configureStorage(directory)
        await loadRemovals(directory: directory)
        return directory
    }

    private func makeSession(_ credentials: Credentials, entry: AccountRegistryEntry) async throws -> AccountSession {
        guard entry.serverConfirmed else { throw AccountSwitchError.serverNeedsConfirmation }
        let directory = await prepareStorageDirectory()
        let existing = memoryStores[entry.id]
        let prepareDirectory = prepareSessionDirectory
        let dependencies = AccountSession.Dependencies(
            serverURL: entry.serverURL, clientID: clientID, transport: transport,
            connector: connector, appState: appState, deliveryActivity: deliveryActivity)
        let next = try await Task.detached {
            let store: LocalStore
            var files: URL?
            var cacheDirectory: URL?
            if let directory {
                try prepareDirectory(directory, entry.id)
                store = try LocalStore.open(at: AccountSession.accountDirectory(directory: directory, id: entry.id).appendingPathComponent("store.sqlite"))
                files = AccountSession.accountDirectory(directory: directory, id: entry.id).appendingPathComponent("files", isDirectory: true)
                cacheDirectory = SessionFileCache.directory(inAccount: AccountSession.accountDirectory(directory: directory, id: entry.id))
            } else {
                store = try existing ?? LocalStore.inMemory()
            }
            return try AccountSession(credentials: credentials, store: store, dependencies: dependencies,
                                      filesDirectory: files, fileCacheDirectory: cacheDirectory)
        }.value
        if directory == nil { memoryStores[entry.id] = next.store }
        sessionOpened(next)
        return next
    }

    private func activate(_ next: AccountSession, registry: AccountRegistry) async throws {
        // Persist selection before releasing the old session.
        try await agentConnections.select(nil)
        stopProfileObservation()
        await session?.stop()
        self.registry = registry
        localSettings = settings(for: next.keys.anonID)
        state = .signedIn(next)
        observeProfile(of: next)
        notifyAccounts()
        await next.start()
    }

    private func selectUnconfirmed(registry: AccountRegistry) async throws {
        try await agentConnections.select(nil)
        stopProfileObservation()
        await session?.stop()
        self.registry = registry
        localSettings = LocalSettings(storage: InMemoryKeyValueStore())
        state = .signedOut
        notifyAccounts()
    }

    private func observeProfile(of session: AccountSession) {
        profileObservationGeneration += 1
        let generation = profileObservationGeneration
        let profiles = Task.detached { [weak self] in
            var previous: AccountProfile??
            for await snapshot in session.settingsFeed.snapshots() {
                guard !Task.isCancelled else { break }
                guard previous != .some(snapshot.profile) else { continue }
                previous = .some(snapshot.profile)
                let profile = snapshot.profile
                await self?.applyProfileDisplay(session: session, generation: generation) { current in
                    AccountDisplay.combined(profile, computerName: current?.computerName)
                }
            }
        }
        // The first computer names an account made for one.
        let computers = Task.detached { [weak self] in
            var previous: String??
            for await snapshot in session.machinesFeed.snapshots() {
                guard !Task.isCancelled else { break }
                let name = AccountDisplay.firstComputer(snapshot.machines)
                guard previous != .some(name) else { continue }
                previous = .some(name)
                await self?.applyProfileDisplay(session: session, generation: generation) { current in
                    guard var display = current else { return AccountDisplay.combined(nil, computerName: name) }
                    display.computerName = name
                    return display
                }
            }
        }
        cancelProfileObservation = {
            profiles.cancel()
            computers.cancel()
        }
    }

    private func stopProfileObservation() {
        profileObservationGeneration += 1
        cancelProfileObservation?()
        cancelProfileObservation = nil
    }

    private func applyProfileDisplay(session source: AccountSession, generation: UInt64, _ change: (AccountDisplay?) -> AccountDisplay?) {
        guard !Task.isCancelled, generation == profileObservationGeneration, session === source,
              let index = registry.entries.firstIndex(where: { $0.id == source.keys.anonID }) else { return }
        let display = change(registry.entries[index].display)
        guard registry.entries[index].display != display else { return }
        registry.entries[index].display = display
        profileGeneration += 1
        profileGenerations[source.keys.anonID] = profileGeneration
        profileDirty = true
        notifyAccounts()
        scheduleProfilePersistence()
    }

    /// `awaitsSetup`: a pairing made just now (`AgentConnections.add`).
    public func addAgentConnection(_ credentials: AgentConnectionCredentials, name: String, awaitsSetup: Bool = false) async throws {
        guard !busy else { throw AccountSwitchError.operationInProgress }
        busy = true; defer { finishOperation() }
        _ = await prepareStorageDirectory()
        let account = try await agentConnections.add(credentials, name: name, awaitsSetup: awaitsSetup)
        isAddingAccount = false
        try await activateAgentConnection(account.id)
    }

    /// Keeps a team server signed in to (`ServerSignInFlow`), or signs an
    /// account already there in again, and opens it.
    /// `open` false only keeps it: Happy Cloud's list joins several servers,
    /// then opens one with `switchAccount(to:)`. Returns its id, and
    /// whether it is new here (`added`) rather than one signed in again.
    @discardableResult
    /// `waitlisted` keeps a server whose account is on Happy Cloud's
    /// waitlist, never opened (`AgentConnections.addServer`).
    public func addServer(_ signedIn: ServerSignInFlow.SignedIn, open: Bool = true, waitlisted: Bool = false,
                          owner: CloudAccount? = nil, serverID: String? = nil) async throws -> (id: String, added: Bool) {
        guard !busy else { throw AccountSwitchError.operationInProgress }
        busy = true; defer { finishOperation() }
        _ = await prepareStorageDirectory()
        let name = HappyCloud.serverName(signedIn.origin.value) ?? URLComponents(string: signedIn.origin.value)?.host ?? signedIn.origin.value
        let known = Set(agentConnections.accounts.map(\.id))
        var record = signedIn.record
        if let serverID, let directory = cloudDirectory {
            guard let entry = directory.entry(for: owner), !serverID.isEmpty, HappyCloud.isCloud(signedIn.origin.value) else {
                throw CloudAccountError.signInRequired
            }
            record.membership = CloudMembership(accountID: entry.id, serverID: serverID)
        }
        let account = try await agentConnections.addServer(signedIn.origin, signIn: record, access: signedIn.access, name: name, instanceId: signedIn.instanceId, select: open,
                                                           waitlisted: waitlisted)
        let added = !known.contains(account.id)
        guard open, !waitlisted else { return (account.id, added) }
        isAddingAccount = false
        try await activateAgentConnection(account.id)
        return (account.id, added)
    }

    /// Only connections explicitly bound to this directory account go.
    /// Remove the open one last so handoff goes straight to a survivor.
    public func signOutCloud(_ entry: CloudDirectory.Entry) async throws {
        guard let cloudDirectory, !busy else { throw AccountSwitchError.operationInProgress }
        busy = true
        defer { finishOperation() }
        try await cloudDirectory.remove(entry)
        let owned = agentConnections.accounts.map(\.id).filter { agentConnections.membership(for: $0)?.accountID == entry.id }
        let active = agentConnections.activeID
        for id in owned where id != active { _ = disconnect(id) }
        if let active, owned.contains(active) { _ = disconnect(active) }
    }

    /// Shows or hides the paired computers. Hidden while one is open, the
    /// Happy account chosen last opens instead, or Welcome with none. Shown
    /// again with nothing open, a paired computer opens, as at launch.
    public func setShowsAgentConnections(_ shown: Bool) async {
        guard shown != showsAgentConnections else { return }
        showsAgentConnections = shown
        notifyAccounts()
        // A switch already in flight may still land on a computer, so look
        // only once it's done, and at what's asked for then.
        while busy { try? await Task.sleep(for: .milliseconds(20)) }
        busy = true
        defer { finishOperation() }
        if showsAgentConnections {
            guard fallsBackToAgentConnection, case .signedOut = state, pendingServerConfirmation == nil,
                  let computer = fallbackConnection else { return }
            try? await activateAgentConnection(computer.id)
            return
        }
        guard case .agentConnection = state else { return }
        try? await agentConnections.select(nil)
        await restoreLegacy()
        if case .agentConnection = state {
            localSettings = LocalSettings(storage: InMemoryKeyValueStore())
            state = .signedOut
        }
        notifyAccounts()
    }

    private func activateAgentConnection(_ id: String) async throws {
        try await agentConnections.select(id)
        stopProfileObservation()
        let old = session
        guard let account = agentConnections.active else {
            await old?.stop()
            throw AccountSwitchError.unknownAccount
        }
        localSettings = settings(for: id)
        state = .agentConnection(account)
        notifyAccounts()
        // The Happy account left stops behind the switch, never holding it.
        if let old { Task { await old.stop() } }
    }
}

extension AccountController {
    /// Export only readable, live sessions. Only the app opens its stores
    /// and unwraps the keys. The account secret stays on this side.
    public func shareCLI(_ account: AccountSummary, into access: KeychainShareAccessStore, unnamed: String) async -> ChatPicker? {
        let id = account.id, shared = ShareAccess.relayPrefix + id
        guard let entry = registry.entries.first(where: { $0.id == id && $0.serverConfirmed }),
              let credentials = try? await Self.credentials(of: id, at: entry.location, in: accountCredentialStore),
              let secret = credentials.secretData else { return nil }
        let current = session?.keys.anonID == id ? session?.store : memoryStores[id]
        let directory = storageDirectory
        let result = await Task.detached(priority: .utility) { () -> (ChatPicker, ShareAccess)? in
            let store: LocalStore
            if let current { store = current }
            else if let directory {
                let file = AccountSession.accountDirectory(directory: directory, id: id).appendingPathComponent("store.sqlite")
                guard FileManager.default.fileExists(atPath: file.path), let opened = try? LocalStore.open(at: file) else { return nil }
                store = opened
            } else { return nil }
            guard let rows = try? store.sessions(), let keys = try? AccountKeys(secret: secret), keys.anonID == id else { return nil }
            let ring = KeyRing(keys: keys)
            var item = ShareAccess(origin: entry.serverURL.absoluteString, token: credentials.token, expiresAt: nil)
            let (chats, offered) = LegacyShare.recent(rows, unnamed: unnamed) { ring.dataKey(wrappedKey: $0.dataKeyCipher) }
            item.sessions = offered
            return (ChatPicker(recent: chats), item)
        }.value
        guard !Task.isCancelled, registry.entries.contains(where: { $0.id == id && $0.serverConfirmed && $0.serverURL == entry.serverURL }),
              let (picker, item) = result else { return nil }
        access.save(item, for: shared)
        return picker
    }
}
