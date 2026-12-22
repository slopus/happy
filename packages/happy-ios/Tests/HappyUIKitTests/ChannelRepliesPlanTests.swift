#if canImport(UIKit)
@testable import HappyCore
import HappyLayout
import HappyWire
import UIKit
import XCTest
@testable import HappyUI

/// Replies and forwards as a channel's rows: what `ChannelChat` makes of
/// the feed, and what `ChatPlanner` draws, opens and reads out.
@MainActor
final class ChannelRepliesPlanTests: XCTestCase {
    private let names = ["steve": "Steve", "olga": "Olga Petrova", "kirill": "Kirill"]

    private func message(_ id: String, seq: Int, author: String = "olga", text: String = "hi", replyTo: String? = nil, status: MessagingWire.Message.Status = .active,
                         files: [MessagingWire.File] = [], embeds: [MessagingWire.Message.Embed] = [], from: MessagingWire.Message.ForwardedFrom? = nil) -> MessagingWire.Message {
        .init(id: id, channelId: "c", seq: seq, authorUserId: author, text: text, attachments: files, status: status, createdAt: 1_796_413_500_000 + Double(seq) * 1000,
              replyToId: replyTo, embeds: embeds, forwardedFrom: from)
    }

    private var photo: MessagingWire.File {
        .init(digest: "sha256:p", name: "Hero.png", mime: "image/png", size: 10, kind: .photo, photo: .init(width: 160, height: 100, thumbhash: nil, preview: nil))
    }

    private func items(_ messages: [MessagingWire.Message], beside: [MessagingWire.Message] = [], pending: [ChannelFeed.Pending] = [], channels: [String: String] = [:]) -> [String: ChatItem] {
        var state = ChannelFeed.State()
        state.messages = messages
        state.pending = pending
        state.referenced = Dictionary(uniqueKeysWithValues: beside.map { ($0.id, $0) })
        return Dictionary(uniqueKeysWithValues: ChannelChat.items(state, me: "steve", firstUnread: nil, channels: channels).map { ($0.id, $0) })
    }

    private func plan(_ item: ChatItem) -> ChatRowPlan {
        var key = ChatPlanner.Key(width: 393, maxContentWidth: 10_000, environment: nil)
        key.people = ChatPeople(me: "steve", names: names, marks: [:], showsAuthors: true, messaging: true)
        return ChatPlanner.plan(item, key: key, copied: nil, syntax: CodeSyntaxService())
    }

    /// What a tap at `point` does, as `ChatPlanView.action(at:)` tells it.
    private func tap(_ plan: ChatRowPlan, in frame: CGRect) -> ChatRowAction? {
        plan.hits.first { !$0.hold && $0.frame.contains(CGPoint(x: frame.midX, y: frame.midY)) }?.action
    }

    private func words(_ plan: ChatRowPlan) -> [(text: String, frame: CGRect)] {
        plan.items.compactMap { if case .text(let layout, let frame) = $0 { (layout.string.string, frame) } else { nil } }
    }

    // MARK: What the feed makes

    func testAPersonsReplyQuotesWhatIsHeldOrBeside() throws {
        let items = items([message("a", seq: 5, text: "one\ntwo"), message("b", seq: 6, replyTo: "a"), message("c", seq: 7, replyTo: "far"), message("d", seq: 8, replyTo: "gone"), message("e", seq: 9, replyTo: "none")],
                          beside: [message("far", seq: 1, author: "kirill", text: "", files: [photo]), message("gone", seq: 2, status: .deleted)])
        XCTAssertEqual(items["b"]?.replyTo?.text, "one two")
        XCTAssertEqual(items["b"]?.replyTo?.author, "olga")
        XCTAssertEqual(items["c"]?.replyTo?.text, "Photo")
        XCTAssertEqual(items["c"]?.replyTo?.media?.key, "attachment/sha256:p")
        XCTAssertEqual(items["d"]?.replyTo?.deleted, true)
        XCTAssertEqual(items["e"]?.replyTo, .init(messageId: "none", author: nil, text: ""))
        XCTAssertNil(items["far"], "what is quoted is no row of its own")
    }

