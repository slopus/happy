#if canImport(UIKit)
@testable import HappyCore
import HappyLayout
import UIKit
import XCTest
@testable import HappyUI

private struct StickersOffline: AgentTransport {
    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response { throw URLError(.notConnectedToInternet) }
    func close() async {}
}

/// Stickers as UIKit draws them: their rows, what a tap and a hold on one
/// do, the panel's sections and lines, the card without the capability.
@MainActor
final class StickerViewsTests: XCTestCase {
    private func sticker(_ id: String, pack: String? = "p", emoji: [String] = ["🎉"], animated: Bool = false) -> Sticker {
        Sticker(id: id, packId: pack, emoji: emoji, description: "Confetti \(id)", image: .init(digest: "d-\(id)", width: 512, height: 256, animated: animated))
    }

    private func item(_ media: [Media], role: ChatItem.Role = .user, author: String? = "steve") -> ChatItem {
        ChatItem(id: "m", role: role, pieces: media.map { .sticker($0) }, delivery: .sent, time: 1_796_413_500_000, author: author)
    }

    private func plan(_ item: ChatItem, messaging: Bool = true) -> ChatRowPlan {
        var key = ChatPlanner.Key(width: 393, maxContentWidth: 10_000, environment: nil)
        key.people = ChatPeople(me: "steve", names: ["steve": "Steve", "olga": "Olga"], marks: [:], showsAuthors: true, messaging: messaging)
        return ChatPlanner.plan(item, key: key, copied: nil, syntax: CodeSyntaxService())
    }

    private func drawn(_ plan: ChatRowPlan) -> [(sticker: ChatSticker, frame: CGRect)] {
        plan.items.compactMap { if case .sticker(let sticker, let frame) = $0 { (sticker, frame) } else { nil } }
    }

    // MARK: Rows

    func testTheReadersStickerIsAtTheRightWithNoBubble() throws {
        let plan = plan(item([sticker("a").media]))
        let one = try XCTUnwrap(drawn(plan).first)
        let picture = StickerLayout.picture(in: one.frame)
        // Its size is its image's, known before a byte of it.
        XCTAssertEqual(picture.size, StickerLayout.size(width: 512, height: 256))
        XCTAssertGreaterThan(picture.midX, 393 / 2)
        XCTAssertFalse(plan.items.contains { if case .box(let box) = $0 { box.radii != nil } else { false } }, "no bubble")
        XCTAssertTrue(plan.accessibilityLabel?.contains("Confetti a") == true)
    }

    func testAnotherPersonsStickerIsAtTheLeftUnderTheirName() throws {
        let plan = plan(item([sticker("a").media], author: "olga"))
        XCTAssertLessThan(StickerLayout.picture(in: try XCTUnwrap(drawn(plan).first).frame).midX, 393 / 2)
        XCTAssertTrue(plan.hits.contains { $0.action == .openPerson("olga") })
        XCTAssertTrue(plan.accessibilityLabel?.contains("Olga") == true)
    }

    func testAnAgentsStickerStandsInItsReply() throws {
        let plan = plan(item([sticker("a").media], role: .agent, author: nil), messaging: false)
        XCTAssertEqual(drawn(plan).count, 1)
        XCTAssertFalse(plan.items.contains { if case .media = $0 { true } else { false } }, "no photo tile")
        XCTAssertTrue(plan.hits.contains(where: \.hold))
    }

    /// Sent by a tool, it is the reply itself: no call's line over it, and
    /// its line among the turn's steps names no file.
    func testAStickerAToolSentHasNoLineOverIt() throws {
        let one = AgentWire.MediaItem(kind: "image", name: "sticker.webp", mimeType: "image/webp", size: 9, width: 512, height: 256, sticker: StickerMark(description: "Confetti", emoji: ["🎉"]))
        let json = #"{"type":"media","items":[\#(String(decoding: try JSONEncoder().encode(one), as: UTF8.self))]}"#
        let tool = ChatItem.Tool(name: "send_sticker", status: "completed", presentation: try JSONDecoder().decode(AgentWire.Presentation.self, from: Data(json.utf8)))
        let shown = plan(item([Media(toolCallId: "c", index: 0, item: one)], role: .tool(tool), author: nil), messaging: false)
        XCTAssertEqual(drawn(shown).count, 1)
        XCTAssertFalse(shown.items.contains { if case .toolLine = $0 { true } else { false } })
        XCTAssertEqual(ToolWords(tool).subject, "🎉")
    }

