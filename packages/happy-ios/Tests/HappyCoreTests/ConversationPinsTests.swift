import XCTest
import HappyWire
@testable import HappyCore

final class ConversationPinsTests: XCTestCase {
    private actor PinServer: PinRoutes {
        var pins: [MessagePin] = []
        var revision = 0
        var reads = 0

        func add(_ id: String) {
            pins.insert(MessagePin(messageId: id, pinnedBy: .init(kind: "user", id: "u1"), pinnedAt: 1,
                                   preview: .init(authorKind: "user", authorId: "u1", text: "Message \(id)", createdAt: 1)), at: 0)
            revision += 1
        }

        func pins(_ conversation: HappyLink.Message.Conversation) async throws -> PinsAnswer {
            reads += 1
            return PinsAnswer(pins: pins, pinsRevision: revision)
        }

        func pin(_ conversation: HappyLink.Message.Conversation, messageId: String) async throws -> PinsAnswer {
            guard pins.count < ConversationPins.maxPins else { throw AgentClientError.status(409, code: "too_many_pins", message: nil) }
            if !pins.contains(where: { $0.messageId == messageId }) { add(messageId) }
            return PinsAnswer(pins: pins, pinsRevision: revision)
        }

        func unpin(_ conversation: HappyLink.Message.Conversation, messageId: String) async throws -> PinsAnswer {
            pins.removeAll { $0.messageId == messageId }
            revision += 1
            return PinsAnswer(pins: pins, pinsRevision: revision)
        }
    }

    private func next(_ updates: AsyncStream<ConversationPins.State>) async -> ConversationPins.State? {
        var iterator = updates.makeAsyncIterator()
        return await iterator.next()
    }

    func testItReadsOnStartAndPinsAndUnpinsWithTheServersAnswer() async throws {
        let server = PinServer()
        await server.add("m1")
        let (events, _) = AsyncStream.makeStream(of: Store.ConversationEvent.self)
        let pins = ConversationPins(routes: server, conversation: .agent("a1")) { events }
        await pins.start()
        let first = await next(pins.updates)
        XCTAssertEqual(first?.pins.map(\.messageId), ["m1"])
        XCTAssertEqual(first?.revision, 1)
        try await pins.pin("m2")
        let pinned = await pins.state
        XCTAssertEqual(pinned.pins.map(\.messageId), ["m2", "m1"])
        XCTAssertTrue(pinned.pinned("m2"))
        try await pins.unpin("m1")
        let unpinned = await pins.state
        XCTAssertEqual(unpinned.pins.map(\.messageId), ["m2"])
        XCTAssertEqual(unpinned.revision, 3)
    }

    func testAnEventWithAnotherRevisionReadsAgainAndTheSameOneDoesNot() async throws {
        let server = PinServer()
        let (events, feed) = AsyncStream.makeStream(of: Store.ConversationEvent.self)
        let pins = ConversationPins(routes: server, conversation: .channel("c1")) { events }
        await pins.start()
        _ = await next(pins.updates)
        // Someone else pinned: the event names revision 1.
        await server.add("m9")
        feed.yield(.event(.object(["type": .string(ConversationPins.updated), "payload": .object(["channelId": .string("c1"), "revision": .number(1)])])))
        let read = await next(pins.updates)
        XCTAssertEqual(read?.pins.map(\.messageId), ["m9"])
        let reads = await server.reads
        // The same revision again is already held.
        feed.yield(.event(.object(["type": .string(ConversationPins.updated), "payload": .object(["channelId": .string("c1"), "revision": .number(1)])])))
        try await Task.sleep(nanoseconds: 100_000_000)
        let again = await server.reads
        XCTAssertEqual(again, reads)
        // A resumed stream reads again.
        feed.yield(.resync(from: nil))
        try await Task.sleep(nanoseconds: 100_000_000)
        let resumed = await server.reads
        XCTAssertEqual(resumed, reads + 1)
        await pins.stop()
    }

    func testFiftyIsTheLimit() async throws {
        let server = PinServer()
        for index in 0..<ConversationPins.maxPins { await server.add("m\(index)") }
        let (events, _) = AsyncStream.makeStream(of: Store.ConversationEvent.self)
        let pins = ConversationPins(routes: server, conversation: .agent("a1")) { events }
        do {
            try await pins.pin("m-new")
            XCTFail("a 51st pin is refused")
        } catch let error as AgentClientError {
            XCTAssertEqual(error, .status(409, code: "too_many_pins", message: nil))
        }
    }
}
