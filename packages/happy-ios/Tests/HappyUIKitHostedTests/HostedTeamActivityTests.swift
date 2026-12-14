#if canImport(UIKit)
import Foundation
@testable import HappyCore
@testable import HappyLayout
@testable import HappyUI
import UIKit
import XCTest

/// Settings › Usage as each person's activity: the numbers, the two months
/// and the filter, over a fixed answer.
@MainActor
final class HostedTeamActivityTests: XCTestCase {
    private let utc = TimeZone(identifier: "UTC")!
    // Sunday, December 13th 2026, noon UTC.
    private let now = Date(timeIntervalSince1970: 1_797_163_200)

    private var answer: MemberActivityRead {
        MemberActivityRead(members: [
            MemberActivity(userId: "ada", daily: [.init(date: "2026-11-03", messages: 2, tokens: 5_000), .init(date: "2026-12-10", messages: 4, tokens: 120_000),
                                                 .init(date: "2026-12-13", messages: 1, tokens: 900)], lastActiveAt: now),
            MemberActivity(userId: "bo", daily: [.init(date: "2026-12-08", messages: 3, tokens: 800)]),
        ], names: ["ada": "Ada Lovelace", "bo": "Bo"], team: true)
    }

    private func host(_ page: UIViewController) async throws -> UIWindow {
        let navigation = UINavigationController(rootViewController: page)
        let scene = try await hostedActiveScene()
        let previous = scene.keyWindow
        let window = hostedKeyWindow(in: scene, root: navigation)
        addTeardownBlock { @MainActor in window.isHidden = true; previous?.makeKey() }
        window.layoutIfNeeded()
        return window
    }

    private func until(_ condition: () -> Bool) async throws {
        let deadline = ContinuousClock.now + .seconds(5)
        while !condition(), ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertTrue(condition())
    }

    func testEveryoneThenOnePersonsTokens() async throws {
        let page = TeamActivityViewController(source: FixtureMemberActivity(answer), timeZone: utc, now: { [now] in now })
        let window = try await host(page)
        try await until { page.activity != nil && !page.shownTexts.isEmpty }
        window.layoutIfNeeded()
        XCTAssertEqual(page.shownTexts, [
            "Everyone", "Messages", "Today", "1", "This week", "8", "Active days", "3 of 13", "Active this week", "2 of 2",
            "November", "2 messages", "December", "8 messages",
        ])
        XCTAssertEqual(page.filterTitles, ["Everyone", "Ada Lovelace", "Bo", "Messages", "Tokens"])
        XCTAssertEqual(page.months[1].month?.weeks.count, 5)

        page.select("ada")
        page.count(.tokens)
        XCTAssertEqual(page.shownTexts.prefix(10), ["Ada Lovelace", "Tokens", "Today", "900", "This week", "120.9K", "Active days", "2 of 13", "Last active", "Today"])
        // Inside the page's column, nothing overlapping.
        let frames = page.months.map { $0.convert($0.bounds, to: page.scroll) } + [page.stats.convert(page.stats.bounds, to: page.scroll)]
        for (index, frame) in frames.enumerated() {
            XCTAssertGreaterThan(frame.height, 0)
            for other in frames[(index + 1)...] { XCTAssertFalse(frame.intersects(other)) }
        }
    }

    func testNothingYetSaysSo() async throws {
        let page = TeamActivityViewController(source: FixtureMemberActivity(MemberActivityRead(members: [], team: false)), timeZone: utc, now: { [now] in now })
        _ = try await host(page)
        try await until { !page.shownTexts.isEmpty }
        XCTAssertEqual(page.shownTexts, ["No activity yet", "Each day someone on the team talks to an agent fills in here."])
    }
}
#endif
