import HappyTestSupport
import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// A channel message forwarded into an agent's conversation: one send with
/// the comment, drawn before the server has it as after, kept through the
/// outbox, and let go when the original is gone.
final class AgentForwardTests: XCTestCase {
    private static let original = MessageForward(MessagingWire.Message(id: "m1", channelId: "plans", seq: 1, authorUserId: "olga", text: "We ship on Monday.", createdAt: 5, version: "v"), isPublic: true)

    func testTheAuthorIsWhoWroteItFirst() {
        XCTAssertEqual(Self.original.author.userId, "olga")
        var passed = Self.original
        passed.message.forwardedFrom = .init(authorUserId: "sam", agent: .init(agentId: "a", ownerUserId: "sam"))
        XCTAssertEqual(passed.author.userId, "sam")
        XCTAssertTrue(passed.author.byAgent)
    }

    /// Every chat row and file has room for what a few of them forward: held
    /// inline, the whole message overflowed the stacks rows are made on.
    func testAForwardIsKeptBehindAReference() {
        XCTAssertLessThanOrEqual(MemoryLayout<MessageForward>.size, 16)
        XCTAssertLessThanOrEqual(MemoryLayout<Media.Origin>.size, 24)
        XCTAssertLessThanOrEqual(MemoryLayout<AgentWire.ForwardedMessage>.size, 32)
    }

    func testAForwardAndItsCommentAreOneSendDrawnAsTwoRows() async throws {
        let server = SlashServer(catalog: [], invoke: .status(500))
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: TestScratch.directory.appendingPathComponent(UUID().uuidString))
        let conversation = Conversation(client: client, store: engine.spaces, agentId: "a", persistence: engine)
        let updates = Updates(conversation.updates)
        await conversation.start()
        _ = await updates.next { $0.loaded && $0.mode != nil }
        let accepted = await conversation.send(id: "s1", text: "Can we?", forward: Self.original)
        XCTAssertTrue(accepted)
        let drawn = await updates.next { $0.items.contains { $0.id == "s1" } }
        XCTAssertEqual(drawn?.items.map(\.id), ["s1/forward", "s1"])
        XCTAssertEqual(drawn?.items.first?.text, "We ship on Monday.")
        XCTAssertEqual(drawn?.items.first?.forwarded, .init(author: "olga", channelId: "plans", messageId: "m1", origin: .channel(channelId: "plans", messageId: "m1")))
        XCTAssertNil(drawn?.items.last?.forwarded)
        let queued = try await engine.queuedMessages(for: "a")
        XCTAssertEqual(queued.first?.forward, Self.original)
        await conversation.stop()

