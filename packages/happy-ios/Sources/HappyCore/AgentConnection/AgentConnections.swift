import Foundation
import HappyWire

/// Owns independent direct connections. Relay LocalStore, HappyAPI and
/// SyncEngine are never created for a direct device.
@MainActor
public final class AgentConnections {
    /// The conversation a pending push or link opens on this connection.
    public var openingAgent: ((String) -> String?)?

    public private(set) var accounts: [AgentConnection] = []
    public private(set) var activeID: String?
    /// The person left every connection (onboarding's Exit from a server
    /// with nowhere else to go): launch opens none, until one is chosen.
    public private(set) var left = false
    public var onChange: (() -> Void)?
    /// Said to a server as the phone leaves it (signs out, or unpairs its
    /// computer), while its session still works: the app takes this
    /// phone's push registration off, where it made one
    /// (`CloudPush.unregister`). The session's revocation and the
    /// connection's teardown wait for it, `farewellLimit` at most.
    public var cloudFarewell: (@Sendable (_ id: String, _ credentials: AgentConnectionCredentials, _ client: AgentClient) async -> Void)?
    static let farewellLimit: Duration = .seconds(5)
    /// The person wrote in an agent's chat on a connection: the app takes
    /// that chat's delivered notifications away (`CloudPushClear`).
    public var clearDeliveredPushes: ((CloudPushClear) -> Void)?
    /// Where the share extension finds each Happy Cloud server's access
    /// token; nil in a build without the extension, which shares nothing.
    public var shareAccess: (any ShareAccessStore)?
    private let storage: AgentConnectionStorage
    private var credentials: [String: AgentConnectionCredentials] = [:]
    private var endpoints: [String: AgentEndpoint] = [:]
    /// Each signed-in server's bearer, shared by every transport to it.
    private var authorizations: [String: ServerAuthorization] = [:]
    /// New sign-ins can replace the authorization under the same account
    /// ID. Token rotation leaves this process-local revision alone.
    private var signIns: [String: UUID] = [:]
    public func signInRevision(for id: String) -> UUID? { signIns[id] }
    /// What the token endpoint, and a Happy Cloud server's access, is
    /// reached through; tests and the harness replace it.
    public var tokens = OAuthTokenClient()
    private var jobs: [String: Task<Void, Never>] = [:]
    private var generation: UInt64 = 0
    private var foreground = true
    /// Whether the kept connections have been read (`restore`).
    public private(set) var loaded = false
    private var engines: [String: SyncEngine] = [:]
    /// Every engine made, as it is made; a test stops them all to stand for
    /// the app killed, which closes their databases.
    var engineMade: (SyncEngine) -> Void = { _ in }
    /// Engines kept through the last suspension whose tunnels haven't
    /// looked for the computer again since (`resume`).
    private var suspended: Set<String> = []
    private var selecting: Task<Void, Never>?
    /// Servers switched away from, still live until their time is up
    /// (`lingerDuration`): one switched back to in time is there at once.
    private var lingering: [String: Task<Void, Never>] = [:]
    /// How long a server switched away from stays live before it pauses.
    /// Each counts from its own leaving, so several wind down one by one.
    var lingerDuration: Duration = .seconds(300)
    /// Agents disconnected whose cleanup a kill interrupted: never listed
    /// again, while `finishRemoval` forgets them.
    var hidden: Set<String> = []
    let makeTransport: @Sendable (AgentConnectionCredentials) -> any AgentTransport
    /// How often each pairing's name, avatar and health are read again while
    /// in the foreground. Coming back to the foreground reads them at once,
    /// and an open account's own stream says whether its computer is there.
    var refreshInterval: Duration = .seconds(600)
    /// The platform's background execution lease. Without one an event
    /// stream is closed immediately, never left retransmitting to a frozen app.
    public var streamHold: SyncEngine.StreamHold = { _ in nil }
    /// This device's environment, told to each computer that takes it when
    /// its engine starts, back in the foreground, and when the time zone or
    /// locale changes (`AgentClient.reportEnvironment`). Nil tells none.
    public var environment: UserEnvironmentSource? {
        didSet {
            if environment != nil { observeEnvironment() }
            for engine in engines.values { sayDevice(to: engine) }
        }
    }
    private var environmentObservers: [NSObjectProtocol] = []
    /// This device's location, for the servers the person turned it on for.
    /// Nil in an app that never shares one.
    public var location: DeviceLocationSharing? {
        didSet { location?.servers = self; if loaded { location?.serversLoaded() } }
    }
    /// The open connection's tunnel, connecting since launch: its engine
    /// takes it, and it is let go for any other (`keepStartup`).
    public var startup: StartupLink?

    public init(credentials: any AgentConnectionCredentialStore, directory: URL?, makeTransport: @escaping @Sendable (AgentConnectionCredentials) -> any AgentTransport = { AgentHTTPTransport(address: $0.address, port: $0.port, publicUrl: $0.publicUrl, tailcatAvailable: $0.tailcatAvailable != false) }) {
        storage = AgentConnectionStorage(credentials: credentials, directory: directory)
        self.makeTransport = makeTransport
    }

    public var active: AgentConnection? { accounts.first { $0.id == activeID } }

    /// The connections that may be opened: all but the waitlisted ones.
    public var usable: [AgentConnection] { accounts.filter { $0.waitlisted != true } }
    /// Happy Cloud servers signed in to whose account is on the waitlist
    /// (`AgentConnection.waitlisted`): never opened until let in.
    public var waitlisted: [AgentConnection] { accounts.filter { $0.waitlisted == true } }
    public func isWaitlisted(_ id: String) -> Bool { accounts.contains { $0.id == id && $0.waitlisted == true } }

    /// Marks `id` waitlisted or let in, and keeps that.
    private func markWaitlisted(_ id: String, _ waitlisted: Bool) {
        guard let index = accounts.firstIndex(where: { $0.id == id }), (accounts[index].waitlisted == true) != waitlisted else { return }
        accounts[index].waitlisted = waitlisted ? true : nil
        let account = accounts[index]
        Task { try? await storage.update(account) }
    }

