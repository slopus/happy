import Foundation
import HappyWire

// Read-only account information in Settings › Billing on a Happy Agent server:
// the team's prepaid credit, its monthly spending cap and its ledger
// (desktop's Settings › Payments reads the same, `happyAgentPaymentsStore`).
// Every route needs `payments.manage`; anyone else gets 403 and sees no
// Billing at all. Renewal choices live in ServerSubscription. Adding funds
// stays separate, in onboarding. What the phone does is onboarding's
// Add a card (`paymentMethod`): Stripe's page to put a card on file
// (`paymentsSetup`), and its Add credit (`payment`): Stripe's page paying a
// top-up (`paymentsTopUp`); then `paymentsSync` once the person is back.
// A conversation the credits ran out in opens the same two (`TopUp`).

/// An amount in a currency's smallest unit, as the server counts it.
public struct Money: Equatable, Sendable {
    public var minor: Int64
    /// ISO 4217, lower case, for example `usd`.
    public var currency: String

    public init(minor: Int64, currency: String) {
        self.minor = minor
        self.currency = currency
    }

    static func read(_ value: JSONValue?, currency: String) -> Money {
        Money(minor: value?["minor"]?.numberValue.map { Int64($0) } ?? 0,
              currency: value?["currency"]?.stringValue.flatMap { $0.isEmpty ? nil : $0 } ?? currency)
    }
}

/// `GET /v0/payments`: the team's account.
public struct PaymentsAccount: Equatable, Sendable {
    public struct Cap: Equatable, Sendable {
        public var limit: Money
        /// The limit less what is spent and held this month, never below zero.
        public var remaining: Money
        public var resetsAt: Date?
    }

    public struct PendingTopUp: Equatable, Sendable {
        public var id: String
        public var amount: Money
        public var createdAt: Date?
    }

    /// Whether the server takes payments now; off, what it has is still read.
    public var enabled: Bool
    /// Stripe's test or live mode; nil without Stripe.
    public var mode: String?
    public var currency: String
    public var balance: Money
    /// Credit set aside for work under way.
    public var held: Money
    /// What can be spent now: the balance less what is held.
    public var available: Money
    public var spentThisPeriod: Money
    public var periodStartsAt: Date?
    public var periodEndsAt: Date?
    /// The most the team spends in a month; nil is no cap.
    public var cap: Cap?
    public var hasPaymentMethod: Bool
    public var paidUp: Bool
    public var hasCredit: Bool
    /// Top-ups opened in the last day that Stripe has not reported paid.
    public var pendingTopUps: [PendingTopUp]
    public var updatedAt: Date?

    public var testMode: Bool { mode == "test" }

    /// Read leniently, as desktop reads it: a field missing or of another
    /// shape is its empty value, never a failed page.
    public static func read(_ value: JSONValue) -> PaymentsAccount? {
        guard value.objectValue != nil else { return nil }
        let currency = Payments.text(value["currency"]) ?? "usd"
        let money = { (key: String) in Money.read(value[key], currency: currency) }
        let cap: Cap? = value["cap"]?["limit"]?.objectValue == nil ? nil : Cap(
            limit: Money.read(value["cap"]?["limit"], currency: currency),
            remaining: Money.read(value["cap"]?["remaining"], currency: currency),
            resetsAt: Payments.date(value["cap"]?["resetsAt"]))
        let pending: [PendingTopUp] = (value["pendingTopUps"]?.arrayValue ?? []).compactMap { item in
            guard let id = Payments.text(item["id"]) else { return nil }
            return PendingTopUp(id: id, amount: Money.read(item["amount"], currency: currency), createdAt: Payments.date(item["createdAt"]))
        }
        return PaymentsAccount(
            enabled: value["enabled"]?.boolValue ?? false,
            mode: Payments.text(value["mode"]),
            currency: currency,
            balance: money("balance"),
            held: money("held"),
            available: money("available"),
            spentThisPeriod: money("spentThisPeriod"),
            periodStartsAt: Payments.date(value["period"]?["startsAt"]),
            periodEndsAt: Payments.date(value["period"]?["endsAt"]),
            cap: cap,
            hasPaymentMethod: value["standing"]?["hasPaymentMethod"]?.boolValue ?? false,
            paidUp: value["standing"]?["paidUp"]?.boolValue ?? false,
            hasCredit: value["standing"]?["hasCredit"]?.boolValue ?? false,
            pendingTopUps: pending,
            updatedAt: Payments.date(value["updatedAt"]))
    }
}

