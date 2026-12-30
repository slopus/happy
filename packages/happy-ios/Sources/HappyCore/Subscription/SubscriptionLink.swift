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
    /// The open one first; nil until they are read from disk.
    var linkServers: [SubscriptionLinkServer]? { get }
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
/// **Once.** Each account gets each store transaction once, through one of
/// its servers: a renewal is a new transaction. What was taken, and what
/// was refused for good (409, 422), is kept by hash. A signed transaction
/// is never kept, logged or put in an error.
///
/// Rules shared with Android: `docs/agent-voice-call.md`, "Linking it to a
/// Happy account".
@MainActor
public final class SubscriptionLink {
    public enum State: Equatable, Sendable {
        /// The server confirmed it, just now or when Support Happy opened.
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
        /// Its subscription's id at the server, and the transaction that said so.
        var linked: String?
        var transaction: String?
        /// The transaction another account has.
        var elsewhere: String?
        /// The transaction its server was asked about, unprompted.
        var prompted: String?
        /// The answer that wants a server, until the person was asked.
        var waiting: JSONValue?
    }

    private static let key = "subscription.links"
    private static let settledLimit = 50

    private let store: (any SubscriptionStore)?
    private let defaults: any KeyValueStore
    private let work = SerialWork()
    private var queued = false
    /// The servers known since launch; nil before it.
    private var known: Set<SubscriptionLinkServer>?
    private var front: String?
    private var states: [String: State] = [:]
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
        guard store != nil, let account = servers?.linkServers?.first?.account else { return nil }
        if let state = states[account] { return state }
        return kept(account).waiting.flatMap { try? StoreSubscription.Linked($0) }.map(State.linked)
    }

    /// The servers to choose between, for the account in front; nil with nothing to choose.
    public var choice: Choice? {
        guard case .linked(let linked)? = state, let account = servers?.linkServers?.first?.account else { return nil }
        guard linked.subscription.needsServer ? !linked.servers.isEmpty : linked.servers.count > 1 else { return nil }
        return Choice(linked: linked, account: account)
    }

    /// `choice`, when the person should be asked without having looked for
    /// it: once per account and transaction (`prompted`).
    public var prompt: Choice? {
        guard let choice, choice.linked.subscription.needsServer else { return nil }
        let kept = kept(choice.account)
        return kept.prompted == kept.transaction ? nil : choice
    }

    /// The person was asked, whatever they answer.
    public func prompted(_ choice: Choice) {
        change(choice.account) {
            $0.prompted = $0.transaction
            $0.waiting = nil
        }
        // Still what the page shows.
        if states[choice.account] == nil { states[choice.account] = .linked(choice.linked) }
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
        known = Set(servers?.linkServers ?? [])
        front = servers?.linkServers?.first?.account
        run()
    }

    /// The signed-in servers may have changed: a new one, or one signed in
    /// to again, is a sign-in.
    public func serversChanged() {
        guard let known, let now = servers?.linkServers else { return }
        let came = Set(now).subtracting(known)
        self.known = Set(now)
        let accounts = Set(now.map(\.account))
        states = states.filter { accounts.contains($0.key) }
        if !came.isEmpty { run() }
        if front != now.first?.account {
            front = now.first?.account
            notify()
        }
    }

    /// Sends what each account hasn't had, once. Also the foreground's, a
    /// purchase's and Restore's.
    public func run() {
        guard store != nil, !queued else { return }
        queued = true
        work.enqueue {
            self.queued = false
            await self.sending()
        }
    }

    /// Reads what the server says now of what was linked before: for the
    /// page that shows it. An account that never linked asks nothing.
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
                self.change(route.account) { $0.waiting = nil }
                self.say(.linked(linked), for: route.account)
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

    private func sending() async {
        guard let store, let all = servers?.linkServers, !all.isEmpty else { return }
        var accounts = Set<String>()
        // One server an account, the account in front first.
        let routes = all.filter { accounts.insert($0.account).inserted }
        let entitlements = await store.entitlements()
        for route in routes {
            let settled = Set(kept(route.account).settled)
            var unsent: [StoreTransaction] = []
            for transaction in entitlements where !settled.contains(Self.hash(transaction.id)) {
                // Only a monthly subscription the store sells: another purchase is no server's business.
                if case .found = await store.product(transaction.productID) { unsent.append(transaction) }
            }
            if !unsent.isEmpty { await send(unsent, through: route) }
        }
    }

    private func send(_ transactions: [StoreTransaction], through route: SubscriptionLinkServer) async {
        guard let servers, isHere(route) else { return }
        guard let takes = try? await servers.withLinkClient(for: route.id, { try await $0.takesAppStoreSubscriptions() }), isHere(route) else { return }
        guard takes else { return say(nil, for: route.account) }
        for transaction in transactions {
            let mark = Self.hash(transaction.id), jws = transaction.jws
            do {
                let answer = try await servers.withLinkClient(for: route.id) { try await $0.linkStoreSubscription(signedTransaction: jws) }
                let linked = try StoreSubscription.Linked(answer)
                // Signed out meanwhile: the answer is no one's here.
                guard isHere(route) else { return }
                change(route.account) {
                    Self.settle(mark, in: &$0)
                    $0.linked = linked.subscription.id
                    $0.transaction = mark
                    $0.elsewhere = nil
                    $0.waiting = linked.subscription.needsServer && $0.prompted != mark ? answer : nil
                }
                say(.linked(linked), for: route.account)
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
        guard let route = servers?.linkServers?.first else { return }
        await refreshing(route)
    }

    private func refreshing(_ route: SubscriptionLinkServer) async {
        guard let store, let servers else { return }
        let kept = kept(route.account)
        guard kept.linked != nil || kept.elsewhere != nil else { return }
        var state: State?
        if let elsewhere = kept.elsewhere, await store.entitlements().contains(where: { Self.hash($0.id) == elsewhere }) { state = .elsewhere }
        let id = state == nil ? kept.linked : nil
        // Out of reach: what was said stays.
        guard let answer = try? await servers.withLinkClient(for: route.id, { client -> (takes: Bool, linked: StoreSubscription.Linked?) in
            guard try await client.takesAppStoreSubscriptions() else { return (false, nil) }
            guard let id else { return (true, nil) }
            return (true, try await client.storeSubscription(id))
        }), isHere(route) else { return }
        change(route.account) { $0.waiting = nil }
        say(answer.takes ? state ?? answer.linked.map(State.linked) : nil, for: route.account)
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
            SubscriptionLinkServer(id: connection.id, account: linkAccount(connection.id), signIn: signInRevision(for: connection.id))
        }
    }

    /// The Happy account, where the sign-in said which. One signed in to by
    /// a computer's code says only its server's member, and stands alone.
    private func linkAccount(_ id: String) -> String {
        if let membership = membership(for: id) { return "account:\(membership.accountID)" }
        return "member:\(server(for: id) ?? "")#\(userId(for: id) ?? id)"
    }

    public func withLinkClient<T: Sendable>(for id: String, _ body: @Sendable (AgentClient) async throws -> T) async throws -> T {
        // A signed transaction goes to Happy Cloud and nowhere else.
        guard HappyCloud.isCloud(server(for: id)) else { throw AgentClientError.revoked }
        return try await withLocationClient(for: id, body)
    }
}
