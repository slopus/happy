#if canImport(UIKit)
@testable import HappyCore
@testable import HappyUI
import HappyWire
import UIKit
import XCTest

@MainActor
final class SubscriptionAmountTests: XCTestCase {
    private struct Fixture: AgentTransport {
        let subscriptions: Data

        func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
            XCTAssertEqual(method, "GET")
            return HTTP1Response(status: 200, body: subscriptions)
        }

        func close() async {}
    }

    func testGraceAmountsScaleAndReturnToTheTrailingColumn() async throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "subscriptions", withExtension: "json"))
        let get = try XCTUnwrap(JSONValue.decode(Data(contentsOf: url))["get"])
        let server = try Fixture(subscriptions: JSONEncoder().encode(get))
        let source = BillingSubscriptions(client: AgentClient(transport: server, token: "fixture"), connected: { true })
        source.refresh()
        let deadline = Date().addingTimeInterval(TestTime.budget(3))
        while source.busy && Date() < deadline { try await Task.sleep(for: .milliseconds(5)) }
        let account = try XCTUnwrap(PaymentsAccount.read(.object([
            "available": .object(["minor": .number(123_456_789)]),
            "cap": .object(["limit": .object(["minor": .number(100_000_000)]), "remaining": .object(["minor": .number(98_765_432)])]),
        ])))
        let page = SubscriptionDetailViewController(id: "plan-1", server: "Studio", source: source, account: { account }, refresh: {})
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 375, height: 667))
        window.rootViewController = page
        window.isHidden = false
        defer { window.isHidden = true }

        let amounts = ["subscription-credit": account.available, "subscription-cap": try XCTUnwrap(account.cap).remaining]
        for size in [UIContentSizeCategory.large, .accessibilityMedium, .accessibilityExtraExtraExtraLarge, .large] {
            window.traitOverrides.preferredContentSizeCategory = size
            page.view.updateTraitsIfNeeded()
            window.layoutIfNeeded()
            page.view.layoutIfNeeded()
            let rows = page.scroll.subviews.flatMap(\.subviews)
            for (id, money) in amounts {
                let row = try XCTUnwrap(rows.first { $0.accessibilityIdentifier == "settings:\(id)" })
                let labels = row.subviews.compactMap { $0 as? UILabel }.filter { !$0.isHidden }
                let amount = try XCTUnwrap(labels.first { $0.text == Payments.text(money) })
                let title = try XCTUnwrap(labels.first { $0 !== amount })
                XCTAssertEqual(row.accessibilityLabel, "\(try XCTUnwrap(title.text)), \(Payments.text(money))")
                let needed = amount.sizeThatFits(CGSize(width: amount.bounds.width, height: .greatestFiniteMagnitude))
                XCTAssertLessThanOrEqual(needed.height, amount.bounds.height)
                XCTAssertLessThanOrEqual(needed.width, amount.bounds.width)
                XCTAssertTrue(row.bounds.contains(amount.frame))
                if size.isAccessibilityCategory {
                    XCTAssertGreaterThan(amount.font.pointSize, 17)
                    XCTAssertGreaterThanOrEqual(amount.frame.minY, title.frame.maxY)
                } else {
                    XCTAssertEqual(amount.font.pointSize, 17)
                    XCTAssertGreaterThan(amount.frame.minX, title.frame.maxX)
                }
            }
        }
    }
}
#endif