/// One line of the credit ledger.
public struct PaymentsEntry: Equatable, Sendable {
    public enum Kind: String, Sendable { case topUp = "top_up", charge, refund, adjustment, other }
    public enum Actor: Equatable, Sendable {
        case user(String?), agent(String?), stripe, `operator`
    }

    public var id: String
    public var kind: Kind
    /// Signed: credit added is positive, credit spent negative.
    public var amount: Money
    public var balanceAfter: Money
    public var memo: String
    public var actor: Actor?
    public var createdAt: Date?

    public init(id: String, kind: Kind, amount: Money, balanceAfter: Money, memo: String = "", actor: Actor? = nil, createdAt: Date? = nil) {
        self.id = id
        self.kind = kind
        self.amount = amount
        self.balanceAfter = balanceAfter
        self.memo = memo
        self.actor = actor
        self.createdAt = createdAt
    }

    static func read(_ value: JSONValue, currency: String) -> PaymentsEntry? {
        guard let id = Payments.text(value["id"]) else { return nil }
        let who = Payments.text(value["actor"]?["id"])
        let actor: Actor? = switch value["actor"]?["kind"]?.stringValue {
        case "user": .user(who)
        case "agent": .agent(who)
        case "stripe": .stripe
        case "operator": .`operator`
        default: nil
        }
        return PaymentsEntry(id: id, kind: value["kind"]?.stringValue.flatMap(Kind.init(rawValue:)) ?? .other,
                             amount: Money.read(value["amount"], currency: currency),
                             balanceAfter: Money.read(value["balanceAfter"], currency: currency),
                             memo: value["memo"]?.stringValue ?? "", actor: actor, createdAt: Payments.date(value["createdAt"]))
    }
}

/// A page of the ledger, newest first; `nextCursor` is where the older
/// ones start, nil at the first entry.
public struct PaymentsLedgerPage: Equatable, Sendable {
    public var entries: [PaymentsEntry]
    public var nextCursor: String?
}

/// No `payments.manage`, or no payments on the server at all: Billing is
/// not shown.
public enum PaymentsRefusal {
    public static func hides(_ error: any Error) -> Bool {
        guard case AgentClientError.status(let status, _, _) = error else { return false }
        return status == 403 || status == 404
    }
}

public enum Payments {
    public static let ledgerPage = 50
    /// What says the account changed: read it again.
    public static let refreshEvents = ["payments.updated"]

    /// `503 payments_unavailable`: the server can't take payments now
    /// (Stripe isn't set up or is out of reach). A step that asks for a
    /// card lets the person skip it.
    public static func unavailable(_ error: any Error) -> Bool {
        guard case AgentClientError.status(503, let code, _) = error else { return false }
        return code == "payments_unavailable"
    }

    static func text(_ value: JSONValue?) -> String? {
        guard let text = value?.stringValue, !text.isEmpty else { return nil }
        return text
    }

    /// Milliseconds since 1970, or an ISO 8601 date.
    static func date(_ value: JSONValue?) -> Date? {
        if let ms = value?.numberValue { return Date(timeIntervalSince1970: ms / 1000) }
        guard let text = value?.stringValue else { return nil }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = formatter.date(from: text) { return date }
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.date(from: text)
    }

    /// How many minor units a currency's major unit has, as a power of ten.
    public static func exponent(_ currency: String) -> Int {
        let formatter = NumberFormatter()
        formatter.numberStyle = .currency
        formatter.currencyCode = currency.uppercased()
        formatter.locale = Locale(identifier: "en_US")  // localization: machine (digits only)
        return formatter.maximumFractionDigits
    }

