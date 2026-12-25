import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// The team's prepaid Happy credits run out in a conversation
/// (`Failure.creditsSpent`): what the failure says, what the person can do
/// about it (`TeamCredit`), and what a top-up offers and answers (`TopUp`).
final class TeamCreditTests: XCTestCase {
    // MARK: The failure

    /// As happy-cluster sends it (`hc_core::failure::Kind::UsageLimit`); `spent` nil leaves the field out.
    private func failure(kind: String = "usage_limit", spent: JSONValue?) throws -> Failure {
        var failure: [String: JSONValue] = [
            "kind": .string(kind), "message": .string("The server's words."), "fallbackProviders": .array([]), "resetsAt": .null,
            "provider": .object(["id": .string("happy"), "type": .string("openai"), "vendorName": .string("Happy"), "label": .string("Happy Inference")]),
        ]
        if let spent { failure["creditsSpent"] = spent }
        let message: JSONValue = .object([
            "id": .string("s1"), "role": .string("service"), "createdAt": .number(2), "metadata": .object([:]),
            "content": .array([.object(["type": .string("text"), "text": .string("The server's words.")])]),
            "error": .object(["code": .string("out_of_tokens"), "credentialSource": .null, "mode": .null,
                              "recovery": .object(["steps": .array([.string("Add credit in Settings › Billing.")]), "actions": .array([])])]),
            "failure": .object(failure),
        ])
        let wire = try JSONDecoder().decode(AgentWire.Message.self, from: JSONEncoder().encode(message))
        return try XCTUnwrap(Failure.of(wire))
    }

    func testSpentCreditsAreReadAndSaidPlainly() throws {
        let spent = try failure(spent: .bool(true))
        XCTAssertTrue(spent.creditsSpent)
        XCTAssertEqual(spent.reason, "The team’s Happy credits have run out.")
        XCTAssertEqual(spent.steps, [], "the server's step names Billing, which is read-only here")
        XCTAssertTrue(spent.retryable)
    }

    func testAUsageLimitWithoutItReadsAsBefore() throws {
        for value in [nil, JSONValue.bool(false), .null, .string("true")] {
            let ordinary = try failure(spent: value)
            XCTAssertFalse(ordinary.creditsSpent)
            XCTAssertEqual(ordinary.reason, "Happy usage limit reached.")
            XCTAssertEqual(ordinary.steps, ["Add credit in Settings › Billing."])
        }
    }

    func testOnlyAUsageLimitCanBeSpentCredits() throws {
        XCTAssertFalse(try failure(kind: "rate_limited", spent: .bool(true)).creditsSpent)
    }

    // MARK: What the person can do

    private func gate(_ granted: String...) throws -> RoleGate {
        .cloud(try JSONDecoder().decode(Permissions.self, from: JSONEncoder().encode(["granted": granted])))
    }

    static func account(card: Bool = false, available: Int = 0, capLeft: Int? = nil, enabled: Bool = true) throws -> PaymentsAccount {
        let cap = capLeft.map { #"{"limit":{"minor":20000,"currency":"usd"},"period":"month","remaining":{"minor":\#($0),"currency":"usd"},"resetsAt":1767225600000}"# } ?? "null"
        let method = card ? #"{"type":"card","brand":"visa","last4":"4242","expMonth":4,"expYear":2030}"# : "null"
        let text = #"{"enabled":\#(enabled),"mode":"test","currency":"usd","paymentMethod":\#(method),"balance":{"minor":\#(available),"currency":"usd"},"available":{"minor":\#(available),"currency":"usd"},"cap":\#(cap),"standing":{"hasPaymentMethod":\#(card),"paidUp":true,"hasCredit":\#(available > 0)},"pendingTopUps":[]}"#
        return try XCTUnwrap(PaymentsAccount.read(try JSONValue.decode(Data(text.utf8))))
    }

    func testWhatThePersonCanDoFollowsTheirPermissionAndTheAccount() throws {
        let owner = try gate("content.write", "payments.manage"), member = try gate("content.write")
        XCTAssertEqual(TeamCredit(gate: .open, account: nil), .unknown)
        XCTAssertEqual(TeamCredit(gate: .cloud(nil), account: nil), .unknown, "nothing is offered before the permissions are read")
        XCTAssertEqual(TeamCredit(gate: member, account: nil), .askOwner)
        XCTAssertEqual(TeamCredit(gate: owner, account: nil), .spent)
        XCTAssertEqual(TeamCredit(gate: owner, account: try Self.account()), .spent)
        XCTAssertEqual(TeamCredit(gate: owner, account: try Self.account(card: true)), .spent)
        XCTAssertEqual(TeamCredit(gate: owner, account: try Self.account(card: true, available: 1000)), .available)
        XCTAssertEqual(TeamCredit(gate: owner, account: try Self.account(card: true, available: 1000, capLeft: 1)), .available)
        XCTAssertEqual(TeamCredit(gate: owner, account: try Self.account(card: true, available: 1000, capLeft: 0)), .capped)
    }

    /// Paying would leave the team stopped by the cap.
    func testTheCapComesFirstWithTheCreditGoneToo() throws {
        let owner = try gate("payments.manage")
        XCTAssertEqual(TeamCredit(gate: owner, account: try Self.account(card: true, available: 0, capLeft: 0)), .capped)
        XCTAssertEqual(TeamCredit(gate: owner, account: try Self.account(available: 0, capLeft: 0)), .capped)
        XCTAssertEqual(TeamCredit(gate: owner, account: try Self.account(available: 0, capLeft: 1)), .spent, "some of the cap is left")
        XCTAssertEqual(TeamCredit(gate: owner, account: nil), .spent, "unread since the failure")
        XCTAssertEqual(TeamCredit(gate: try gate("content.write"), account: nil), .askOwner)
    }

    // MARK: Paying

    func testTheAmountsAreOnboardingsWithoutAGateOpen() throws {
        let payment = TopUp.payment(onboarding: nil, account: try Self.account())
        XCTAssertEqual(payment.amounts, [500, 1000, 2000])
        XCTAssertEqual(payment.initial, 1000)
        XCTAssertEqual(payment.currency, "usd")
        XCTAssertTrue(payment.amounts.allSatisfy { (500...100_000).contains($0) }, "what the server takes")
    }

    func testATopUpSaysHowItStands() async throws {
        let server = TopUpServer()
        let client = AgentClient(transport: server, token: "test")
        let ten = Money(minor: 1000, currency: "usd")
        var page = try await client.topUp(ten, idempotencyKey: "k")
        XCTAssertEqual(page, TopUpPage(id: "t1", state: .open, url: URL(string: "https://checkout.stripe.com/c/pay/cs_2")))
        for (state, read) in [("paid", TopUpPage.State.paid), ("ended", .ended), ("brand_new", .unknown)] {
            await server.turn(state)
            page = try await client.topUp(ten, idempotencyKey: "k")
            XCTAssertEqual(page, TopUpPage(id: "t1", state: read, url: nil))
        }
    }

    private actor TopUpServer: AgentTransport {
        private var state = "open"
        func turn(_ state: String) { self.state = state }
        func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
            guard (method, path) == ("POST", "/v0/payments/top-ups") else { return HTTP1Response(status: 404) }
            let url = state == "open" ? #""https://checkout.stripe.com/c/pay/cs_2""# : "null"
            return HTTP1Response(status: 201, body: Data(#"{"topUp":{"id":"t1","amount":{"minor":1000,"currency":"usd"},"state":"\#(state)"},"url":\#(url)}"#.utf8))
        }
        func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.cannotConnectToHost) }
        func reset() async {}
        func close() async {}
    }
}