    /// Takes what `id`'s computer said of its setup (`SetupWait`) and keeps
    /// what that makes of its mark; nil once it has none. A revoked
    /// pairing has none: only its own notice shows.
    @discardableResult
    public func heardSetup(_ answer: SetupWait.Answer, for id: String) -> SetupWait? {
        guard let index = accounts.firstIndex(where: { $0.id == id }), let wait = accounts[index].setup else { return nil }
        let next = accounts[index].revoked ? nil : wait.heard(answer)
        guard next != wait else { return wait }
        accounts[index].setup = next
        let account = accounts[index]
        Task { try? await storage.update(account) }
        return next
    }

    /// Happy Desktop's code for this phone, claimed and redeemed at Happy
    /// Cloud's API over the token client's transport.
    public func phonePairing(_ link: PhonePairingLink) -> PhonePairing { PhonePairing(link, http: tokens.http) }

    /// A computer's request to be signed in from this phone, claimed at the
    /// relay and granted at the cluster over the token client's transport.
    public func computerSignIn(_ link: SignInRequestLink) -> ComputerSignIn { ComputerSignIn(link, http: tokens.http) }

    /// The Happy Cloud server `id`'s access token, for the cluster to seal
    /// a computer's grant with; nil for anything else (a pairing, a team
    /// server) and for a server whose session ended or that is waitlisted.
    /// It ends once another server is opened, unless `whileActive` is false:
    /// the onboarding chat's server is signed in without being opened.
    public func cloudBearer(for id: String, whileActive: Bool = true) -> ComputerSignIn.Bearer? {
        guard let credential = credentials[id], credential.signIn != nil, HappyCloud.isCloud(server(for: id)),
              !signedOut(id), !isWaitlisted(id) else { return nil }
        let authorization = authorization(credential, for: id)
        let revision = signIns[id]
        let original: @MainActor @Sendable () -> Bool = { [weak self] in
            guard let self else { return false }
            return signIns[id] == revision && credentials[id] != nil && !signedOut(id) && !isWaitlisted(id)
        }
        let current: @MainActor @Sendable () -> Bool = { [weak self] in (!whileActive || self?.activeID == id) && original() }
        var bearer = ComputerSignIn.Bearer(current: { try await authorization.bearer() }, renew: { refused in
            if case .token(let next) = await authorization.renew(after: refused) { return next }
            return nil
        }, isCurrent: { await current() })
        // Switching away leaves the original login available for cleanup.
        // Pin the credential that issued the grant, even if the shared
        // authorization is replaced while the cancellation is in flight.
        bearer.cancelHandoff = { [makeTransport] handoff, token in
            guard await original() else { return }
            let transport = makeTransport(credential)
            try? await AgentClient(transport: transport, token: token).cancelDesktopHandoff(handoff)
            await transport.close()
        }
        return bearer
    }

    /// Open anyway: `id` is no longer held for its computer's setup.
    public func endSetupWait(_ id: String) { heardSetup(.unsaid, for: id) }

    private var meters: [String: ConnectionMetrics] = [:]

    /// The computer `id`'s recorder, nil once it is no longer paired.
    public func metrics(for id: String) -> ConnectionMetrics? {
        guard credentials[id] != nil else { return nil }
        return meter(id)
    }

    private func meter(_ id: String) -> ConnectionMetrics {
        if let meter = meters[id] { return meter }
        let meter = ConnectionMetrics()
        meters[id] = meter
        return meter
    }

    /// A transport to `id`'s computer that counts on its recorder; with
    /// `startup`, over its tunnel when it was made for these credentials.
    func transport(_ credential: AgentConnectionCredentials, for id: String, startup: StartupLink? = nil) -> any AgentTransport {
        AgentEndpointTransport(endpoint: endpoint(credential, for: id), metrics: meter(id), make: maker(credential, for: id, startup: startup))
    }

    /// `makeTransport`, signing every request in for a signed-in server.
    private func maker(_ credential: AgentConnectionCredentials, for id: String, startup: StartupLink? = nil) -> @Sendable (AgentConnectionCredentials) -> any AgentTransport {
        let base = makeTransport
        let make: @Sendable (AgentConnectionCredentials) -> any AgentTransport
        if let startup { make = { credentials in startup.take(credentials) ?? base(credentials) } } else { make = base }
        guard credential.signIn != nil else { return make }
        let authorization = authorization(credential, for: id), origin = credential.publicUrl ?? ""
        let refused: @Sendable (CloudServer.Access) -> Void = { [weak self] access in
            Task { @MainActor in self?.refused(id, access) }
        }
        return { SignedInTransport(base: make($0), authorization: authorization, origin: origin, refused: refused) }
    }

    /// Happy Cloud servers that turned their account away, waitlisted or
    /// banned, by ID: said by any of their routes' `403`s, until asking
    /// (`access`) finds one active. Signed in all the while. A banned one
    /// shows the server's screen over its home; a waitlisted one is marked
    /// so (`waitlisted`) and is never the one open.
    public private(set) var refusals: [String: CloudServer.Access] = [:]

    func refused(_ id: String, _ access: CloudServer.Access) {
        guard credentials[id]?.signIn != nil, !hidden.contains(id), refusals[id] != access else { return }
        refusals[id] = access
        if access == .waitlisted { markWaitlisted(id, true) }
        onChange?()
    }

    /// Asks the server `id` whether its account may use it
    /// (`CloudServer.Access.ask`) with its bearer, renewed once when
    /// refused. Active lets it in again: its refusal goes and its engine
    /// connects at once; otherwise its refusal is what it said.
    public func access(_ id: String) async throws -> CloudServer.Access {
        guard let credential = credentials[id], credential.signIn != nil, let origin = credential.publicUrl else { throw ServerSignInError.rejected }
        let authorization = authorization(credential, for: id)
        var token = try await authorization.bearer()
        var answer = try await CloudServer.Access.ask(origin, token: token, http: tokens.http)
        if answer == nil {
            switch await authorization.renew(after: token) {
            case .token(let next): token = next
            case .signIn: throw ServerSignInError.rejected
            case .failed(let error): throw error
            }
            answer = try await CloudServer.Access.ask(origin, token: token, http: tokens.http)
        }
        guard let access = answer else { throw ServerSignInError.rejected }
        if access == .active {
            let wasWaitlisted = isWaitlisted(id)
            markWaitlisted(id, false)
            guard refusals.removeValue(forKey: id) != nil || wasWaitlisted else { return access }
            onChange?()
            if wasWaitlisted { startConnections() }
            if let engine = engines[id] { await engine.reconnect() }
        } else {
            refused(id, access)
        }
        return access
    }

