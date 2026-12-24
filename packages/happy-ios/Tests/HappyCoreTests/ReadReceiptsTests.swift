import XCTest
import HappyWire
@testable import HappyCore

final class ReadReceiptsTests: XCTestCase {
    private actor Server: ReceiptRoutes {
        var asked: [[String]] = []
        var states: [String: ReadReceipt] = [:]
        var policy = ReceiptPolicy(enabled: true, canChange: true)

        func set(_ id: String, _ state: ReadReceipt) { states[id] = state }

        nonisolated func receipts(_ conversation: HappyLink.Message.Conversation, messageIds: [String]) async throws -> ReceiptsAnswer {
            // As URLSession does: a cancelled ask never answers.
            try Task.checkCancellation()
            return await answer(messageIds)
        }

        private func answer(_ ids: [String]) -> ReceiptsAnswer {
            asked.append(ids)
            return ReceiptsAnswer(receipts: policy, messages: ids.map { MessageReceipt(messageId: $0, state: states[$0] ?? .sent) })
        }

        nonisolated func messageReads(_ conversation: HappyLink.Message.Conversation, messageId: String) async throws -> MessageReads {
            MessageReads(messageId: messageId, state: .people, agent: nil, people: [.init(userId: "ann", at: 1)], peopleCount: 1, more: false, receipts: await policy)
        }

        nonisolated func setReceipts(_ conversation: HappyLink.Message.Conversation, enabled: Bool) async throws -> ReceiptPolicy {
            await turn(enabled)
        }

        private func turn(_ enabled: Bool) -> ReceiptPolicy {
            policy.enabled = enabled
            policy.conversation = enabled
            return policy
        }
    }

    private func envelope(_ type: String, _ payload: [String: JSONValue]) -> JSONValue {
        .object(["type": .string(type), "payload": .object(payload)])
    }

    func testTheWireDecodesAndAnUnknownStateReadsSent() throws {
        let json = """
        {"receipts":{"enabled":true,"conversation":true,"readTimes":false,"readTimesDays":30,"sendReceipts":true,"canChange":false},
         "messages":[{"messageId":"m1","state":"people","agentAt":null},{"messageId":"m2","state":"agent","agentAt":5},{"messageId":"m3","state":"later"},{"nope":1}],
         "cursor":"c"}
        """
        let answer = try JSONDecoder().decode(ReceiptsAnswer.self, from: Data(json.utf8))
        XCTAssertEqual(answer.messages.map(\.state), [.people, .agent, .sent])
        XCTAssertEqual(answer.messages[1].agentAt, 5)
        XCTAssertFalse(answer.receipts.readTimes)
        let reads = try JSONDecoder().decode(MessageReads.self, from: Data("""
        {"messageId":"m1","state":"people","agent":{"at":null},"people":[{"userId":"ann","at":7},{"userId":"bob","at":null}],
         "peopleCount":5,"more":true,"receipts":{"enabled":true,"conversation":true,"readTimes":true,"readTimesDays":30,"sendReceipts":true,"canChange":true},"cursor":"c"}
        """.utf8))
        XCTAssertEqual(reads.people.map(\.userId), ["ann", "bob"])
        XCTAssertNotNil(reads.agent)
        XCTAssertNil(reads.agent?.at)
        XCTAssertEqual(reads.unlisted, 3)
    }

    func testEventsSayWhenToAskAgain() {
        let agent = HappyLink.Message.Conversation.agent("a1")
        let channel = HappyLink.Message.Conversation.channel("c1")
        XCTAssertEqual(ConversationReceipts.concerns(envelope("receipts.reset", [:]), agent), true)
        XCTAssertEqual(ConversationReceipts.concerns(envelope("receipts.updated", ["agentId": .string("a1")]), agent), true)
        // A task's switch names its root, which a subtask doesn't know: asked again now.
        XCTAssertEqual(ConversationReceipts.concerns(envelope("receipts.updated", ["agentId": .string("root")]), agent), true)
        XCTAssertNil(ConversationReceipts.concerns(envelope("receipts.updated", ["channelId": .string("c2")]), channel))
        XCTAssertEqual(ConversationReceipts.concerns(envelope("receipts.updated", ["channelId": .string("c1")]), channel), true)
        XCTAssertEqual(ConversationReceipts.concerns(envelope("conversation.seen", ["agentId": .string("a1")]), agent), false)
        XCTAssertNil(ConversationReceipts.concerns(envelope("conversation.seen", ["agentId": .string("a2")]), agent))
        XCTAssertEqual(ConversationReceipts.concerns(envelope("messaging.seen.updated", ["channelId": .string("c1")]), channel), false)
        XCTAssertNil(ConversationReceipts.concerns(envelope("conversation.seen", ["agentId": .string("a1")]), channel))
    }

    func testOnlyNewlyShownMessagesAreAskedAboutAndBatchesHoldAHundred() async {
        let server = Server()
        let receipts = ConversationReceipts(routes: server, conversation: .agent("a1")) { AsyncStream { $0.finish() } }
        await receipts.want(["m1", "m2"])
        await receipts.want(["m1", "m2", "m3"])
        let many = (0..<150).map { "x\($0)" }
        await receipts.want(many)
        let asked = await server.asked
        XCTAssertEqual(asked.map(\.count), [2, 1, 100, 50])
        XCTAssertEqual(asked[1], ["m3"])
    }