    /// Always use bubbles, the agent chat's default: the sticker a tool sent
    /// has no bubble and no line, starts where the bubbles do, ends the run
    /// of the one over it, and takes the face when it is the last thing sent.
    /// How the turn ended keeps its row, as no bubble says it.
    func testInABubbleChatAnAgentsStickerStandsAlone() async throws {
        let media = sticker("a").media
        let json = #"{"type":"media","items":[\#(String(decoding: try JSONEncoder().encode(media.item), as: UTF8.self))]}"#
        let tool = ChatItem.Tool(name: "send_sticker", status: "completed", presentation: try JSONDecoder().decode(AgentWire.Presentation.self, from: Data(json.utf8)))
        func item(_ id: String, _ role: ChatItem.Role, _ pieces: [ChatItem.Piece] = []) -> ChatItem {
            ChatItem(id: id, role: role, pieces: pieces, delivery: .sent, turn: "r", madeAt: 1_796_413_500_000)
        }
        let words = item("w", .agent, [.text("It is out.")]), sent = item("s", .tool(tool), [.sticker(media)])
        let end = item("e", .turnEnd(.init(reason: "completed", durationMs: 12_000, tools: 1, copyText: nil)))
        var key = ChatPlanner.Key(width: 393, maxContentWidth: ContentWidth.maxWidth, environment: nil, language: "en")
        key.bubbles = true
        key.agentFace = .happy
        func bubbles(_ plan: ChatRowPlan) -> [ChatBox] { plan.items.compactMap { if case .box(let box) = $0, box.radii != nil { box } else { nil } } }
        func hasFace(_ plan: ChatRowPlan) -> Bool { plan.items.contains { if case .face = $0 { true } else { false } } }

        let plans = await ChatPlanner(syntax: CodeSyntaxService()).plans([words, sent], key: key, copied: nil)
        XCTAssertEqual(plans.map(\.id), ["w", "s"])
        let shown = plans[1]
        let one = try XCTUnwrap(drawn(shown).first)
        XCTAssertTrue(bubbles(shown).isEmpty, "no bubble")
        XCTAssertFalse(shown.items.contains { if case .toolLine = $0 { true } else { false } }, "no call's line")
        let bubble = try XCTUnwrap(bubbles(plans[0]).first)
        XCTAssertEqual(StickerLayout.picture(in: one.frame).minX, bubble.frame.minX, accuracy: 0.01)
        XCTAssertEqual(bubble.radii, MessageLayout.Corners.run(own: false, opens: true, closes: true))
        XCTAssertEqual(plans.map(hasFace), [false, true])

        // Held, it lifts as itself, on the screen, with no words to copy.
        let held = try XCTUnwrap(shown.selection)
        XCTAssertFalse(held.hasWords)
        XCTAssertFalse(held.card)
        XCTAssertTrue(held.frame.contains(one.frame))
        XCTAssertTrue(CGRect(origin: .zero, size: shown.size).contains(held.frame))
        XCTAssertTrue(shown.hits.contains { $0.hold && $0.frame.contains(CGPoint(x: one.frame.midX, y: one.frame.midY)) })

        let ended = await ChatPlanner(syntax: CodeSyntaxService()).plans([words, sent, end], key: key, copied: nil)
        XCTAssertEqual(ended.map(\.id), ["w", "s", "e"])
        XCTAssertEqual(ended.map(hasFace), [false, false, true])
    }