    /// Asks every kept waitlisted server its access (`access`), quietly,
    /// at once: on launch and each return to the foreground. A failure
    /// leaves that one as it was, for the next time; one whose session
    /// ended is not asked (it needs signing in again). The ones now let in,
    /// no longer waitlisted.
    public func recheckWaitlisted() async -> [String] {
        if !loaded { try? await restore() }
        let asks = waitlisted.filter { !signedOut($0.id) }.map { account in
            (account.id, Task { @MainActor [weak self] in try? await self?.access(account.id) })
        }
        var admitted: [String] = []
        for (id, ask) in asks where await ask.value == .active { admitted.append(id) }
        return admitted
    }

    /// `id`'s bearer: created from its saved grant, with no access token
    /// yet, so the first request refreshes one.
    func authorization(_ credential: AgentConnectionCredentials, for id: String, access: OAuthAccess? = nil) -> ServerAuthorization {
        if let value = authorizations[id] { return value }
        var grant = credential.signIn?.grant ?? OAuthGrant(clientId: "")
        // A grant from before the audience check: the server it was
        // signed in to, which never changes.
        if grant.audience == nil, let server = credential.publicUrl.flatMap({ try? AgentOrigin($0) }) { grant.audience = OAuthAudience(origin: server).server }
        // Told at once, not through an observer added later: a session can
        // end before anything else gets to look.
        let value = ServerAuthorization(grant: grant, access: access, tokens: tokens, ended: { [weak self] in
            Task { @MainActor in await self?.sessionEnded(id, told: true) }
        }, accessChanged: sharing(credential, for: id)) { [weak self] grant in
            try await self?.saveGrant(grant, for: id)
        }
        authorizations[id] = value
        return value
    }

    /// Keeps the share extension's copy of `id`'s access token what this
    /// app's is: only the access token and its server-reported expiry.
    private func sharing(_ credential: AgentConnectionCredentials, for id: String) -> @Sendable (OAuthAccess?) -> Void {
        guard let shareAccess, credential.signIn != nil, let origin = credential.publicUrl else { return { _ in } }
        return { access in
            if let access {
                shareAccess.save(ShareAccess(origin: origin, token: access.token, expiresAt: access.expiresAt), for: id)
            } else {
                shareAccess.remove(id)
            }
        }
    }

    /// Whether `id` is a signed-in server whose session ended: nothing of it
    /// is kept or shown but the way to sign in again.
    public func signedOut(_ id: String) -> Bool {
        credentials[id]?.signIn != nil && accounts.first { $0.id == id }?.revoked == true
    }

    /// A signed-in server's session ended for good (the authorization
    /// server refused its refresh, or the server asked to sign in again):
    /// its tokens, its engine and everything kept of it on this phone go,
    /// and only its name, address and who signed in stay, so signing in
    /// again finds the same account and syncs it from scratch. Other
    /// servers are untouched.
    func sessionEnded(_ id: String, told: Bool = false) async {
        // Told by its authorization: unless a sign-in came since.
        if told { guard let current = authorizations[id], await current.state == .needsSignIn else { return } }
        guard var value = credentials[id], value.signIn != nil, !hidden.contains(id) else { return }
        OnboardingCache.forgetComputer(for: id)
        // Shown at once; what ran on it is stopped after.
        value.signIn?.grant.refreshToken = nil
        credentials[id] = value
        shareAccess?.remove(id)
        let engine = engines.removeValue(forKey: id)
        if let index = accounts.firstIndex(where: { $0.id == id }) {
            accounts[index].revoked = true
            accounts[index].status = .revoked
        }
        keepStartup()
        // The folder's gate shuts first: nothing still running writes there again.
        OfflineFile.remove(id)
        onChange?()
        try? await storage.updateCredentials(value, id: id)
        if let account = accounts.first(where: { $0.id == id }) { try? await storage.update(account) }
        await stop(id)
        await engine?.stop()
        OfflineFile.remove(id)
    }

    /// A rotated refresh token, saved over the old one.
    private func saveGrant(_ grant: OAuthGrant, for id: String) async throws {
        guard var value = credentials[id], value.signIn != nil, !hidden.contains(id) else { throw CancellationError() }
        value.signIn?.grant = grant
        try await storage.updateCredentials(value, id: id)
        credentials[id] = value
    }

    /// Whether `id` is a team server signed in to, rather than a pairing.
    public func isServer(_ id: String) -> Bool { credentials[id]?.signIn != nil }

    /// The team user the server `id` was signed in as; nil for a pairing.
    public func userId(for id: String) -> String? { credentials[id]?.signIn?.userId }
    public func membership(for id: String) -> CloudMembership? { credentials[id]?.signIn?.membership }

    /// Who a push for the connection `id` names
    /// (`CloudPushNotification.userId`). A sign-in's is the member it was
    /// signed in as, nil while it waits for its profile, and never
    /// `standalone`, whatever its server calls its user. A pairing's is
    /// the team user its daemon says it belongs to
    /// (`AgentConnection.member`), and `standalone` when it says none: a
    /// computer of the person's own, whose daemon has no members. Until
    /// its daemon has said (`AgentConnection.memberKnown`) it has none: a
    /// team's daemon is never taken for a computer of the person's own.
    public func pushMember(for id: String) -> String? {
        guard let credential = credentials[id] else { return nil }
        if let signIn = credential.signIn { return signIn.userId == CloudPushNotification.standalone ? nil : signIn.userId }
        guard let account = accounts.first(where: { $0.id == id }), account.memberKnown == true else { return nil }
        return account.member ?? CloudPushNotification.standalone
    }

    /// A clear heard on the connection `id`, named as its pushes name it:
    /// its installation and `pushMember`. Nothing goes from a connection
    /// that doesn't know them yet, as no push opens on it.
    func pushesCleared(on id: String, agentId: String, notificationIds: Set<String>) {
        guard let instanceId = accounts.first(where: { $0.id == id })?.instanceId, let member = pushMember(for: id) else { return }
        clearDeliveredPushes?(CloudPushClear(instanceId: instanceId, userId: member, agentId: agentId, notificationIds: notificationIds))
    }

