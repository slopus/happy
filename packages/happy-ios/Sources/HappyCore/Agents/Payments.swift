import Foundation
import HappyWire

// Settings › Billing on a Happy Agent server (desktop's Settings ›
// Payments, `happyAgentPaymentsStore`): the team's prepaid credit, the
// card it may keep on file, its monthly spending cap and its ledger.
// Every route needs `payments.manage`; anyone else gets 403 and sees no
// Billing at all. Stripe hosts every page that takes money or a card: the
// server answers with its address, opened outside the app, and
// `payments.updated` (or a sync on coming back) brings the result back.
// A card is never needed: credit is bought without one.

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

    var json: JSONValue { .object(["minor": .number(Double(minor)), "currency": .string(currency)]) }
}

/// What the team pays with, as Stripe last reported it: display fields only.
public struct PaymentMethod: Equatable, Sendable {
    public enum Kind: String, Sendable { case card, link }
    public var kind: Kind
    public var brand: String?
    public var last4: String?
    public var expMonth: Int?
    public var expYear: Int?

    public init(kind: Kind, brand: String? = nil, last4: String? = nil, expMonth: Int? = nil, expYear: Int? = nil) {
        self.kind = kind
        self.brand = brand
        self.last4 = last4
        self.expMonth = expMonth
        self.expYear = expYear
    }

    static func read(_ value: JSONValue?) -> PaymentMethod? {
        guard let value, let kind = value["type"]?.stringValue.flatMap(Kind.init(rawValue:)) else { return nil }
        return PaymentMethod(kind: kind, brand: Payments.text(value["brand"]), last4: Payments.text(value["last4"]),
                             expMonth: value["expMonth"]?.numberValue.map { Int($0) }, expYear: value["expYear"]?.numberValue.map { Int($0) })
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

    /// Whether the server takes payments now. Off, its balance is shown
    /// and nothing can be bought, saved or opened (setup, top-ups, the cap
    /// and the portal answer 503 `payments_unavailable`).
    public var enabled: Bool
    /// Stripe's test or live mode; nil without Stripe.
    public var mode: String?
    public var currency: String
    public var paymentMethod: PaymentMethod?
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
            paymentMethod: PaymentMethod.read(value["paymentMethod"]),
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

/// The server's answer to what Billing asked for.
public enum PaymentsRefusal: Equatable, Sendable {
    /// No `payments.manage`, or no payments on the server at all: Billing
    /// is not shown.
    case hidden
    /// Payments are off on the server (503 `payments_unavailable`).
    case unavailable

    public init?(_ error: any Error) {
        guard case AgentClientError.status(let status, let code, _) = error else { return nil }
        if status == 403 || status == 404 { self = .hidden }
        else if status == 503, code == "payments_unavailable" { self = .unavailable }
        else { return nil }
    }
}

public enum Payments {
    /// Top-ups the server accepts, in minor units.
    public static let topUpRange: ClosedRange<Int64> = 500...100_000
    /// The amount picked first, in minor units.
    public static let defaultTopUp: Int64 = 2_500
    /// Top-up presets, in major units of the team's currency, as desktop's.
    public static let presets: [Int64] = [10, 25, 50, 100]
    public static let ledgerPage = 50
    /// What says the account changed: read it again.
    public static let refreshEvents = ["payments.updated"]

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
        formatter.locale = Locale(identifier: "en_US")
        return formatter.maximumFractionDigits
    }

    /// An amount typed in major units ("25", "12.50", "1,000"), in minor
    /// units; nil when it is not one.
    public static func parse(_ text: String, currency: String) -> Int64? {
        let trimmed = text.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: "")
        let parts = trimmed.split(separator: ".", omittingEmptySubsequences: false)
        guard (1...2).contains(parts.count), let whole = parts.first, !whole.isEmpty, whole.allSatisfy(\.isASCII), whole.allSatisfy(\.isNumber),
              whole.count <= 12 else { return nil }
        let exponent = exponent(currency)
        let fraction = parts.count == 2 ? String(parts[1]) : ""
        guard parts.count == 1 || (!fraction.isEmpty && fraction.allSatisfy { $0.isASCII && $0.isNumber }), fraction.count <= exponent else { return nil }
        var scale: Int64 = 1
        for _ in 0..<exponent { scale *= 10 }
        let padded = fraction.padding(toLength: exponent, withPad: "0", startingAt: 0)
        return (Int64(whole) ?? 0) * scale + (Int64(padded) ?? 0)
    }