    /// In an automation's chat its name is over the first of a run, a
    /// sticker too, and not over one after its words; its face is by the last.
    func testAnAutomationSignsItsStickers() async throws {
        let media = sticker("a").media
        let json = #"{"type":"media","items":[\#(String(decoding: try JSONEncoder().encode(media.item), as: UTF8.self))]}"#
        let tool = ChatItem.Tool(name: "send_sticker", status: "completed", presentation: try JSONDecoder().decode(AgentWire.Presentation.self, from: Data(json.utf8)))
        func item(_ id: String, _ role: ChatItem.Role, _ piece: ChatItem.Piece) -> ChatItem {
            ChatItem(id: id, role: role, pieces: [piece], delivery: .sent, madeAt: 1_796_413_500_000)
        }
        let items = [item("a", .agent, .text("Uploaded.")), item("b", .tool(tool), .sticker(media)), item("u", .user, .text("ok")),
                     item("c", .tool(tool), .sticker(media)), item("d", .agent, .text("Next."))]
        func plans(bubbles: Bool) async -> [ChatRowPlan] {
            var key = ChatPlanner.Key(width: 393, maxContentWidth: ContentWidth.maxWidth, environment: nil)
            key.bubbles = bubbles
            key.author = ChatAuthor(id: "auto", name: "Release Captain", mark: .placeholder(seed: "auto"))
            return await ChatPlanner(syntax: CodeSyntaxService()).plans(items, key: key, copied: nil)
        }
        func faces(_ plans: [ChatRowPlan]) -> [String] {
            plans.filter { $0.items.contains { if case .face(let face, _) = $0 { face.userId == "auto" } else { false } } }.map(\.id)
        }
        func named(_ plans: [ChatRowPlan]) -> [String] {
            plans.filter { $0.items.contains { if case .text(let text, _) = $0 { text.string.string == "Release Captain" } else { false } } }.map(\.id)
        }
        let wide = await plans(bubbles: true), plain = await plans(bubbles: false)
        XCTAssertEqual(named(wide), ["a", "c"])
        XCTAssertEqual(faces(wide), ["b", "d"])
        XCTAssertEqual(named(plain), ["a", "c"])
        XCTAssertEqual(faces(plain), ["a", "c"])
        for plans in [wide, plain] {
            XCTAssertEqual(plans.filter { !drawn($0).isEmpty }.map(\.id), ["b", "c"])
            XCTAssertTrue(plans[3].accessibilityLabel?.hasPrefix("Release Captain, ") == true)
        }
    }

    /// Shown with a picture by one call, it stands with the picture under
    /// the call's line, neither in a bubble.
    func testAStickerAmongATurnsPicturesStandsWithThem() async throws {
        let picture = Media(toolCallId: "c", index: 1, item: .init(kind: "image", name: "p.png", mimeType: "image/png", size: 9, width: 800, height: 500))
        let media = sticker("a").media
        let json = #"{"type":"media","items":[\#(String(decoding: try JSONEncoder().encode(media.item), as: UTF8.self))]}"#
        let tool = ChatItem.Tool(name: "show_file", status: "completed", presentation: try JSONDecoder().decode(AgentWire.Presentation.self, from: Data(json.utf8)))
        var key = ChatPlanner.Key(width: 393, maxContentWidth: ContentWidth.maxWidth, environment: nil)
        key.bubbles = true
        let row = ChatItem(id: "m", role: .tool(tool), pieces: [.gallery([picture], columns: 2), .sticker(media)], delivery: .sent, turn: "r")
        let plan = ChatPlanner.plan(row, key: key, copied: nil, syntax: CodeSyntaxService())
        let bubble = try XCTUnwrap(plan.items.lazy.compactMap { if case .box(let box) = $0, box.radii != nil { box.frame } else { nil } }.first)
        let shown = try XCTUnwrap(plan.items.lazy.compactMap { if case .media(_, let frame) = $0 { frame } else { nil } }.first)
        let sticker = StickerLayout.picture(in: try XCTUnwrap(drawn(plan).first).frame)
        XCTAssertGreaterThan(shown.minY, bubble.maxY)
        XCTAssertGreaterThan(sticker.minY, shown.maxY)
        XCTAssertGreaterThanOrEqual(sticker.minX, bubble.minX)
    }