    /// Whether the connection `id` registers for push now. A sign-in
    /// does: its server knows who asks. A pairing does once its computer
    /// has said whose it is, so that nothing is registered as the one
    /// person of a computer that turns out to be a team's.
    public func registersForPush(_ id: String) -> Bool {
        guard let credential = credentials[id] else { return false }
        return credential.signIn != nil || accounts.first { $0.id == id }?.memberKnown == true
    }

    /// The origin of the signed-in server `id`.
    public func server(for id: String) -> String? { credentials[id]?.signIn != nil ? credentials[id]?.publicUrl : nil }

    private func endpoint(_ credential: AgentConnectionCredentials, for id: String) -> AgentEndpoint {
        if let value = endpoints[id] { return value }
        let value = AgentEndpoint(credential) { [weak self] next in
            guard let self else { throw CancellationError() }
            try await self.saveEndpoint(next, for: id)
        }
        endpoints[id] = value
        return value
    }

    private func saveEndpoint(_ value: AgentConnectionCredentials, for id: String) async throws {
        guard credentials[id]?.deviceToken == value.deviceToken, credentials[id]?.signIn == nil, !hidden.contains(id) else { throw CancellationError() }
        try await storage.updateCredentials(value, id: id)
        guard credentials[id]?.deviceToken == value.deviceToken, !hidden.contains(id) else { throw CancellationError() }
        credentials[id] = value
        shareAccess?.save(ShareAccess(paired: value), for: id)
    }

    /// A stable account lifetime, shared by Home, Settings and conversations.
    /// Construction performs no I/O; the actor opens SQLite off-main on start.
    public func syncEngine(for id: String) -> SyncEngine? {
        // Signed out: nothing is read or kept until it signs in again.
        if signedOut(id) { return nil }
        if let engine = engines[id] { return engine }
        guard let client = agentClient(for: id, startup: activeID == id ? startup : nil) else { return nil }
        let engine = SyncEngine(client: client, directory: OfflineFile.directory(for: id), cloud: HappyCloud.isCloud(server(for: id)), connectionID: id, openingAgent: openingAgent?(id), streamHold: streamHold,
                                heard: { [weak self] news in await self?.heard(news, from: id) })
        engines[id] = engine
        sayDevice(to: engine)
        engineMade(engine)
        if foreground && activeID == id {
            Task { await engine.start() }
            reportEnvironment(to: engine.client)
        }
        return engine
    }
    /// The open account's name, picture, health and revocation, as its
    /// engine hears them: no identity check of its own while it runs
    /// (`identifiedByEngine`). The picture's bytes are read only when its
    /// ThumbHash changed, on a file client over the engine's tunnels.
    func heard(_ news: SyncEngine.Heard, from id: String) async {
        guard let account = accounts.first(where: { $0.id == id }), !account.revoked else { return }
        let generation = generation
        switch news {
        case .revoked:
            await stop(id)
            var revoked = account
            revoked.revoked = true; revoked.status = .revoked
            await apply(revoked, generation: generation, issue: PairingError.revoked)
        case .verified(let computer):
            do {
                var (updated, readsAvatar) = try AgentIdentity.take(computer, into: account)
                await apply(updated, generation: generation, saysWhose: true)
                if readsAvatar, let credential = credentials[id], let engine = engines[id], let transport = await runningTransport(id) {
                    // The picture's bytes wait for the chat on screen's read.
                    await engine.client.chatReads.landed()
                    updated = try await AgentIdentity.avatar(updated, transport: transport, token: credential.deviceToken)
                    await apply(updated, generation: generation, saysWhose: true)
                }
            } catch {
                var failed = account
                failed.status = .retrying
                await apply(failed, generation: generation, issue: error)
            }
        }
    }

    /// Whether `id`'s name, picture and health come from its engine's
    /// bootstrap: the open account's while in the foreground. Its own
    /// check went out beside the engine's first reads on every return.
    private func identifiedByEngine(_ id: String) -> Bool { foreground && activeID == id && engines[id] != nil }

    func credential(for id: String) -> AgentConnectionCredentials? { credentials[id] }
    /// What the connection's placeholder picture is picked by: its
    /// computer's address, the same on every phone paired with it.
    /// A Happy Cloud server is picked by its handle's name, as desktop's
    /// rail and both clients' server lists pick it; any other by its address.
    public func placeholderSeed(for id: String) -> String? {
        credentials[id].map { credential in
            if credential.signIn != nil, let name = HappyCloud.serverName(credential.publicUrl) { return name }
            return "agent:\(credential.signIn == nil ? credential.address : credential.publicUrl ?? "")"
        }
    }
    func configureStorage(_ directory: URL?) async { await storage.configureDirectory(directory) }

    public func restore() async throws {
        guard !loaded else { return }
        let saved = try await storage.load(hiding: hidden)
        accounts = saved.accounts; activeID = saved.activeID; left = saved.left; credentials = saved.credentials; loaded = true
        // What a kill, or an install since deleted, left behind.
        shareAccess?.keep(Set(credentials.keys))
        for account in accounts {
            if account.revoked { shareAccess?.remove(account.id) }
            else if let value = credentials[account.id], value.signIn == nil {
                shareAccess?.save(ShareAccess(paired: value), for: account.id)
            }
        }
        // Waitlisted when last heard: so until the server says otherwise.
        for account in accounts where account.waitlisted == true { refusals[account.id] = .waitlisted }
        if let id = activeID, isWaitlisted(id) { activeID = nil }
        // A session an earlier build saw end kept its tokens and data.
        for account in accounts where account.revoked && credentials[account.id]?.signIn?.grant.refreshToken != nil {
            await sessionEnded(account.id)
        }
        // A Happy Cloud server an earlier build signed in to holds a refresh
        // token the accounts service issued, which nothing refreshes any
        // more: it ends here, without asking anyone, for the person to sign
        // in again (accounts split contract C9).
        for account in accounts where !account.revoked {
            guard let credential = credentials[account.id], HappyCloud.isCloud(credential.publicUrl),
                  let grant = credential.signIn?.grant, grant.refreshToken != nil, grant.refreshUrl != HappyCloud.api + "/token" else { continue }
            await sessionEnded(account.id)
        }
        keepStartup()
        onChange?(); startConnections()
        location?.serversLoaded()
    }

