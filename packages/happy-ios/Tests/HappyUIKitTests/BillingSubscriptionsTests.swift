#if canImport(UIKit)
@testable import HappyCore
@testable import HappyUI
import HappyWire
import UIKit
import XCTest

@MainActor
final class BillingSubscriptionsTests: XCTestCase {
    private actor Server: AgentTransport {
        var rows: [JSONValue]
        var readStatus = 200
        var writeStatus = 200
        var reads = 0
        var writes = 0

        init(_ rows: [JSONValue]) { self.rows = rows }
        func read(_ status: Int) { readStatus = status }
        func write(_ status: Int) { writeStatus = status }
        func replace(_ rows: [JSONValue]) { self.rows = rows }
        func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
            if method == "GET" {
                reads += 1
                return HTTP1Response(status: readStatus, body: try JSONEncoder().encode(JSONValue.object(["subscriptions": .array(rows)])))
            }
            writes += 1
            let item = rows.first { $0["id"]?.stringValue == String(path.split(separator: "/").last ?? "") }
            return HTTP1Response(status: writeStatus, body: try JSONEncoder().encode(JSONValue.object(["subscription": item ?? .null])))
        }
        func close() async {}
    }

    private func fixture() throws -> [JSONValue] {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "subscriptions", withExtension: "json"))
        return try XCTUnwrap(JSONValue.decode(Data(contentsOf: url))["get"]?["subscriptions"]?.arrayValue)
    }

    private func source(_ server: Server, connected: @escaping () -> Bool = { true }) async throws -> BillingSubscriptions {
        let source = BillingSubscriptions(client: AgentClient(transport: server, token: "fixture"), connected: connected)
        source.refresh()
        try await settle(source)
        return source
    }

    private func settle(_ source: BillingSubscriptions) async throws {
        let end = Date().addingTimeInterval(TestTime.budget(3))
        while source.busy && Date() < end { try await Task.sleep(for: .milliseconds(5)) }
        XCTAssertFalse(source.busy)
    }

    private func detail(_ id: String, _ source: BillingSubscriptions) -> SubscriptionDetailViewController {
        let page = SubscriptionDetailViewController(id: id, server: "Studio", source: source, account: {
            PaymentsAccount.read(.object(["enabled": .bool(false), "available": .object(["minor": .number(52)])]))
        }, refresh: { source.refresh() })
        source.onUpdate = { [weak page] in page?.updated() }
        page.loadViewIfNeeded()
        return page
    }

    func testListGroupingAndAccessibleDetailWithStripeOff() async throws {
        let source = try await source(Server(fixture()))
        var picked: String?
        let cards = SubscriptionRows.list(source) { picked = $0 }
        XCTAssertEqual(cards.map(\.count), [3, 3, 1])
        XCTAssertEqual(cards.compactMap { $0.first?.header }, ["Needs attention", "Subscriptions", "Expired subscriptions"])
        let list = SettingsPageViewController(title: "Billing") { cards }
        list.loadViewIfNeeded()
        list.tapRow("subscription-2")
        XCTAssertEqual(picked, "plan-3")
        let page = detail("plan-3", source)
        let item = try XCTUnwrap(source.item("plan-3"))
        let alert = page.makeConfirmation(.enable, item)
        for phrase in [item.label, "Studio", Payments.text(try XCTUnwrap(item.price)), "each month", "Happy credits", "base rental", "cancel in Billing", "charged now"] {
            XCTAssertTrue(alert.message?.contains(phrase) == true, phrase)
        }
        XCTAssertEqual(alert.actions.map(\.style), [.cancel, .default])
        XCTAssertNotNil(page.shownRow("subscription-credit"))
        XCTAssertTrue(page.shownRow("subscription-price")?.subtitle?.contains(Payments.text(try XCTUnwrap(item.authorizedPrice))) == true)
        XCTAssertEqual(page.shownRow("subscription-notice")?.subtitle, item.notice)
        XCTAssertNil(page.shownRow("subscription-retry"))
        let end = page.makeConfirmation(.cancel, item)
        XCTAssertEqual(end.actions.map(\.style), [.cancel, .destructive])
        XCTAssertTrue(end.message?.contains("immediately") == true)
        XCTAssertTrue(end.message?.contains("inbox and its email") == true)
        for width in [320.0, 402.0] {
            for screen in [list, page] {
                screen.view.frame = CGRect(x: 0, y: 0, width: width, height: 874)
                screen.view.setNeedsLayout()
                screen.view.layoutIfNeeded()
                let controls = screen.scroll.subviews.flatMap(\.subviews).filter { $0.isAccessibilityElement && $0.accessibilityTraits.contains(.button) }
                XCTAssertEqual(controls.count, screen === page ? 2 : 7)
                for control in controls {
                    XCTAssertGreaterThanOrEqual(control.bounds.height, 44)
                    XCTAssertFalse(control.accessibilityLabel?.isEmpty ?? true)
                    XCTAssertFalse(control.accessibilityIdentifier?.contains(item.label) == true)
                    XCTAssertFalse(control.accessibilityIdentifier?.contains(item.id) == true)
                }
                if screen === list {
                    XCTAssertTrue(controls.contains { $0.accessibilityLabel?.contains(item.label) == true })
                }
                if width == 402 {
                    let image = UIGraphicsImageRenderer(bounds: screen.view.bounds).image { screen.view.layer.render(in: $0.cgContext) }
                    let shot = XCTAttachment(image: image)
                    shot.name = screen === page ? "Subscription detail" : "Subscription list"
                    shot.lifetime = .keepAlways
                    add(shot)
                }
            }
        }
    }

    func testRenewalAtTermAndLapsedDetails() async throws {
        let source = try await source(Server(fixture()))
        let phone = try XCTUnwrap(source.item("plan-4"))
        let page = detail(phone.id, source)
        let end = page.makeConfirmation(.cancel, phone)
        XCTAssertTrue(end.message?.contains(SubscriptionRows.date(phone.paidThrough)) == true)
        XCTAssertTrue(end.message?.contains("number permanently") == true)
        XCTAssertFalse(end.message?.contains("immediately") == true)
        let resume = detail("plan-5", source)
        XCTAssertEqual(resume.shownRow("subscription-enable")?.title, "Resume auto-renewal")
        let first = detail("plan-6", source)
        XCTAssertEqual(first.shownRow("subscription-enable")?.title, "Turn on auto-renewal")
        let ended = try XCTUnwrap(source.item("plan-7"))
        let expired = detail(ended.id, source)
        XCTAssertTrue(expired.shownRow("subscription-status")?.subtitle?.contains(SubscriptionRows.date(try XCTUnwrap(ended.endedAt))) == true)
        XCTAssertEqual(expired.shownRow("subscription-notice")?.title, "Not enough credit")
        XCTAssertTrue(expired.rows.joined().allSatisfy { $0.action == nil })
    }

    func testLongInboxAndLargeTextWrapAtNarrowWidths() async throws {
        var mail = try XCTUnwrap(fixture()[2].objectValue)
        let label = "a-long-shared-inbox-for-customer-questions@example.org"
        mail["label"] = .string(label)
        let source = try await source(Server([.object(mail)]))
        let cards = SubscriptionRows.list(source, open: { _ in }).filter { !$0.isEmpty }
        let regular = SettingsCardView.specs(cards, width: 320, traits: UITraitCollection(preferredContentSizeCategory: .large))
        let large = SettingsCardView.specs(cards, width: 320, traits: UITraitCollection(preferredContentSizeCategory: .accessibilityExtraLarge))
        let title = try XCTUnwrap(regular.first?.first?.titleHeight)
        XCTAssertGreaterThan(title, 22)
        XCTAssertGreaterThan(try XCTUnwrap(large.first?.first?.titleHeight), title)
        XCTAssertEqual(cards[0][0].title, label)
    }

    func testSingleFlightRetryThenConflictRefreshAndRevocation() async throws {
        let server = try Server(fixture())
        let source = try await source(server)
        let plan = try XCTUnwrap(source.item("plan-1"))
        let page = detail(plan.id, source)
        source.confirm(.retry, for: plan)
        source.confirm(.retry, for: plan)
        XCTAssertNotNil(page.shownRow("subscription-pending"))
        XCTAssertNil(page.shownRow("subscription-cancel"))
        source.refresh()
        try await settle(source)
        let firstCount = await server.writes
        XCTAssertEqual(firstCount, 1)
        XCTAssertEqual(source.feedback?.result, .queued)
        await server.write(409)
        source.confirm(.cancel, for: plan)
        try await settle(source)
        XCTAssertEqual(source.feedback?.result, .changed)
        let count = await server.writes, reads = await server.reads
        XCTAssertEqual(count, 2)
        XCTAssertEqual(reads, 3)
        await server.write(403)
        source.confirm(.cancel, for: plan)
        try await settle(source)
        XCTAssertEqual(source.state, .refused)
        XCTAssertEqual(page.shownRowIDs, [["subscription-refused"]])
    }

    func testOldServerFailureRetryStaleTermsAndServerSwitch() async throws {
        let rows = try fixture()
        let server = Server(rows)
        var connected = true
        let source = try await source(server, connected: { connected })
        let old = try XCTUnwrap(source.item("plan-3"))
        let page = detail(old.id, source)
        await server.read(500)
        source.refresh()
        try await settle(source)
        XCTAssertEqual(page.shownRowIDs, [["subscriptions-retry"]])
        await server.read(404)
        page.tapRow("subscriptions-retry")
        try await settle(source)
        XCTAssertTrue(SubscriptionRows.list(source, open: { _ in }).isEmpty)
        XCTAssertNil(page.shownRow("subscription-enable"))
        var current = try XCTUnwrap(rows[2].objectValue)
        current["version"] = .number(2_643_812_789_990)
        current["graceEndsAt"] = .null
        await server.replace([.object(current)])
        await server.read(200)
        source.refresh()
        try await settle(source)
        source.confirm(.enable, for: old)
        XCTAssertEqual(source.feedback?.result, .changed)
        let latest = try XCTUnwrap(source.item(old.id))
        XCTAssertFalse(latest.inGrace)
        connected = false
        source.confirm(.enable, for: latest)
        XCTAssertEqual(source.state, .refused)
        let count = await server.writes
        XCTAssertEqual(count, 0)
        XCTAssertNil(page.shownRow("subscription-identity"))
    }
}
#endif
