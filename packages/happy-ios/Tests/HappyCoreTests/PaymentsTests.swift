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
            case ("GET", "/v0/payments"):
                return HTTP1Response(status: 200, body: Data(PaymentsTests.account.utf8))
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
        // A pending top-up without an id is left out.
        XCTAssertEqual(account.pendingTopUps.map(\.id), ["p1"])
        XCTAssertEqual(Payments.pending(account), 2500)
    }

    func testAFieldMissingIsItsEmptyValue() throws {
        let account = try XCTUnwrap(PaymentsAccount.read(.object(["currency": .string("eur")])))
        XCTAssertFalse(account.enabled)
        XCTAssertNil(account.cap)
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

    func testARefusalHidesBillingAndNothingElseDoes() async throws {
        let server = PaymentsServer()
        let client = AgentClient(transport: server, token: "test")
        await server.refuse(403)
        do { _ = try await client.payments(); XCTFail() } catch { XCTAssertTrue(PaymentsRefusal.hides(error)) }
        await server.refuse(500)
        do { _ = try await client.payments(); XCTFail() } catch { XCTAssertFalse(PaymentsRefusal.hides(error)) }
        // Only reads go out.
        let methods = await server.requests.map(\.method)
        XCTAssertEqual(Set(methods), ["GET"])
    }

    func testMoneyReadsAsMoney() {
        let us = Locale(identifier: "en_US")
        XCTAssertEqual(Payments.text(Money(minor: 4880, currency: "usd"), locale: us), "$48.80")
        XCTAssertEqual(Payments.text(Money(minor: 2500, currency: "usd"), whole: true, locale: us), "$25")
        XCTAssertEqual(Payments.signed(Money(minor: -120, currency: "usd"), locale: us), "−$1.20")
        XCTAssertEqual(Payments.signed(Money(minor: 2500, currency: "usd"), locale: us), "+$25.00")
    }
}
