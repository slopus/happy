import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// Settings › Usage as each person's activity (`GET /v0/usage/members`):
/// the answer read, then the page's numbers and its two months.
final class MemberActivityTests: XCTestCase {
    private let utc = TimeZone(identifier: "UTC")!

    private let answer = #"""
    {"members":[
      {"userId":"ada","daily":[
         {"date":"2026-12-10","messages":4,"tokens":120000,"byVendor":{"claude-code":{"messages":4,"tokens":120000}}},
         {"date":"2026-11-03","messages":2,"tokens":5000,"byVendor":{}},
         {"date":"not a day","messages":9,"tokens":9},
         {"date":"2026-12-13","messages":1,"tokens":0,"byVendor":{}}],
       "totals":{"messages":7,"tokens":125000,"chats":3,"byVendor":{}},"activeDays":3,"lastActiveAt":1797166800000},
      {"userId":"bo","daily":[{"date":"2026-12-08","messages":0,"tokens":800,"byVendor":{}}],"totals":{},"activeDays":0,"lastActiveAt":null},
      {"userId":"","daily":[]}
    ]}
    """#

    func testTheAnswerIsReadOldestFirstLeavingOutWhatIsntADay() async throws {
        let server = ProvidersServer()
        await server.answer("GET /v0/usage/members?days=70&tz=America%2FLos_Angeles", 200, answer)
        let client = AgentClient(transport: server, token: "t")
        let read = try await client.memberActivity(days: 70, timeZone: "America/Los_Angeles")
        let members = try XCTUnwrap(MemberActivity.read(read))
        XCTAssertEqual(members.map(\.userId), ["ada", "bo"], "a member with no ID is left out")
        XCTAssertEqual(members[0].daily.map(\.date), ["2026-11-03", "2026-12-10", "2026-12-13"])
        XCTAssertEqual(members[0].daily[1].tokens, 120_000)
        XCTAssertEqual(members[0].lastActiveAt, Date(timeIntervalSince1970: 1_797_166_800))
        XCTAssertNil(members[1].lastActiveAt)
        XCTAssertNil(MemberActivity.read(.object([:])), "no list: unreadable")
    }

    func testEveryonesNumbersAndTheTwoMonths() throws {
        let members = try XCTUnwrap(MemberActivity.read(try JSONValue.decode(Data(answer.utf8))))
        // Sunday, December 13th.
        let page = TeamActivity.build(members, selected: nil, metric: .messages, today: "2026-12-13", timeZone: utc)
        XCTAssertEqual(page.today, 1)
        XCTAssertEqual(page.week, 5, "Monday the 7th through today")
        XCTAssertEqual(page.activeDays, .init(count: 2, of: 13))
        XCTAssertEqual(page.activeThisWeek, .init(count: 1, of: 2), "Bo's tokens with no message are no messages")
        XCTAssertNil(page.lastActive)
        XCTAssertEqual(page.months.map(\.first), ["2026-11-01", "2026-12-01"])
        XCTAssertEqual(page.months.map(\.total), [2, 5])

        let november = page.months[0]
        XCTAssertEqual(november.weeks.count, 6, "Oct 26 – Dec 6")
        XCTAssertEqual(november.weeks.first?.first?.date, "2026-10-26")
        XCTAssertEqual(november.weeks.first?.first?.outside, true)
        XCTAssertEqual(november.weeks.first?.last?.date, "2026-11-01")
        XCTAssertEqual(november.weeks.first?.last?.outside, false)
        let december = page.months[1]
        XCTAssertEqual(december.weeks.count, 5, "Nov 30 – Jan 3")
        let cells = december.weeks.joined()
        let today = try XCTUnwrap(cells.first { $0.today })
        XCTAssertEqual(today.date, "2026-12-13")
        XCTAssertTrue(cells.first { $0.date == "2026-12-14" }?.future == true)
        XCTAssertEqual(cells.first { $0.date == "2026-12-10" }?.level, 4, "the busiest day: the darkest")
        XCTAssertEqual(cells.first { $0.date == "2026-12-09" }?.level, 0)
    }

    func testOnePersonsTokens() throws {
        let members = try XCTUnwrap(MemberActivity.read(try JSONValue.decode(Data(answer.utf8))))
        let page = TeamActivity.build(members, selected: "ada", metric: .tokens, today: "2026-12-13", timeZone: utc)
        XCTAssertEqual(page.week, 120_000)
        XCTAssertNil(page.activeThisWeek)
        XCTAssertEqual(page.lastActive, "2026-12-13")
        XCTAssertEqual(page.months[1].total, 120_000)
        let bo = TeamActivity.build(members, selected: "bo", metric: .tokens, today: "2026-12-13", timeZone: utc)
        XCTAssertEqual(bo.week, 800)
        XCTAssertNil(bo.lastActive, "never sent a message")
    }
}