    /// An amount as money is read, for example "$25.00", or "$25" `whole`.
    public static func text(_ money: Money, whole: Bool = false, locale: Locale = AppLocalization.locale) -> String {
        let formatter = NumberFormatter()
        formatter.numberStyle = .currency
        formatter.locale = locale
        formatter.currencyCode = money.currency.uppercased()
        let exponent = exponent(money.currency)
        if whole { formatter.maximumFractionDigits = 0; formatter.minimumFractionDigits = 0 }
        var scale = 1.0
        for _ in 0..<exponent { scale *= 10 }
        return formatter.string(from: NSNumber(value: Double(money.minor) / scale)) ?? "\(money.minor) \(money.currency.uppercased())"
    }

    /// "+$25.00" or "−$1.20".
    public static func signed(_ money: Money, locale: Locale = AppLocalization.locale) -> String {
        let text = text(Money(minor: abs(money.minor), currency: money.currency), locale: locale)
        return money.minor < 0 ? "−" + text : "+" + text
    }

    /// What is paid and not in the balance yet, in minor units.
    public static func pending(_ account: PaymentsAccount) -> Int64 {
        account.pendingTopUps.reduce(0) { $0 + $1.amount.minor }
    }
}

extension AgentClient {
    /// `GET /v0/payments`.
    public func payments() async throws -> PaymentsAccount {
        guard let account = PaymentsAccount.read(try await decode(JSONValue.self, "GET", "/v0/payments")) else { throw AgentClientError.invalidResponse }
        return account
    }

    /// `GET /v0/payments/ledger`, `limit` entries older than `before`.
    public func paymentsLedger(before: String? = nil, limit: Int = Payments.ledgerPage, currency: String) async throws -> PaymentsLedgerPage {
        var path = "/v0/payments/ledger?limit=\(limit)"
        if let before { path += "&before=\(Self.escape(before))" }
        let page = try await decode(JSONValue.self, "GET", path)
        return PaymentsLedgerPage(entries: (page["entries"]?.arrayValue ?? []).compactMap { PaymentsEntry.read($0, currency: currency) },
                                  nextCursor: Payments.text(page["nextCursor"]))
    }

    /// `POST /v0/payments/setup`: Stripe's page for putting a card on file,
    /// which sends the person back to the app (`returnTo: mobile`, `happy://payments/…`).
    public func paymentsSetup() async throws -> URL {
        let answer = try await decode(JSONValue.self, "POST", "/v0/payments/setup", json: .object(["returnTo": .string("mobile")]))
        guard let text = Payments.text(answer["url"]), text.hasPrefix("https://"), let url = URL(string: text) else { throw AgentClientError.invalidResponse }
        return url
    }

    /// `POST /v0/payments/top-ups`: Stripe's page paying `amount`, which
    /// sends the person back to the app (`returnTo: mobile`). The
    /// same `idempotencyKey` answers the same top-up and page; nil once it
    /// was paid or ended, when there is nothing left to open.
    public func paymentsTopUp(_ amount: Money, idempotencyKey: String) async throws -> URL? {
        try await topUp(amount, idempotencyKey: idempotencyKey).url
    }

    /// `paymentsTopUp` with how the top-up stands: asked again with its key,
    /// the server says whether that one was paid.
    public func topUp(_ amount: Money, idempotencyKey: String) async throws -> TopUpPage {
        let answer = try await decode(JSONValue.self, "POST", "/v0/payments/top-ups", json: .object([
            "amount": .object(["minor": .number(Double(amount.minor)), "currency": .string(amount.currency)]),
            "idempotencyKey": .string(idempotencyKey),
            "returnTo": .string("mobile"),
        ]))
        var page = TopUpPage(id: Payments.text(answer["topUp"]?["id"]),
                             state: answer["topUp"]?["state"]?.stringValue.flatMap(TopUpPage.State.init(rawValue:)) ?? .unknown)
        guard let text = Payments.text(answer["url"]) else { return page }
        guard text.hasPrefix("https://"), let url = URL(string: text) else { throw AgentClientError.invalidResponse }
        page.url = url
        return page
    }

    /// `POST /v0/payments/sync`: the server asks Stripe what changed, for
    /// when the person is back before Stripe's word reaches it.
    public func paymentsSync() async throws {
        _ = try await send("POST", "/v0/payments/sync", json: .object([:]))
    }
}
