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

    private func plan(_ item: ChatItem, references: References = References()) -> ChatRowPlan {
        var key = ChatPlanner.Key(width: 393, maxContentWidth: 10_000, environment: nil)
        key.references = references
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
        XCTAssertEqual(tap(open, in: line.frame), .openForwarded(.init(conversation: .channel("pub"), messageId: "m")))
        (from.channelId, from.messageId) = (nil, nil)
        let hidden = plan(try XCTUnwrap(items([message("f", seq: 1, text: "news", from: from)])["f"]))
        XCTAssertTrue(words(hidden).contains { $0.text == "Forwarded from Kirill" })
        XCTAssertFalse(hidden.hits.contains { if case .openForwarded = $0.action { true } else { false } })
    }

    /// Each reader sees the original's conversation as it is called now and opens it, or is
    /// told nothing of what they can't open.
    func testAForwardNamesAndOpensWhereItIsFromForWhoeverCanOpenIt() throws {
        var mine = References()
        mine.agents = ["task": .init(label: "Fix the login", agentId: "task"), "bot": .init(label: "Scout", agentId: "bot")]
        mine.agentsRead = ["shut": .private, "sub": .ready(title: "Read the logs")]
        mine.channels = ["pub": "general"]
        mine.chats = ["secret": .init(name: "founders", isDM: false), "dm": .init(name: "Olga Petrova", isDM: true), "group": .init(name: "Olga, Kirill", isDM: true)]
        func shown(_ origin: MessagingWire.Message.ForwardedOrigin, agent: Bool = false, name: String? = nil) throws -> (line: String?, opens: ChatRowAction?) {
            let from = MessagingWire.Message.ForwardedFrom(authorUserId: "olga", agent: agent ? .init(agentId: nil, ownerUserId: "olga", name: name) : nil, createdAt: 1, origin: origin)
            XCTAssertEqual(try JSONDecoder().decode(MessagingWire.Message.ForwardedFrom.self, from: JSONEncoder().encode(from)), from)
            let plan = plan(try XCTUnwrap(items([message("f", seq: 1, text: "news", from: from)])["f"]), references: mine)
            let line = words(plan).first { $0.text.hasPrefix("Forwarded") }
            return (line?.text, line.flatMap { tap(plan, in: $0.frame) })
        }
        func check(_ shown: (line: String?, opens: ChatRowAction?), _ line: String, _ opens: HappyLink.Message?, _ at: UInt = #line) {
            XCTAssertEqual(shown.line, line, line: at)
            if let opens { XCTAssertEqual(shown.opens, .openForwarded(opens), line: at) } else if case .openForwarded? = shown.opens { XCTFail("opens nothing", line: at) }
        }
        check(try shown(.task(agentId: "task", messageId: "m"), agent: true), "Forwarded from Fix the login", .init(conversation: .agent("task"), messageId: "m"))
        check(try shown(.task(agentId: "sub", messageId: "m"), agent: true), "Forwarded from Read the logs", .init(conversation: .agent("sub"), messageId: "m"))
        check(try shown(.task(agentId: "task", messageId: "m")), "Forwarded from Olga Petrova · Fix the login", .init(conversation: .agent("task"), messageId: "m"))
        check(try shown(.task(agentId: "shut", messageId: "m"), agent: true), "Forwarded from a task", nil)
        check(try shown(.task(agentId: "shut", messageId: "m")), "Forwarded from Olga Petrova", nil)
        check(try shown(.task(agentId: "unread", messageId: "m"), agent: true), "Forwarded from a task", nil)
        check(try shown(.agent(agentId: "bot", messageId: "m"), agent: true, name: "Scout"), "Forwarded from Scout", .init(conversation: .agent("bot"), messageId: "m"))
        check(try shown(.agent(agentId: "shut", messageId: "m"), agent: true, name: "Watcher"), "Forwarded from Watcher", nil)
        check(try shown(.agent(agentId: "shut", messageId: "m"), agent: true), "Forwarded from Happy (for Olga Petrova)", nil)
        check(try shown(.channel(channelId: "pub", messageId: "m")), "Forwarded from Olga Petrova in #general", .init(conversation: .channel("pub"), messageId: "m"))
        check(try shown(.channel(channelId: "secret", messageId: "m")), "Forwarded from Olga Petrova in #founders", .init(conversation: .channel("secret"), messageId: "m"))
        check(try shown(.channel(channelId: "other", messageId: "m")), "Forwarded from Olga Petrova", nil)
        check(try shown(.channel(channelId: "dm", messageId: "m")), "Forwarded from Olga Petrova", .init(conversation: .channel("dm"), messageId: "m"))
        check(try shown(.channel(channelId: "group", messageId: "m")), "Forwarded from Olga Petrova · Olga, Kirill", .init(conversation: .channel("group"), messageId: "m"))
    }

    func testAHeldPictureLiftsItsWholeMessage() throws {
        let alone = plan(try XCTUnwrap(items([message("p", seq: 1, text: "", files: [photo])])["p"]))
        XCTAssertNil(alone.selection)
        let hold = try XCTUnwrap(alone.hits.first { if case .openMedia = $0.action { true } else { false } })
        let lifted = alone.lifting(held: hold.frame)
        XCTAssertFalse(lifted.hasWords)
        XCTAssertTrue(lifted.frame.contains(hold.frame))
        let captioned = plan(try XCTUnwrap(items([message("c", seq: 1, text: "look", files: [photo])])["c"]))
        XCTAssertTrue(captioned.lifting(held: hold.frame).hasWords)
        let picture = try XCTUnwrap(Picture.all(in: [try XCTUnwrap(items([message("p", seq: 1, text: "", files: [photo])])["p"])]).first)
        XCTAssertEqual(picture.itemId, "p")
    }

    func testLargeForwardSurvivesCacheEncodingAndLaysOutThroughTheLastFile() throws {
        let text = String(repeating: "Annex one ", count: 9999) + "Last words"
        XCTAssertEqual(text.utf16.count, 100_000)
        let files = (1...12).map { MessagingWire.File(digest: "sha256:\($0)", name: "File-\($0).pdf", mime: "application/pdf", size: 12, kind: .document) }
        let from = MessagingWire.Message.ForwardedFrom(authorUserId: "olga", agent: .init(agentId: nil, ownerUserId: "olga"))
        let original = message("long", seq: 1, text: text, files: files, from: from)
        let cache = try JSONValue.decode(JSONEncoder().encode(original))
        let read = try JSONDecoder().decode(MessagingWire.Message.self, from: JSONEncoder().encode(cache))
        XCTAssertEqual(read, original)
        let row = try XCTUnwrap(items([read])["long"])
        XCTAssertEqual(row.pieces.filter { if case .file = $0 { true } else { false } }.count, 12)
        let rendered = words(plan(row))
        XCTAssertTrue(rendered.contains { $0.text.contains("Last words") })
        XCTAssertTrue(rendered.contains { $0.text.contains("File-12.pdf") })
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
        bar.show(.init(title: "Replying to Olga", words: "ok?", media: nil, close: "Cancel reply"))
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
}
#endif