    func testAReplyOnItsWayShowsItsQuote() throws {
        var pending = ChannelFeed.Pending(id: "p", mutationId: "m", text: "yes", mentions: [], createdAt: 1_796_413_600_000)
        pending.replyToId = "a"
        let items = items([message("a", seq: 5, text: "ok?")], pending: [pending])
        XCTAssertEqual(items["p"]?.replyTo?.text, "ok?")
    }

    func testAForwardedMessageNamesItsChannelWhereItIsKnown() {
        let from = MessagingWire.Message.ForwardedFrom(authorUserId: "olga", createdAt: 1, channelId: "pub", messageId: "m")
        XCTAssertEqual(items([message("f", seq: 1, from: from)], channels: ["pub": "general"])["f"]?.forwarded?.channelName, "general")
        XCTAssertNil(items([message("f", seq: 1, from: from)])["f"]?.forwarded?.channelName)
    }

    // MARK: What is drawn

    func testATapOnTheQuoteGoesToWhatItQuotes() throws {
        let item = try XCTUnwrap(items([message("a", seq: 5, text: "ok?"), message("b", seq: 6, author: "steve", text: "yes", replyTo: "a")])["b"])
        let plan = plan(item)
        let quote = try XCTUnwrap(words(plan).first { $0.text == "ok?" })
        XCTAssertTrue(words(plan).contains { $0.text == "Olga Petrova" })
        XCTAssertEqual(tap(plan, in: quote.frame), .openReply(messageId: "a"))
        XCTAssertEqual(plan.accessibilityLabel?.contains("In reply to Olga Petrova: ok?"), true)
    }

    func testADeletedQuoteOpensNothing() throws {
        let item = try XCTUnwrap(items([message("b", seq: 6, text: "yes", replyTo: "a")], beside: [message("a", seq: 1, status: .deleted)])["b"])
        let plan = plan(item)
        XCTAssertTrue(words(plan).contains { $0.text == "Deleted message" })
        XCTAssertFalse(plan.hits.contains { if case .openReply = $0.action { true } else { false } })
    }

    func testAQuotesPictureIsNoElementOfItsOwn() throws {
        let item = try XCTUnwrap(items([message("b", seq: 6, text: "that one", replyTo: "a")], beside: [message("a", seq: 1, text: "", files: [photo])])["b"])
        let plan = plan(item)
        let media = plan.items.compactMap { if case .media(let media, _) = $0 { media } else { nil } }
        XCTAssertEqual(media.map(\.thumbnail), [true])
        let view = ChatPlanView()
        view.frame = CGRect(origin: .zero, size: plan.size)
        view.apply(plan)
        XCTAssertTrue(view.mediaViews.isEmpty)
    }

    func testTheForwardedLineOpensAPublicOriginalOnly() throws {
        var from = MessagingWire.Message.ForwardedFrom(authorUserId: "kirill", createdAt: 1, channelId: "pub", messageId: "m")
        let open = plan(try XCTUnwrap(items([message("f", seq: 1, text: "news", from: from)], channels: ["pub": "general"])["f"]))
        let line = try XCTUnwrap(words(open).first { $0.text == "Forwarded from Kirill in #general" })
        XCTAssertEqual(tap(open, in: line.frame), .openForwarded(channelId: "pub", messageId: "m"))
        (from.channelId, from.messageId) = (nil, nil)
        let hidden = plan(try XCTUnwrap(items([message("f", seq: 1, text: "news", from: from)])["f"]))
        XCTAssertTrue(words(hidden).contains { $0.text == "Forwarded from Kirill" })
        XCTAssertFalse(hidden.hits.contains { if case .openForwarded = $0.action { true } else { false } })
    }