    func testThePreviewStaysOverWhatCoversItsFoot() throws {
        let preview = StickerPreviewView(images: Images(client: AgentClient(transport: StickersOffline(), token: "test")))
        preview.frame = CGRect(x: 0, y: 0, width: 393, height: 852)
        preview.covered = 420
        preview.show(sticker("a"))
        for view in preview.subviews { XCTAssertLessThanOrEqual(view.frame.maxY, 852 - 420) }
    }

    func testOnlyOneThatMovesPlaysAgainOnATap() {
        let still = plan(item([sticker("a").media]))
        let moving = plan(item([sticker("a", animated: true).media]))
        func plays(_ plan: ChatRowPlan) -> Bool { plan.hits.contains { if case .playSticker = $0.action { true } else { false } } }
        XCTAssertFalse(plays(still))
        XCTAssertTrue(plays(moving))
    }

    /// What it answers, or where it came from, is a small bubble over it: a
    /// tap goes there, and VoiceOver reads it before the sticker.
    func testAStickersReplyAndForwardAreOverIt() throws {
        var reply = item([sticker("a", animated: true).media])
        reply.replyTo = .init(messageId: "q", author: "olga", text: "Did it ship?")
        let answered = plan(reply)
        let one = StickerLayout.picture(in: try XCTUnwrap(drawn(answered).first).frame)
        let quote = try XCTUnwrap(answered.hits.first { $0.action == .openReply(messageId: "q") })
        XCTAssertLessThan(quote.frame.maxY, one.minY)
        XCTAssertTrue(answered.accessibilityLabel?.contains("Did it ship?") == true)
        XCTAssertFalse(answered.items.contains { if case .box(let box) = $0 { box.radii != nil } else { false } }, "the sticker has no bubble")
        XCTAssertTrue(try XCTUnwrap(answered.selection).frame.contains(quote.frame), "they lift together")
        XCTAssertTrue(answered.hits.contains { if case .playSticker = $0.action { true } else { false } })

        var forward = item([sticker("a").media], author: "olga")
        forward.forwarded = .init(author: "steve", channelId: "pub", messageId: "o")
        let passed = plan(forward)
        XCTAssertEqual(drawn(passed).count, 1)
        XCTAssertTrue(passed.hits.contains { $0.action == .openForwarded(.init(conversation: .channel("pub"), messageId: "o")) })
        // One an agent wrote first is a sticker too, and so is one sent on to an agent.
        forward.forwarded = .init(author: "olga", byAgent: true)
        XCTAssertEqual(drawn(plan(forward)).count, 1)
        XCTAssertEqual(drawn(plan(forward, messaging: false)).count, 1)
    }

    /// Small beside a quote's words it stands whole: no crop, no ground.
    func testAQuotedStickersPictureIsNotCropped() {
        let small = ChatMedia.thumbnail(sticker("a").media)
        XCTAssertFalse(small.covers)
        XCTAssertNil(small.thumbhash)
        XCTAssertTrue(small.thumbnail)
        XCTAssertTrue(ChatMedia.thumbnail(Media(toolCallId: "", index: 0, item: .init(kind: "image", name: "p.png", mimeType: "image/png", size: 9, width: 8, height: 5))).covers)
    }

    func testAStickerHasNothingToCopyOrSelect() throws {
        XCTAssertFalse(try XCTUnwrap(plan(item([sticker("a").media])).selection).hasWords)
        XCTAssertFalse(try XCTUnwrap(plan(item([sticker("a").media], role: .agent, author: nil), messaging: false).selection).hasWords)
    }

    /// "View pack" goes by the pack a message names and nothing else.
    func testOnlyAMessageNamingAPackOffersIt() {
        XCTAssertEqual(plan(item([sticker("a").media])).stickerPack, "p")
        XCTAssertNil(plan(item([sticker("a", pack: nil).media])).stickerPack)
    }

    // MARK: The panel

    private func panel(_ shelf: StickerShelf, loaded: Bool = true, failed: Bool = false) -> StickerPanelView {
        let panel = StickerPanelView(images: Images(client: AgentClient(transport: StickersOffline(), token: "test")))
        panel.frame = CGRect(x: 0, y: 0, width: 393, height: 336)
        panel.show(StickerLibrary.State(loaded: loaded, failed: failed, shelf: shelf), chief: "Happy")
        panel.showsStickers = true
        panel.layoutIfNeeded()
        return panel
    }

