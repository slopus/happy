import Foundation
import HappyTestSupport
import HappyWire
import XCTest
@testable import HappyCore

final class AgentMessageForwardTests: XCTestCase {
    func testPreviewDigestsNeverCollideOrExposeSourceIDs() throws {
        let photo = GenUIPicture(file: "media/0", index: 0, mimeType: "image/png")
        var keys = Set<String>()
        for source in ["private-one", "private-two"] {
            let row = ChatItem(id: source, role: .agent, pieces: [
                .picture(id: source, mimeType: "image/png", data: Data()),
                .genUI(toolCallId: source, document: .init(fallback: "image", root: nil, elements: [:]), pictures: [photo.file: photo]),
            ], delivery: .sent)
            let forward = try XCTUnwrap(MessageForward(row, in: [row], agentId: source))
            guard case .genui(_, let images)? = forward.message.embeds.first else { return XCTFail("no card") }
            for digest in forward.message.attachments.map(\.digest) + images.map(\.digest) {
                XCTAssertTrue(keys.insert(digest).inserted, "duplicate preview key: \(digest)")
                XCTAssertFalse(digest.contains(source))
                XCTAssertTrue(MessageForward.isPreviewDigest(digest))
            }
        }
        XCTAssertEqual(keys.count, 4)
        XCTAssertTrue(MessageForward.isPreviewDigest("preview-0"))
        XCTAssertFalse(MessageForward.isPreviewDigest("sha256:abc"))
    }

    func testExactlyOneSourceAndOldDrafts() throws {
        let decoder = JSONDecoder()
        let old = #"{"message":{"channelId":"c","id":"m","seq":1,"text":"hello"},"isPublic":true}"#
        let draft = try decoder.decode(MessageForward.self, from: Data(old.utf8))
        XCTAssertEqual(draft.source, .channel(channelId: "c", messageId: "m"))
        for invalid in [#"{"messageId":"m"}"#, #"{"messageId":"m","channelId":"c","agentId":"a"}"#] {
            XCTAssertThrowsError(try decoder.decode(MessagingWire.ForwardSource.self, from: Data(invalid.utf8)))
        }
        let row = ChatItem(id: "m/3", role: .agent, pieces: [.text("done")], delivery: .sent)
        let forward = try XCTUnwrap(MessageForward(row, in: [row], agentId: "a", ownerUserId: "u", agentName: "Scout"))
        XCTAssertEqual(forward.source, .agent(agentId: "a", messageId: "m"))
        XCTAssertEqual(try decoder.decode(MessageForward.self, from: JSONEncoder().encode(forward)), forward)
        XCTAssertEqual(forward.author.agentName, "Scout")
        let landed = forward.landed(id: "posted", in: "target", by: "reader", at: 1)
        XCTAssertEqual(landed.forwardedFrom, .init(authorUserId: "u", agent: .init(ownerUserId: "u", name: "Scout"), origin: .agent(agentId: "a", messageId: "m")))
        XCTAssertEqual(landed.mentions, [])
        XCTAssertFalse(landed.summonsHappy)
    }

    func testHiddenAgentStillNamedAsAgentAndUnknownAuthorIsAccepted() throws {
        for extra in ["", #", "agentId":"", "name":"""#, #", "agentId":null, "name":null"#, #", "name":"Scout""#] {
            let json = #"{"authorUserId":"unknown","agent":{"ownerUserId":"unknown"\#(extra)},"channelId":null,"messageId":null}"#
            let from = try JSONDecoder().decode(MessagingWire.Message.ForwardedFrom.self, from: Data(json.utf8))
            let header = ChatItem.Forwarded(from)
            XCTAssertTrue(header.byAgent)
            XCTAssertNil(from.agent?.agentId)
            XCTAssertEqual(header.agentName, extra.contains("Scout") ? "Scout" : nil)
        }
    }

