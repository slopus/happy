#if canImport(UIKit)
import HappyCore
import HappyLayout
@testable import HappyUI
import HappyWire
import XCTest

/// A message's reactions are inside its bubble, wherever it has one, and
/// under it where it has none.
@MainActor
final class BubbleReactionsPlanTests: XCTestCase {
    private let reactions: [ChatItem.Reaction] = [.init(emoji: "👍", count: 3, mine: false), .init(emoji: "🎉", count: 12, mine: true)]

    private func item(_ role: ChatItem.Role, _ text: String = "Ok", author: String? = nil) -> ChatItem {
        var item = ChatItem(id: "m", role: role, pieces: [.text(text)], delivery: .sent, time: 1_796_413_500_000, author: author)
        item.reactions = reactions
        item.reactionsOn = "m"
        return item
    }

    private func plan(_ item: ChatItem, bubbles: Bool = true) async throws -> ChatRowPlan {
        var key = ChatPlanner.Key(width: 393, maxContentWidth: ContentWidth.maxWidth, environment: nil)
        key.people = ChatPeople(me: "steve", names: ["steve": "Steve", "olga": "Olga"], showsAuthors: true, messaging: item.agentOwner != nil)
        key.bubbles = bubbles
        let plans = await ChatPlanner(syntax: CodeSyntaxService()).plans([item], key: key, copied: nil)
        return try XCTUnwrap(plans.first)
    }

    private func bubble(_ plan: ChatRowPlan) -> CGRect? {
        plan.items.lazy.compactMap { if case .box(let box) = $0, box.radii != nil { box.frame } else { nil } }.first
    }

    private func chips(_ plan: ChatRowPlan) -> [CGRect] {
        plan.hits.compactMap { if case .react = $0.action { $0.frame } else { nil } }
    }

    private func fills(_ plan: ChatRowPlan) -> [ColorToken?] {
        let frames = chips(plan)
        return plan.items.compactMap { if case .box(let box) = $0, frames.contains(box.frame) { box } else { nil } }.map { XCTAssertNil($0.border); return $0.fill }
    }

    func testEveryBubbleHoldsItsReactions() async throws {
        var channelAgent = item(.agent, author: "olga")
        channelAgent.agentOwner = "olga"
        for (name, item) in [("own", item(.user, author: "steve")), ("other", item(.user, author: "olga")), ("agent", item(.agent)), ("channel agent", channelAgent)] {
            let plan = try await plan(item)
            let bubble = try XCTUnwrap(bubble(plan), name), chips = chips(plan)
            XCTAssertEqual(chips.count, 2, name)
            XCTAssertTrue(chips.allSatisfy { bubble.contains($0) }, name)
            XCTAssertEqual(try XCTUnwrap(chips.first).minX, bubble.minX + 8, accuracy: 0.01, name)
            XCTAssertEqual(plan.selection?.frame, bubble, "\(name) lifts with its chips")
            XCTAssertEqual(plan.accessibilityLabel?.contains("🎉 12"), true, name)
            XCTAssertEqual(plan.size.height - bubble.maxY, MessageLayout.Metrics.runBreak / 2, accuracy: 0.01, "\(name): nothing under the bubble but its margin")
            // On a chip a tap reacts and a hold lifts the message.
            let middle = CGPoint(x: chips[1].midX, y: chips[1].midY)
            XCTAssertEqual(plan.hits.first { !$0.hold && $0.frame.contains(middle) }?.action, .react(messageId: "m", emoji: "🎉"), name)
            XCTAssertNotNil(plan.hits.first { $0.hold && $0.frame.contains(middle) }, name)
        }
    }

    func testTheirColoursAreTheirBubbles() async throws {
        let own = try await plan(item(.user, author: "steve")), other = try await plan(item(.user, author: "olga"))
        XCTAssertEqual(fills(own), [Palette.ownBubbleReaction, Palette.ownBubbleReactionMine])
        XCTAssertEqual(fills(other), [Palette.bubbleReaction, Palette.bubbleReactionMine])
    }

    /// A picture sent alone has them under it, from its own edge.
    func testAPictureAloneHasThemUnderItAtItsEdge() async throws {
        for (author, trailing) in [("steve", true), ("olga", false)] {
            var item = item(.user, author: author)
            item.pieces = [.picture(id: "p", mimeType: "image/png", data: Data())]
            let plan = try await plan(item)
            let picture = try XCTUnwrap(plan.items.lazy.compactMap { if case .media(_, let frame) = $0 { frame } else { nil } }.first), chips = chips(plan)
            XCTAssertFalse(plan.holdsReactions)
            XCTAssertTrue(chips.allSatisfy { $0.minY >= picture.maxY })
            if trailing { XCTAssertEqual(chips.last?.maxX ?? 0, picture.maxX, accuracy: 0.01) } else { XCTAssertEqual(chips[0].minX, picture.minX, accuracy: 0.01) }
        }
    }

    func testAnAgentsWordsWithNoBubbleKeepThemUnder() async throws {
        let plan = try await plan(item(.agent), bubbles: false)
        XCTAssertNil(bubble(plan))
        XCTAssertFalse(plan.holdsReactions)
        XCTAssertGreaterThanOrEqual(try XCTUnwrap(chips(plan).first).minY, try XCTUnwrap(plan.selection).frame.maxY)
    }
}
#endif