    /// Only the engine of the open connection, in the foreground, takes
    /// the launch's tunnel; with any other, or none, it goes.
    func keepStartup() {
        startup?.keep(foreground ? accounts.first { $0.id == activeID && !$0.revoked }?.id : nil)
    }

    /// `awaitsSetup`: paired just now, so the computer is asked whether its
    /// setup is over before the connection opens (`SetupWait`), and it
    /// opens on what it said; not said in time, it is asked again once open.
    public func add(_ value: AgentConnectionCredentials, name: String, awaitsSetup: Bool = false) async throws -> AgentConnection {
        if !loaded { try await restore() }
        // Re-reading the same completed handshake updates its entry. A fresh
        // pairing has a new device ID and account, even on the same phone.
        let id = credentials.first { $0.value.address == value.address && $0.value.deviceID == value.deviceID && $0.value.deviceToken == value.deviceToken }?.key ?? "direct-\(UUID().uuidString.lowercased())"
        var account = AgentConnection(id: id, name: AgentName.friendly(name))
        // Initial identity precedes persistence. Discovery starts with the
        // regular authenticated refresh after the account has been stored.
        let transport = MeteredAgentTransport(base: makeTransport(value), metrics: meter(id))
        do { account = try await AgentIdentity.refresh(account, transport: transport, token: value.deviceToken) }
        catch PairingError.revoked { await transport.close(); throw PairingError.revoked }
        catch { }
        if awaitsSetup {
            let token = value.deviceToken
            account.setup = SetupWait.checking.heard(await SetupWait.Answer.ask { try await transport.request("/v0/onboarding", credential: token) })
        }
        await transport.close()
        try Task.checkCancellation()
        // Re-reading the same completed handshake must not roll back a newer
        // discovered route or retire clients. Keep the old lifetime untouched
        // if identity validation or secure persistence fails.
        await stop(id)
        let savedCredentials = credentials[id] ?? value
        do { try await storage.add(account, credentials: savedCredentials) }
        catch { startConnections(); throw error }
        credentials[id] = savedCredentials
        shareAccess?.save(ShareAccess(paired: savedCredentials), for: id)
        accounts.removeAll { $0.id == id }; accounts.append(account); activeID = id
        for (otherID, engine) in engines where otherID != id { linger(otherID, engine) }
        onChange?(); startConnections()
        return account
    }

    /// Adds the team server signed in to at `origin`, or signs an account
    /// already there in again: same origin and person, same account, its
    /// grant replaced and its revocation lifted. `access` is the token the
    /// sign-in just got, so nothing is refreshed straight away. `select`
    /// false keeps the open connection open: Happy Cloud's list joins
    /// several servers before opening one. `waitlisted` keeps one whose
    /// account is on the waitlist, never opened; signed in again without
    /// it, it is let in. A computer's code for a server an account here has
    /// joined opens that connection, and replaces its grant only once its
    /// sign-in has ended.
    public func addServer(_ origin: AgentOrigin, signIn: ServerSignInRecord, access: OAuthAccess, name: String, instanceId: String? = nil, select: Bool = true,
                          waitlisted: Bool = false) async throws -> AgentConnection {
        let select = select && !waitlisted
        if !loaded { try await restore() }
        let exact = credentials.first { id, credential in
            guard let prior = credential.signIn, prior.membership == signIn.membership else { return false }
            if signIn.membership != nil { return true }
            // Earlier server-only connections and QR credentials retain
            // their original matching rules, never claiming a membership.
            return credential.publicUrl == origin.value && (prior.userId == signIn.userId || (prior.userId == nil && isWaitlisted(id)))
        }
        // A computer's code names the member, never an account. The member's
        // one connection joined through an account stands for it, rather
        // than the server being listed twice.
        var signIn = signIn
        let owned = exact != nil || signIn.membership != nil || signIn.userId == nil ? [] : credentials.filter {
            $0.value.publicUrl == origin.value && $0.value.signIn?.membership != nil && $0.value.signIn?.userId == signIn.userId
        }
        let matching = exact ?? (owned.count == 1 ? owned.first : nil)
        if exact == nil, let matching {
            // A scanned session can't sign a computer in and the account's
            // can, so one that works stays and the scanned one is ended.
            if !signedOut(matching.key), matching.value.signIn?.grant.refreshToken != nil, let account = accounts.first(where: { $0.id == matching.key }) {
                return try await keep(account, insteadOf: .server(origin, signIn: signIn), select: select, waitlisted: waitlisted)
            }
            signIn.membership = matching.value.signIn?.membership
        }
        let value = AgentConnectionCredentials.server(origin, signIn: signIn)
        let id = matching?.key ?? "server-\(UUID().uuidString.lowercased())"
        var account = accounts.first { $0.id == id } ?? AgentConnection(id: id, name: AgentName.friendly(name))
        account.server = origin.value
        if let instanceId { account.instanceId = instanceId }
        account.revoked = false
        account.status = .connecting
        account.waitlisted = waitlisted ? true : nil
        await stop(id)
        try await storage.add(account, credentials: value, select: select)
        credentials[id] = value
        if HappyCloud.isCloud(origin.value) {
            signIns[id] = UUID()
            OnboardingCache.forgetComputer(for: id)
        }
        // Signed in again: a refusal comes back with the server's next 403.
        refusals[id] = waitlisted ? .waitlisted : nil
        if let existing = authorizations[id] { await existing.replace(access: access, grant: signIn.grant) }
        else { _ = authorization(value, for: id, access: access) }
        accounts.removeAll { $0.id == id }; accounts.append(account)
        if select {
            activeID = id; left = false
            // This one's engine pauses, and `select` starts it again, one
            // that gave up when the old sign-in ended included; the others
            // linger, as after a switch.
            stopLingering(id)
            if let engine = engines[id] { await engine.pauseSoon() }
            for (otherID, engine) in engines where otherID != id { linger(otherID, engine) }
        }
        onChange?(); startConnections()
        return account
    }