    /// An amount as money is read, for example "$25.00", or "$25" `whole`.
    public static func text(_ money: Money, whole: Bool = false, locale: Locale = .current) -> String {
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
    public static func signed(_ money: Money, locale: Locale = .current) -> String {
        let text = text(Money(minor: abs(money.minor), currency: money.currency), locale: locale)
        return money.minor < 0 ? "−" + text : "+" + text
    }

    /// The amount typed for a cap's field: "200", "12.5".
    public static func editable(_ money: Money) -> String {
        let exponent = exponent(money.currency)
        var scale: Int64 = 1
        for _ in 0..<exponent { scale *= 10 }
        let whole = money.minor / scale, fraction = money.minor % scale
        guard fraction != 0 else { return String(whole) }
        var digits = String(fraction)
        digits = String(repeating: "0", count: exponent - digits.count) + digits
        while digits.hasSuffix("0") { digits.removeLast() }
        return "\(whole).\(digits)"
    }

    /// "Visa ending 4242 · expires 04/30", or "Link".
    public static func methodText(_ method: PaymentMethod) -> String {
        guard method.kind == .card else { return "Link" }
        let brand = method.brand.map { $0.prefix(1).uppercased() + $0.dropFirst() } ?? "Card"
        let ending = method.last4.map { " ending \($0)" } ?? ""
        let expires = method.expMonth.flatMap { month in
            method.expYear.map { String(format: " · expires %02d/%02d", month, $0 % 100) }
        } ?? ""
        return brand + ending + expires
    }

    /// What is paid at Stripe and not in the balance yet, in minor units.
    public static func pending(_ account: PaymentsAccount) -> Int64 {
        account.pendingTopUps.reduce(0) { $0 + $1.amount.minor }
    }

    /// Whether Stripe's billing portal has anything to show: a card, a
    /// payment or a ledger entry. Before any, it is empty.
    public static func portalOffered(_ account: PaymentsAccount, ledger: [PaymentsEntry]) -> Bool {
        account.paymentMethod != nil || !ledger.isEmpty || pending(account) > 0
    }

    /// How much of the cap is spent and held, 0 and up; nil with no cap.
    public static func capUsed(_ account: PaymentsAccount) -> Double? {
        guard let cap = account.cap else { return nil }
        return Double(account.spentThisPeriod.minor + account.held.minor) / Double(max(1, cap.limit.minor))
    }
}

extension AgentClient {
    /// `GET /v0/payments`.
    public func payments() async throws -> PaymentsAccount {
        guard let account = PaymentsAccount.read(try await decode(JSONValue.self, "GET", "/v0/payments")) else { throw AgentClientError.invalidResponse }
        return account
    }

    /// `POST /v0/payments/sync`: the server reads Stripe again, as when
    /// the person comes back from it.
    public func syncPayments() async throws -> PaymentsAccount {
        guard let account = PaymentsAccount.read(try await decode(JSONValue.self, "POST", "/v0/payments/sync", json: .object([:]))) else { throw AgentClientError.invalidResponse }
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

    /// `PUT /v0/payments/cap`; nil removes the cap.
    public func setPaymentsCap(_ limit: Money?) async throws -> PaymentsAccount {
        guard let account = PaymentsAccount.read(try await decode(JSONValue.self, "PUT", "/v0/payments/cap", json: .object(["limit": limit?.json ?? .null]))) else { throw AgentClientError.invalidResponse }
        return account
    }

    /// `POST /v0/payments/top-ups`: Stripe Checkout for `amount` of credit.
    /// One `idempotencyKey` for every attempt at the same top-up.
    public func paymentsTopUp(_ amount: Money, idempotencyKey: String) async throws -> URL {
        try Self.stripe(await decode(JSONValue.self, "POST", "/v0/payments/top-ups", json: .object(["amount": amount.json, "idempotencyKey": .string(idempotencyKey)])))
    }

    /// `POST /v0/payments/setup`: Stripe Checkout to save a card.
    public func paymentsSetup() async throws -> URL {
        try Self.stripe(await decode(JSONValue.self, "POST", "/v0/payments/setup", json: .object([:])))
    }

    /// `POST /v0/payments/portal`: Stripe's Customer Portal.
    public func paymentsPortal() async throws -> URL {
        try Self.stripe(await decode(JSONValue.self, "POST", "/v0/payments/portal", json: .object([:])))
    }

    /// Only an https address is opened.
    private static func stripe(_ answer: JSONValue) throws -> URL {
        guard let text = answer["url"]?.stringValue, let url = URL(string: text), url.scheme == "https", url.host != nil else { throw AgentClientError.invalidResponse }
        return url
    }
}
