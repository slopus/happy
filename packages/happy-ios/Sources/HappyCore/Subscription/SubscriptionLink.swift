import Foundation
import HappyCrypto
import HappyWire

/// A Happy Cloud server this phone is signed in to, as the way to its
/// Happy account.
public struct SubscriptionLinkServer: Hashable, Sendable {
    /// The connection's id.
    public var id: String
    /// Whose it is, the same for every server of one account where that is
    /// known. Kept only hashed.
    public var account: String
    /// Changes when the connection is signed in to again.
    public var signIn: UUID?

    public init(id: String, account: String, signIn: UUID? = nil) {
        self.id = id
        self.account = account
        self.signIn = signIn
    }
}

/// The Happy Cloud servers a subscription can be linked through
/// (`AgentConnections`), never a paired computer, a self-hosted server or
/// the relay.
@MainActor
public protocol SubscriptionLinkServers: AnyObject {
    /// Every one signed in to; nil until they are read from disk.
    var linkServers: [SubscriptionLinkServer]? { get }
    /// The account the subscription is linked to: the open Happy Cloud
    /// server's. With something else open (a self-hosted server, a paired
    /// computer, the relay), the only one signed in; nil where there are
    /// several, as nothing says whose the subscription is.
    var linkAccount: String? { get }
    func withLinkClient<T: Sendable>(for id: String, _ body: @Sendable (AgentClient) async throws -> T) async throws -> T
}

/// Links the App Store subscription this phone holds to the Happy account
/// signed in, so that its monthly credits reach one of the account's
/// servers. Beside `Subscription`, which sells it and says who has `pro`:
/// this one only reads the store, never finishes a transaction, and
/// nothing that fails here is heard there.
///
/// **When.** At launch, in the foreground, after a sign-in, a purchase and
/// Restore: one attempt each, never on a timer. The store is read first: a
/// phone with nothing unsent asks no server anything. Then the server is
/// asked whether it takes App Store subscriptions (`GET /v0/health`), and
/// where it doesn't, nothing is sent or shown, and it is asked again next
/// time. A 503 or no network waits the same way.
///
/// **To whom.** The account in front only (`linkAccount`), through one of
/// its servers. Another account signed in is never used in its place, not
/// even while the one in front can't be reached; it has its turn when it is
/// opened, as at a sign-in.
///
/// **Once.** An account gets a store transaction once: a renewal is a new
/// transaction. What was taken, and what was refused for good (409, 422),
/// is kept by hash. A signed transaction is never kept, logged or put in an
/// error.
///
/// Rules shared with Android: `docs/agent-voice-call.md`, "Linking it to a
/// Happy account".
@MainActor
public final class SubscriptionLink {
    public enum State: Equatable, Sendable {
        /// The server confirmed it, just now or when Support Happy opened,
        /// and there is something to say of it (`StoreSubscription.Linked.isSaid`).
        case linked(StoreSubscription.Linked)
        /// Another Happy account has it.
        case elsewhere
    }

    /// Which server gets the credits, to be asked of one account.
    public struct Choice: Equatable, Sendable {
        public let linked: StoreSubscription.Linked
        let account: String

        /// Whether both ask one account about one subscription.
        public func isOf(_ other: Choice) -> Bool { account == other.account && linked.subscription.id == other.linked.subscription.id }
    }

    /// What is kept of an account.
    private struct Kept: Codable {
        /// The transactions it is done with, hashed, oldest first.
        var settled: [String] = []
        /// The transaction another account has.
        var elsewhere: String?
    }

    private static let key = "subscription.links"
    private static let settledLimit = 50

    private let store: (any SubscriptionStore)?
    private let defaults: any KeyValueStore
    private let work = SerialWork()
    private var queued = false
    /// The account in front's servers since it came there; nil before launch.
    private var known: Set<SubscriptionLinkServer>?
    private var front: String?
    /// What the servers said in this run, by account.
    private var states: [String: State] = [:]
    /// The accounts whose subscription was just linked with no server for
    /// its credits, until the person was asked. Not kept: after a restart
    /// only Support Happy asks.
    private var questions: Set<String> = []
    private var observers: [UUID: @MainActor () -> Void] = [:]

    public weak var servers: (any SubscriptionLinkServers)?

    /// `store` nil links nothing: a build that sells nothing, and the
    /// preview app, whose `pro` is no purchase.
    public init(store: (any SubscriptionStore)?, defaults: any KeyValueStore) {
        self.store = store
        self.defaults = defaults
    }

    // MARK: What it says

    /// What is known for the account in front; nil shows nothing.
    public var state: State? {
        guard store != nil, let account = servers?.linkAccount else { return nil }
        return states[account]
    }