    /// Goes on with `account` as it is signed in, and ends the session just
    /// scanned for it. One kept on the waitlist can be opened again: if it
    /// still waits, its next `403` says so.
    private func keep(_ account: AgentConnection, insteadOf scanned: AgentConnectionCredentials, select: Bool, waitlisted: Bool) async throws -> AgentConnection {
        var account = account
        if account.waitlisted == true, !waitlisted {
            account.waitlisted = nil
            try await storage.update(account)
            if let index = accounts.firstIndex(where: { $0.id == account.id }) { accounts[index].waitlisted = nil }
            refusals[account.id] = nil
            onChange?(); startConnections()
        }
        if select { try await self.select(account.id) }
        revokeIfCloud(scanned)
        return account
    }

    /// `leaving`, with none: the person left them all (`left`).
    public func select(_ id: String?, leaving: Bool = false) async throws {
        if !loaded { try await restore() }
        if let id, !usable.contains(where: { $0.id == id }) { throw AccountSwitchError.unknownAccount }
        try await storage.select(id, leaving: leaving)
        activeID = id; left = id == nil && (leaving || left); keepStartup(); onChange?()
        settleEngines(for: id)
    }

    /// The open connection's engine starts and the others linger, behind
    /// the switch: an engine slow to wind down or to come back, as one
    /// waiting on a network that's gone, never holds a switch, nor the
    /// next one.
    private func settleEngines(for id: String?) {
        for (accountID, engine) in engines {
            if foreground && accountID == id {
                lingering.removeValue(forKey: accountID)?.cancel()
                // It looks again when it runs: a later switch may have come first.
                Task { guard self.foreground, self.activeID == accountID else { return }; await self.resume(accountID, engine) }
            } else {
                linger(accountID, engine)
            }
        }
    }

    /// `engine`'s server was left: it stays live for `lingerDuration`,
    /// then pauses, unless it is open again by then. In the background
    /// nothing lingers.
    private func linger(_ id: String, _ engine: SyncEngine) {
        guard foreground else { Task { await engine.pauseSoon() }; return }
        guard lingering[id] == nil else { return }
        let duration = lingerDuration
        lingering[id] = Task { [weak self] in
            guard (try? await Task.sleep(for: duration)) != nil, let self else { return }
            self.lingering[id] = nil
            guard !self.foreground || self.activeID != id else { return }
            await engine.pauseSoon()
        }
    }

    private func stopLingering(_ id: String? = nil) {
        if let id { lingering.removeValue(forKey: id)?.cancel(); return }
        lingering.values.forEach { $0.cancel() }
        lingering.removeAll()
    }

    /// Renames the computer (`PATCH /v0/config` `node.name`). The name shows
    /// here at once; the identity loop starts again from it, so a retry
    /// never puts the old one back.
    public func rename(_ id: String, to name: String) async throws {
        guard let credential = credentials[id] else { throw AccountSwitchError.unknownAccount }
        let body = try JSONSerialization.data(withJSONObject: ["node": ["name": name]])
        let shared = await runningTransport(id)
        let transport = shared ?? transport(credential, for: id)
        defer { if shared == nil { Task { await transport.close() } } }
        // The transport names the body's type itself.
        let response = try await transport.request(method: "PATCH", path: "/v0/config", credential: credential.deviceToken, body: body, headers: [:])
        if response.status == 401 { throw PairingError.revoked }
        guard response.status == 200 else {
            // The daemon's own words (an owner-only rename, a name it refuses).
            struct Failure: Decodable { let error: String?; let code: String? }
            let failure = try? JSONDecoder().decode(Failure.self, from: response.body)
            throw AgentClientError.status(response.status, code: failure?.code, message: failure?.error)
        }
        await stop(id)
        // Looked up after the wait: the list may have changed meanwhile.
        guard let index = accounts.firstIndex(where: { $0.id == id }) else { return }
        accounts[index].name = AgentName.friendly(name)
        onChange?()
        try? await storage.update(accounts[index])
        startConnections()
    }

    /// Reads the computer's name and picture again, after its picture was
    /// changed here: its identity loop starts over.
    public func reread(_ id: String) async {
        await stop(id)
        startConnections()
    }

    public func remove(_ id: String) async throws {
        await farewell(id)?.value
        // Await teardown before deleting credentials. The loop can no longer
        // publish or save an old identity after removal completes.
        await stop(id)
        await endpoints.removeValue(forKey: id)?.retire()
        if let authorization = authorizations.removeValue(forKey: id) { await authorization.signInRequired() }
        shareAccess?.remove(id)
        if let engine = engines[id] {
            await engine.stop()
            if engines[id] === engine { engines.removeValue(forKey: id) }
        }
        do { try await storage.remove(id) }
        catch { startConnections(); throw error }
        signIns[id] = nil
        OnboardingCache.forgetComputer(for: id)
        revokeIfCloud(credentials.removeValue(forKey: id)); accounts.removeAll { $0.id == id }; meters.removeValue(forKey: id); refusals[id] = nil
        // What V2 kept to open on it offline goes with it.
        OfflineFile.remove(id)
        if activeID == id { activeID = nil }
        keepStartup()
        onChange?()
    }

    /// A cloud server's session, its connection removed or never needed, is
    /// revoked at Happy Cloud's API, not just forgotten here, once its
    /// farewell is said.
    private func revokeIfCloud(_ removed: AgentConnectionCredentials?, after farewell: Task<Void, Never>? = nil) {
        guard let removed, HappyCloud.isCloud(removed.publicUrl), let grant = removed.signIn?.grant else { return }
        Task.detached { [http = tokens.http] in
            await farewell?.value
            await CloudAccount.revoke(grant, http: http)
        }
    }

    /// `cloudFarewell` to a server about to be removed, and the location
    /// it was given taken back, on a client of its own while everything it
    /// needs is still in place.
    private func farewell(_ id: String) -> Task<Void, Never>? {
        let forgets = location?.leave(id)
        guard cloudFarewell != nil || forgets != nil, !signedOut(id), let credential = credential(for: id), let client = agentClient(for: id) else { return nil }
        let say = cloudFarewell
        return Task {
            await waitAtMost(Self.farewellLimit) {
                async let location: Void? = forgets?(client)
                await say?(id, credential, client)
                _ = await location
            }
        }
    }