    func testOnlyShownPiecesAcrossSegmentsAndNoPrivateState() throws {
        let first = ChatItem(id: "m", role: .agent, pieces: [.text("before")], delivery: .sent)
        let thought = ChatItem(id: "m/1:thinking", role: .thinking, pieces: [.text("hidden reason")], delivery: .sent)
        let tool = ChatItem.Tool(name: "present", status: "completed", arguments: .string("hidden arguments"), result: .string("hidden result"))
        let media = Media(toolCallId: "hidden call", index: 0, item: .init(kind: "document", name: "shown.pdf", mimeType: "application/pdf"))
        var card = ChatItem(id: "hidden call", role: .tool(tool), pieces: [.file(media), .artifact(.init(id: "a", version: 1, type: "html", title: "page", followsLatest: false)),
            .space(id: "s", title: "place"), .genUI(toolCallId: "hidden call", document: .init(fallback: "visible", root: nil, elements: [:]))], delivery: .sent)
        card.presentationMessageId = "m"
        let last = ChatItem(id: "m/3", role: .agent, pieces: [.text("after")], delivery: .sent)
        let rows = [first, thought, card, last]
        let forward = try XCTUnwrap(MessageForward(card, in: rows, agentId: "task", ownerUserId: "u"))
        XCTAssertEqual(forward.source, .agent(agentId: "task", messageId: "m"))
        XCTAssertEqual(forward.message.text, "before\n\nafter")
        XCTAssertEqual(forward.message.attachments.map(\.name), ["shown.pdf"])
        XCTAssertEqual(forward.message.embeds.count, 3)
        XCTAssertEqual(forward.pieces.count, 5)
        XCTAssertFalse(String(decoding: try JSONEncoder().encode(forward), as: UTF8.self).contains("hidden"))
        XCTAssertNil(MessageForward(thought, in: rows, agentId: "task"))
        XCTAssertNil(forward.author.agentName)
        XCTAssertTrue(forward.author.byAgent)
    }

    func testCannotForwardEmptyLocalServiceDeletedOrUnfinishedRows() {
        var row = ChatItem(id: "m", role: .user, pieces: [.text("hello")], delivery: .sending)
        XCTAssertNil(row.forwardMessageId)
        row.delivery = .sent
        row.unfinished = true
        XCTAssertNil(row.forwardMessageId)
        row.unfinished = false
        row.deleted = true
        XCTAssertNil(row.forwardMessageId)
        row.deleted = false
        row.pieces = [.text(" \n")]
        XCTAssertNil(MessageForward(row, in: [row], agentId: "a"))
        row.role = .divider("service")
        XCTAssertNil(row.forwardMessageId)
        row.role = .tool(.init(name: "read", status: "completed"))
        row.pieces = []
        XCTAssertNil(row.forwardMessageId)
        XCTAssertTrue(MessageForward.isRefused(.status(409, code: "empty", message: nil)))
        XCTAssertTrue(MessageForward.isRefused(.status(409, code: "unfinished", message: nil)))
    }

    func testForwardOfAForwardPreservesFirstAuthorUnlessCommented() throws {
        var quote = ChatItem(id: "m", role: .user, pieces: [.text("original")], delivery: .sent, author: "sender")
        quote.forwarded = .init(author: "first", byAgent: true, agentName: "Scout")
        let bare = try XCTUnwrap(MessageForward(quote, in: [quote], agentId: "task"))
        XCTAssertEqual(bare.author.userId, "first")
        XCTAssertEqual(bare.author.agentName, "Scout")
        quote.id = "m/forward"
        let comment = ChatItem(id: "m", role: .user, pieces: [.text("comment")], delivery: .sent, author: "sender")
        let again = try XCTUnwrap(MessageForward(quote, in: [quote, comment], agentId: "task"))
        XCTAssertEqual(again.author.userId, "sender")
        XCTAssertFalse(again.author.byAgent)
        XCTAssertTrue(again.message.text.hasPrefix("comment"))
        XCTAssertTrue(again.message.text.contains("Scout"))
        XCTAssertTrue(again.message.text.hasSuffix("original"))
    }

