import XCTest
import HappyWire
@testable import HappyCore

final class ConversationReadsTests: XCTestCase {
    private struct Server: ReadRoutes {
        var reads: [SeenRead]
        func reads(_ conversation: HappyLink.Message.Conversation) async throws -> ReadsAnswer { ReadsAnswer(reads: reads) }
    }

    func testSeenByIsTheOthersWhoseReadReachedTheMessageLatestLookFirst() {
        let reads = [
            SeenRead(userId: "me", readMessageId: "m3", readAt: 300, seenAt: 900),
            SeenRead(userId: "ann", readMessageId: "m2", readAt: 200, seenAt: 500),
            SeenRead(userId: "bob", readMessageId: "m3", readAt: 300, seenAt: 700),
            SeenRead(userId: "cy", readMessageId: "m4", readAt: 400, seenAt: 600),
        ]
        let seen = SeenBy.of(reads, me: "me", messageId: "m3", writtenAt: 300)
        XCTAssertEqual(seen?.readers.map(\.userId), ["bob", "cy"])
        XCTAssertNil(SeenBy.of(reads, me: "me", messageId: "m5", writtenAt: 500))
        XCTAssertNil(SeenBy.of(reads, me: "me", messageId: nil, writtenAt: 300))
    }

    func testAChannelGoesBySeq() {
        let reads = [SeenRead(userId: "ann", readMessageId: "x", readSeq: 12, readAt: 100, seenAt: 100)]
        XCTAssertEqual(SeenBy.of(reads, me: "me", messageId: "m", writtenAt: 999, seq: 12)?.readers.count, 1)
        XCTAssertNil(SeenBy.of(reads, me: "me", messageId: "m", writtenAt: 1, seq: 13))
    }

    func testAnEventMovesItsReaderFirstAndAResumeReadsAgain() async throws {
        let (events, feed) = AsyncStream.makeStream(of: Store.ConversationEvent.self)
        let reads = ConversationReads(routes: Server(reads: [SeenRead(userId: "ann", readMessageId: "m1", readAt: 1, seenAt: 1)]),
                                      conversation: .channel("c1"), now: { 42 }) { events }
        var updates = reads.updates.makeAsyncIterator()
        await reads.start()
        let first = await updates.next()
        XCTAssertEqual(first?.map(\.userId), ["ann"])
        feed.yield(.event(.object(["type": .string(ConversationReads.channelSeen), "payload": .object([
            "channelId": .string("c1"), "userId": .string("bob"), "readSeq": .number(7), "readMessageId": .string("m7"), "readAt": .number(70),
        ])])))
        let moved = await updates.next()
        XCTAssertEqual(moved?.first, SeenRead(userId: "bob", readMessageId: "m7", readSeq: 7, readAt: 70, seenAt: 42))
        XCTAssertEqual(moved?.count, 2)
        feed.yield(.resync(from: nil))
        let again = await updates.next()
        XCTAssertEqual(again?.map(\.userId), ["ann"])
        await reads.stop()
    }
}
