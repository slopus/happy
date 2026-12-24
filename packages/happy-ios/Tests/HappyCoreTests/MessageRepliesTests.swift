import Foundation
import XCTest
@testable import HappyCore
import HappyWire

/// Replies and forwards in channels: what answers and pages carry beside
/// their messages, the requests, the lookup quotes are drawn from, and a
/// reply refused since what it answered is gone.
final class MessageRepliesTests: XCTestCase {
    private func message(_ id: String, seq: Int, text: String = "hi", author: String = "olga", replyTo: String? = nil, status: MessagingWire.Message.Status = .active,
                         editedAt: Double? = nil, version: String = "1") -> MessagingWire.Message {
        .init(id: id, channelId: "c", seq: seq, authorUserId: author, text: status == .deleted ? "" : text, status: status, createdAt: Double(seq), editedAt: editedAt, version: version, replyToId: replyTo)
    }

    private func event(_ type: String, _ message: MessagingWire.Message, beside: [MessagingWire.Message] = []) throws -> JSONValue {
        .object(["type": .string("messaging.message." + type), "payload": .object([
            "message": try .decode(JSONEncoder().encode(message)), "referencedMessages": try .decode(JSONEncoder().encode(beside)),
        ])])
    }

    /// The feed's state once `ready`, waited for up to five seconds.
    @discardableResult
    private func settle(_ feed: ChannelFeed, _ what: String = "", file: StaticString = #filePath, line: UInt = #line, _ ready: (ChannelFeed.State) -> Bool) async -> ChannelFeed.State {
        for _ in 0..<500 {
            let state = await feed.current
            if ready(state) { return state }
            try? await Task.sleep(for: .milliseconds(10))
        }
        XCTFail("never settled \(what)", file: file, line: line)
        return await feed.current
    }

    // MARK: Wire

