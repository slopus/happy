import Foundation
import HappyWire

/// An App Store subscription as a Happy Cloud server keeps it for the
/// signed-in Happy account: which server its monthly credits go to
/// (`/v0/store-subscriptions`).
public struct StoreSubscription: Equatable, Sendable {
    public enum Status: String, Sendable {
        case active, grace, nonRenewing = "non_renewing", ended
    }

    /// One of the account's servers, as the picker offers it.
    public struct Server: Equatable, Sendable {
        public let id: String
        public let name: String

        public init(id: String, name: String) {
            self.id = id
            self.name = name
        }
    }

    /// The server's answer: the subscription and the account's servers.
    public struct Linked: Equatable, Sendable {
        public let subscription: StoreSubscription
        public let servers: [Server]

        public init(subscription: StoreSubscription, servers: [Server]) {
            self.subscription = subscription
            self.servers = servers
        }

        /// The server the credits go to.
        public var target: Server? { subscription.serverId.flatMap { id in servers.first { $0.id == id } } }

        /// Whether there is something to say of it. Paid months wait for a
        /// server whatever the status; otherwise credits are promised only
        /// while the subscription goes on.
        public var isSaid: Bool {
            if subscription.needsServer { return !servers.isEmpty }
            return (subscription.status == .active || subscription.status == .grace) && target != nil && subscription.credits.minor > 0
        }

        /// `value`'s `subscription` and `servers`.
        init(_ value: JSONValue) throws {
            guard let row = value["subscription"] else { throw AgentClientError.invalidResponse }
            self.init(subscription: try StoreSubscription(row), servers: Self.servers(value))
        }

        static func servers(_ value: JSONValue) -> [Server] {
            (value["servers"]?.arrayValue ?? []).compactMap { row in
                guard let id = Payments.text(row["id"]), let name = Payments.text(row["name"]) else { return nil }
                return Server(id: id, name: name)
            }
        }
    }

    public let id: String
    /// Nil for one this version doesn't know.
    public let status: Status?
    public let serverId: String?
    /// Whether the person has to say which server gets the credits.
    public let needsServer: Bool
    /// A month's credits.
    public let credits: Money

    public init(id: String, status: Status?, serverId: String?, needsServer: Bool, credits: Money) {
        self.id = id
        self.status = status
        self.serverId = serverId
        self.needsServer = needsServer
        self.credits = credits
    }

    init(_ row: JSONValue) throws {
        guard let id = Payments.text(row["id"]), id != ".", id != "..", let needsServer = row["needsServer"]?.boolValue else {
            throw AgentClientError.invalidResponse
        }
        self.init(id: id, status: row["status"]?.stringValue.flatMap(Status.init(rawValue:)), serverId: Payments.text(row["serverId"]),
                  needsServer: needsServer, credits: Money.read(row["credits"], currency: "usd"))
    }
}

extension AgentClient {
    /// Whether the server takes App Store subscriptions now. Asked of the
    /// server each time, never of its bootstrap: this is switched on while
    /// the app runs.
    func takesAppStoreSubscriptions() async throws -> Bool {
        try await decode(JSONValue.self, "GET", "/v0/health")["capabilities"]?["storeSubscriptions"]?["apple"]?.boolValue == true
    }

    /// Links the subscription `signedTransaction` proves to the account.
    /// A secret: it goes in the body and nowhere else.
    func linkStoreSubscription(signedTransaction: String) async throws -> StoreSubscription.Linked {
        try StoreSubscription.Linked(try await decode(JSONValue.self, "POST", "/v0/store-subscriptions/link",
                                                      json: .object(["provider": .string("apple"), "signedTransaction": .string(signedTransaction)])))
    }

    /// The account's App Store subscription there is something to say of,
    /// the one paid longest; nil without one. A Play one is Android's to show.
    func appStoreSubscription() async throws -> StoreSubscription.Linked? {
        let answer = try await decode(JSONValue.self, "GET", "/v0/store-subscriptions")
        guard let rows = answer["subscriptions"]?.arrayValue else { throw AgentClientError.invalidResponse }
        let servers = StoreSubscription.Linked.servers(answer)
        return try rows.filter { $0["provider"]?.stringValue == "apple" }
            .map { (paid: $0["paidThrough"]?.numberValue ?? 0, linked: StoreSubscription.Linked(subscription: try StoreSubscription($0), servers: servers)) }
            .filter(\.linked.isSaid).max { $0.paid < $1.paid }?.linked
    }

    /// Sends subscription `id`'s later credits to `serverId`.
    func setStoreSubscription(_ id: String, server serverId: String) async throws -> StoreSubscription.Linked {
        try StoreSubscription.Linked(try await decode(JSONValue.self, "PUT", "/v0/store-subscriptions/\(Self.escape(id))", json: .object(["serverId": .string(serverId)])))
    }
}