        try await client.deliverMessage(try XCTUnwrap(queued.first)) { _ in }
        var alone = try XCTUnwrap(queued.first)
        alone.text = ""
        XCTAssertFalse(alone.isEmpty)
        try await client.deliverMessage(alone) { _ in }
        let sends = await server.sends
        XCTAssertEqual(sends.map { $0["text"] }, [.string("Can we?"), .string("")])
        for send in sends {
            XCTAssertEqual(send["forward"], .object(["channelId": .string("plans"), "messageId": .string("m1")]))
        }
        await engine.stop()
    }

    func testAForwardAloneIsTheMessagesOwnRow() async throws {
        let (conversation, updates) = try await open(Refusing(status: 200, code: ""))
        _ = await conversation.send(id: "s1", text: "", forward: Self.original)
        let drawn = await updates.next { !$0.items.isEmpty }
        XCTAssertEqual(drawn?.items.map(\.id), ["s1"])
        XCTAssertEqual(drawn?.items.first?.forwarded?.author, "olga")
        await conversation.stop()
    }

    func testADeletedOriginalIsSaidOnceAndTheCommentWaits() async throws {
        let (conversation, updates) = try await open(Refusing(status: 409, code: "deleted"))
        _ = await conversation.send(id: "s1", text: "Can we?", forward: Self.original)
        let refused = await updates.next { $0.forwardRefusals == 1 }
        XCTAssertEqual(refused?.canRetryRefusal, true)
        XCTAssertEqual(refused?.items.map(\.id), ["s1"])
        XCTAssertNil(refused?.items.first?.forwarded)
        guard case .failed? = refused?.items.first?.delivery else { return XCTFail("the comment stays unsent") }
        _ = await conversation.send(id: "s2", text: "", forward: Self.original)
        let alone = await updates.next { $0.forwardRefusals == 2 }
        XCTAssertEqual(alone?.canRetryRefusal, false)
        XCTAssertEqual(alone?.items.map(\.id), ["s1"], "alone, nothing of it is left")
        await conversation.stop()
    }

    /// As happy-cluster's docs/stickers.md has it: `text` is empty, so the
    /// sticker comes from its block, over the comment if there is one.
    func testAForwardedStickerIsDrawnFromItsBlock() async throws {
        let message = #"{"id":"s1","role":"user","createdAt":9,"status":"accepted","delivery":"steer","mode":null,"runId":"r1","content":[{"type":"text","text":"[Forwarded message, written elsewhere.]\n(It is a sticker.)"},{"type":"file","attachment":"d1","name":"sticker.webp","mimeType":"image/webp","size":48211,"kind":"image","width":512,"height":480,"animated":true,"sticker":{"description":"Celebrating","emoji":["🎉"],"stickerId":"s"}},{"type":"text","text":"[End of the forwarded message.]"}COMMENT],"metadata":{"userId":"steve","quotedBlocks":3,"forwarded":{"from":{"authorUserId":"olga","agent":null,"createdAt":5,"channelId":null,"messageId":null},"text":"","blocks":3}}}"#
        for (comment, ids) in [(#",{"type":"text","text":"Ha"}"#, ["s1/forward", "s1"]), ("", ["s1"])] {
            let json = message.replacingOccurrences(of: "COMMENT", with: comment)
            let run = try JSONDecoder().decode(JSONValue.self, from: Data(#"{"id":"r1","status":"completed","startedAt":9,"endedAt":10,"reason":"completed","messages":[\#(json)]}"#.utf8))
            let client = AgentClient(transport: SlashServer(catalog: [], invoke: .status(500), runs: [run]), token: "t")
            let engine = SyncEngine(client: client, directory: TestScratch.directory.appendingPathComponent(UUID().uuidString))
            let conversation = Conversation(client: client, store: engine.spaces, agentId: "a")
            let updates = Updates(conversation.updates)
            await conversation.start()
            let read = await updates.next { $0.items.contains { $0.role == .user } }
            let items = (read?.items ?? []).filter { $0.role == .user }
            XCTAssertEqual(items.map(\.id), ids)
            XCTAssertEqual(items.first?.forwarded, .init(author: "olga"))
            XCTAssertEqual(items.first?.pieces.count, 1)
            guard case .sticker(let media)? = items.first?.pieces.first else { XCTFail("no sticker"); continue }
            XCTAssertEqual(media.attachment, "d1")
            XCTAssertEqual(media.item.animated, true)
            await conversation.stop()
        }
    }

    func testTheServersCopyShowsTheOriginalAndNeverItsFraming() async throws {
        let message = #"{"id":"s1","role":"user","createdAt":9,"status":"accepted","delivery":"steer","mode":null,"runId":"r1","content":[{"type":"text","text":"[Forwarded message, written elsewhere.]\n> We ship on Monday."},{"type":"file","attachment":"d1","name":"plan.pdf","mimeType":"application/pdf","size":9,"kind":"document"},{"type":"text","text":"[End of the forwarded message.]"}COMMENT],"metadata":{"userId":"steve","quotedBlocks":3,"forwarded":{"from":{"authorUserId":"olga","agent":null,"createdAt":5,"channelId":null,"messageId":null},"text":"We ship on Monday.","blocks":3}}}"#
        for (comment, ids) in [(#",{"type":"text","text":"Can we?"}"#, ["s1/forward", "s1"]), ("", ["s1"])] {
            let json = message.replacingOccurrences(of: "COMMENT", with: comment)
            let run = try JSONDecoder().decode(JSONValue.self, from: Data(#"{"id":"r1","status":"completed","startedAt":9,"endedAt":10,"reason":"completed","messages":[\#(json)]}"#.utf8))
            let server = SlashServer(catalog: [], invoke: .status(500), runs: [run])
            let client = AgentClient(transport: server, token: "t")
            let engine = SyncEngine(client: client, directory: TestScratch.directory.appendingPathComponent(UUID().uuidString))
            let conversation = Conversation(client: client, store: engine.spaces, agentId: "a")
            let updates = Updates(conversation.updates)
            await conversation.start()
            let read = await updates.next { $0.items.contains { $0.role == .user } }
            let items = (read?.items ?? []).filter { $0.role == .user }
            XCTAssertEqual(items.map(\.id), ids)
            XCTAssertEqual(items.first?.text, "We ship on Monday.")
            XCTAssertEqual(items.first?.forwarded, .init(author: "olga"))
            XCTAssertTrue(items.first?.pieces.contains { if case .file(let file) = $0 { file.item.name == "plan.pdf" } else { false } } ?? false)
            XCTAssertFalse(items.contains { $0.text.contains("[") })
            await conversation.stop()
        }
    }

    /// The server's word on a forward already shown makes its rows again
    /// beside the ones it has, the most stack a message takes: on a phone's
    /// background thread, half a megabyte, it once ran out.
    func testAForwardSaidAgainIsTheSameRows() async throws {
        let message = try JSONDecoder().decode(JSONValue.self, from: Data(#"{"id":"s1","role":"user","createdAt":9,"status":"accepted","delivery":"steer","mode":null,"runId":"r1","content":[{"type":"text","text":"[Forwarded message, written elsewhere.]\n> We ship on Monday."},{"type":"text","text":"Can we?"}],"metadata":{"userId":"steve","quotedBlocks":1,"forwarded":{"from":{"authorUserId":"olga","agent":null,"createdAt":5,"channelId":null,"messageId":null},"text":"We ship on Monday.","blocks":1}}}"#.utf8))
        let client = AgentClient(transport: SlashServer(catalog: [], invoke: .status(500)), token: "t")
        let engine = SyncEngine(client: client, directory: TestScratch.directory.appendingPathComponent(UUID().uuidString))
        let conversation = Conversation(client: client, store: engine.spaces, agentId: "a")
        let updates = Updates(conversation.updates)
        await conversation.start()
        _ = await updates.next { $0.loaded }
        func say(_ type: String, _ payload: [String: JSONValue]) async {
            await engine.spaces.externalEvent(.object(["type": .string(type), "payload": .object(payload.merging(["agentId": .string("a")]) { $1 })]))
        }
        await say("message.created", ["runId": .string("r1"), "message": message])
        let first = await updates.next { $0.items.contains { $0.id == "s1" } }
        await say("run.started", ["run": .object(["id": .string("r1"), "status": .string("running"), "startedAt": .number(9)]), "acceptedMessageIds": .array([.string("s1")])])
        await say("message.updated", ["runId": .string("r1"), "message": message])
        await say("run.finished", ["run": .object(["id": .string("r1"), "status": .string("completed"), "startedAt": .number(9), "endedAt": .number(10), "reason": .string("completed")])])
        let last = await updates.next { !$0.working && $0.items.contains { if case .turnEnd = $0.role { true } else { false } } }
        for shown in [first, last] {
            let items = (shown?.items ?? []).filter { $0.role == .user }
            XCTAssertEqual(items.map(\.id), ["s1/forward", "s1"])
            XCTAssertEqual(items.map(\.text), ["We ship on Monday.", "Can we?"])
        }
        await conversation.stop()
    }

    func testAForwardWaitsBesideTheDraftOnThisPhone() async {
        let drafts = Drafts(offline: nil)
        await drafts.keep("a", Draft(text: "Typed", updatedAt: 1, synced: true))
        await drafts.attach(Self.original, toAgent: "a")
        let (kept, draft) = (await drafts.forward(toAgent: "a"), await drafts.draft("a"))
        XCTAssertEqual(kept, Self.original)
        XCTAssertEqual(draft?.text, "Typed")
        await drafts.attach(nil, toAgent: "a")
        let gone = await drafts.forward(toAgent: "a")
        XCTAssertNil(gone)
    }

    private func open(_ server: Refusing) async throws -> (Conversation, Updates) {
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: TestScratch.directory.appendingPathComponent(UUID().uuidString))
        let conversation = Conversation(client: client, store: engine.spaces, agentId: "a")
        let updates = Updates(conversation.updates)
        await conversation.start()
        _ = await updates.next { $0.loaded && $0.mode != nil }
        return (conversation, updates)
    }
}

/// An idle agent whose sends are all answered with `status`.
private actor Refusing: AgentTransport {
    private let base = SlashServer(catalog: [], invoke: .status(500))
    private let status: Int
    private let code: String

    init(status: Int, code: String) { self.status = status; self.code = code }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        if method == "POST", path.hasSuffix("/send") { return .init(status: status, body: Data(#"{"code":"\#(code)","error":"\#(code)"}"#.utf8)) }
        return try await base.request(method: method, path: path, credential: credential, body: body, headers: headers)
    }

    func close() async {}
}