    /// What `forget` took away, for its owner to stop off screen.
    public struct Teardown: Sendable {
        let id: String
        let job: Task<Void, Never>?
        let engine: SyncEngine?
    }

    /// Takes the agent off the list at once: no identity loop or engine of
    /// it says anything again, and it is no longer the one open. Nothing is
    /// awaited; `finishRemoval` stops what it ran and forgets what it kept.
    public func forget(_ id: String) -> Teardown? {
        guard accounts.contains(where: { $0.id == id }) else { return nil }
        shareAccess?.remove(id)
        let farewell = farewell(id)
        let job = jobs.removeValue(forKey: id)
        job?.cancel()
        let engine = engines.removeValue(forKey: id)
        signIns[id] = nil
        OnboardingCache.forgetComputer(for: id)
        revokeIfCloud(credentials.removeValue(forKey: id), after: farewell)
        refusals[id] = nil
        if let endpoint = endpoints.removeValue(forKey: id) { Task { await farewell?.value; await endpoint.retire() } }
        if let authorization = authorizations.removeValue(forKey: id) { Task { await farewell?.value; await authorization.signInRequired() } }
        meters.removeValue(forKey: id)
        accounts.removeAll { $0.id == id }
        if activeID == id { activeID = nil }
        keepStartup()
        onChange?()
        return Teardown(id: id, job: job, engine: engine)
    }

    /// After `forget`, off screen: its credentials go first (`forget` made
    /// sure its loop can no longer publish or save anything of it); then
    /// the engine closes its database, waited for only so long when it is
    /// stuck on the network; then the folder, whose gate refuses any write
    /// still on its way. Also finishes one a kill interrupted, with nothing
    /// running.
    func finishRemoval(_ teardown: Teardown, limit: Duration = .seconds(10)) async throws {
        try await storage.remove(teardown.id)
        let job = teardown.job, engine = teardown.engine
        if job != nil || engine != nil {
            await waitAtMost(limit) {
                await job?.value
                await engine?.stop()
            }
        }
        let id = teardown.id
        await Task.detached(priority: .utility) { OfflineFile.remove(id) }.value
    }

    /// Opens `id` at once; the choice is saved and the engines started or
    /// paused after.
    func open(_ id: String?) {
        guard id.map({ id in usable.contains { $0.id == id } }) ?? true else { return }
        activeID = id
        if id != nil { left = false }
        keepStartup()
        onChange?()
        selecting = Task { [previous = selecting] in
            await previous?.value
            try? await self.storage.select(id)
            guard self.activeID == id else { return }
            self.settleEngines(for: id)
        }
    }

    public func setForeground(_ active: Bool, forCall: Bool = false) async {
        // Keep the open connection following the call, without advertising a
        // screen to agents or suppressing notifications on the locked phone.
        if !active, forCall, let id = activeID, let engine = engines[id] {
            await engine.screenAway()
            return
        }
        foreground = active; generation &+= 1
        // Away, every engine pauses now; back, none of them lingers on.
        stopLingering()
        keepStartup()
        if !active { suspended = Set(engines.keys) }
        let pending = jobs; jobs.removeAll()
        // Acquire execution time before waiting for the identity checks to
        // wind down: iOS may otherwise suspend us before the hold is armed.
        if !active, let id = activeID, let engine = engines[id] { await engine.background() }
        pending.values.forEach { $0.cancel() }
        for job in pending.values { await job.value }
        guard foreground == active else { return }
        // Back: every pairing's check starts at once, the open one's first,
        // and the open engine is resumed before any other is paused. None
        // of them waits on the open engine's wake, nor it on them.
        if active { startConnections() }
        let open = active ? activeID.flatMap { id in engines[id].map { (id, $0) } } : nil
        if case let (id, engine)? = open {
            // Connecting until its engine's bootstrap says otherwise, as its own check said.
            if var account = accounts.first(where: { $0.id == id }), account.status == .paused {
                account.status = .connecting
                await apply(account, generation: generation)
            }
            await resume(id, engine)
        }
        for (id, engine) in engines where id != open?.0 {
            guard foreground == active else { return }
            if !active && id == activeID { await engine.background() }
            // Back on screen, the others never hold it up winding down.
            else if active { await engine.pauseSoon() }
            else { await engine.pause() }
        }
        guard foreground == active else { return }
        if !active {
            for index in accounts.indices where !accounts[index].revoked { accounts[index].status = .paused }
            onChange?()
        }
    }

    /// Starts `id`'s engine. One kept through a suspension holds tunnels
    /// that may have gone stale with nothing to say so: they look for every
    /// way to the computer again, as after a network change on screen,
    /// beside the engine's first reads rather than before them. Waiting for
    /// the wake held the stream and the open chat's read back a round trip
    /// or more, and for as long as the slowest relay took to come back
    /// over a network still coming back; what is asked meanwhile waits in
    /// Tailcat for the rekey, or fails and is asked again.
    private func resume(_ id: String, _ engine: SyncEngine) async {
        if suspended.remove(id) != nil { let client = engine.client; Task { await client.resumed() } }
        await engine.foreground()
        reportEnvironment(to: engine.client)
    }

    /// Which kind of device the person is on, said with their being in the
    /// app (`ViewerActivity`); nothing where no environment is told.
    private func sayDevice(to engine: SyncEngine) {
        guard let source = environment, let kind = source.current().deviceKind else { return }
        // The id is in the Keychain: read off the main thread.
        Task.detached { await engine.viewers.setDevice(kind, id: source.deviceId()) }
    }

    /// Tells `client`'s computer this device's environment, if it changed
    /// since it was last told. A failed report goes again at the next start.
    /// Public for the onboarding chat, whose server counts a phone that
    /// reported itself as having the app (its mobileApp step) before it is
    /// the open connection.
    public func reportEnvironment(to client: AgentClient) {
        guard let source = environment else { return }
        Task.detached(priority: .utility) {
            guard let deviceId = source.deviceId() else { return }
            try? await client.reportEnvironment(source.current(), deviceId: deviceId)
        }
    }

