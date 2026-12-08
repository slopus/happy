import Foundation
import XCTest
@testable import HappyCore
import HappyWire

final class PaymentsTests: XCTestCase {
    private actor PaymentsServer: AgentTransport {
        private(set) var requests: [(method: String, path: String, body: JSONValue?)] = []
        var status = 200
        var code: String?

        func refuse(_ status: Int, code: String? = nil) { self.status = status; self.code = code }

        func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
            requests.append((method, path, body.flatMap { try? JSONValue.decode($0) }))
            guard status == 200 else {
                return HTTP1Response(status: status, body: Data(#"{"error":"No.","code":"\#(code ?? "forbidden")"}"#.utf8))
            }
            switch (method, path) {
            case ("GET", "/v0/payments"), ("POST", "/v0/payments/sync"), ("PUT", "/v0/payments/cap"):
                return HTTP1Response(status: 200, body: Data(PaymentsTests.account.utf8))
            case ("POST", "/v0/payments/top-ups"):
                return HTTP1Response(status: 201, body: Data(#"{"topUp":{"id":"t1"},"url":"https://checkout.stripe.com/c/pay/1"}"#.utf8))
            case ("POST", "/v0/payments/setup"):
                return HTTP1Response(status: 200, body: Data(#"{"url":"http://evil.example/"}"#.utf8))
            case ("POST", "/v0/payments/portal"):
                return HTTP1Response(status: 200, body: Data(#"{"url":"https://billing.stripe.com/p/session/1"}"#.utf8))
            default:
                if path.hasPrefix("/v0/payments/ledger") { return HTTP1Response(status: 200, body: Data(PaymentsTests.ledger.utf8)) }
                return HTTP1Response(status: 404)
            }
        }

        func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.cannotConnectToHost) }
        func reset() async {}
        func close() async {}
    }

    static let account = #"""
    {"enabled":true,"mode":"test","currency":"usd",
     "paymentMethod":{"type":"card","brand":"visa","last4":"4242","expMonth":4,"expYear":2030},
     "balance":{"minor":4880,"currency":"usd"},"held":{"minor":350,"currency":"usd"},"available":{"minor":4530,"currency":"usd"},
     "spentThisPeriod":{"minor":1200,"currency":"usd"},"period":{"startsAt":1764547200000,"endsAt":1767225600000},
     "cap":{"limit":{"minor":20000,"currency":"usd"},"period":"month","remaining":{"minor":18450,"currency":"usd"},"resetsAt":1767225600000},
     "standing":{"hasPaymentMethod":true,"paidUp":true,"hasCredit":true},
     "pendingTopUps":[{"id":"p1","amount":{"minor":2500,"currency":"usd"},"createdAt":1765000000000},{"amount":7}],
     "updatedAt":1765000000000}
    """#

    static let ledger = #"""
    {"entries":[
      {"id":"e1","kind":"top_up","amount":{"minor":2500,"currency":"usd"},"balanceAfter":{"minor":4880,"currency":"usd"},"memo":"","actor":{"kind":"user","id":"ada"},"createdAt":1765000000000},
      {"id":"e2","kind":"charge","amount":{"minor":-120,"currency":"usd"},"balanceAfter":{"minor":2380,"currency":"usd"},"memo":"Opus run","actor":{"kind":"agent","id":"a1"},"createdAt":1764990000000},
      {"id":"e3","kind":"mystery","amount":{"minor":0,"currency":"usd"},"balanceAfter":{"minor":2500,"currency":"usd"},"memo":"","actor":{"kind":"stripe","id":null},"createdAt":1764980000000},
      {"kind":"charge"}],
     "nextCursor":"c2"}
    """#

    func testTheAccountIsReadWhole() async throws {
        let client = AgentClient(transport: PaymentsServer(), token: "test")
        let account = try await client.payments()
        XCTAssertTrue(account.enabled)
        XCTAssertTrue(account.testMode)
        XCTAssertEqual(account.balance, Money(minor: 4880, currency: "usd"))
        XCTAssertEqual(account.available.minor, 4530)
        XCTAssertEqual(account.cap?.limit.minor, 20000)
        XCTAssertEqual(account.paymentMethod.map(Payments.methodText), "Visa ending 4242 · expires 04/30")
        // A pending top-up without an id is left out.
        XCTAssertEqual(account.pendingTopUps.map(\.id), ["p1"])
        XCTAssertEqual(Payments.pending(account), 2500)
        XCTAssertEqual(try XCTUnwrap(Payments.capUsed(account)), 0.0775, accuracy: 0.0001)
    }

    func testAFieldMissingIsItsEmptyValue() throws {
        let account = try XCTUnwrap(PaymentsAccount.read(.object(["currency": .string("eur")])))
        XCTAssertFalse(account.enabled)
        XCTAssertNil(account.cap)
        XCTAssertNil(account.paymentMethod)
        XCTAssertEqual(account.balance, Money(minor: 0, currency: "eur"))
        XCTAssertNil(PaymentsAccount.read(.array([])))
    }

    func testTheLedgerKeepsEveryKindAndSkipsWhatHasNoID() async throws {
        let server = PaymentsServer()
        let client = AgentClient(transport: server, token: "test")
        let page = try await client.paymentsLedger(before: "c 1", currency: "usd")
        XCTAssertEqual(page.entries.map(\.kind), [.topUp, .charge, .other])
        XCTAssertEqual(page.entries.map(\.actor), [.user("ada"), .agent("a1"), .stripe])
        XCTAssertEqual(page.nextCursor, "c2")
        let path = await server.requests.last?.path
        XCTAssertEqual(path, "/v0/payments/ledger?limit=50&before=c%201")
    }

    func testTopUpsSendAmountAndKeyAndOnlyHTTPSOpens() async throws {
        let server = PaymentsServer()
        let client = AgentClient(transport: server, token: "test")
        let url = try await client.paymentsTopUp(Money(minor: 2500, currency: "usd"), idempotencyKey: "k1")
        XCTAssertEqual(url.host, "checkout.stripe.com")
        let sent = await server.requests.last?.body
        XCTAssertEqual(sent, .object(["amount": .object(["minor": .number(2500), "currency": .string("usd")]), "idempotencyKey": .string("k1")]))
        do {
            _ = try await client.paymentsSetup()
            XCTFail("an http address must not open")
        } catch AgentClientError.invalidResponse {}
        let portal = try await client.paymentsPortal()
        XCTAssertEqual(portal.host, "billing.stripe.com")
    }

    func testRemovingTheCapSendsNull() async throws {
        let server = PaymentsServer()
        _ = try await AgentClient(transport: server, token: "test").setPaymentsCap(nil)
        let sent = await server.requests.last
        XCTAssertEqual(sent?.method, "PUT")
        XCTAssertEqual(sent?.body, .object(["limit": .null]))
    }

    func testRefusalsHideOrMakeReadOnly() async throws {
        let server = PaymentsServer()
        let client = AgentClient(transport: server, token: "test")
        await server.refuse(403)
        do { _ = try await client.payments(); XCTFail() } catch { XCTAssertEqual(PaymentsRefusal(error), .hidden) }
        await server.refuse(503, code: "payments_unavailable")
        do { _ = try await client.paymentsPortal(); XCTFail() } catch { XCTAssertEqual(PaymentsRefusal(error), .unavailable) }
        await server.refuse(500)
        do { _ = try await client.payments(); XCTFail() } catch { XCTAssertNil(PaymentsRefusal(error)) }
    }

    func testAmountsParseInMajorUnits() {
        XCTAssertEqual(Payments.parse("25", currency: "usd"), 2500)
        XCTAssertEqual(Payments.parse("12.5", currency: "usd"), 1250)
        XCTAssertEqual(Payments.parse("1,000", currency: "usd"), 100_000)
        XCTAssertEqual(Payments.parse("500", currency: "jpy"), 500)
        XCTAssertNil(Payments.parse("1.234", currency: "usd"))
        XCTAssertNil(Payments.parse("12.", currency: "usd"))
        XCTAssertNil(Payments.parse("-5", currency: "usd"))
        XCTAssertNil(Payments.parse("", currency: "usd"))
        XCTAssertNil(Payments.parse("5.5", currency: "jpy"))
        XCTAssertEqual(Payments.editable(Money(minor: 20000, currency: "usd")), "200")
        XCTAssertEqual(Payments.editable(Money(minor: 1250, currency: "usd")), "12.5")
        XCTAssertEqual(Payments.editable(Money(minor: 1205, currency: "usd")), "12.05")
    }

    func testMoneyReadsAsMoney() {
        let us = Locale(identifier: "en_US")
        XCTAssertEqual(Payments.text(Money(minor: 4880, currency: "usd"), locale: us), "$48.80")
        XCTAssertEqual(Payments.text(Money(minor: 2500, currency: "usd"), whole: true, locale: us), "$25")
        XCTAssertEqual(Payments.signed(Money(minor: -120, currency: "usd"), locale: us), "−$1.20")
        XCTAssertEqual(Payments.signed(Money(minor: 2500, currency: "usd"), locale: us), "+$25.00")
    }

    func testThePortalWaitsForSomethingToShow() throws {
        var account = try XCTUnwrap(PaymentsAccount.read(.object(["enabled": .bool(true)])))
        XCTAssertFalse(Payments.portalOffered(account, ledger: []))
        XCTAssertTrue(Payments.portalOffered(account, ledger: [PaymentsEntry(id: "e", kind: .topUp, amount: Money(minor: 1, currency: "usd"), balanceAfter: Money(minor: 1, currency: "usd"))]))
        account.paymentMethod = PaymentMethod(kind: .link)
        XCTAssertTrue(Payments.portalOffered(account, ledger: []))
        XCTAssertEqual(Payments.methodText(PaymentMethod(kind: .link)), "Link")
    }
}