    func testHeldStatesAreAskedAgainOnOpen() async {
        let server = Server()
        let held = ConversationReceipts.Shown(states: ["m1": MessageReceipt(messageId: "m1", state: .agent)])
        let receipts = ConversationReceipts(routes: server, conversation: .agent("a1"), held: held) { AsyncStream { $0.finish() } }
        await receipts.want(["m1"])
        let asked = await server.asked
        XCTAssertEqual(asked, [["m1"]])
    }

    func testAResetAsksAgainAndTheStateMoves() async throws {
        let server = Server()
        let (events, feed) = AsyncStream.makeStream(of: Store.ConversationEvent.self)
        let receipts = ConversationReceipts(routes: server, conversation: .channel("c1")) { events }
        var updates = receipts.updates.makeAsyncIterator()
        await receipts.start()
        await receipts.want(["m1"])
        let first = await updates.next()
        XCTAssertEqual(first?.states["m1"]?.state, .sent)
        await server.set("m1", .people)
        feed.yield(.event(envelope("receipts.reset", [:])))
        let next = await updates.next()
        XCTAssertEqual(next?.states["m1"]?.state, .people)
        feed.finish()
    }

    func testSeenEventsAreSpacedOut() async throws {
        let server = Server()
        let receipts = ConversationReceipts(routes: server, conversation: .agent("a1"), spacing: .milliseconds(300)) { AsyncStream { $0.finish() } }
        await receipts.want(["m1"])
        await receipts.soon()
        await receipts.soon()
        await receipts.soon()
        try await Task.sleep(for: .milliseconds(100))
        var asked = await server.asked
        XCTAssertEqual(asked.count, 1)
        try await Task.sleep(for: .milliseconds(450))
        asked = await server.asked
        XCTAssertEqual(asked.count, 2)
        XCTAssertEqual(asked.last, ["m1"])
    }

    func testTheSwitchAnswersItsPolicyThenAsksAgain() async throws {
        let server = Server()
        let receipts = ConversationReceipts(routes: server, conversation: .channel("c1")) { AsyncStream { $0.finish() } }
        await receipts.want(["m1"])
        try await receipts.set(enabled: false)
        let shown = await receipts.shown
        XCTAssertEqual(shown.policy?.enabled, false)
        let asked = await server.asked
        XCTAssertEqual(asked.count, 2)
    }

    func testAResetMakesOffscreenStatesStaleAndAnOlderAnswerIsDropped() async throws {
        let server = Server()
        let receipts = ConversationReceipts(routes: server, conversation: .channel("c1")) { AsyncStream { $0.finish() } }
        await receipts.want(["m1", "m2"])
        // m1 scrolls away; a reset comes; m1 coming back is asked again.
        await receipts.want(["m2"])
        await receipts.refresh()
        await receipts.want(["m1", "m2"])
        let asked = await server.asked
        XCTAssertEqual(asked, [["m1", "m2"], ["m2"], ["m1"]])
    }

    func testTurningReceiptsOffDropsEveryState() async throws {
        let server = Server()
        await server.set("m1", .people)
        let receipts = ConversationReceipts(routes: server, conversation: .channel("c1")) { AsyncStream { $0.finish() } }
        await receipts.want(["m1"])
        var shown = await receipts.shown
        XCTAssertEqual(shown.states["m1"]?.state, .people)
        try await receipts.set(enabled: false)
        shown = await receipts.shown
        XCTAssertTrue(shown.states.isEmpty)
    }

    func testSeenEventsWithNothingOnScreenAskNothing() async throws {
        let server = Server()
        let receipts = ConversationReceipts(routes: server, conversation: .agent("a1"), spacing: .milliseconds(50)) { AsyncStream { $0.finish() } }
        await receipts.soon()
        try await Task.sleep(for: .milliseconds(150))
        await receipts.soon()
        try await Task.sleep(for: .milliseconds(150))
        let asked = await server.asked
        XCTAssertEqual(asked, [])
    }

    func testServerSettingsReadTheEffectiveValuesElseTheDefaults() throws {
        let answer = try JSONDecoder().decode(JSONValue.self, from: Data("""
        {"config":{"settings":{"receipts.enabled":false,"receipts.readTimesDays":0}}}
        """.utf8))
        XCTAssertEqual(ServerReceiptSettings(config: answer), ServerReceiptSettings(enabled: false, readTimesDays: 0, smallGroupMaxMembers: 100))
        XCTAssertEqual(ServerReceiptSettings(config: .object(["config": .object([:])])), ServerReceiptSettings())
    }

    func testSendReadReceiptsIsOnUnlessFalse() {
        XCTAssertTrue(ReceiptSettingKeys.sends([:]))
        XCTAssertTrue(ReceiptSettingKeys.sends(["receipts.send": .null]))
        XCTAssertFalse(ReceiptSettingKeys.sends(["receipts.send": .bool(false)]))
    }
}