    /// The servers to choose between, for the account in front; nil with nothing to choose.
    public var choice: Choice? {
        guard case .linked(let linked)? = state, let account = servers?.linkAccount else { return nil }
        guard linked.subscription.needsServer ? !linked.servers.isEmpty : linked.servers.count > 1 else { return nil }
        return Choice(linked: linked, account: account)
    }

    /// `choice`, when the person should be asked without having looked for
    /// it: in the run that linked it, once per account and transaction
    /// (`prompted`).
    public var prompt: Choice? {
        guard let choice, choice.linked.subscription.needsServer, questions.contains(choice.account) else { return nil }
        return choice
    }

    /// The person was asked, whatever they answer.
    public func prompted(_ choice: Choice) {
        questions.remove(choice.account)
    }

    /// Told of every change to what it says, on the main actor, until the token goes.
    public func observe(_ handler: @escaping @MainActor () -> Void) -> SubscriptionObservation {
        let id = UUID()
        observers[id] = handler
        return SubscriptionObservation { [weak self] in self?.observers[id] = nil }
    }

    // MARK: What makes it look

    /// Launch, once the signed-in servers are read.
    public func launch() {
        known = Set(own)
        front = servers?.linkAccount
        run()
    }

    /// The signed-in servers, or the one open, may have changed. Another
    /// account in front, a new server of its own, or one signed in to again
    /// is a sign-in; a move between one account's servers isn't.
    public func serversChanged() {
        guard let known, let all = servers?.linkServers else { return }
        let now = Set(own)
        self.known = now
        let accounts = Set(all.map(\.account))
        states = states.filter { accounts.contains($0.key) }
        questions.formIntersection(accounts)
        if !now.isSubset(of: known) { run() }
        if front != servers?.linkAccount {
            front = servers?.linkAccount
            notify()
        }
    }

    /// Sends what the account in front hasn't had, once. Also the foreground's, a
    /// purchase's and Restore's.
    public func run() {
        guard store != nil, !queued else { return }
        queued = true
        work.enqueue {
            self.queued = false
            await self.sending()
        }
    }

    /// Reads how the account's App Store subscription stands now, for the
    /// page that shows it. Sends no purchase.
    public func refresh() {
        guard store != nil else { return }
        work.enqueue { await self.refreshing() }
    }

    /// Sends the credits to `serverId` from now on; false when the server
    /// didn't take it.
    public func choose(_ serverId: String, in choice: Choice) async -> Bool {
        await work.run {
            guard let servers = self.servers, let route = servers.linkServers?.first(where: { $0.account == choice.account }) else { return false }
            let id = choice.linked.subscription.id
            do {
                let linked = try await servers.withLinkClient(for: route.id) { try await $0.setStoreSubscription(id, server: serverId) }
                guard self.isHere(route) else { return false }
                self.say(linked.isSaid ? .linked(linked) : nil, for: route.account)
                return linked.subscription.serverId == serverId
            } catch {
                // The server or the subscription is gone: what there is now.
                if (error as? AgentClientError)?.status == 404 { await self.refreshing(route) }
                return false
            }
        }
    }

    /// Once everything asked before this has been done: for the tests.
    func idle() async {
        await work.run {}
    }

    // MARK: Inside

    /// The servers of the account in front.
    private var own: [SubscriptionLinkServer] {
        guard let account = servers?.linkAccount else { return [] }
        return (servers?.linkServers ?? []).filter { $0.account == account }
    }

    private func sending() async {
        guard let store, let route = own.first else { return }
        let settled = Set(kept(route.account).settled)
        var unsent: [StoreTransaction] = []
        for transaction in await store.entitlements() where !settled.contains(Self.hash(transaction.id)) {
            // Only a monthly subscription the store sells: another purchase is no server's business.
            if case .found = await store.product(transaction.productID) { unsent.append(transaction) }
        }
        if !unsent.isEmpty { await send(unsent, through: route) }
    }