    private func observeEnvironment() {
        guard environmentObservers.isEmpty else { return }
        environmentObservers = [Notification.Name.NSSystemTimeZoneDidChange, NSLocale.currentLocaleDidChangeNotification].map { name in
            NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.environmentChanged() }
            }
        }
    }

    /// The time zone or locale changed: each running computer is told now;
    /// in the background, at the next start.
    func environmentChanged() {
        guard foreground else { return }
        for engine in engines.values { reportEnvironment(to: engine.client) }
    }

    /// The transport of `id`'s engine while it runs: a request over it
    /// opens no tunnel of its own. Nil for one paused or not there, whose
    /// tunnels a request would open and leave idling on the radio.
    private func runningTransport(_ id: String) async -> (any AgentTransport)? {
        guard let engine = engines[id], await engine.running, engines[id] === engine else { return nil }
        return engine.client.transport
    }

    private func stop(_ id: String) async {
        stopLingering(id)
        let job = jobs.removeValue(forKey: id)
        job?.cancel(); await job?.value
    }

    private func startConnections() {
        guard foreground else { return }
        // The open account's check is started first.
        let ordered = accounts.filter { $0.id == activeID } + accounts.filter { $0.id != activeID }
        // A waitlisted server refuses everything but its access until let in (`access`).
        for account in ordered where jobs[account.id] == nil && !account.revoked && account.waitlisted != true {
            guard let credential = credentials[account.id] else { continue }
            let make = maker(credential, for: account.id), meter = meter(account.id), endpoint = endpoint(credential, for: account.id); let generation = generation; let interval = refreshInterval
            jobs[account.id] = Task.detached { [weak self] in
                var current = account
                var attempt = 0
                var issue: (any Error)?
                while !Task.isCancelled {
                    do {
                        if await self?.identifiedByEngine(account.id) != true {
                            current.status = attempt == 0 ? .connecting : .retrying
                            await self?.apply(current, generation: generation)
                        }
                        while !Task.isCancelled {
                            if await self?.identifiedByEngine(account.id) == true {
                                try await RadioWake.shared.next(after: interval * 9 / 10, by: interval)
                                continue
                            }
                            // What the engine took in meanwhile, its picture's ETag included.
                            current = await self?.accounts.first { $0.id == account.id } ?? current
                            // Over the running engine's tunnels when there are
                            // some; else a transport per check, closed after it:
                            // its tunnels don't idle on the radio until the next one.
                            let shared = await self?.runningTransport(account.id)
                            let transport = shared ?? AgentEndpointTransport(endpoint: endpoint, metrics: meter, make: make)
                            do { current = try await AgentIdentity.refresh(current, transport: transport, token: credential.deviceToken) }
                            catch { if shared == nil { await transport.close() }; throw error }
                            if shared == nil { await transport.close() }
                            try Task.checkCancellation()
                            await self?.apply(current, generation: generation)
                            attempt = 0
                            // In its last tenth, with traffic already moving.
                            try await RadioWake.shared.next(after: interval * 9 / 10, by: interval)
                        }
                    } catch PairingError.revoked {
                        current.revoked = true; current.status = .revoked
                        if !Task.isCancelled { await self?.apply(current, generation: generation, issue: PairingError.revoked) }
                        return
                    } catch {
                        issue = error
                    }
                    if Task.isCancelled { return }
                    current.status = .retrying
                    await self?.apply(current, generation: generation, issue: issue)
                    let delay = Self.retryDelay(attempt)
                    attempt = min(attempt + 1, 5)
                    do { try await Task.sleep(for: .seconds(delay)) } catch { return }
                }
            }
        }
    }

    nonisolated static func retryDelay(_ attempt: Int) -> Int { min(30, 1 << max(0, min(5, attempt))) }

    /// Whose a pairing is comes from its computer's bootstrap alone
    /// (`saysWhose`, from `heard`). Every other caller holds a copy made
    /// before its own read, and what was heard meanwhile stays.
    private func apply(_ account: AgentConnection, generation: UInt64, issue: (any Error)? = nil, saysWhose: Bool = false) async {
        guard !Task.isCancelled, self.generation == generation,
              let index = accounts.firstIndex(where: { $0.id == account.id }) else { return }
        var account = account
        if !saysWhose { account.member = accounts[index].member; account.memberKnown = accounts[index].memberKnown }
        Happenings.post(.agentConnectionChanged(id: account.id, direct: account.server == nil,
                                                 down: account.status == .retrying || account.status == .revoked,
                                                 problem: issue.flatMap(Problem.init)))
        let previous = accounts[index]
        // Whether it waits on the waitlist is this list's own, never a
        // check's that began before it changed.
        account.waitlisted = previous.waitlisted
        // So is a pairing's wait for its computer's setup, which ends with it.
        account.setup = account.revoked ? nil : previous.setup
        guard previous != account else { return }
        accounts[index] = account
        if account.revoked { shareAccess?.remove(account.id); keepStartup() }
        onChange?()
        // Status is transient. Persist identity and permanent revocation only.
        // The installation and the member are what a tapped push that
        // launches the app is matched against, before anything is read.
        if previous.name != account.name || previous.avatar != account.avatar || previous.avatarETag != account.avatarETag || previous.thumbhash != account.thumbhash || previous.revoked != account.revoked
            || previous.instanceId != account.instanceId || previous.member != account.member || previous.memberKnown != account.memberKnown
            || previous.setup != account.setup {
            try? await storage.update(account)
        }
    }
}

extension AgentConnections: DeviceLocationServers {
    public var locationServers: Set<String>? { loaded ? Set(accounts.map(\.id)) : nil }

    /// The running engine's own client, else one of its own, closed after.
    public func withLocationClient<T: Sendable>(for id: String, _ body: @Sendable (AgentClient) async throws -> T) async throws -> T {
        guard !signedOut(id), !isWaitlisted(id) else { throw AgentClientError.revoked }
        if let engine = engines[id], await engine.running, engines[id] === engine { return try await body(engine.client) }
        guard let client = agentClient(for: id) else { throw AgentClientError.revoked }
        do {
            let result = try await body(client)
            await client.close()
            return result
        } catch {
            await client.close()
            throw error
        }
    }
}
