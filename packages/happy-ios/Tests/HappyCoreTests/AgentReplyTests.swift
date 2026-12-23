import Foundation
import HappyTestSupport
import HappyWire
import XCTest
@testable import HappyCore

final class AgentReplyTests: XCTestCase {
    private func reply() throws -> AgentReply {
        let item = ChatItem(id: "m/3", role: .agent, pieces: [.text("**Deploy** on Monday?")], delivery: .sent)
        return try XCTUnwrap(AgentReply(item, in: [item], agentId: "a", ownerUserId: "user", agentName: "Scout"))
    }

    func testExclusiveLocalDraftPreservesText() async throws {
        let drafts = Drafts(offline: nil)
        let reply = try reply()
        let forward = MessageForward(.init(id: "source", channelId: "c", seq: 1, authorUserId: "user", text: "words", createdAt: 1), isPublic: false)
        await drafts.keep("a", Draft(text: "typed", updatedAt: 1, synced: true))
        await drafts.attach(forward, toAgent: "a")
        await drafts.attach(reply: reply, toAgent: "a")
        let kept = await drafts.reply(toAgent: "a")
        let removed = await drafts.forward(toAgent: "a")
        XCTAssertEqual(kept, reply)
        XCTAssertNil(removed)
        await drafts.attach(forward, toAgent: "a")
        let replaced = await drafts.reply(toAgent: "a")
        let words = await drafts.draft("a")?.text
        XCTAssertNil(replaced)
        XCTAssertEqual(words, "typed")
    }