    private func send(_ transactions: [StoreTransaction], through route: SubscriptionLinkServer) async {
        guard let servers, isHere(route) else { return }
        guard let takes = try? await servers.withLinkClient(for: route.id, { try await $0.takesAppStoreSubscriptions() }), isHere(route) else { return }
        guard takes else { return say(nil, for: route.account) }
        for transaction in transactions {
            // Another account was opened meanwhile: nothing more of this one's is sent.
            guard servers.linkAccount == route.account else { return }
            let mark = Self.hash(transaction.id), jws = transaction.jws
            do {
                let linked = try await servers.withLinkClient(for: route.id) { try await $0.linkStoreSubscription(signedTransaction: jws) }
                // Signed out meanwhile: the answer is no one's here.
                guard isHere(route) else { return }
                change(route.account) {
                    Self.settle(mark, in: &$0)
                    $0.elsewhere = nil
                }
                if linked.subscription.needsServer { questions.insert(route.account) }
                say(linked.isSaid ? .linked(linked) : nil, for: route.account)
            } catch AgentClientError.status(let status, let code, _) where status == 409 || status == 422 {
                guard isHere(route) else { return }
                let elsewhere = status == 409 && code == "linked_elsewhere"
                change(route.account) {
                    Self.settle(mark, in: &$0)
                    if elsewhere { $0.elsewhere = mark }
                }
                if elsewhere { say(.elsewhere, for: route.account) }
            } catch {
                // Off for now, or out of reach: the next launch or foreground.
                return
            }
        }
    }

    private func refreshing() async {
        guard let route = own.first else { return }
        await refreshing(route)
    }

    private func refreshing(_ route: SubscriptionLinkServer) async {
        guard let store, let servers else { return }
        let held = Set(await store.entitlements().map { Self.hash($0.id) })
        // Out of reach: what was said stays.
        guard let answer = try? await servers.withLinkClient(for: route.id, { client -> (takes: Bool, linked: StoreSubscription.Linked?) in
            guard try await client.takesAppStoreSubscriptions() else { return (false, nil) }
            return (true, try await client.appStoreSubscription())
        }), isHere(route) else { return }
        guard answer.takes else { return say(nil, for: route.account) }
        let elsewhere = kept(route.account).elsewhere.map(held.contains) == true
        say(answer.linked.map(State.linked) ?? (elsewhere ? .elsewhere : nil), for: route.account)
    }

    /// Whether `route` is still signed in as it was.
    private func isHere(_ route: SubscriptionLinkServer) -> Bool {
        servers?.linkServers?.contains(route) == true
    }

    private func say(_ state: State?, for account: String) {
        guard states[account] != state else { return }
        states[account] = state
        notify()
    }

    private func notify() {
        for handler in Array(observers.values) { handler() }
    }

    // MARK: Kept

    private func kept(_ account: String) -> Kept { all()[Self.hash(account)] ?? Kept() }

    private func change(_ account: String, _ body: (inout Kept) -> Void) {
        var all = all()
        body(&all[Self.hash(account), default: Kept()])
        defaults.set((try? JSONEncoder().encode(all)).flatMap { String(data: $0, encoding: .utf8) }, forKey: Self.key)
    }

    private func all() -> [String: Kept] {
        defaults.string(forKey: Self.key).flatMap { try? JSONDecoder().decode([String: Kept].self, from: Data($0.utf8)) } ?? [:]
    }

    private static func settle(_ mark: String, in kept: inout Kept) {
        kept.settled.append(mark)
        kept.settled = Array(kept.settled.suffix(settledLimit))
    }

    private static func hash(_ text: String) -> String {
        Hashing.sha256(Data(text.utf8)).map { String(format: "%02x", $0) }.joined()
    }
}

extension AgentConnections: SubscriptionLinkServers {
    public var linkServers: [SubscriptionLinkServer]? {
        guard loaded else { return nil }
        let cloud = usable.filter { !$0.revoked && refusals[$0.id] == nil && HappyCloud.isCloud(server(for: $0.id)) }
            .sorted { $0.addedAt < $1.addedAt }
        return (cloud.filter { $0.id == activeID } + cloud.filter { $0.id != activeID }).map { connection in
            SubscriptionLinkServer(id: connection.id, account: happyAccount(of: connection.id), signIn: signInRevision(for: connection.id))
        }
    }

    public var linkAccount: String? {
        guard let all = linkServers else { return nil }
        // An open server that can't be asked waits: another account is never used in its place.
        if let activeID, HappyCloud.isCloud(server(for: activeID)) { return all.first { $0.id == activeID }?.account }
        let accounts = Set(all.map(\.account))
        return accounts.count == 1 ? accounts.first : nil
    }

    /// The Happy account, where the sign-in said which. One signed in to by
    /// a computer's code says only its server's member, and stands alone.
    private func happyAccount(of id: String) -> String {
        if let membership = membership(for: id) { return "account:\(membership.accountID)" }
        return "member:\(server(for: id) ?? "")#\(userId(for: id) ?? id)"
    }

    public func withLinkClient<T: Sendable>(for id: String, _ body: @Sendable (AgentClient) async throws -> T) async throws -> T {
        // A signed transaction goes to Happy Cloud and nowhere else.
        guard HappyCloud.isCloud(server(for: id)) else { throw AgentClientError.revoked }
        return try await withLocationClient(for: id, body)
    }
}
