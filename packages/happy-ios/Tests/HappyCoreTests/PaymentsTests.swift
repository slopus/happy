import Foundation
import XCTest
@testable import HappyCore
import HappyWire

final class PaymentsTests: XCTestCase {
    private actor PaymentsServer: AgentTransport {
        private(set) var requests: [(method: String, path: String, body: JSONValue?)] = []
        var status = 200
        var code: String?
        var setupURL = "https://checkout.stripe.com/c/pay/cs_1"
        var topUpURL: String? = "https://checkout.stripe.com/c/pay/cs_2"

        func answerTopUp(_ url: String?) { topUpURL = url }

        func answerSetup(_ url: String) { setupURL = url }

        func refuse(_ status: Int, code: String? = nil) { self.status = status; self.code = code }

        func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
            requests.append((method, path, body.flatMap { try? JSONValue.decode($0) }))
            guard status == 200 else {
                return HTTP1Response(status: status, body: Data(#"{"error":"No.","code":"\#(code ?? "forbidden")"}"#.utf8))
            }
            switch (method, path) {
            case ("GET", "/v0/payments"):
                return HTTP1Response(status: 200, body: Data(PaymentsTests.account.utf8))
            case ("POST", "/v0/payments/setup"):
                return HTTP1Response(status: 200, body: Data(#"{"url":"\#(setupURL)"}"#.utf8))
            case ("POST", "/v0/payments/top-ups"):
                let url = topUpURL.map { "\"\($0)\"" } ?? "null"
                return HTTP1Response(status: 201, body: Data(#"{"topUp":{"id":"t1","amount":{"minor":1000,"currency":"usd"},"state":"open"},"url":\#(url)}"#.utf8))
            case ("POST", "/v0/payments/sync"):
                return HTTP1Response(status: 200, body: Data("{}".utf8))
            case ("GET", "/v0/promotions/card-bonus"):
                return HTTP1Response(status: 200, body: Data(PaymentsTests.promotion.utf8))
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

    static let promotion = #"""
    {"id":"card-bonus","title":"Card bonus","description":"Credit for a card on file.","howTo":"Add a card.",
     "headline":" $10 to try everything ",
     "perks":[{"emoji":"🎨","title":"Image generation","detail":"Nano Banana Pro, Seedream and more"},
              {"emoji":"📦","title":"Sandboxes"},{"emoji":"❓","detail":"no title"}],
     "reward":{"credit":{"minor":1000,"currency":"usd"},"expiresInDays":30},"status":"available",
     "claimedAt":null,"reason":null,"endsAt":1767225600000}
    """#

    // MARK: Add a card

    func testAddingACardAsksForStripesPageToComeBackToTheAppThenSyncs() async throws {
        let server = PaymentsServer()
        let client = AgentClient(transport: server, token: "test")
        let url = try await client.paymentsSetup()
        XCTAssertEqual(url.absoluteString, "https://checkout.stripe.com/c/pay/cs_1")
        try await client.paymentsSync()
        let requests = await server.requests
        XCTAssertEqual(requests.map { "\($0.method) \($0.path)" }, ["POST /v0/payments/setup", "POST /v0/payments/sync"])
        XCTAssertEqual(requests[0].body, .object(["returnTo": .string("mobile")]))
        XCTAssertEqual(requests[1].body, .object([:]))

        // Only Stripe's page over https is opened.
        await server.answerSetup("http://checkout.stripe.com/c/pay/cs_1")
        do { _ = try await client.paymentsSetup(); XCTFail("not https") } catch { XCTAssertEqual(error as? AgentClientError, .invalidResponse) }
    }

    // MARK: Add credit

    func testAddingCreditAsksStripesPageForTheAmountToComeBackToTheApp() async throws {
        let server = PaymentsServer()
        let client = AgentClient(transport: server, token: "test")
        let url = try await client.paymentsTopUp(Money(minor: 1000, currency: "usd"), idempotencyKey: "visit-1000")
        XCTAssertEqual(url?.absoluteString, "https://checkout.stripe.com/c/pay/cs_2")
        let requests = await server.requests
        XCTAssertEqual(requests.map { "\($0.method) \($0.path)" }, ["POST /v0/payments/top-ups"])
        XCTAssertEqual(requests[0].body, .object([
            "amount": .object(["minor": .number(1000), "currency": .string("usd")]),
            "idempotencyKey": .string("visit-1000"),
            "returnTo": .string("mobile"),
        ]))

        // Paid or ended already: no page, nothing to open.
        await server.answerTopUp(nil)
        let paid = try await client.paymentsTopUp(Money(minor: 1000, currency: "usd"), idempotencyKey: "visit-1000")
        XCTAssertNil(paid)
        // Only Stripe's page over https is opened.
        await server.answerTopUp("http://checkout.stripe.com/c/pay/cs_2")
        do { _ = try await client.paymentsTopUp(Money(minor: 1000, currency: "usd"), idempotencyKey: "k"); XCTFail("not https") }
        catch { XCTAssertEqual(error as? AgentClientError, .invalidResponse) }
        // A server that can't take payments now says so, as for a card.
        await server.refuse(503, code: "payments_unavailable")
        do { _ = try await client.paymentsTopUp(Money(minor: 1000, currency: "usd"), idempotencyKey: "k"); XCTFail() }
        catch { XCTAssertTrue(Payments.unavailable(error)) }
    }

    func testPaymentsUnavailableIsOnlyThe503ThatSaysSo() async throws {
        let server = PaymentsServer()
        let client = AgentClient(transport: server, token: "test")
        await server.refuse(503, code: "payments_unavailable")
        do { _ = try await client.paymentsSetup(); XCTFail() } catch {
            XCTAssertTrue(Payments.unavailable(error))
            XCTAssertFalse(PaymentsRefusal.hides(error))
        }
        await server.refuse(503, code: "overloaded")
        do { _ = try await client.paymentsSetup(); XCTFail() } catch { XCTAssertFalse(Payments.unavailable(error)) }
        await server.refuse(500, code: "payments_unavailable")
        do { _ = try await client.paymentsSetup(); XCTFail() } catch { XCTAssertFalse(Payments.unavailable(error)) }
    }

    // MARK: Promotions

    func testThePromotionIsReadWholeAndOffersItsRewardOnlyWhileAvailable() async throws {
        let server = PaymentsServer()
        let client = AgentClient(transport: server, token: "test")
        let promotion = try await client.promotion(Promotion.cardBonus)
        let path = await server.requests.last?.path
        XCTAssertEqual(path, "/v0/promotions/card-bonus")
        XCTAssertEqual(promotion.id, "card-bonus")
        XCTAssertEqual(promotion.title, "Card bonus")
        XCTAssertEqual(promotion.howTo, "Add a card.")
        XCTAssertEqual(promotion.headline, "$10 to try everything")
        XCTAssertEqual(promotion.perks, [.init(emoji: "🎨", title: "Image generation", detail: "Nano Banana Pro, Seedream and more"),
                                         .init(emoji: "📦", title: "Sandboxes")], "a perk without a title is left out")
        let many = JSONValue.object(["id": .string("x"), "perks": .array((0..<12).map { .object(["title": .string("p\($0)")]) })])
        XCTAssertEqual(Promotion.read(many)?.perks.count, Promotion.maxPerks)
        XCTAssertEqual(Promotion.read(.object(["id": .string("x")]))?.perks, [])
        XCTAssertEqual(Promotion.read(.object(["id": .string("x")]))?.headline, "")
        XCTAssertEqual(promotion.status, .available)
        XCTAssertEqual(promotion.reward, .init(credit: Money(minor: 1000, currency: "usd"), expiresInDays: 30))
        XCTAssertEqual(promotion.offer, promotion.reward)
        XCTAssertNil(promotion.claimedAt)
        XCTAssertEqual(promotion.endsAt, Date(timeIntervalSince1970: 1_767_225_600))

        for status in ["claimed", "notEligible", "paused"] {
            let other = try XCTUnwrap(Promotion.read(try JSONValue.decode(Data(Self.promotion.replacingOccurrences(of: "available", with: status).utf8))))
            XCTAssertNotNil(other.reward)
            XCTAssertNil(other.offer, status)
        }
        XCTAssertEqual(Promotion.read(.object(["id": .string("x"), "status": .string("notEligible"), "reason": .string("Already claimed.")]))?.reason, "Already claimed.")
        XCTAssertNil(Promotion.read(.object(["id": .string("x"), "status": .string("available")]))?.offer, "no reward, nothing offered")
        XCTAssertNil(Promotion.read(.object(["status": .string("available")])), "no ID, no promotion")
    }

    func testAPromotionThatDoesNotExistIsRefused() async throws {
        let server = PaymentsServer()
        let client = AgentClient(transport: server, token: "test")
        await server.refuse(404, code: "promotion_not_found")
        do { _ = try await client.promotion(Promotion.cardBonus); XCTFail() } catch {
            XCTAssertEqual(error as? AgentClientError, .status(404, code: "promotion_not_found", message: "No."))
        }
    }

    func testMoneyReadsAsMoney() {
        let us = Locale(identifier: "en_US")
        XCTAssertEqual(Payments.text(Money(minor: 4880, currency: "usd"), locale: us), "$48.80")
        XCTAssertEqual(Payments.text(Money(minor: 2500, currency: "usd"), whole: true, locale: us), "$25")
        XCTAssertEqual(Payments.signed(Money(minor: -120, currency: "usd"), locale: us), "−$1.20")
        XCTAssertEqual(Payments.signed(Money(minor: 2500, currency: "usd"), locale: us), "+$25.00")
    }
}
