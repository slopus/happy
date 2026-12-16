import XCTest
@testable import HappyCore

final class UnreadAboveTests: XCTestCase {
    private func row(_ id: String = "c", kind: MessagingWire.Channel.Kind = .channel,
                     notify: MessagingWire.Notify = .all, count: Int = 1, mentions: Int = 0, seq: Int = 10, read: Int = 2) -> Row {
        let channel = MessagingWire.Channel(id: id, kind: kind, name: id, visibility: .public, createdBy: "me")
        let joined = MessagingWire.JoinedChannel(channel: channel, membership: .init(notify: notify),
            read: .init(readSeq: read, lastSeq: seq, unread: count, mentions: mentions, markedUnread: true))
        return MessagingRows.row(joined, me: "me", names: [:], photos: [:])
    }

    private func candidate(_ row: Row, _ top: CGFloat) -> UnreadAbove.Candidate {
        UnreadAbove.Candidate(row: row, top: top, bottom: top + 40)!
    }

    func testOnlyQualifyingHumanMessages() {
        XCTAssertNil(row(count: 0).unreadAbove)
        XCTAssertNil(row(notify: .none, mentions: 1).unreadAbove)
        XCTAssertNil(row(notify: .mentions).unreadAbove)
        XCTAssertNotNil(row(kind: .dm, notify: .mentions, mentions: 1).unreadAbove)
        XCTAssertNotNil(row().unreadAbove)
        for target in ["agent", "feed"] {
            var other = row()
            other.targetKind = target
            XCTAssertNil(UnreadAbove.Candidate(row: other, top: 0, bottom: 40))
        }
    }

    func testServiceSequenceChangesOnlyBreakTiesAtTheCountCap() {
        for count in [1, 99, 100] {
            var tracker = UnreadAbove()
            tracker.replace([candidate(row(count: count, seq: 110), 50)])
            XCTAssertNil(tracker.target(top: 0, bottom: 100))
            tracker.replace([candidate(row(count: count, seq: 111), 50)])
            XCTAssertEqual(tracker.target(top: 120, bottom: 400) != nil, count == 100)
        }
    }

    func testRestoredViewportAndReorderedRows() {
        var tracker = UnreadAbove()
        let first = candidate(row(), 10), second = candidate(row("dm", kind: .dm), 80)
        tracker.replace([first, second, candidate(row("below"), 500)])
        XCTAssertEqual(tracker.target(top: 120, bottom: 500), first)
        XCTAssertEqual(tracker.target(top: 119, bottom: 500), first)
        tracker.replace([candidate(row("dm", kind: .dm), 10), candidate(row(), 80)])
        XCTAssertEqual(tracker.target(top: 120, bottom: 500)?.id, first.id)
        XCTAssertNil(tracker.target(top: 110, bottom: 500))
        XCTAssertNil(tracker.target(top: 200, bottom: 600))
        tracker = UnreadAbove()
        tracker.replace([first])
        XCTAssertEqual(tracker.target(top: 200, bottom: 600), first)
    }

    func testWhileStationaryOnlyNewQualifyingArrivalsPromptAgain() {
        var tracker = UnreadAbove()
        func mention(_ count: Int, _ seq: Int) -> UnreadAbove.Candidate {
            candidate(row(notify: .mentions, count: seq, mentions: count, seq: seq), 50)
        }
        tracker.replace([mention(1, 10)])
        XCTAssertNil(tracker.target(top: 0, bottom: 40), "below viewport")
        XCTAssertNil(tracker.target(top: 0, bottom: 60))
        tracker.replace([mention(1, 11)])
        XCTAssertNil(tracker.target(top: 120, bottom: 300))
        tracker.replace([mention(2, 12)])
        XCTAssertNotNil(tracker.target(top: 120, bottom: 300))
        tracker.replace([])
        XCTAssertNil(tracker.target(top: 120, bottom: 300))
        tracker.replace([candidate(row(seq: 13, read: 12), 50)])
        XCTAssertNotNil(tracker.target(top: 120, bottom: 300))
    }
}
