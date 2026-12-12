#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit
import XCTest
@testable import HappyUI

/// In a channel or DM a person's name, face and "@Name" open their
/// profile, ahead of the bubble's own tap; an agent's conversation keeps
/// its taps as they were.
@MainActor
final class MessagingPersonTapTests: XCTestCase {
    private let names = ["steve": "Steve", "olga": "Olga Petrova"]

    private func plan(author: String, text: String, mentions: [String] = [], messaging: Bool = true, deleted: Bool = false) -> ChatRowPlan {
        var item = ChatItem(id: "m", role: .user, pieces: [.text(text)], delivery: .sent, time: 1_796_413_500_000, author: author)
        item.mentions = mentions
        item.deleted = deleted
        var key = ChatPlanner.Key(width: 393, maxContentWidth: 10_000, environment: nil)
        key.people = ChatPeople(me: "steve", names: names, marks: [:], showsAuthors: true, messaging: messaging)
        return ChatPlanner.plan(item, key: key, copied: nil, syntax: CodeSyntaxService())
    }

    /// What a tap at `point` does, as `ChatPlanView.action(at:)` tells it.
    private func tap(_ plan: ChatRowPlan, at point: CGPoint) -> ChatRowAction? {
        plan.hits.first { !$0.hold && $0.frame.contains(point) }?.action
    }

    private func frames(_ plan: ChatRowPlan, of userId: String) -> [CGRect] {
        plan.hits.filter { $0.action == .openPerson(userId) }.map(\.frame)
    }

    func testAnotherPersonsNameAndFaceOpenThem() throws {
        let plan = plan(author: "olga", text: "Morning, everyone.")
        let face = try XCTUnwrap(plan.items.compactMap { item -> CGRect? in if case .face(_, let frame) = item { frame } else { nil } }.first)
        XCTAssertEqual(tap(plan, at: CGPoint(x: face.midX, y: face.midY)), .openPerson("olga"))
        // The name: the first words drawn, over the message's own.
        let name = try XCTUnwrap(plan.items.compactMap { item -> CGRect? in if case .text(_, let frame) = item { frame } else { nil } }.first)
        XCTAssertEqual(tap(plan, at: CGPoint(x: name.minX + 4, y: name.midY)), .openPerson("olga"))
        XCTAssertEqual(frames(plan, of: "olga").count, 2)
    }

    func testAMentionOpensWhoItNamesAndTheRestOfTheWordsDont() throws {
        let plan = plan(author: "olga", text: "Thanks @Steve, can you look?", mentions: ["steve"])
        let mention = try XCTUnwrap(frames(plan, of: "steve").first)
        XCTAssertEqual(tap(plan, at: CGPoint(x: mention.midX, y: mention.midY)), .openPerson("steve"))
        let body = try XCTUnwrap(plan.items.compactMap { item -> CGRect? in if case .text(_, let frame) = item { frame } else { nil } }.last)
        XCTAssertNotEqual(tap(plan, at: CGPoint(x: body.maxX - 2, y: body.maxY - 4)), .openPerson("steve"))
    }

    func testTheReadersOwnMessageOpensOnlyItsMentions() {
        let plan = plan(author: "steve", text: "Over to @Olga Petrova.", mentions: ["olga"])
        XCTAssertTrue(frames(plan, of: "steve").isEmpty, "no name or face of their own")
        XCTAssertEqual(frames(plan, of: "olga").count, 1)
    }

    func testADeletedMessageAndAnAgentsConversationOpenNobody() {
        XCTAssertFalse(plan(author: "olga", text: "This message was deleted.", mentions: ["steve"], deleted: true).hits.contains { $0.action == .openPerson("steve") })
        let agents = plan(author: "olga", text: "Thanks @Steve", mentions: ["steve"], messaging: false)
        XCTAssertFalse(agents.hits.contains { if case .openPerson = $0.action { true } else { false } })
    }
}
#endif