    func testOptimisticRowAndOutboxKeepReplyWhenSteered() async throws {
        let reply = try reply()
        let server = SlashServer(catalog: [], invoke: .status(500))
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: TestScratch.directory.appendingPathComponent(UUID().uuidString))
        let conversation = Conversation(client: client, store: engine.spaces, agentId: "a", persistence: engine)
        let updates = Updates(conversation.updates)
        await conversation.start()
        _ = await updates.next { $0.loaded && $0.mode != nil }
        let empty = await conversation.send(id: "empty", text: "", replyTo: reply)
        XCTAssertFalse(empty)
        let accepted = await conversation.send(id: "s1", text: "Yes", replyTo: reply)
        XCTAssertTrue(accepted)
        let drawn = await updates.next { $0.items.contains { $0.id == "s1" } }
        XCTAssertEqual(drawn?.items.first?.replyTo, reply.quote)
        XCTAssertEqual(reply.quote.text, "Deploy on Monday?")
        XCTAssertEqual(reply.quote.agentName, "Scout")
        let queued = try await engine.queuedMessages(for: "a")
        var restored = try JSONDecoder().decode(QueuedMessage.self, from: JSONEncoder().encode(XCTUnwrap(queued.first)))
        XCTAssertEqual(restored.replyTo, reply)
        await conversation.stop()
        restored.text = "Edited"
        try await client.deliverMessage(restored) { _ in }
        let sends = await server.sends
        XCTAssertEqual(sends.first?["replyToId"], .string("m"))
        XCTAssertEqual(sends.first?["text"], .string("Edited"))
        XCTAssertEqual(sends.first?["delivery"], .string("steer"))
        XCTAssertNil(sends.first?["forward"])
        XCTAssertNil(sends.first?["metadata"])
        await engine.stop()
    }

    func testChannelContextIsVisibleButUnreadableRepliesStayHidden() throws {
        for (metadata, hidden) in [(#"{"quotedBlocks":1}"#, 0), (#"{"quotedBlocks":1,"replyTo":{"unknown":true}}"#, 1)] {
            let json = #"{"id":"s1","role":"user","createdAt":9,"status":"accepted","delivery":"steer","mode":null,"runId":"r1","content":[{"type":"text","text":"Context https://example.org"},{"type":"text","text":"Yes"}],"metadata":\#(metadata)}"#
            let message = try JSONDecoder().decode(AgentWire.Message.self, from: Data(json.utf8))
            XCTAssertEqual(message.metadata?.hiddenBlocks, hidden)
            XCTAssertEqual(Shared.of(messages: [message]).links.isEmpty, hidden > 0)
            let decoder = JSONDecoder()
            decoder.userInfo[AgentWire.Message.stored] = true
            let cached = try decoder.decode(AgentWire.Message.self, from: JSONEncoder().encode(message))
            XCTAssertEqual(cached.metadata?.hiddenBlocks, hidden)
        }
    }

    func testReceivedQuoteDoesNotLeakFramingOrDependOnLoadedHistory() async throws {
        let json = #"{"id":"s1","role":"user","createdAt":9,"status":"accepted","delivery":"steer","mode":null,"runId":"r1","content":[{"type":"text","text":"private framing https://example.org"},{"type":"text","text":"Yes"}],"metadata":{"userId":"person","quotedBlocks":1,"replyTo":{"messageId":"earlier","from":{"authorUserId":"u","agent":{"ownerUserId":"u","name":"Scout"},"createdAt":5},"text":"Deploy?","truncated":true,"blocks":1,"attachments":[{"type":"file","attachment":"abc","name":"photo.png","kind":"image"}],"embeds":[{"type":"genui","text":"visible"}]}}}"#
        let message = try JSONDecoder().decode(AgentWire.Message.self, from: Data(json.utf8))
        XCTAssertTrue(Shared.of(messages: [message]).links.isEmpty)
        XCTAssertEqual(message.metadata?.replyTo?.truncated, true)
        let run = try JSONDecoder().decode(JSONValue.self, from: Data(#"{"id":"r1","status":"completed","startedAt":9,"endedAt":10,"reason":"completed","messages":[\#(json)]}"#.utf8))
        let client = AgentClient(transport: SlashServer(catalog: [], invoke: .status(500), runs: [run]), token: "t")
        let engine = SyncEngine(client: client, directory: TestScratch.directory.appendingPathComponent(UUID().uuidString))
        let conversation = Conversation(client: client, store: engine.spaces, agentId: "a")
        let updates = Updates(conversation.updates)
        await conversation.start()
        let drawn = await updates.next { $0.loaded }
        let item = drawn?.items.first { $0.id == "s1" }
        XCTAssertEqual(item?.text, "Yes")
        XCTAssertEqual(item?.replyTo?.text, "Deploy?")
        XCTAssertEqual(item?.replyTo?.messageId, "earlier")
        XCTAssertEqual(item?.replyTo?.media?.attachment, "abc")
        XCTAssertEqual(item?.replyTo?.agentName, "Scout")
        await conversation.stop()
    }

    func testWaitingToolAllowsAnswerAndNoNestedOrPrivateText() throws {
        var row = ChatItem(id: "m/3", role: .agent, pieces: [.text("Visible")], delivery: .sent)
        row.unfinished = true
        XCTAssertNil(row.replyMessageId)
        row.canAnswerWhileWorking = true
        XCTAssertEqual(row.replyMessageId, "m")
        XCTAssertNil(row.forwardMessageId)
        row.replyTo = .init(messageId: "old", author: "person", text: "nested")
        let thought = ChatItem(id: "m/1:thinking", role: .thinking, pieces: [.text("private")], delivery: .sent)
        let reply = try XCTUnwrap(AgentReply(row, in: [thought, row], agentId: "a"))
        XCTAssertEqual(reply.text, "Visible")
        let encoded = String(decoding: try JSONEncoder().encode(reply), as: UTF8.self)
        XCTAssertFalse(encoded.contains("nested"))
        XCTAssertFalse(encoded.contains("private"))
    }

    func testStickerRepliesAndRefusal() async throws {
        let server = SlashServer(catalog: [], invoke: .status(500))
        let client = AgentClient(transport: server, token: "t")
        try await client.sendSticker("a", id: "s", stickerId: "sticker", replyToId: "m", mode: nil)
        let sent = await server.sends
        XCTAssertEqual(sent.first?["replyToId"], .string("m"))
        XCTAssertEqual(AgentReply.refusal(.status(409, code: "reply_deleted", message: nil)), L.native_messaging_replyDeleted)
    }
}