    func testAForwardedMessageDecodesWithWhereItCameFrom() throws {
        let json = #"""
        {"id":"f","channelId":"c","seq":9,"authorUserId":"steve","kind":"user","agent":null,"text":"**Done**","status":"active","createdAt":9,"version":"1","replyToId":null,
         "embeds":[{"type":"space","spaceId":"sp","title":"Board"}],
         "forwardedFrom":{"authorUserId":"olga","agent":{"agentId":"a","ownerUserId":"olga"},"createdAt":3,"channelId":"pub","messageId":"m3"}}
        """#
        let forwarded = try JSONDecoder().decode(MessagingWire.Message.self, from: Data(json.utf8))
        XCTAssertEqual(forwarded.kind, .user)
        XCTAssertFalse(forwarded.isAgent)
        XCTAssertEqual(forwarded.forwardedFrom, .init(authorUserId: "olga", agent: .init(agentId: "a", ownerUserId: "olga"), createdAt: 3, channelId: "pub", messageId: "m3"))
        XCTAssertEqual(forwarded.embeds, [.space(id: "sp", title: "Board")])
        XCTAssertEqual(try JSONDecoder().decode(MessagingWire.Message.self, from: JSONEncoder().encode(forwarded)), forwarded)

        let hidden = try JSONDecoder().decode(MessagingWire.Message.self, from: Data(#"""
        {"id":"f","channelId":"c","seq":9,"authorUserId":"steve","text":"x","createdAt":9,"forwardedFrom":{"authorUserId":"olga","agent":null,"createdAt":3,"channelId":null,"messageId":null}}
        """#.utf8))
        XCTAssertEqual(hidden.forwardedFrom, .init(authorUserId: "olga", createdAt: 3))
        let plain = try JSONDecoder().decode(MessagingWire.Message.self, from: Data(#"{"id":"f","channelId":"c","seq":9,"authorUserId":"steve","text":"x","createdAt":9,"forwardedFrom":null}"#.utf8))
        XCTAssertNil(plain.forwardedFrom)
    }

    func testAPageCarriesWhatItsMessagesAnswerAndAnOlderServersNone() throws {
        let page = try JSONDecoder().decode(MessagingWire.MessagePage.self, from: Data(#"""
        {"messages":[{"id":"r","channelId":"c","seq":80,"authorUserId":"a","text":"yes","createdAt":2,"replyToId":"q"}],
         "referencedMessages":[{"id":"q","channelId":"c","seq":3,"authorUserId":"b","text":"ok?","createdAt":1}],"nextBeforeSeq":80,"nextAfterSeq":null,"cursor":"x"}
        """#.utf8))
        XCTAssertEqual(page.messages.map(\.id), ["r"])
        XCTAssertEqual(page.referencedMessages.map(\.id), ["q"])
        let older = try JSONDecoder().decode(MessagingWire.MessagePage.self, from: Data(#"{"messages":[],"cursor":"x"}"#.utf8))
        XCTAssertEqual(older.referencedMessages, [])
    }

    func testOnlyAnActivePersonsOrAgentsMessageIsAnswerable() {
        XCTAssertTrue(message("m", seq: 1).isAnswerable)
        XCTAssertFalse(message("m", seq: 1, status: .deleted).isAnswerable)
        var service = message("m", seq: 1)
        service.kind = .service
        XCTAssertFalse(service.isAnswerable)
        var agent = message("m", seq: 1)
        agent.kind = .agent
        XCTAssertTrue(agent.isAnswerable)
    }

    // MARK: Requests

    func testAReplyAndAForwardAskForWhatTheyMean() async throws {
        let server = RepliesServer()
        let client = AgentClient(transport: server, token: "t", signsIn: true)
        await server.hold(message("q", seq: 1, text: "ok?"))
        let reply = try await client.postMessage("c", id: "r", text: "yes", mentions: [], mentionsChannel: false, attachments: [], replyToId: "q", mutationId: "mu")
        XCTAssertEqual(reply.message.replyToId, "q")
        XCTAssertEqual(reply.referencedMessages.map(\.id), ["q"])
        _ = try await client.postMessage("c", id: "p", text: "plain", mentions: [], mentionsChannel: false, attachments: [], replyToId: nil, mutationId: "mv")
        _ = try await client.forwardMessage(.channel(channelId: "c", messageId: "q"), to: "d 1", id: "f", mutationId: "mw")
        _ = try await client.forwardMessage(.agent(agentId: "task", messageId: "q"), to: "d 1", id: "a", mutationId: "mx")
        let posts = await server.posts
        XCTAssertEqual(posts.map(\.channel), ["c", "c", "d%201", "d%201"])
        XCTAssertEqual(posts[3].body, .object(["id": .string("a"), "mutationId": .string("mx"), "forward": .object(["agentId": .string("task"), "messageId": .string("q")])]))
        XCTAssertEqual(posts[0].body, .object(["id": .string("r"), "text": .string("yes"), "mutationId": .string("mu"), "replyToId": .string("q")]))
        XCTAssertNil(posts[1].body["replyToId"])
        XCTAssertEqual(posts[2].body, .object(["id": .string("f"), "mutationId": .string("mw"), "forward": .object(["channelId": .string("c"), "messageId": .string("q")])]))
    }

    private static let stickerFile = #"{"digest":"sha256:s","name":"sticker.webp","mime":"image/webp","size":48211,"kind":"photo","photo":{"width":512,"height":480,"thumbhash":null,"preview":null},"sticker":{"description":"The mascot, celebrating","emoji":["🎉"],"stickerId":"s1","packId":"p1"},"animated":true}"#

    private func stickerMessage(_ id: String, seq: Int) throws -> MessagingWire.Message {
        var message = message(id, seq: seq, text: "")
        message.attachments = [try JSONDecoder().decode(MessagingWire.File.self, from: Data(Self.stickerFile.utf8))]
        return message
    }

    private var party: Sticker { Sticker(id: "s1", packId: "p1", emoji: ["🎉"], description: "The mascot, celebrating", image: .init(digest: "s", width: 512, height: 480, animated: true)) }

    // MARK: Stickers

    func testAStickerAnswersAMessageWithNothingElseBesideIt() async throws {
        let server = RepliesServer()
        let original = message("q", seq: 3, text: "Did it ship?")
        await server.hold(original)
        await server.page([message("a", seq: 80)])
        await server.pausePosts(true)
        let feed = ChannelFeed.standalone(channelId: "c", routes: AgentClient(transport: server, token: "t", signsIn: true))
        await feed.start()
        await settle(feed) { $0.loaded }
        await feed.send(id: "mine", text: "", mentions: [], sticker: party, replyTo: original)
        var state = await feed.current
        XCTAssertEqual(state.pending.first?.sticker, party)
        XCTAssertEqual(state.pending.first?.replyToId, "q")
        XCTAssertEqual(state.quoted("q")?.text, "Did it ship?")
        await server.pausePosts(false)
        state = await settle(feed) { $0.pending.isEmpty }
        XCTAssertEqual(state.messages.last?.replyToId, "q")
        let posts = await server.posts
        let post = try XCTUnwrap(posts.first)
        XCTAssertEqual(post.body, .object(["id": .string("mine"), "stickerId": .string("s1"), "replyToId": .string("q"), "mutationId": post.body["mutationId"] ?? .null]))
    }

    /// What it answers is gone: it goes again on its own, still a sticker.
    func testAStickerWhoseMessageWasDeletedGoesOnItsOwn() async throws {
        let server = RepliesServer()
        await server.hold(message("q", seq: 3, status: .deleted, version: "2"))
        await server.page([message("a", seq: 80)])
        let feed = ChannelFeed.standalone(channelId: "c", routes: AgentClient(transport: server, token: "t", signsIn: true))
        await feed.start()
        await settle(feed) { $0.loaded }
        await feed.send(id: "mine", text: "", mentions: [], sticker: party, replyTo: message("q", seq: 3))
        await settle(feed) { $0.pending.first?.replyDeleted == true }
        await feed.retry("mine")
        await settle(feed) { $0.pending.isEmpty }
        let posts = await server.posts
        XCTAssertEqual(posts.map { $0.body["stickerId"] }, [.string("s1"), .string("s1")])
        XCTAssertNil(posts.last?.body["replyToId"])
    }

    func testAForwardedStickerStaysOneInAChannelAndWithAnAgent() throws {
        let forward = MessageForward(try stickerMessage("q", seq: 3), isPublic: false)
        let landed = forward.landed(id: "f", in: "d", by: "me", at: 9)
        XCTAssertEqual(landed.attachments.first?.isSticker, true)
        XCTAssertEqual(landed.attachments.first?.animated, true)
        XCTAssertEqual(landed.forwardedFrom?.authorUserId, "olga")
        guard case .sticker(let media)? = forward.pieces.first, forward.pieces.count == 1 else { return XCTFail("\(forward.pieces)") }
        XCTAssertEqual(media.item.animated, true)
        XCTAssertEqual(media.item.sticker?.description, "The mascot, celebrating")
        XCTAssertEqual(media.origin?.channelId, "c", "read where it is until the server has it here")
    }

    /// A quote, a bar and the picker's line: its emoji and the word, never
    /// a file's name, its description, or nothing.
    func testAStickersOneLineIsItsEmojiAndTheWord() throws {
        let sticker = try stickerMessage("q", seq: 3)
        XCTAssertEqual(MessageExcerpt(sticker).words, "🎉 Sticker")
        XCTAssertEqual(MessageExcerpt.thumbnail(sticker)?.digest, "sha256:s")
    }

    // MARK: The lookup

    func testWhatRepliesAnswerStaysOutOfTheHistory() async throws {
        let server = RepliesServer()
        await server.page([message("r", seq: 80, replyTo: "q")], beside: [message("q", seq: 3, text: "ok?")])
        let feed = ChannelFeed.standalone(channelId: "c", routes: AgentClient(transport: server, token: "t", signsIn: true))
        await feed.start()
        let state = await settle(feed) { $0.loaded }
        XCTAssertEqual(state.messages.map(\.id), ["r"])
        XCTAssertEqual(state.quoted("q")?.text, "ok?")
        XCTAssertNil(state.quoted("gone"))
        XCTAssertEqual(MessagingRules.firstUnread(state.messages, readSeq: 0, me: "me"), "r")
    }

    func testAnEditAndADeletionReachTheQuoteThoughTheHistoryLacksIt() async throws {
        let server = RepliesServer()
        await server.page([message("r", seq: 80, replyTo: "q")], beside: [message("q", seq: 3, text: "ok?")])
        let feed = ChannelFeed.standalone(channelId: "c", routes: AgentClient(transport: server, token: "t", signsIn: true))
        await feed.start()
        await settle(feed) { $0.loaded }
        await feed.receive(try event("updated", message("q", seq: 3, text: "all good?", editedAt: 90, version: "2")))
        var state = await feed.current
        XCTAssertEqual(state.quoted("q")?.text, "all good?")
        await feed.receive(try event("updated", message("q", seq: 3, text: "stale", editedAt: 50, version: "1")))
        state = await feed.current
        XCTAssertEqual(state.quoted("q")?.text, "all good?", "an older copy never replaces a newer")
        await feed.receive(try event("updated", message("q", seq: 3, status: .deleted, version: "3")))
        state = await feed.current
        XCTAssertEqual(state.quoted("q")?.status, .deleted)
    }

    func testACreatedEventBringsWhatItAnswers() async throws {
        let server = RepliesServer()
        await server.page([message("a", seq: 80)])
        let feed = ChannelFeed.standalone(channelId: "c", routes: AgentClient(transport: server, token: "t", signsIn: true))
        await feed.start()
        await settle(feed) { $0.loaded }
        await feed.receive(try event("created", message("r", seq: 81, replyTo: "q"), beside: [message("q", seq: 3, text: "ok?")]))
        let state = await settle(feed) { $0.messages.count == 2 }
        XCTAssertEqual(state.messages.map(\.id), ["a", "r"])
        XCTAssertEqual(state.quoted("q")?.text, "ok?")
    }

    func testTheHistorysCopyWinsOverTheLookups() async throws {
        var state = ChannelFeed.State()
        state.messages = [message("q", seq: 3, text: "held")]
        state.referenced = ["q": message("q", seq: 3, text: "beside")]
        XCTAssertEqual(state.quoted("q")?.text, "held")
    }

    func testTheLookupIsKeptWithTheChannel() async throws {
        let keep = MemoryKeep()
        let server = RepliesServer()
        await server.page([message("r", seq: 80, replyTo: "q")], beside: [message("q", seq: 3, text: "ok?"), message("unasked", seq: 4)])
        let feed = ChannelFeed(channelId: "c", routes: AgentClient(transport: server, token: "t", signsIn: true), library: nil, keep: keep)
        await feed.start()
        await settle(feed) { $0.loaded }
        for _ in 0..<500 where await keep.values.isEmpty { try await Task.sleep(for: .milliseconds(10)) }

        let offline = ChannelFeed(channelId: "c", routes: AgentClient(transport: RepliesServer(down: true), token: "t", signsIn: true), library: nil, keep: keep)
        await offline.start()
        let state = await settle(offline) { $0.loaded && !$0.messages.isEmpty }
        XCTAssertEqual(state.messages.map(\.id), ["r"])
        XCTAssertEqual(state.quoted("q")?.text, "ok?")
        XCTAssertNil(state.quoted("unasked"), "only what the kept messages answer is kept")
    }

    // MARK: Sending

    func testAReplyShowsItsQuoteWhileItIsOnItsWayAndAfter() async throws {
        let server = RepliesServer()
        let original = message("q", seq: 3, text: "ok?")
        await server.hold(original)
        await server.page([message("a", seq: 80)])
        await server.pausePosts(true)
        let feed = ChannelFeed.standalone(channelId: "c", routes: AgentClient(transport: server, token: "t", signsIn: true))
        await feed.start()
        await settle(feed) { $0.loaded }
        await feed.send(id: "mine", text: "yes", mentions: [], replyTo: original)
        var state = await feed.current
        XCTAssertEqual(state.pending.first?.replyToId, "q")
        XCTAssertEqual(state.quoted("q")?.text, "ok?")
        await server.pausePosts(false)
        state = await settle(feed) { $0.pending.isEmpty }
        XCTAssertEqual(state.messages.last?.id, "mine")
        XCTAssertEqual(state.messages.last?.replyToId, "q")
    }

    func testAReplyToWhatWasDeletedWaitsWithItsWordsAndGoesOnItsOwn() async throws {
        let server = RepliesServer()
        let original = message("q", seq: 3, text: "ok?")
        await server.hold(message("q", seq: 3, status: .deleted, version: "2"))
        await server.page([message("a", seq: 80)])
        let feed = ChannelFeed.standalone(channelId: "c", routes: AgentClient(transport: server, token: "t", signsIn: true))
        await feed.start()
        await settle(feed) { $0.loaded }
        await feed.send(id: "mine", text: "yes", mentions: [], replyTo: original)
        var state = await settle(feed) { $0.pending.first?.failed == true }
        XCTAssertEqual(state.pending.first?.replyDeleted, true)
        XCTAssertEqual(state.pending.first?.text, "yes")
        await feed.retry("mine")
        state = await settle(feed) { $0.pending.isEmpty }
        XCTAssertEqual(state.messages.last?.id, "mine")
        XCTAssertNil(state.messages.last?.replyToId)
        let posts = await server.posts
        XCTAssertEqual(posts.count, 2)
        XCTAssertNotEqual(posts[0].body["mutationId"], posts[1].body["mutationId"], "a changed request is a new one")
    }

    func testAChannelsDraftKeepsWhatItAnswers() async {
        let drafts = Drafts(offline: nil)
        let original = message("q", seq: 3, text: "ok?")
        await drafts.keepChannel("c", text: "", mentions: [:], replyTo: original, at: 1)
        var kept = await drafts.channel("c")
        XCTAssertEqual(kept?.replyTo, original)
        await drafts.keepChannel("c", text: "yes", mentions: [:], at: 2)
        kept = await drafts.channel("c")
        XCTAssertEqual(kept?.text, "yes")
        XCTAssertNil(kept?.replyTo)
    }
}

/// A forward on its way: what was typed first as a message of its own, then
/// the message, once each however often they are tried.
final class MessageForwardTests: XCTestCase {
    private func original(_ status: MessagingWire.Message.Status = .active) -> MessagingWire.Message {
        .init(id: "q", channelId: "c", seq: 1, authorUserId: "olga", text: "news", status: status, createdAt: 1)
    }

    private func feed(_ server: RepliesServer) async -> ChannelFeed {
        let feed = ChannelFeed.standalone(channelId: "d", routes: AgentClient(transport: server, token: "t", signsIn: true))
        await feed.start()
        return feed
    }

    private func settled(_ feed: ChannelFeed, _ done: (ChannelFeed.State) -> Bool) async -> ChannelFeed.State {
        for _ in 0..<400 { if done(await feed.current) { break }; try? await Task.sleep(for: .milliseconds(5)) }
        return await feed.current
    }

    func testTheCommentGoesFirstAsAMessageOfItsOwn() async {
        let server = RepliesServer()
        await server.hold(original())
        let feed = await feed(server)
        await feed.send(id: "one", text: "look", mentions: [], forward: MessageForward(original(), isPublic: false))
        let state = await settled(feed) { $0.pending.isEmpty }
        XCTAssertTrue(state.pending.isEmpty)
        let posts = await server.posts
        XCTAssertEqual(posts.map { $0.body["text"]?.stringValue }, ["look", nil])
        XCTAssertEqual(posts[0].body["id"]?.stringValue, "one")
        XCTAssertNil(posts[0].body["forward"])
        XCTAssertEqual(posts[1].body["forward"], .object(["channelId": .string("c"), "messageId": .string("q")]))
        XCTAssertNotEqual(posts[1].body["id"], posts[0].body["id"])
    }

    func testWithNothingTypedItGoesAloneUnderTheSendsID() async {
        let server = RepliesServer()
        await server.hold(original())
        let feed = await feed(server)
        await feed.send(id: "one", text: "", mentions: [], forward: MessageForward(original(), isPublic: false))
        _ = await settled(feed) { $0.pending.isEmpty }
        let posts = await server.posts
        XCTAssertEqual(posts.map { $0.body["id"]?.stringValue }, ["one"])
        XCTAssertNotNil(posts.first?.body["forward"])
    }

    func testAForwardTriedAgainKeepsItsIDsAndNeverRepeatsTheComment() async {
        let server = RepliesServer()
        await server.hold(original())
        await server.refuseForwards(to: ["d"])
        let feed = await feed(server)
        await feed.send(id: "one", text: "look", mentions: [], forward: MessageForward(original(), isPublic: false))
        let failed = await settled(feed) { $0.pending.first?.failed == true }
        XCTAssertEqual(failed.pending.count, 1, "the comment is there")
        await server.refuseForwards(to: [])
        await feed.retry(failed.pending[0].id)
        _ = await settled(feed) { $0.pending.isEmpty }
        let posts = await server.posts
        XCTAssertEqual(posts.count, 3)
        XCTAssertEqual(posts[2].body, posts[1].body)
    }

    func testEmptyAndServiceForwardsDoNotBlockLaterSends() async {
        for code in ["empty", "service_message"] {
            let server = RepliesServer()
            await server.rejectForward(code)
            let feed = await feed(server)
            await feed.send(id: "one", text: "", mentions: [], forward: MessageForward(original(), isPublic: false))
            await feed.send(id: "two", text: "after", mentions: [])
            let state = await settled(feed) { $0.pending.isEmpty || $0.pending.first?.failed == true }
            XCTAssertTrue(state.pending.isEmpty, code)
            XCTAssertEqual(state.forwardRefusal, code == "empty" ? L.native_messaging_forwardEmpty : L.native_messaging_forwardService)
            XCTAssertEqual(state.messages.map(\.text), ["after"], code)
        }
    }

    func testUnfinishedForwardWaitsForRetryWithTheSameReference() async {
        let server = RepliesServer()
        await server.hold(original())
        await server.rejectForward("unfinished")
        let feed = await feed(server)
        await feed.send(id: "one", text: "", mentions: [], forward: MessageForward(original(), isPublic: false))
        let state = await settled(feed) { $0.pending.first?.failed == true }
        XCTAssertEqual(state.forwardRefusal, L.native_messaging_forwardUnfinished)
        XCTAssertEqual(state.pending.first?.forward?.source, .channel(channelId: "c", messageId: "q"))
        await feed.saidForwardDeleted()
        await server.rejectForward(nil)
        await feed.retry("one")
        let retried = await settled(feed) { $0.pending.isEmpty }
        XCTAssertNil(retried.forwardRefusal)
        XCTAssertEqual(retried.messages.map(\.text), ["news"])
        let posts = await server.posts
        XCTAssertEqual(posts.count, 2)
        XCTAssertEqual(posts.first?.body, posts.last?.body)
    }

    func testMissingForwardOrDestinationDoesNotClaimDeletion() async {
        let server = RepliesServer()
        let feed = await feed(server)
        await feed.send(id: "one", text: "", mentions: [], forward: MessageForward(original(), isPublic: false))
        let state = await settled(feed) { $0.forwardRefusal != nil }
        XCTAssertEqual(state.forwardRefusal, L.native_messaging_forwardUnavailable)
        XCTAssertFalse(state.forwardDeleted)
        XCTAssertTrue(state.pending.isEmpty)
    }

    func testADeletedMessageGoesSaysSoAndLeavesTheComment() async {
        let server = RepliesServer()
        await server.hold(original(.deleted))
        let feed = await feed(server)
        await feed.send(text: "look", mentions: [], forward: MessageForward(original(), isPublic: false))
        let state = await settled(feed) { $0.forwardDeleted }
        XCTAssertTrue(state.forwardDeleted)
        XCTAssertEqual(state.pending, [])
        XCTAssertEqual(state.messages.map(\.text), ["look"])
        await feed.saidForwardDeleted()
        let after = await feed.current
        XCTAssertFalse(after.forwardDeleted)
    }

    func testItLandsNamingWhoWroteItFirstAndOnlyAPublicChannel() {
        let landed = MessageForward(original(), isPublic: false).landed(id: "n", in: "d", by: "me", at: 9)
        XCTAssertEqual(landed.text, "news")
        XCTAssertEqual(landed.forwardedFrom, .init(authorUserId: "olga", createdAt: 1, origin: .channel(channelId: "c", messageId: original().id)))
        XCTAssertEqual(MessageForward(original(), isPublic: true).landed(id: "n", in: "d", by: "me", at: 9).forwardedFrom?.channelId, "c")
        let again = MessageForward(landed, isPublic: true).landed(id: "o", in: "e", by: "sam", at: 10)
        XCTAssertEqual(again.forwardedFrom, landed.forwardedFrom, "a forward of a forward names the first")
    }

    func testADraftHoldsOneForwardInAReplysPlaceAndKeepsItsWords() async {
        let drafts = Drafts(offline: nil)
        await drafts.keepChannel("d", text: "half", mentions: [:], replyTo: original(), at: 5)
        let forward = MessageForward(original(), isPublic: true)
        await drafts.attach(forward, toChannel: "d", at: 3)
        let draft = await drafts.channel("d")
        XCTAssertEqual(draft?.text, "half")
        XCTAssertNil(draft?.replyTo)
        XCTAssertEqual(draft?.forward, forward)
        XCTAssertEqual(draft?.updatedAt, 6)
    }
}

final class MessageExcerptTests: XCTestCase {
    private func message(_ text: String = "", agent: Bool = false, status: MessagingWire.Message.Status = .active, files: [(MessagingWire.File.Kind, String)] = [], embeds: [MessagingWire.Message.Embed] = []) throws -> MessagingWire.Message {
        let attachments = try files.map { kind, name in
            try JSONDecoder().decode(MessagingWire.File.self, from: Data(#"{"digest":"sha256:\#(name)","name":"\#(name)","mime":"x/y","size":1,"kind":"\#(kind.rawValue)"}"#.utf8))
        }
        return .init(id: "m", channelId: "c", seq: 1, authorUserId: "o", kind: agent ? .agent : .user, text: text, attachments: attachments, status: status, createdAt: 1,
                     agent: agent ? .init(agentId: "a", ownerUserId: "o") : nil, embeds: embeds)
    }

    func testWordsAreOneLineAndAPersonsMarksStay() throws {
        XCTAssertEqual(MessageExcerpt(try message("  one\n\n two  ")), .text("one two"))
        XCTAssertEqual(MessageExcerpt(try message("2 * 3 * 4 **not** bold")), .text("2 * 3 * 4 **not** bold"))
        XCTAssertEqual(MessageExcerpt(try message(String(repeating: "a", count: 900))), .text(String(repeating: "a", count: 200)))
    }

    func testAnAgentsMarkdownLosesItsMarks() throws {
        XCTAssertEqual(MessageExcerpt(try message("## Result\n- **Two** of [three](https://x.y) `ran`\n```swift\nlet a = 1\n```", agent: true)), .text("Result Two of three ran let a = 1"))
        var forwarded = try message("**Done**")
        forwarded.forwardedFrom = .init(authorUserId: "o", agent: .init(agentId: "a", ownerUserId: "o"))
        XCTAssertEqual(MessageExcerpt(forwarded), .text("Done"))
    }

    func testWithoutWordsItIsWhatItCarries() throws {
        XCTAssertEqual(MessageExcerpt(try message(files: [(.photo, "a.jpg")])), .photo)
        XCTAssertEqual(MessageExcerpt(try message(files: [(.video, "a.mov")])), .video)
        XCTAssertEqual(MessageExcerpt(try message(files: [(.document, "plan.pdf")])), .file("plan.pdf"))
        XCTAssertEqual(MessageExcerpt(try message(agent: true, embeds: [.space(id: "s", title: "Board")])), .card)
        XCTAssertEqual(MessageExcerpt(try message(status: .deleted)), .deleted)
        XCTAssertEqual(MessageExcerpt(try message("words", files: [(.photo, "a.jpg")])), .text("words"))
    }

    func testItsThumbnailIsItsFirstPictureOrRecording() throws {
        XCTAssertEqual(MessageExcerpt.thumbnail(try message(files: [(.document, "plan.pdf"), (.video, "a.mov")]))?.name, "a.mov")
        XCTAssertNil(MessageExcerpt.thumbnail(try message(files: [(.document, "plan.pdf")])))
    }
}

private actor MemoryKeep: MessagingKeep {
    var values: [String: JSONValue] = [:]
    func read(_ key: String) -> JSONValue? { values[key] }
    func write(_ key: String, _ value: JSONValue) { values[key] = value }
}

/// A channel server in memory, as the contract has it: a page to read, and
/// posts answered with the message they made.
private actor RepliesServer: AgentTransport {
    private let down: Bool
    private var newest: (messages: [MessagingWire.Message], beside: [MessagingWire.Message]) = ([], [])
    private var held: [String: MessagingWire.Message] = [:]
    private var refused: Set<String> = []
    private var forwardCode: String?
    func rejectForward(_ code: String?) { forwardCode = code }
    private var paused = false
    private var seq = 100
    private(set) var posts: [(channel: String, body: JSONValue)] = []

    init(down: Bool = false) { self.down = down }

    func page(_ messages: [MessagingWire.Message], beside: [MessagingWire.Message] = []) {
        newest = (messages, beside)
        for message in messages + beside { held[message.id] = message }
    }
    func hold(_ message: MessagingWire.Message) { held[message.id] = message }
    func refuseForwards(to channels: Set<String>) { refused = channels }
    func pausePosts(_ paused: Bool) { self.paused = paused }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        if down { throw AgentClientError.status(400, code: "down", message: nil) }
        let parts = path.split(separator: "?")[0].split(separator: "/").map(String.init)
        guard let at = parts.firstIndex(of: "channels"), parts.count > at + 2, parts[at + 2] == "messages" else { return try answer(404, .object(["code": .string("not_found")])) }
        let channel = parts[at + 1]
        guard method == "POST" else {
            let after = path.contains("afterSeq")
            return try answer(200, .object(["messages": encoded(after ? [] : newest.messages), "referencedMessages": encoded(after ? [] : newest.beside), "nextBeforeSeq": .null, "nextAfterSeq": .null, "cursor": .string("x")]))
        }
        while paused { try await Task.sleep(for: .milliseconds(5)) }
        let request = try JSONDecoder().decode(JSONValue.self, from: body ?? Data())
        posts.append((channel, request))
        seq += 1
        var made = MessagingWire.Message(id: request["id"]?.stringValue ?? "", channelId: channel, seq: seq, authorUserId: "me", text: request["text"]?.stringValue ?? "", createdAt: Double(seq))
        var beside: [MessagingWire.Message] = []
        if let target = request["replyToId"]?.stringValue {
            guard let original = held[target] else { return try answer(400, .object(["code": .string("bad_request")])) }
            guard original.status == .active else { return try answer(409, .object(["code": .string("reply_deleted")])) }
            made.replyToId = target
            beside = [original]
        }
        if let forward = request["forward"] {
            if let forwardCode { return try answer(409, .object(["code": .string(forwardCode)])) }
            if refused.contains(channel) { return try answer(403, .object(["code": .string("forbidden")])) }
            guard let original = held[forward["messageId"]?.stringValue ?? ""] else { return try answer(404, .object(["code": .string("not_found")])) }
            guard original.status == .active else { return try answer(409, .object(["code": .string("deleted")])) }
            made.text = original.text
            made.forwardedFrom = .init(authorUserId: original.authorUserId, createdAt: original.createdAt)
        }
        held[made.id] = made
        return try answer(201, .object(["message": try .decode(JSONEncoder().encode(made)), "referencedMessages": encoded(beside)]))
    }

    private func encoded(_ messages: [MessagingWire.Message]) -> JSONValue {
        .array(messages.compactMap { try? JSONValue.decode(JSONEncoder().encode($0)) })
    }

    private func answer(_ status: Int, _ body: JSONValue) throws -> HTTP1Response {
        HTTP1Response(status: status, body: try JSONEncoder().encode(body))
    }

    func close() {}
}