    func testThePanelListsWhatWasUsedThenEachPack() {
        let own = StickerPack(id: "mine", kind: .personal, title: "Mine", stickers: [sticker("x", pack: "mine")])
        let catalog = StickerPack(id: "p", kind: .catalog, title: "Happy", stickers: [sticker("a"), sticker("b")])
        let panel = panel(StickerShelf(packs: [own, catalog], recent: [sticker("b")], serverRecent: [sticker("a")]))
        XCTAssertEqual(panel.stickers.shown.map(\.title), [Strings.Stickers.recent, Strings.Stickers.serverRecent, "Mine", "Happy"])
        XCTAssertNil(panel.stickers.footerText, "one with stickers of their own knows who makes them")
    }

    /// While a forward waits the panel has emoji alone, and the tab chosen
    /// is there again after.
    func testAForwardLeavesOnlyEmoji() throws {
        let panel = panel(StickerShelf(packs: [StickerPack(id: "p", kind: .catalog, title: "P", stickers: [sticker("x")])]))
        panel.offersStickers = false
        XCTAssertFalse(panel.showsStickers)
        XCTAssertTrue(panel.stickers.isHidden)
        XCTAssertTrue(panel.tabs.isHidden)
        XCTAssertFalse(panel.emoji.isHidden)
        panel.offersStickers = true
        XCTAssertTrue(panel.showsStickers)
        XCTAssertFalse(panel.tabs.isHidden)
    }

    func testAMemberWithNoneOfTheirOwnReadsWhoMakesThemBelowThePacks() {
        let panel = panel(StickerShelf(packs: [StickerPack(id: "p", kind: .catalog, title: "Happy", stickers: [sticker("a")])]))
        XCTAssertEqual(panel.stickers.shown.count, 1)
        XCTAssertEqual(panel.stickers.footerText, Strings.Stickers.assistant("Happy"))
    }

    func testAnEmptyPickerIsThatLineAlone() {
        let panel = panel(StickerShelf())
        XCTAssertTrue(panel.stickers.shown.isEmpty)
        XCTAssertEqual(panel.stickers.footerText, Strings.Stickers.assistant("Happy"))
        XCTAssertNil(self.panel(StickerShelf(), loaded: false).stickers.footerText, "nothing is claimed before it is read")
    }

    func testAPickedStickerIsToldOnce() {
        let panel = panel(StickerShelf(packs: [StickerPack(id: "p", kind: .catalog, title: "Happy", stickers: [sticker("a"), sticker("b")])]))
        var picked: [String] = []
        panel.onSticker = { picked.append($0.id) }
        let grid = panel.stickers
        grid.collectionView(grid.collection, didSelectItemAt: IndexPath(item: 1, section: 0))
        XCTAssertEqual(picked, ["b"])
    }

    // MARK: The card

    private func shown(_ view: UIView, _ identifier: String) -> UIView? {
        if view.isHidden || view.alpha == 0 { return nil }
        return view.accessibilityIdentifier == identifier ? view : view.subviews.lazy.compactMap { self.shown($0, identifier) }.first
    }

    func testTheSmileyComesWithTheCapabilityAlone() throws {
        func card(emoji: Bool) -> AgentInputCardView {
            var configuration = AgentInputCardConfiguration(placeholder: "Message")
            configuration.showsAdd = true
            configuration.showsEmoji = emoji
            let card = AgentInputCardView(configuration: configuration, metrics: .glass)
            card.frame = CGRect(x: 0, y: 0, width: 361, height: card.height(fitting: 361))
            card.layoutIfNeeded()
            return card
        }
        let (without, with) = (card(emoji: false), card(emoji: true))
        XCTAssertNil(shown(without, "composer-emoji"))
        XCTAssertNotNil(shown(with, "composer-emoji"))
        XCTAssertEqual(without.bounds.height, with.bounds.height)
    }
}
#endif
