import Foundation
@testable import HappyCore
import HappyTestSupport
import HappyWire
import XCTest

final class StickersTests: XCTestCase {
    private func sticker(_ id: String, pack: String? = "p", emoji: [String] = ["🎉"], _ description: String = "A mascot", animated: Bool = false) -> Sticker {
        Sticker(id: id, packId: pack, emoji: emoji, description: description, image: .init(digest: "d-\(id)", width: 512, height: 480, thumbhash: "aa", size: 10, animated: animated))
    }

    private func message(_ content: String, role: String = "user") throws -> AgentWire.Message {
        let fields = role == "user" ? #""status":"accepted","delivery":"steer","mode":null,"runId":"r","# : ""
        return try JSONDecoder().decode(AgentWire.Message.self, from: Data(#"{"id":"m","createdAt":1,"role":"\#(role)",\#(fields)"metadata":{},"content":[\#(content)]}"#.utf8))
    }

    private let block = #"{"type":"file","attachment":"ab","name":"party.webp","mimeType":"image/webp","size":48211,"kind":"image","width":512,"height":480,"thumbhash":"aa","animated":true,"sticker":{"description":"Confetti","emoji":["🎉"],"stickerId":"s1","packId":"p1"}}"#

    // MARK: Reading

    func testAStickerIsAFileWithItsMark() throws {
        let read = try message(block)
        XCTAssertNil(read.unreadable)
        guard case .file(let file) = try XCTUnwrap(read.content.first) else { return XCTFail("not a file") }
        XCTAssertEqual(file.sticker, StickerMark(description: "Confetti", emoji: ["🎉"], stickerId: "s1", packId: "p1"))
        XCTAssertEqual(file.animated, true)
        XCTAssertTrue(file.item.isSticker)
    }

    func testAStickerThisAppCannotReadIsAPicture() throws {
        for mark in [#""?""#, "{}", #"{"description":7}"#, "null", "[]"] {
            let read = try message(#"{"type":"file","attachment":"ab","name":"a.webp","kind":"image","width":5,"height":4,"sticker":\#(mark)}"#)
            XCTAssertNil(read.unreadable, mark)
            guard case .file(let file) = try XCTUnwrap(read.content.first) else { return XCTFail(mark) }
            XCTAssertFalse(file.item.isSticker, mark)
        }
        // Without its size there is no place to make for it before its bytes come.
        guard case .file(let unsized) = try message(#"{"type":"file","attachment":"ab","name":"a.webp","kind":"image","sticker":{"description":"x"}}"#).content[0] else { return XCTFail("not a file") }
        XCTAssertFalse(unsized.item.isSticker)
    }

    func testAMarkIsWrittenAsItWasRead() throws {
        let mark = StickerMark(description: "x", emoji: ["🎉", "🥳"], stickerId: nil, packId: nil)
        let data = try JSONEncoder().encode(mark)
        XCTAssertEqual(try JSONDecoder().decode(StickerMark.self, from: data), mark)
        XCTAssertFalse(String(decoding: data, as: UTF8.self).contains("packId"))
    }

    func testTheShelfReadsWhatItCanAndDropsTheRest() throws {
        let json = #"""
        {"available":true,"packs":[{"id":"p1","kind":"catalog","title":"Happy","added":true,"version":3,"stickers":[
            {"id":"a","packId":"p1","emoji":["🎉"],"description":"x","image":{"digest":"sha256:ff","url":"/v0/stickers/images/ff","width":512,"height":256,"thumbhash":"t","size":9,"animated":true,"durationMs":900}},
            {"id":"broken","emoji":[],"description":"no image"},
            {"id":"flat","emoji":[],"description":"","image":{"digest":"aa","width":0,"height":3}}]},
          {"id":"p2","kind":"tomorrow","title":"New"}],
         "recent":[{"id":"a","emoji":["🎉"],"description":"x","image":{"digest":"ff","width":512,"height":256}}],"serverRecent":[]}
        """#
        let shelf = try JSONDecoder().decode(StickerShelf.self, from: Data(json.utf8))
        XCTAssertTrue(shelf.available)
        XCTAssertEqual(shelf.packs.map(\.kind), [.catalog, .catalog])
        XCTAssertEqual(shelf.packs[0].stickers.map(\.id), ["a"])
        XCTAssertEqual(shelf.packs[0].stickers[0].image.digest, "ff")
        XCTAssertTrue(shelf.packs[0].stickers[0].image.animated)
        XCTAssertEqual(shelf.recent.count, 1)
        XCTAssertFalse(shelf.hasOwn)
    }

    // MARK: In a conversation

    /// The rows one message is drawn as.
    private func rows(_ content: String, role: String) async throws -> [ChatItem] {
        let blocks = try XCTUnwrap(JSONValue.decode(Data("[\(content)]".utf8)).arrayValue)
        let run: JSONValue = .object(["id": .string("r"), "status": .string("completed"), "startedAt": .number(1), "endedAt": .number(2), "reason": .string("completed"),
                                      "messages": .array([TurnServer.message("m", role: role, content: blocks)])])
        let client = AgentClient(transport: TurnServer(runs: [run]), token: "t")
        let engine = SyncEngine(client: client, directory: TestScratch.directory.appendingPathComponent(UUID().uuidString))
        let conversation = Conversation(client: client, store: engine.spaces, agentId: "a")
        var updates = conversation.updates.makeAsyncIterator()
        await conversation.start()
        while let snapshot = await updates.next() {
            if snapshot.loaded, !snapshot.items.isEmpty { await conversation.stop(); await engine.stop(); return snapshot.items.filter { !$0.pieces.isEmpty } }
        }
        return []
    }

    func testStickersOfOneMessageStayApart() async throws {
        let items = try await rows("\(block),\(block)", role: "user")
        XCTAssertEqual(items.flatMap(\.pieces).count, 2)
        for piece in items.flatMap(\.pieces) { guard case .sticker = piece else { return XCTFail("\(piece)") } }
        XCTAssertTrue(Shared.of(items: items).isEmpty)
    }

    func testAnAgentsStickerIsOneOfItsToolsMedia() async throws {
        let sticker = #"{"kind":"image","name":"s.webp","mimeType":"image/webp","size":9,"width":512,"height":480,"thumbhash":"aa","animated":true,"sticker":{"description":"Confetti","emoji":["🎉"]}}"#
        let picture = #"{"kind":"image","name":"s.png","mimeType":"image/png","size":9,"width":512,"height":480,"thumbhash":"aa"}"#
        let items = try await rows(#"{"type":"tool_call","id":"c","name":"send_sticker","status":"completed","arguments":{},"presentation":{"type":"media","items":[\#(picture),\#(sticker)]}}"#, role: "agent")
        let shown = items.flatMap(\.pieces)
        XCTAssertEqual(shown.count, 2)
        guard case .gallery(let gallery, _) = shown[0], case .sticker(let media) = shown[1] else { return XCTFail("\(shown)") }
        XCTAssertEqual(gallery.count, 1)
        // Its bytes are asked for by its own place in the call.
        XCTAssertEqual(media.index, 1)
        XCTAssertEqual(media.toolCallId, "c")
    }

    // MARK: Sending

    private actor Recorder: AgentTransport {
        var all: [(method: String, path: String, body: JSONValue?)] = []

        func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) throws -> HTTP1Response {
            all.append((method, path, body.flatMap { try? JSONValue.decode($0) }))
            return HTTP1Response(status: 200, body: Data("{}".utf8))
        }

        func close() {}
    }

    func testAnAgentIsSentTheStickerAndNothingElse() async throws {
        let transport = Recorder()
        let client = AgentClient(transport: transport, token: "t")
        let mode = AgentWire.Mode(providerId: "claude", modelId: "opus", effort: "medium", serviceTier: nil, permissionMode: "auto")
        try await client.deliverMessage(QueuedMessage(id: "m", agentID: "agent", text: "", pictures: [], mode: mode, sticker: sticker("s1"))) { _ in }
        let sent = await transport.all
        let send = try XCTUnwrap(sent.first { $0.path == "/v0/agents/agent/send" })
        XCTAssertEqual(send.body?["content"], .array([.object(["type": .string("sticker"), "stickerId": .string("s1")])]))
        XCTAssertEqual(send.body?["text"], .string(""))
        XCTAssertEqual(send.body?["id"], .string("m"))
    }

    /// Drawn at once as the sticker it is, its size and words the picker's.
    func testAStickerShowsBeforeItIsTaken() async throws {
        let transport = Recorder()
        let client = AgentClient(transport: transport, token: "t")
        let conversation = Conversation(client: client, store: Store(client: client), agentId: "a")
        var updates = conversation.updates.makeAsyncIterator()
        await conversation.setMode(AgentWire.Mode(providerId: "claude", modelId: "opus", effort: "medium", serviceTier: nil, permissionMode: "auto"))
        let sent = await conversation.send(id: "m", text: "", sticker: sticker("s1"))
        XCTAssertTrue(sent)
        while let snapshot = await updates.next() {
            guard let item = snapshot.items.first(where: { $0.id == "m" }) else { continue }
            XCTAssertEqual(item.pieces, [.sticker(sticker("s1").media)])
            break
        }
    }

    func testAChannelIsSentTheStickerInPlaceOfWords() async throws {
        let transport = Recorder()
        let client = AgentClient(transport: transport, token: "t")
        _ = try? await client.postSticker("c", id: "m", stickerId: "s1", replyToId: nil, mutationId: "u")
        let sent = await transport.all
        XCTAssertEqual(sent.last?.path, "/v0/messaging/channels/c/messages")
        XCTAssertEqual(sent.last?.body, .object(["id": .string("m"), "stickerId": .string("s1"), "mutationId": .string("u")]))
    }

    func testWhatWasQueuedBeforeStickersStillReads() throws {
        let old = #"{"id":"m","agentID":"a","text":"hi","pictures":[]}"#
        XCTAssertNil(try JSONDecoder().decode(QueuedMessage.self, from: Data(old.utf8)).sticker)
        let new = QueuedMessage(id: "m", agentID: "a", text: "", pictures: [], mode: nil, sticker: sticker("s1"))
        XCTAssertEqual(try JSONDecoder().decode(QueuedMessage.self, from: JSONEncoder().encode(new)), new)
        let pending = #"{"id":"m","mutationId":"u","text":"hi","mentions":[],"createdAt":1,"failed":false}"#
        XCTAssertNil(try JSONDecoder().decode(ChannelFeed.Pending.self, from: Data(pending.utf8)).sticker)
    }

    /// Its message, before the server answers, never names a pack only its owner sees.
    func testAPersonalPackIsNotNamedOnAMessage() {
        let mine = StickerPack(id: "mine", kind: .personal, title: "My stickers", stickers: [sticker("a", pack: "mine")])
        let happy = StickerPack(id: "happy", kind: .catalog, title: "Happy", stickers: [sticker("b", pack: "happy")])
        let shelf = StickerShelf(packs: [happy, mine])
        XCTAssertNil(shelf.sent(mine.stickers[0]).packId)
        XCTAssertNil(shelf.sent(sticker("c", pack: "elsewhere")).packId)
        XCTAssertEqual(shelf.sent(happy.stickers[0]).packId, "happy")
        XCTAssertTrue(shelf.hasOwn)
        XCTAssertFalse(StickerShelf(packs: [happy]).hasOwn)
    }

    func testAnExcerptIsItsMainEmojiAndTheWord() {
        XCTAssertEqual(StickerRules.excerpt(StickerMark(description: "x", emoji: ["👍", "🎉"])), "👍 Sticker")
        XCTAssertEqual(StickerRules.excerpt(nil), "🎉 Sticker")
    }

    func testAnEmptyServerHasNoSectionsAndNoneOfTheMembersOwn() {
        XCTAssertEqual(StickerSearch.sections(StickerShelf(), recent: "R", server: "S"), [])
        XCTAssertFalse(StickerShelf().hasOwn)
    }

    func testAChannelsStickerIsAPhotoWithItsMark() throws {
        let json = #"{"digest":"sha256:ff","name":"s.webp","mime":"image/webp","size":9,"kind":"photo","photo":{"width":512,"height":480,"thumbhash":"aa"},"animated":true,"sticker":{"description":"Confetti","emoji":["🎉"]}}"#
        let file = try JSONDecoder().decode(MessagingWire.File.self, from: Data(json.utf8))
        XCTAssertTrue(file.isSticker)
        XCTAssertEqual(file.stickerItem?.isSticker, true)
        XCTAssertEqual(file.stickerItem?.animated, true)
    }

    // MARK: Finding

    private var shelf: StickerShelf {
        StickerShelf(packs: [
            StickerPack(id: "p", kind: .catalog, title: "Happy Days", stickers: [
                sticker("party", emoji: ["🎉", "🥳"], "The mascot throwing confetti"), sticker("cafe", emoji: ["☕️"], "A café at dawn"), sticker("cheer", emoji: ["👏", "🎉"], "Clapping"),
            ]),
            StickerPack(id: "q", kind: .catalog, title: "Cats", stickers: [sticker("cat", pack: "q", emoji: ["😺"], "Asleep")]),
        ], recent: [sticker("cheer", emoji: ["👏", "🎉"], "Clapping")])
    }

    func testAnEmojiFindsWhatItIsTheMainOneOfFirst() {
        XCTAssertEqual(StickerSearch.find("🎉", in: shelf).map(\.id), ["party", "cheer"])
        XCTAssertEqual(StickerSearch.find("☕", in: shelf).map(\.id), ["cafe"])
        XCTAssertEqual(StickerSearch.find("👏🏽", in: shelf).map(\.id), ["cheer"])
        XCTAssertEqual(StickerSearch.find("🚀", in: shelf), [])
    }

    func testWordsFindDescriptionsAndTitles() {
        XCTAssertEqual(StickerSearch.find("CONF mascot", in: shelf).map(\.id), ["party"])
        XCTAssertEqual(StickerSearch.find("cafe", in: shelf).map(\.id), ["cafe"])
        XCTAssertEqual(StickerSearch.find("cats", in: shelf).map(\.id), ["cat"])
        XCTAssertEqual(StickerSearch.find("happy", in: shelf).map(\.id), ["cheer", "party", "cafe"])
        XCTAssertEqual(StickerSearch.find("fetti", in: shelf), [])
        XCTAssertEqual(StickerSearch.find("  ", in: shelf), [])
    }

    func testOnlyADraftOfExactlyOneEmojiIsOne() {
        for yes in ["🎉", " 🎉\n", "❤️", "👨‍👩‍👧", "🇫🇷", "👍🏽", "1️⃣"] { XCTAssertNotNil(StickerSearch.singleEmoji(yes), yes) }
        for no in ["", "1", "#", "a", "🎉🎉", "🎉 yes", "©"] { XCTAssertNil(StickerSearch.singleEmoji(no), no) }
    }

    func testSectionsLeadWithWhatWasUsedAndSkipTheEmpty() {
        XCTAssertEqual(StickerSearch.sections(shelf, recent: "R", server: "S").map(\.kind), [.recent, .pack("p"), .pack("q")])
        XCTAssertEqual(shelf.used(shelf.packs[1].stickers[0]).recent.map(\.id), ["cat", "cheer"])
        XCTAssertEqual(shelf.used(shelf.recent[0]).recent.map(\.id), ["cheer"])
    }

    func testTheEmojiListHasEveryGroupAndNoSkinTones() {
        XCTAssertEqual(EmojiCatalog.groups.map(\.kind), EmojiCatalog.Group.Kind.allCases.filter { $0 != .recent })
        XCTAssertEqual(EmojiCatalog.groups[0].emoji.first, "😀")
        let all = EmojiCatalog.groups.flatMap(\.emoji)
        XCTAssertGreaterThan(all.count, 1500)
        XCTAssertEqual(Set(all).count, all.count)
        XCTAssertEqual(all.filter { StickerSearch.singleEmoji($0) == nil }, [])
        XCTAssertEqual(EmojiCatalog.used("b", in: ["a", "b"]), ["b", "a"])
        XCTAssertEqual(EmojiCatalog.shown(recent: []).first?.kind, .people)
        XCTAssertEqual(EmojiCatalog.shown(recent: ["😀"]).first?.kind, .recent)
    }

    // MARK: What the server answers

    private actor Answers: AgentTransport {
        var answers: [(status: Int, body: String)]
        var asked = 0
        init(_ answers: [(status: Int, body: String)]) { self.answers = answers }

        func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) throws -> HTTP1Response {
            asked += 1
            let next = answers.count > 1 ? answers.removeFirst() : answers[0]
            return HTTP1Response(status: next.status, body: Data(next.body.utf8))
        }

        func close() {}
    }

    private func refusal(_ code: String) -> String { #"{"code":"\#(code)","message":"no"}"# }

    func testAPackIsReadFromItsAnswerAndAGoneOneIsNil() async throws {
        let one = #"{"pack":{"id":"p","kind":"catalog","title":"Cats","authorName":"Olga","added":false,"stickers":[]}}"#
        let pack = try await AgentClient(transport: Answers([(200, one)]), token: "t").stickerPack("p")
        XCTAssertEqual(pack, StickerPack(id: "p", kind: .catalog, title: "Cats", authorName: "Olga", added: false, stickers: []))
        let gone = try await AgentClient(transport: Answers([(404, refusal("not_found"))]), token: "t").stickerPack("p")
        XCTAssertNil(gone)
    }

    func testAChangedStickerGoesOnceMoreByItself() async throws {
        let mode = AgentWire.Mode(providerId: "claude", modelId: "opus", effort: "medium", serviceTier: nil, permissionMode: "auto")
        let once = Answers([(409, refusal("sticker_changed")), (200, "{}")])
        try await AgentClient(transport: once, token: "t").sendSticker("a", id: "m", stickerId: "s", mode: mode)
        var asked = await once.asked
        XCTAssertEqual(asked, 2)
        let always = Answers([(409, refusal("sticker_changed"))])
        do {
            try await AgentClient(transport: always, token: "t").sendSticker("a", id: "m", stickerId: "s", mode: mode)
            XCTFail("sent")
        } catch { XCTAssertEqual((error as? AgentClientError)?.status, 409) }
        asked = await always.asked
        XCTAssertEqual(asked, 2)
    }

    func testAGoneStickerIsToldToThePicker() async throws {
        let client = AgentClient(transport: Answers([(400, refusal("sticker_not_found"))]), token: "t")
        let told = expectation(description: "told")
        client.stickerRefusals.listen { told.fulfill() }
        do {
            _ = try await client.postSticker("c", id: "m", stickerId: "s", replyToId: nil, mutationId: "u")
            XCTFail("sent")
        } catch { XCTAssertEqual((error as? AgentClientError)?.status, 400) }
        await fulfillment(of: [told], timeout: 5)

        let routes = Routes(shelf)
        let library = StickerLibrary(routes: routes)
        await library.start()
        await routes.set(StickerShelf())
        await library.refused()
        let state = await library.current
        XCTAssertEqual(state, .init(loaded: true, shelf: StickerShelf(), refused: 1))
    }

    // MARK: Following

    private actor Routes: StickerRoutes {
        var shelf: StickerShelf?
        var reads = 0
        init(_ shelf: StickerShelf?) { self.shelf = shelf }
        func set(_ shelf: StickerShelf?) { self.shelf = shelf }
        func stickers() async throws -> StickerShelf {
            reads += 1
            guard let shelf else { throw AgentClientError.invalidResponse }
            return shelf
        }
        func stickerPack(_ id: String) async throws -> StickerPack? { shelf?.packs.first { $0.id == id } }
    }

    private actor Keep: MessagingKeep {
        var values: [String: JSONValue] = [:]
        func read(_ key: String) -> JSONValue? { values[key] }
        func write(_ key: String, _ value: JSONValue) { values[key] = value }
    }

    func testTheLibraryFollowsItsEventsAndOpensFromWhatItKept() async throws {
        let (routes, keep) = (Routes(StickerShelf()), Keep())
        let library = StickerLibrary(routes: routes, keep: keep)
        await library.start()
        await routes.set(shelf)
        await library.receive(.object(["type": .string("widget.updated")]))
        var reads = await routes.reads
        XCTAssertEqual(reads, 1)
        for type in ["stickers.updated", "stickers.recents.updated"] { await library.receive(.object(["type": .string(type)])) }
        reads = await routes.reads
        XCTAssertEqual(reads, 3)
        let current = await library.current
        XCTAssertEqual(current.shelf, shelf)

        // Offline, another launch: what was kept.
        await routes.set(nil)
        let later = StickerLibrary(routes: routes, keep: keep)
        await later.start()
        let kept = await later.current
        XCTAssertEqual(kept, .init(loaded: true, failed: true, shelf: shelf))
        await later.stop()
        let stopped = await later.current
        XCTAssertEqual(stopped, .init())
    }

    /// Whether there is a sticker to send is the server's word, live and
    /// kept: a failed read, a sticker just sent and the lists change nothing.
    func testWhetherStickersAreAvailableIsTheServersWord() async throws {
        var on = shelf
        on.available = true
        let (routes, keep) = (Routes(on), Keep())
        let library = StickerLibrary(routes: routes, keep: keep)
        await library.start()
        var state = await library.current
        XCTAssertTrue(state.shelf.available)

        // Offline: as kept, here and at the next launch.
        let changed: JSONValue = .object(["type": .string("stickers.updated")])
        await routes.set(nil)
        await library.receive(changed)
        state = await library.current
        XCTAssertTrue(state.failed && state.shelf.available)
        let later = StickerLibrary(routes: routes, keep: keep)
        await later.start()
        state = await later.current
        XCTAssertTrue(state.failed && state.shelf.available)

        // All off: nothing sent a moment before brings it back.
        await routes.set(StickerShelf())
        await library.receive(changed)
        await library.used(shelf.packs[0].stickers[0])
        state = await library.current
        XCTAssertEqual(state.shelf.recent.count, 1)
        XCTAssertFalse(state.shelf.available)
        await routes.set(nil)
        await library.receive(changed)
        state = await library.current
        XCTAssertFalse(state.shelf.available, "a failed read turns nothing on")
        let off = StickerLibrary(routes: routes, keep: keep)
        await off.start()
        state = await off.current
        XCTAssertTrue(state.loaded)
        XCTAssertFalse(state.shelf.available, "kept off too")

        // On again, and off though the lists hold stickers.
        await routes.set(on)
        await library.receive(changed)
        state = await library.current
        XCTAssertEqual(state.shelf, on)
        await routes.set(shelf)
        await library.receive(changed)
        state = await library.current
        XCTAssertFalse(state.shelf.packs.isEmpty)
        XCTAssertFalse(state.shelf.available)
    }

    /// Kept by a build before `available`: nothing to send with until the first read.
    func testAShelfKeptWithoutAvailableOffersNothingUntilRead() async throws {
        var on = shelf
        on.available = true
        var old = try XCTUnwrap(JSONValue.decode(JSONEncoder().encode(on)).objectValue)
        old["available"] = nil
        let (routes, keep) = (Routes(nil), Keep())
        await keep.write(StickerLibrary.resource, .object(old))
        let library = StickerLibrary(routes: routes, keep: keep)
        await library.start()
        var state = await library.current
        XCTAssertTrue(state.loaded)
        XCTAssertEqual(state.shelf.packs, on.packs)
        XCTAssertFalse(state.shelf.available)
        await routes.set(on)
        await library.resync()
        state = await library.current
        XCTAssertTrue(state.shelf.available)
    }

    /// Its blur has its shape: nothing at the box it is drawn in, so no
    /// straight edge shows, and all of it in the middle.
    /// With the capability off a sticker is still one; only its pack can't be opened.
    func testWithTheCapabilityOffAStickerIsStillDrawnAndItsPackIsNotOffered() throws {
        let item = try JSONDecoder().decode(AgentWire.MediaItem.self, from: Data(#"{"kind":"image","name":"sticker.webp","mimeType":"image/webp","size":9,"width":512,"height":400,"sticker":{"description":"An otter waves","emoji":["👋"],"packId":"p"}}"#.utf8))
        var home = HomeSnapshot()
        XCTAssertTrue(item.isSticker)
        XCTAssertNil(StickerRules.pack(item.sticker?.packId, on: home))
        home.capabilities = [StickerLibrary.capability]
        XCTAssertEqual(StickerRules.pack(item.sticker?.packId, on: home), "p")
        XCTAssertNil(StickerRules.pack(nil, on: home))
    }

    func testThePlaceholderHasNoBox() throws {
        let side = 64
        var rgba = [UInt8](repeating: 0, count: side * side * 4)
        for y in 0..<side {
            for x in 0..<side where abs(x - 32) + abs(y - 32) < 31 { rgba.replaceSubrange(((y * side + x) * 4)..<((y * side + x) * 4 + 4), with: [200, 120, 60, 255]) }
        }
        let hash = try XCTUnwrap(ThumbHash.encodeBase64(width: side, height: side, rgba: rgba))
        let image = try XCTUnwrap(StickerPlaceholder.image(hash))
        func alpha(_ x: Int, _ y: Int) -> UInt8 { image.rgba[(y * image.width + x) * 4 + 3] }
        for at in 0..<image.width {
            for edge in [alpha(at, 0), alpha(at, image.height - 1), alpha(0, at), alpha(image.width - 1, at)] { XCTAssertEqual(edge, 0) }
        }
        XCTAssertLessThan(alpha(3, 3), 10)
        XCTAssertGreaterThan(alpha(image.width / 2, image.height / 2), 240)
        XCTAssertNil(StickerPlaceholder.image("no"))
    }
}
