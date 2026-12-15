import Foundation
import HappyWire

/// A promotion the server runs, read by its ID
/// (`GET /v0/promotions/:id`): what it gives and whether this account can
/// still have it. Onboarding's Add a card step reads `card-bonus`.
public struct Promotion: Equatable, Sendable {
    public enum Status: String, Sendable {
        case available, claimed, notEligible
        /// A status this app doesn't know: never offered.
        case unknown
    }

    /// What the promotion gives: credit, valid for some days once granted.
    public struct Reward: Equatable, Sendable {
        public var credit: Money
        /// Nil: the credit doesn't expire.
        public var expiresInDays: Int?

        public init(credit: Money, expiresInDays: Int?) {
            self.credit = credit
            self.expiresInDays = expiresInDays
        }
    }

    /// Credit for adding a card, once per account.
    public static let cardBonus = "card-bonus"

    public var id: String
    public var title: String
    public var description: String
    public var howTo: String
    /// Nil: the server gave none this app can read, so nothing is offered.
    public var reward: Reward?
    public var status: Status
    public var claimedAt: Date?
    /// Why it isn't available to this account, in the server's words.
    public var reason: String?
    public var endsAt: Date?

    public init(id: String, title: String = "", description: String = "", howTo: String = "", reward: Reward?, status: Status,
                claimedAt: Date? = nil, reason: String? = nil, endsAt: Date? = nil) {
        self.id = id
        self.title = title
        self.description = description
        self.howTo = howTo
        self.reward = reward
        self.status = status
        self.claimedAt = claimedAt
        self.reason = reason
        self.endsAt = endsAt
    }

    /// The reward, while this account can still have it.
    public var offer: Reward? { status == .available ? reward : nil }

    /// Read leniently: a missing ID is no promotion; a reward without a
    /// positive amount is none.
    public static func read(_ value: JSONValue) -> Promotion? {
        guard let id = Payments.text(value["id"]) else { return nil }
        let credit = value["reward"]?["credit"]
        let reward: Reward? = credit?["minor"]?.numberValue == nil ? nil : Reward(
            credit: Money.read(credit, currency: "usd"),
            expiresInDays: value["reward"]?["expiresInDays"]?.numberValue.flatMap { $0 > 0 ? Int($0) : nil })
        return Promotion(
            id: id,
            title: value["title"]?.stringValue ?? "",
            description: value["description"]?.stringValue ?? "",
            howTo: value["howTo"]?.stringValue ?? "",
            reward: reward.flatMap { $0.credit.minor > 0 ? $0 : nil },
            status: value["status"]?.stringValue.flatMap(Status.init(rawValue:)) ?? .unknown,
            claimedAt: Payments.date(value["claimedAt"]),
            reason: Payments.text(value["reason"]),
            endsAt: Payments.date(value["endsAt"]))
    }
}

extension AgentClient {
    /// `GET /v0/promotions/:id`. A promotion that doesn't exist or is
    /// switched off answers 404 (`promotion_not_found`), thrown like any
    /// refusal; callers read any failure as no promotion.
    public func promotion(_ id: String) async throws -> Promotion {
        guard let promotion = Promotion.read(try await decode(JSONValue.self, "GET", "/v0/promotions/\(Self.escape(id))")) else {
            throw AgentClientError.invalidResponse
        }
        return promotion
    }
}
