import Foundation
import HappyWire
import XCTest
@testable import HappyCore

final class ServerSubscriptionTests: XCTestCase {
    private actor Server: AgentTransport {
        let fixture: JSONValue
        var status = 200
        var writes: [(path: String, body: JSONValue?, credential: String)] = []
        init(_ fixture: JSONValue) { self.fixture = fixture }
        func respond(_ code: Int) { status = code }
        func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
            if method == "GET", path == "/v0/payments/subscriptions" {
                return HTTP1Response(status: status, body: try JSONEncoder().encode(fixture["get"]))
            }
            guard method == "PUT" else { return HTTP1Response(status: 400) }
            writes.append((path, body.flatMap { try? JSONValue.decode($0) }, credential))
            let rows = fixture["get"]?["subscriptions"]?.arrayValue ?? []
            let item = rows.first { $0["id"]?.stringValue == String(path.split(separator: "/").last ?? "") }
            let data = try JSONEncoder().encode(JSONValue.object(["subscription": item ?? .null]))
            return HTTP1Response(status: status, body: data)
        }
        func close() async {}
    }

    private func fixture() throws -> JSONValue {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "subscriptions", withExtension: "json", subdirectory: "Fixtures"))
        return try JSONValue.decode(Data(contentsOf: url))
    }

    func testServerExamplesAndEveryConfirmedBody() async throws {
        let fixture = try fixture()
        let server = Server(fixture)
        let client = AgentClient(transport: server, token: "member")
        let rows = try await client.serverSubscriptions()
        let plans = try XCTUnwrap(rows)
        XCTAssertEqual(plans.map(\.status), [.grace, .grace, .needsConsent, .active, .nonRenewing, .nonRenewing, .ended])
        XCTAssertEqual(plans.map(\.inGrace), [true, true, true, false, false, false, false])
        XCTAssertEqual(plans[0].changes, [.retry, .cancel])
        XCTAssertEqual(plans[0].nextAttemptAt, Date(timeIntervalSince1970: 1_797_509_700))
        XCTAssertEqual(plans[1].reason, "spending_cap")
        XCTAssertEqual(plans[2].changes, [.enable, .cancel])
        XCTAssertEqual(plans[2].authorizedPrice, Money(minor: 125, currency: "usd"))
        XCTAssertEqual(plans[2].price, Money(minor: 150, currency: "usd"))
        XCTAssertEqual(plans[2].graceEndsAt, Date(timeIntervalSince1970: 1_797_696_000))
        XCTAssertNil(plans[5].authorizedPrice)
        XCTAssertEqual(plans[5].paidThrough, Date(timeIntervalSince1970: 1_798_761_599))
        XCTAssertEqual(plans[6].endedAt, Date(timeIntervalSince1970: 1_797_151_500))
        XCTAssertEqual(plans[6].changes, [])
        let expected = try XCTUnwrap(fixture["put"]?.arrayValue)
        let actions: [ServerSubscription.Change] = [.retry, .cancel, .enable, .cancel, .enable]
        for (item, change) in zip(plans, actions) {
            let response = try await client.changeSubscription(item, change)
            XCTAssertEqual(response, item)
        }
        let actual = await server.writes
        XCTAssertEqual(actual.count, 5)
        for (write, example) in zip(actual, expected) {
            XCTAssertEqual(write.credential, "member")
            XCTAssertEqual(write.path, "/v0/payments/subscriptions/" + (example["id"]?.stringValue ?? ""))
            XCTAssertEqual(write.body, example["body"])
        }
    }

    func testUnrecognizedStateIsReadableAndMalformedPricesNeverGiveConsent() async throws {
        let example = try fixture()
        let original = try XCTUnwrap(example["get"]?["subscriptions"]?.arrayValue?[2].objectValue)
        func row(_ field: String, _ replacement: JSONValue) throws -> ServerSubscription {
            var data = original
            data[field] = replacement
            return try ServerSubscription(.object(data))
        }
        for field in ["status", "kind", "period"] {
            let unknown = try row(field, .string("future"))
            XCTAssertTrue(unknown.changes.isEmpty)
            XCTAssertEqual(unknown.label, "dispatch@example.org")
        }
        let unknownReason = try row("reason", .string("future"))
        XCTAssertEqual(unknownReason.changes, [.enable, .cancel])
        XCTAssertNotNil(unknownReason.notice)
        for invalid: JSONValue in [.null, .object(["minor": .number(2.2), "currency": .string("usd")]),
                                   .object(["minor": .number(500)]), .object(["minor": .number(-1), "currency": .string("usd")])] {
            let plan = try row("price", invalid)
            XCTAssertNil(plan.price)
            XCTAssertEqual(plan.changes, [.cancel])
        }
        XCTAssertThrowsError(try row("version", .number(1e50)))
        XCTAssertThrowsError(try row("graceEndsAt", .string("not a date")))
        XCTAssertThrowsError(try row("id", .string("..")))
        let server = Server(example)
        let client = AgentClient(transport: server, token: "member")
        do { _ = try await client.changeSubscription(row("termsVersion", .null), .enable); XCTFail("no terms") }
        catch { XCTAssertEqual(error as? AgentClientError, .invalidResponse) }
        let writes = await server.writes
        XCTAssertTrue(writes.isEmpty)
    }

    func testOnlyMissingCollectionMeansOldServerAndWritesDoNotReplay() async throws {
        let server = try Server(fixture())
        let client = AgentClient(transport: server, token: "member")
        let rows = try await client.serverSubscriptions()
        let plan = try XCTUnwrap(rows?.first)
        for code in [404, 405] {
            await server.respond(code)
            let result = try await client.serverSubscriptions()
            XCTAssertNil(result)
        }
        for code in [400, 403, 404, 409, 500] {
            await server.respond(code)
            do { _ = try await client.changeSubscription(plan, .cancel); XCTFail("must refuse") }
            catch { XCTAssertEqual((error as? AgentClientError)?.status, code) }
        }
        let writes = await server.writes
        XCTAssertEqual(writes.count, 5)
        await server.respond(403)
        do { _ = try await client.serverSubscriptions(); XCTFail("permission denied") }
        catch { XCTAssertTrue(PaymentsRefusal.hides(error)) }
    }
}