    func testAForwardOfHappysKeepsItsMarkdownInTheForwardersBubble() throws {
        let from = MessagingWire.Message.ForwardedFrom(authorUserId: "olga", agent: .init(agentId: "a", ownerUserId: "olga"), createdAt: 1)
        for author in ["steve", "kirill"] {
            let plan = plan(try XCTUnwrap(items([message("f", seq: 1, author: author, text: "**Done**", from: from)])["f"]))
            let words = words(plan).map(\.text)
            XCTAssertTrue(words.contains("Forwarded from Happy (for Olga Petrova)"))
            XCTAssertTrue(words.contains("Done"), "\(words)")
            XCTAssertEqual(words.contains("Kirill"), author == "kirill")
            XCTAssertEqual(plan.fromAnotherPerson, author == "kirill")
            let bubble = try XCTUnwrap(plan.items.compactMap { if case .box(let box) = $0, box.radii != nil { box.frame } else { nil } }.first)
            XCTAssertEqual(bubble.midX > 393 / 2, author == "steve")
        }
    }

    // MARK: The bar and the picker

    func testTheReplyBarReadsAsOneAndCloses() throws {
        let bar = ComposerReplyBar()
        var closed = false
        bar.onClose = { closed = true }
        bar.show(.init(title: "Replying to Olga", words: "ok?", media: nil))
        bar.frame = CGRect(origin: .zero, size: bar.layout(width: 358).size)
        bar.layoutIfNeeded()
        let elements = try XCTUnwrap(bar.accessibilityElements)
        XCTAssertEqual((elements.first as? UIAccessibilityElement)?.accessibilityLabel, "Replying to Olga, ok?")
        let close = try XCTUnwrap(elements.last as? UIButton)
        XCTAssertEqual(close.accessibilityLabel, "Cancel reply")
        XCTAssertGreaterThanOrEqual(close.frame.width, 44)
        close.sendActions(for: .primaryActionTriggered)
        XCTAssertTrue(closed)
    }

    func testThePickerListsWhereTheReaderIsAndNeedsAPick() async throws {
        let library = MessagingLibrary(routes: AgentClient(transport: PickerServer(), token: "t", signsIn: true), keep: nil)
        await library.start()
        let picker = ForwardViewController(library: library, me: "steve", source: .init(channelId: "c", messageId: "m"))
        picker.loadViewIfNeeded()
        for _ in 0..<300 where picker.shownRow("chat-c") == nil { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(picker.shownRowIDs, [["message"], ["chat-d", "chat-c"]], "the latest first, the archived one left out")
        let send = try XCTUnwrap(picker.navigationItem.rightBarButtonItem)
        XCTAssertFalse(send.isEnabled)
        picker.shownRow("chat-c")?.toggled?(true)
        XCTAssertTrue(send.isEnabled)
        XCTAssertEqual(picker.chosen, ["c"])
    }
}

/// Three channels, one of them archived.
private actor PickerServer: AgentTransport {
    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        func joined(_ id: String, at: Double, archived: Bool = false) -> MessagingWire.JoinedChannel {
            .init(channel: .init(id: id, kind: .channel, name: "team-\(id)", visibility: .public, createdBy: "steve", archivedAt: archived ? 1 : nil, lastMessageAt: at, version: "v"),
                  membership: .init(notify: .all), read: .init(readSeq: 0, lastSeq: 0))
        }
        guard path == "/v0/messaging/channels" else { return HTTP1Response(status: 404, body: Data("{}".utf8)) }
        let channels = String(decoding: try JSONEncoder().encode([joined("c", at: 1), joined("d", at: 5), joined("x", at: 9, archived: true)]), as: UTF8.self)
        return HTTP1Response(status: 200, body: Data(#"{"channels":\#(channels),"cursor":"x"}"#.utf8))
    }

    func close() {}
}
#endif
