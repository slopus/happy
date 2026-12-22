import Foundation
import HappyWire

/// A single generation of a number or inbox on this server. A released
/// label can come back under a different ID. Never use the label as a key.
public struct ServerSubscription: Equatable, Sendable {
    public enum Kind: String, Sendable { case phone, mail }
    public enum Status: String, Sendable {
        case active, nonRenewing = "non_renewing", needsConsent = "needs_consent", grace, ended
    }
    public enum Change: Sendable { case enable, retry, cancel }

    public let id: String
    public let version: Int64
    public let label: String
    public let kind: Kind?
    public let status: Status?
    public let autoRenew: Bool
    public let price: Money?
    public let authorizedPrice: Money?
    public let termsVersion: Int64?
    public let paidThrough: Date
    public let graceEndsAt: Date?
    public let nextAttemptAt: Date?
    public let endedAt: Date?
    public let reason: String?
    public let notice: String?
    public let changes: [Change]

    /// A new price can need consent during grace. Cancellation then ends
    /// service immediately too. The server advances the version at the boundary.
    public var inGrace: Bool { status != .ended && graceEndsAt != nil }

    init(_ row: JSONValue) throws {
        // Unlike a ledger display, a consent must never fill in a missing
        // amount or currency, round a fractional minor unit or guess the term.
        func integer(_ value: JSONValue?) -> Int64? {
            guard let number = value?.numberValue, (0...9_007_199_254_740_991).contains(number) else { return nil }
            return Int64(exactly: number)
        }
        func money(_ value: JSONValue?) -> Money? {
            guard let minor = integer(value?["minor"]), let currency = value?["currency"]?.stringValue,
                  currency.utf8.count == 3, currency.utf8.allSatisfy({ (97...122).contains($0) }) else { return nil }
            return Money(minor: minor, currency: currency)
        }
        func date(_ key: String) throws -> Date? {
            guard let raw = row[key], raw != .null else { return nil }
            guard let ms = integer(raw), ms < 253_402_300_800_000 else { throw AgentClientError.invalidResponse }
            return Date(timeIntervalSince1970: Double(ms) / 1000)
        }
        guard let id = Payments.text(row["id"]), id != ".", id != "..", let label = Payments.text(row["label"]),
              let version = integer(row["version"]), let autoRenew = row["autoRenew"]?.boolValue,
              let paidThrough = try date("paidThrough") else { throw AgentClientError.invalidResponse }
        self.id = id
        self.label = label
        self.version = version
        self.autoRenew = autoRenew
        self.paidThrough = paidThrough
        kind = row["kind"]?.stringValue.flatMap(Kind.init(rawValue:))
        status = row["status"]?.stringValue.flatMap(Status.init(rawValue:))
        graceEndsAt = try date("graceEndsAt")
        nextAttemptAt = try date("nextAttemptAt")
        endedAt = try date("endedAt")
        reason = Payments.text(row["reason"])
        notice = Payments.text(row["notice"])
        termsVersion = integer(row["termsVersion"])
        let monthly = row["period"]?.stringValue == "month"
        price = monthly ? money(row["price"]) : nil
        authorizedPrice = monthly ? money(row["authorizedPrice"]) : nil

        var offered: [Change] = []
        if kind != nil, status != nil, status != .ended, endedAt == nil, monthly,
           status != .grace || graceEndsAt != nil {
            if row["canEnable"]?.boolValue == true, price != nil, let termsVersion, termsVersion > 0 { offered.append(.enable) }
            if row["canRetry"]?.boolValue == true, price != nil { offered.append(.retry) }
            if row["canCancel"]?.boolValue == true { offered.append(.cancel) }
        }
        changes = offered
    }

    /// Use exactly the snapshot the person confirmed. A conflict needs a
    /// fresh decision, even when the only change was the passage of time.
    fileprivate func body(for change: Change) throws -> JSONValue {
        guard changes.contains(change) else { throw AgentClientError.invalidResponse }
        var body: [String: JSONValue] = ["version": .number(Double(version))]
        switch change {
        case .enable:
            guard let price, let termsVersion else { throw AgentClientError.invalidResponse }
            body["autoRenew"] = .bool(true)
            body["price"] = .object(["minor": .number(Double(price.minor)), "currency": .string(price.currency)])
            body["termsVersion"] = .number(Double(termsVersion))
        case .cancel: body["autoRenew"] = .bool(false)
        case .retry: body["retry"] = .bool(true)
        }
        return .object(body)
    }
}

extension AgentClient {
    /// A missing collection is an older server. A missing item on PUT is a
    /// stale generation and must reach the caller as an error.
    public func serverSubscriptions() async throws -> [ServerSubscription]? {
        let response: JSONValue
        do { response = try await decode(JSONValue.self, "GET", "/v0/payments/subscriptions") }
        catch AgentClientError.status(404, _, _), AgentClientError.status(405, _, _) { return nil }
        guard let rows = response["subscriptions"]?.arrayValue else { throw AgentClientError.invalidResponse }
        let subscriptions = try rows.map(ServerSubscription.init)
        guard Set(subscriptions.map(\.id)).count == subscriptions.count else { throw AgentClientError.invalidResponse }
        return subscriptions
    }

    public func changeSubscription(_ subscription: ServerSubscription, _ change: ServerSubscription.Change) async throws -> ServerSubscription {
        let path = "/v0/payments/subscriptions/\(Self.escape(subscription.id))"
        let response = try await decode(JSONValue.self, "PUT", path, json: subscription.body(for: change))
        guard let row = response["subscription"] else { throw AgentClientError.invalidResponse }
        let updated = try ServerSubscription(row)
        guard updated.id == subscription.id else { throw AgentClientError.invalidResponse }
        return updated
    }
}
