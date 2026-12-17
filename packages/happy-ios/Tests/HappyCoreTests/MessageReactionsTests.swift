import XCTest
@testable import HappyCore

final class MessageReactionsTests: XCTestCase {
    private let me = "me"
    private func list(_ pairs: [(String, Int)]) -> [MessageReactions.Reaction] { pairs.map { .init(emoji: $0.0, count: $0.1) } }

    func testTheNextRevisionApplies() {
        var held = MessageReactions(reactions: list([("👍", 1)]), mine: [], revision: 3)
        let change = MessageReactions.Change(reactor: .init(kind: "user", id: "ann"), emoji: "👍", added: true)
        XCTAssertEqual(held.apply(revision: 4, reactions: list([("👍", 2)]), change: change, me: me), .applied)
        XCTAssertEqual(held.reactions, list([("👍", 2)]))
        XCTAssertEqual(held.revision, 4)
        XCTAssertEqual(held.mine, [], "someone else's change isn't the reader's")
    }

    func testOldNewsIsIgnoredAndAGapIsSaid() {
        var held = MessageReactions(reactions: list([("👍", 2)]), mine: [], revision: 4)
        XCTAssertEqual(held.apply(revision: 4, reactions: [], change: nil, me: me), .stale)
        XCTAssertEqual(held.apply(revision: 2, reactions: [], change: nil, me: me), .stale)
        XCTAssertEqual(held.apply(revision: 6, reactions: [], change: nil, me: me), .gap)
        XCTAssertEqual(held.reactions, list([("👍", 2)]))
    }

    func testTheReadersOwnChangeMovesTheirEmoji() {
        var held = MessageReactions()
        let added = MessageReactions.Change(reactor: .init(kind: "user", id: me), emoji: "🎉", added: true)
        XCTAssertEqual(held.apply(revision: 1, reactions: list([("🎉", 1)]), change: added, me: me), .applied)
        XCTAssertEqual(held.mine, ["🎉"])
        let removed = MessageReactions.Change(reactor: .init(kind: "user", id: me), emoji: "🎉", added: false)
        XCTAssertEqual(held.apply(revision: 2, reactions: [], change: removed, me: me), .applied)
        XCTAssertEqual(held.mine, [])
    }

    func testAToggleShowsAtOnceAndKeepsTheRevision() {
        var held = MessageReactions(reactions: list([("👍", 1)]), mine: [], revision: 7)
        held.toggle("👍", me: me)
        XCTAssertEqual(held.reactions.first?.count, 2)
        XCTAssertEqual(held.mine, ["👍"])
        held.toggle("❤️", me: me)
        XCTAssertEqual(held.reactions.map(\.emoji), ["👍", "❤️"])
        held.toggle("❤️", me: me)
        held.toggle("👍", me: me)
        XCTAssertEqual(held.reactions, [MessageReactions.Reaction(emoji: "👍", count: 1)])
        XCTAssertEqual(held.revision, 7)
    }

    func testTheLimitsAreKept() {
        let held = MessageReactions(reactions: list([("a", 1), ("b", 1), ("c", 1)]), mine: ["a", "b", "c"], revision: 3)
        XCTAssertFalse(held.admits("d"), "a fourth of the reader's own")
        XCTAssertTrue(held.admits("a"), "taking one back")
        let full = MessageReactions(reactions: (0..<20).map { .init(emoji: "\($0)", count: 1) }, mine: [], revision: 20)
        XCTAssertFalse(full.admits("new"))
        XCTAssertTrue(full.admits("3"))
    }

    func testAMessageWithoutTheFieldsHasNone() {
        XCTAssertNil(MessageReactions(reactions: nil, mine: nil, revision: nil))
        XCTAssertNotNil(MessageReactions(reactions: list([("👍", 1)]), mine: nil, revision: 1))
    }
}