    func testOnlyCompletedVisibleAutomatonRepliesUseEnclosingMessageID() throws {
        let privateRow = ChatItem(id: "m", role: .agent, pieces: [.text("private")], delivery: .sent)
        func reply(_ text: String, _ status: String) -> ChatItem {
            let tool = ChatItem.Tool(name: "automaton_reply", status: status, arguments: .object(["text": .string(text)]))
            var row = ChatItem(id: "tool-\(text)", role: .tool(tool), pieces: [], delivery: .sent)
            row.presentationMessageId = "m"
            return row
        }
        let rows = AutomatonTranscript.shown([privateRow, reply("first", "completed"), reply("second", "completed"), reply("private", "running")])
        XCTAssertEqual(rows.map(\.enclosingMessageId), ["m", "m", "m"])
        let forward = try XCTUnwrap(MessageForward(rows[0], in: rows, agentId: "a"))
        XCTAssertEqual(forward.source.messageId, "m")
        XCTAssertEqual(forward.message.text, "first\n\nsecond")
        XCTAssertNil(rows.last?.forwardMessageId)
    }

    func testSkipReadMediaAndNonPublishingSpaceCalls() throws {
        func space(_ name: String, _ title: String) -> ChatItem {
            let tool = ChatItem.Tool(name: name, status: "completed", result: .object(["space": .object(["id": .string("s"), "title": .string(title)])]))
            var row = ChatItem(id: name, role: .tool(tool), pieces: [], delivery: .sent)
            row.presentationMessageId = "m"
            return row
        }
        var presentation = AgentWire.Presentation(type: "media")
        presentation.read = true
        let tool = ChatItem.Tool(name: "read", status: "completed", presentation: presentation)
        var read = ChatItem(id: "read", role: .tool(tool), pieces: [.picture(id: "p", mimeType: "image/png", data: Data())], delivery: .sent)
        read.presentationMessageId = "m"
        let rows = [space("create_space", "first"), read, space("publish_space", "published"), space("read_space", "excluded")]
        let forward = try XCTUnwrap(MessageForward(rows[0], in: rows, agentId: "a"))
        XCTAssertEqual(forward.message.embeds, [.space(id: "s", title: "published")])
        XCTAssertTrue(forward.message.attachments.isEmpty)
        XCTAssertNil(read.forwardMessageId)
        XCTAssertNil(rows.last?.forwardMessageId)
    }

    func testQuoteFilesComeLastAndBlankLinesAreQuoted() throws {
        func file(_ name: String) -> ChatItem.Piece {
            .file(.init(toolCallId: "", index: 0, item: .init(kind: "document", name: name, mimeType: "application/pdf")))
        }
        var quote = ChatItem(id: "m/forward", role: .user, pieces: [.text("First\n\nLast"), file("1"), file("2")], delivery: .sent)
        quote.forwarded = .init(author: "ann")
        let comment = ChatItem(id: "m", role: .user, pieces: [.text("Question?"), file("own")], delivery: .sent, author: "sender")
        let forward = try XCTUnwrap(MessageForward(comment, in: [quote, comment], agentId: "a", name: { _ in "Ann Lee" }))
        XCTAssertEqual(forward.message.text, "Question?\n\nForwarded from Ann Lee, with 2 files:\n> First\n> \n> Last")
        XCTAssertEqual(forward.message.attachments.map(\.name), ["own", "1", "2"])
    }

    func testForwardedCardPicturesUseDestinationAttachmentsAndNoFraming() throws {
        let json = #"{"from":{"authorUserId":"u"},"text":"","blocks":1,"embeds":[{"type":"genui","document":{"genuiRender":1,"fallback":"hello"},"media":[{"index":0,"digest":"sha256:abc"}]},{"type":"future"}]}"#
        let metadata = try JSONDecoder().decode(AgentWire.ForwardedMessage.self, from: Data(json.utf8))
        let cards = MessageForward.embeds(metadata.embeds, messageId: "m", inAgent: true)
        guard case .genUI(_, _, let pictures, _, _)? = cards.first else { return XCTFail("missing card") }
        XCTAssertEqual(pictures["media/0"]?.digest, "abc")
        XCTAssertEqual(cards.count, 1)
    }

    func testSendCarriesOnlyAgentReferenceAndComment() async throws {
        let server = SlashServer(catalog: [], invoke: .status(500))
        let client = AgentClient(transport: server, token: "t")
        try await client.sendMessage("dest", id: "send", text: "comment", images: [], forward: .agent(agentId: "task", messageId: "m"), mode: nil)
        let sends = await server.sends
        XCTAssertEqual(sends.first?["forward"], .object(["agentId": .string("task"), "messageId": .string("m")]))
        XCTAssertNil(sends.first?["content"])
    }
}
