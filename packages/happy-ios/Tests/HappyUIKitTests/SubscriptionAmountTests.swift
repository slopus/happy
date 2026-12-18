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

    /// Settings rows never wrap a title or a value (Steve): the credit and
    /// cap are stock rows at every text size and width, the title one
    /// 17 pt line, cut with an ellipsis where it must, beside the whole
    /// amount, at the native row height; VoiceOver reads both in full. The
    /// notice above them still wraps at the person's text size.
    func testGraceAmountRowsStayOneLineAtEverySize() async throws {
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
        let amounts = ["subscription-credit": account.available, "subscription-cap": try XCTUnwrap(account.cap).remaining]
        let titles = ["subscription-credit": Strings.ServerSubscriptions.serverCredit, "subscription-cap": Strings.ServerSubscriptions.remaining]
        for width in [320, 375, 440] as [CGFloat] {
            let page = SubscriptionDetailViewController(id: "plan-1", server: "Studio", source: source, account: { account }, refresh: {})
            let window = UIWindow(frame: CGRect(x: 0, y: 0, width: width, height: 667))
            window.rootViewController = page
            window.isHidden = false
            defer { window.isHidden = true }
            for size in [UIContentSizeCategory.large, .accessibilityMedium, .accessibilityExtraExtraExtraLarge, .large] {
                window.traitOverrides.preferredContentSizeCategory = size
                page.view.updateTraitsIfNeeded()
                window.layoutIfNeeded()
                page.view.layoutIfNeeded()
                let rows = page.scroll.subviews.flatMap(\.subviews)
                for (id, money) in amounts {
                    let row = try XCTUnwrap(rows.first { $0.accessibilityIdentifier == "settings:\(id)" })
                    let labels = row.subviews.compactMap { $0 as? UILabel }.filter { !$0.isHidden }
                    XCTAssertEqual(labels.count, 2, "\(id) at \(size.rawValue), \(width) pt")
                    let amount = try XCTUnwrap(labels.first { $0.text == Payments.text(money) })
                    let title = try XCTUnwrap(labels.first { $0 !== amount })
                    let words = try XCTUnwrap(titles[id])
                    XCTAssertEqual(title.text, words)
                    XCTAssertEqual(row.accessibilityLabel, "\(words), \(Payments.text(money))")
                    XCTAssertEqual(row.bounds.height, 52, "\(id) at \(size.rawValue), \(width) pt")
                    XCTAssertEqual(title.numberOfLines, 1)
                    XCTAssertEqual(title.lineBreakMode, .byTruncatingTail)
                    XCTAssertEqual(title.font.pointSize, 17)
                    XCTAssertEqual(title.bounds.height, ceil(title.font.lineHeight), accuracy: 1)
                    XCTAssertLessThanOrEqual(title.frame.maxX, amount.frame.minX)
                    XCTAssertTrue(row.bounds.contains(title.frame))
                    XCTAssertEqual(amount.numberOfLines, 1)
                    XCTAssertEqual(amount.bounds.height, ceil(amount.font.lineHeight), accuracy: 1)
                    XCTAssertEqual(amount.font.pointSize, 17)
                    let needed = amount.sizeThatFits(CGSize(width: CGFloat.greatestFiniteMagnitude, height: .greatestFiniteMagnitude))
                    XCTAssertLessThanOrEqual(needed.width, amount.bounds.width + 0.5, "\(id) cut at \(size.rawValue), \(width) pt")
                    XCTAssertTrue(row.bounds.contains(amount.frame))
                    XCTAssertGreaterThan(amount.frame.minX, title.frame.maxX)
                    XCTAssertEqual(amount.frame.midY, title.frame.midY, accuracy: 1)
                }
                let notice = try XCTUnwrap(rows.first { $0.accessibilityIdentifier == "settings:subscription-notice" })
                let lines = notice.subviews.compactMap { $0 as? UILabel }.filter { !$0.isHidden }
                XCTAssertEqual(lines.count, 2)
                XCTAssertTrue(lines.allSatisfy { $0.numberOfLines == 0 })
                if size.isAccessibilityCategory { XCTAssertTrue(lines.allSatisfy { $0.font.pointSize > 17 }) }
            }
        }
    }
}
#endif
