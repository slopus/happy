#if canImport(UIKit)
@testable import HappyCore
@testable import HappyUI
import HappyLayout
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
                let lines = notice.subviews.compactMap { $0 as? UILabel }.filter { !$0.isHidden }.sorted { $0.frame.minY < $1.frame.minY }
                XCTAssertEqual(lines.count, 2)
                XCTAssertEqual(lines.first?.numberOfLines, 1)
                XCTAssertEqual(lines.first?.font.pointSize, 17)
                XCTAssertEqual(lines.last?.numberOfLines, 0)
                if size.isAccessibilityCategory { XCTAssertGreaterThan(try XCTUnwrap(lines.last).font.pointSize, 17) }
            }
        }
    }

    /// The rule holds across the page: only the words of a notice,
    /// feedback or missing message wrap and grow, under a one-line stock
    /// heading. Every other row's title, value, dates and action keeps to
    /// its own lines, one line each at 17 and 13 pt, with VoiceOver reading
    /// them whole, and each item's actions are on it.
    func testOnlyTheDetailPagesProseWraps() async throws {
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
        let prose: Set = ["subscription-notice", "subscription-feedback", "subscription-missing"]
        let actions = ["plan-1": ["retry", "cancel"], "plan-2": ["retry", "cancel"], "plan-3": ["enable", "cancel"],
                       "plan-4": ["cancel"], "plan-5": ["enable"], "plan-6": ["enable"], "plan-7": []]
        for (plan, offered) in actions {
            for width in [320, 375, 440] as [CGFloat] {
                let page = SubscriptionDetailViewController(id: plan, server: "Studio", source: source, account: { account }, refresh: {})
                let window = UIWindow(frame: CGRect(x: 0, y: 0, width: width, height: 667))
                window.rootViewController = page
                window.isHidden = false
                defer { window.isHidden = true }
                for size in [UIContentSizeCategory.large, .accessibilityExtraExtraExtraLarge] {
                    window.traitOverrides.preferredContentSizeCategory = size
                    page.view.updateTraitsIfNeeded()
                    window.layoutIfNeeded()
                    page.view.layoutIfNeeded()
                    let rows = page.scroll.subviews.flatMap(\.subviews).filter { $0.accessibilityIdentifier?.hasPrefix("settings:subscription") == true }
                    let ids = rows.compactMap { $0.accessibilityIdentifier?.replacingOccurrences(of: "settings:", with: "") }
                    XCTAssertEqual(ids.filter { id in ["retry", "cancel", "enable"].contains { id == "subscription-\($0)" } },
                                   offered.map { "subscription-\($0)" }, "\(plan)")
                    for row in rows {
                        let id = try XCTUnwrap(row.accessibilityIdentifier).replacingOccurrences(of: "settings:", with: "")
                        let place = "\(id) of \(plan) at \(size.rawValue), \(width) pt"
                        XCTAssertTrue(page.scroll.contentSize.height >= row.frame.maxY, place)
                        let labels = row.subviews.compactMap { $0 as? UILabel }.filter { !$0.isHidden && !($0.text ?? "").isEmpty }
                        let spoken = try XCTUnwrap(row.accessibilityLabel)
                        var single = labels
                        if prose.contains(id) {
                            // The heading is a stock title; its words wrap
                            // and grow, whole, and VoiceOver reads them all.
                            let words = try XCTUnwrap(labels.max { $0.frame.minY < $1.frame.minY })
                            single = labels.filter { $0 !== words }
                            XCTAssertEqual(single.count, 1, place)
                            XCTAssertEqual(words.numberOfLines, 0, place)
                            XCTAssertEqual(words.lineBreakMode, .byWordWrapping, place)
                            if size.isAccessibilityCategory { XCTAssertGreaterThan(words.font.pointSize, 17, place) } else { XCTAssertEqual(words.font.pointSize, 15, place) }
                            let needed = words.sizeThatFits(CGSize(width: words.bounds.width, height: .greatestFiniteMagnitude))
                            XCTAssertLessThanOrEqual(needed.height, words.bounds.height + 1, place)
                            XCTAssertTrue(row.bounds.contains(words.frame), place)
                            XCTAssertTrue(spoken.contains(try XCTUnwrap(words.text)), place)
                        }
                        for label in single {
                            let text = try XCTUnwrap(label.text)
                            let lines = text.components(separatedBy: "\n").count
                            XCTAssertEqual(label.numberOfLines, lines, place)
                            XCTAssertLessThanOrEqual(label.font.pointSize, 17, place)
                            XCTAssertGreaterThanOrEqual(label.bounds.height, CGFloat(lines) * label.font.lineHeight - 1, place)
                            XCTAssertLessThan(label.bounds.height, CGFloat(lines + 1) * label.font.lineHeight, place)
                            XCTAssertTrue(spoken.contains(text), place)
                            XCTAssertTrue(row.bounds.contains(label.frame), place)
                        }
                    }
                }
            }
        }
    }
    /// A card's row views are reused: a stock row drawn where a wrapping
    /// detail was keeps its own one-line, 13 pt line, and back again.
    func testAWrappingDetailLeavesNoTraceOnAReusedRow() throws {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 375, height: 667))
        window.traitOverrides.preferredContentSizeCategory = .accessibilityExtraExtraExtraLarge
        window.isHidden = false
        defer { window.isHidden = true }
        let card = SettingsCardView()
        window.addSubview(card)
        let words = "Add credit before the grace period ends to keep this number. Happy will retry automatically."
        var warning = SettingsRow(id: "warning", title: "Not enough credit", accessory: .none, subtitle: words)
        warning.wrapsDetail = true
        let plain = SettingsRow(id: "plain", title: "Not enough credit", accessory: .none, subtitle: words)
        func draw(_ row: SettingsRow) throws -> (title: UILabel, line: UILabel) {
            let specs = SettingsCardView.specs([[row]], width: 375, traits: window.traitCollection)
            let layout = SettingsLayout(width: 375, nameHeight: 0, subtitleHeight: 0, cards: specs, searching: true)
            card.frame = layout.cards[0].frame
            card.show([row], layout: layout.cards[0])
            card.layoutIfNeeded()
            let view = try XCTUnwrap(card.subviews.first { $0.accessibilityIdentifier == "settings:\(row.id)" })
            let labels = view.subviews.compactMap { $0 as? UILabel }.filter { !$0.isHidden }.sorted { $0.frame.minY < $1.frame.minY }
            XCTAssertEqual(labels.count, 2)
            XCTAssertEqual(view.accessibilityLabel, "Not enough credit, \(words)")
            return (try XCTUnwrap(labels.first), try XCTUnwrap(labels.last))
        }
        for _ in 0..<2 {
            let wrapped = try draw(warning)
            XCTAssertEqual(wrapped.title.numberOfLines, 1)
            XCTAssertEqual(wrapped.title.font.pointSize, 17)
            XCTAssertEqual(wrapped.line.numberOfLines, 0)
            XCTAssertGreaterThan(wrapped.line.font.pointSize, 17)
            XCTAssertLessThanOrEqual(wrapped.line.sizeThatFits(CGSize(width: wrapped.line.bounds.width, height: .greatestFiniteMagnitude)).height, wrapped.line.bounds.height + 1)
            let stock = try draw(plain)
            XCTAssertEqual(stock.title.numberOfLines, 1)
            XCTAssertEqual(stock.title.font.pointSize, 17)
            XCTAssertEqual(stock.line.numberOfLines, 1)
            XCTAssertEqual(stock.line.font.pointSize, 13)
        }
    }
}
#endif
