#if canImport(UIKit)
import HappyCore
import HappyLayout
@testable import HappyUI
import HappyWire
import XCTest

/// An agent's conversation draws its people's messages in the DM's bubble:
/// the same messages planned there and in a DM give the same frames, the
/// same corners and the same run gaps, on a phone and an iPad.
@MainActor
final class AgentChatBubbleTests: XCTestCase {
    private static let start: Double = 1_796_413_500_000
    private static let texts = ["ok", "The release notes are ready, please read them before lunch today so we can ship this afternoon.",
                                "Notes for Friday:\n- ship the iOS build\n- update the changelog\n- tell support", "Looks good to me, ship it."]

    private func items() -> [ChatItem] {
        Self.texts.enumerated().map { index, words in
            ChatItem(id: "m\(index)", role: .user, pieces: [.text(words)], delivery: .sent, time: Self.start + Double(index) * 30_000,
                     author: index == 3 ? "olga" : "steve")
        }
    }

    private func people(messaging: Bool) -> ChatPeople {
        ChatPeople(me: "steve", names: ["steve": "Steve", "olga": "Olga"], marks: [:], showsAuthors: true, messaging: messaging)
    }

    /// Each box, picture and face of each row, by row.
    private func shapes(_ plans: [ChatRowPlan]) -> [[String]] {
        plans.map { plan in
            plan.items.compactMap { item -> String? in
                switch item {
                case .box(let box) where box.radii != nil: "box \(box.frame) \(box.radii.map { "\($0)" } ?? "") \(String(describing: box.fill))"
                case .face(_, let frame): "face \(frame)"
                case .media(_, let frame): "media \(frame)"
                case .text(_, let frame): "text \(frame)"
                default: nil
                }
            } + ["height \(plan.size.height)"]
        }
    }

    func testAnAgentsConversationDrawsTheDMsBubbles() async {
        for width: CGFloat in [393, 1024] {
            var chat = ChatPlanner.Key(width: width, maxContentWidth: ContentWidth.maxWidth, environment: nil)
            chat.people = people(messaging: false)
            var dm = chat
            dm.people = people(messaging: true)
            // The DM's runs as `ChannelChat` marks them: the reader's three, then Olga's.
            var marked = items()
            for index in marked.indices {
                marked[index].continues = index == 1 || index == 2
                marked[index].endsRun = index == 2 || index == 3
            }
            let agent = await ChatPlanner(syntax: CodeSyntaxService()).plans(items(), key: chat, copied: nil)
            let direct = await ChatPlanner(syntax: CodeSyntaxService()).plans(marked, key: dm, copied: nil)
            XCTAssertEqual(shapes(agent), shapes(direct), "width \(width)")
            // The DM's own bubble: 12 from the right of the column (centred in
            // a wide iPad's rows), 35 for one line, 2 apart in a run.
            let side = max(0, width - ContentWidth.maxWidth) / 2
            let boxes = agent.compactMap { plan in plan.items.compactMap { if case .box(let box) = $0, box.radii != nil { box.frame } else { nil } }.first }
            XCTAssertEqual(width - side - boxes[0].maxX, 12, accuracy: 0.01)
            XCTAssertEqual(boxes[0].height, 35, accuracy: 0.01)
        }
    }

    /// Always use bubbles: the agent's reply is another person's bubble at
    /// the left, as a DM's other person's is; off, it lies on the ground.
    func testAlwaysUseBubblesPutsTheAgentsReplyInABubble() async {
        let reply = [ChatItem(id: "a", role: .agent, pieces: [.text("Sure, on it.")], delivery: .sent, time: Self.start)]
        var key = ChatPlanner.Key(width: 393, maxContentWidth: ContentWidth.maxWidth, environment: nil)
        let plain = await ChatPlanner(syntax: CodeSyntaxService()).plans(reply, key: key, copied: nil)
        key.bubbles = true
        let bubbled = await ChatPlanner(syntax: CodeSyntaxService()).plans(reply, key: key, copied: nil)
        func bubbles(_ plans: [ChatRowPlan]) -> [ChatBox] {
            plans.flatMap { $0.items.compactMap { if case .box(let box) = $0, box.radii != nil { box } else { nil } } }
        }
        XCTAssertTrue(bubbles(plain).isEmpty)
        let bubble = bubbles(bubbled).first
        XCTAssertEqual(bubble?.frame.minX ?? 0, MessageLayout.Metrics.plainEdge, accuracy: 0.01)
        XCTAssertEqual(bubble.map { String(describing: $0.fill) }, String(describing: Optional(Palette.agentBubble)))
        XCTAssertTrue(bubbled[0].revealable)
    }

    func testAlwaysUseBubblesRunsTheAgentsMessages() {
        let agent = { (id: String) in ChatItem(id: id, role: .agent, pieces: [.text(id)], delivery: .sent, time: Self.start) }
        let items = [agent("a"), agent("b"), ChatItem(id: "u", role: .user, pieces: [.text("ok")], delivery: .sent, time: Self.start), agent("c")]
        let runs = ChatPlanner.runs(items, me: "steve", agents: true)
        XCTAssertEqual(runs.map(\.continues), [false, true, false, false])
        XCTAssertEqual(runs.map(\.endsRun), [false, true, true, true])
    }

    /// The Chief of Staff's face is beside the last of its bubbles, words or
    /// work, every one of them starting after its lane; on a narrow phone,
    /// and for any other agent, there is neither.
    func testTheChiefOfStaffsFaceShowsWhereTheScreenIsWideEnough() async {
        func item(_ id: String, _ role: ChatItem.Role, _ pieces: [ChatItem.Piece] = []) -> ChatItem {
            ChatItem(id: id, role: role, pieces: pieces, delivery: .sent, turn: "r", time: role == .user ? Self.start : nil, madeAt: Self.start)
        }
        let items = [item("t", .trace(.init(turn: "r", open: false, tools: 2))), item("a", .agent, [.text("Done.")]), item("u", .user, [.text("ok")]), item("b", .agent, [.text("Sure.")])]
        func plans(_ width: CGFloat, _ face: Row.Mark?) async -> [ChatRowPlan] {
            var key = ChatPlanner.Key(width: width, maxContentWidth: ContentWidth.maxWidth, environment: nil)
            key.bubbles = true
            key.agentFace = face
            return await ChatPlanner(syntax: CodeSyntaxService()).plans(items, key: key, copied: nil)
        }
        func faces(_ plans: [ChatRowPlan]) -> [String] {
            plans.filter { $0.items.contains { if case .face = $0 { true } else { false } } }.map(\.id)
        }
        func starts(_ plans: [ChatRowPlan]) -> Set<CGFloat> {
            Set(plans.filter { $0.id != "u" }.compactMap { plan in plan.items.lazy.compactMap { if case .box(let box) = $0, box.radii != nil { box.frame.minX } else { nil } }.first })
        }
        let wide = await plans(393, .happy), narrow = await plans(375, .happy), other = await plans(393, nil)
        XCTAssertEqual(faces(wide), ["a", "b"])
        XCTAssertEqual(starts(wide), [48])
        XCTAssertEqual(faces(narrow), [])
        XCTAssertEqual(starts(narrow), [12])
        XCTAssertEqual(faces(other), [])
        XCTAssertEqual(starts(other), [12])
        // Work that comes under a bubble already drawn takes the face from it.
        var key = ChatPlanner.Key(width: 393, maxContentWidth: ContentWidth.maxWidth, environment: nil)
        key.bubbles = true
        key.agentFace = .happy
        let planner = ChatPlanner(syntax: CodeSyntaxService())
        _ = await planner.plans(items, key: key, copied: nil)
        let live = await planner.plans(items + [item("t2", .trace(.init(turn: "r", open: false, tools: 1)))], key: key, copied: nil)
        XCTAssertEqual(faces(live), ["a", "t2"])
    }

    /// An automation's replies and cards are one run in bubbles: its name
    /// over the first, its face by the last, neither the Chief of Staff's.
    /// On a narrow phone the name stays and the face goes; without bubbles
    /// the first of the run, a card too, has both over it.
    func testAnAutomationSignsItsRuns() async throws {
        let author = ChatAuthor(id: "auto", name: "Release Captain", mark: .placeholder(seed: "auto"))
        func item(_ id: String, _ role: ChatItem.Role) -> ChatItem {
            ChatItem(id: id, role: role, pieces: [.text(id == "u" ? "ok" : "Done \(id).")], delivery: .sent, time: role == .user ? Self.start : nil, madeAt: Self.start)
        }
        let card = ChatItem.Role.tool(.init(name: "gen_ui", status: "completed", presentation: .init(type: "gen_ui")))
        let items = [item("a", .agent), item("b", .agent), item("u", .user), item("c", card), item("d", .agent)]
        func plans(_ width: CGFloat, bubbles: Bool) async -> [ChatRowPlan] {
            var key = ChatPlanner.Key(width: width, maxContentWidth: ContentWidth.maxWidth, environment: nil)
            key.bubbles = bubbles
            key.author = author
            return await ChatPlanner(syntax: CodeSyntaxService()).plans(items, key: key, copied: nil)
        }
        func faces(_ plans: [ChatRowPlan]) -> [String] {
            plans.filter { $0.items.contains { if case .face(let face, _) = $0 { face.userId == "auto" } else { false } } }.map(\.id)
        }
        func named(_ plans: [ChatRowPlan]) -> [String] {
            plans.filter { $0.items.contains { if case .text(let text, _) = $0 { text.string.string == "Release Captain" } else { false } } }.map(\.id)
        }
        let wide = await plans(393, bubbles: true), narrow = await plans(375, bubbles: true), plain = await plans(393, bubbles: false)
        XCTAssertEqual(named(wide), ["a", "c"])
        XCTAssertEqual(faces(wide), ["b", "d"])
        XCTAssertEqual(named(narrow), ["a", "c"])
        XCTAssertEqual(faces(narrow), [])
        XCTAssertEqual(named(plain), ["a", "c"])
        XCTAssertEqual(faces(plain), ["a", "c"])
        XCTAssertEqual(wide.first?.accessibilityLabel, "Release Captain, Done a.")
        XCTAssertEqual(wide[1].accessibilityLabel, "Done b.")
    }

    /// Held, the agent's message lifts as its bubbles, foot included, and
    /// with a wide table no wider than the screen, past which the lift
    /// would put itself back at once.
    func testAHeldMessageLiftsAsItsBubbles() async throws {
        var key = ChatPlanner.Key(width: 393, maxContentWidth: ContentWidth.maxWidth, environment: nil)
        key.bubbles = true
        key.agentFace = .happy
        let table = "Here:\n\n| Module | Owner | What happens | Reads lost |\n|---|---|---|---|\n| Store | Platform | Reads land just after the cutoff was taken | 4 of 1,000 |\n\nShip it."
        for text in ["Done.", table] {
            let item = ChatItem(id: "a", role: .agent, pieces: [.text(text)], delivery: .sent, turn: "r", madeAt: Self.start)
            let plan = try await unwrapped(ChatPlanner(syntax: CodeSyntaxService()).plans([item], key: key, copied: nil).first)
            let held = try XCTUnwrap(plan.selection)
            XCTAssertFalse(held.card)
            XCTAssertGreaterThanOrEqual(held.frame.minX, 0)
            XCTAssertLessThanOrEqual(held.frame.maxX, 393)
            for case .box(let box) in plan.items where box.radii != nil {
                XCTAssertTrue(held.frame.insetBy(dx: -0.01, dy: -0.01).contains(box.frame), "\(text.prefix(5)): \(held.frame) leaves out \(box.frame)")
            }
        }
    }

    private func unwrapped<T>(_ value: T?) throws -> T { try XCTUnwrap(value) }

    /// A turn with Always use bubbles: its fold control and calls in quiet
    /// bubbles of their own, its answer in another person's with how the
    /// turn ended at the foot, and no row for the end.
    func testAlwaysUseBubblesPutsTheTurnsWorkInQuietBubbles() async throws {
        let ended = ChatItem.TurnEnd(reason: "completed", durationMs: 12_000, tools: 2, copyText: "Done.")
        func item(_ id: String, _ role: ChatItem.Role, _ pieces: [ChatItem.Piece] = []) -> ChatItem {
            ChatItem(id: id, role: role, pieces: pieces, delivery: .sent, turn: "r", time: Self.start)
        }
        let items = [item("r:trace", .trace(.init(turn: "r", open: false, tools: 2))), item("a", .agent, [.text("Done.")]), item("r:status", .turnEnd(ended))]
        var key = ChatPlanner.Key(width: 393, maxContentWidth: ContentWidth.maxWidth, environment: nil, language: "en")
        let plain = await ChatPlanner(syntax: CodeSyntaxService()).plans(items, key: key, copied: nil)
        XCTAssertEqual(plain.map(\.id), ["r:trace", "a", "r:status"])
        key.bubbles = true
        let plans = await ChatPlanner(syntax: CodeSyntaxService()).plans(items, key: key, copied: nil)
        XCTAssertEqual(plans.map(\.id), ["r:trace", "a"])
        func ground(_ plan: ChatRowPlan) -> ChatBox? {
            plan.items.lazy.compactMap { if case .box(let box) = $0, box.radii != nil { box } else { nil } }.first
        }
        let work = try XCTUnwrap(ground(plans[0])), words = try XCTUnwrap(ground(plans[1]))
        XCTAssertEqual(work.fill, Palette.quietBubble)
        XCTAssertEqual(work.border, Palette.quietBubbleEdge)
        XCTAssertNil(work.depth, "flat, where the words' bubble is raised")
        XCTAssertEqual(words.fill, Palette.agentBubble)
        XCTAssertEqual(work.frame.minX, words.frame.minX, accuracy: 0.01)
        XCTAssertTrue(plans[1].accessibilityLabel?.hasSuffix("Completed in\u{00a0}12s") == true)
        // A turn that ended on anything but words keeps its row.
        let stopped = await ChatPlanner(syntax: CodeSyntaxService()).plans([items[0], items[2]], key: key, copied: nil)
        XCTAssertEqual(stopped.map(\.id), ["r:trace", "r:status"])
        XCTAssertEqual(ground(stopped[1])?.fill, Palette.quietBubble)
    }

    /// A table is a card between the words' bubbles, its strip the whole
    /// screen, its cells still selected in the message's order.
    func testATableIsACardBetweenBubbles() async throws {
        let words = "Here they are:\n\n| Module | Owner | What changed | Status |\n|---|---|---|---|\n| Cache | Platform team | Reads hold eviction until they finish | Done |\n| Clock | Platform team | One clock for reads and eviction | Done |\n\nAll green."
        var key = ChatPlanner.Key(width: 393, maxContentWidth: ContentWidth.maxWidth, environment: nil)
        key.bubbles = true
        let item = ChatItem(id: "a", role: .agent, pieces: [.text(words)], delivery: .sent, time: Self.start)
        let plans = await ChatPlanner(syntax: CodeSyntaxService()).plans([item], key: key, copied: nil)
        let plan = try XCTUnwrap(plans.first)
        let bubbles = plan.items.compactMap { if case .box(let box) = $0, box.radii != nil { box } else { nil } }
        XCTAssertEqual(bubbles.count, 2)
        let strips = plan.items.compactMap { item -> (ChatRowPlan, CGRect)? in if case .scroller(let content, let frame, _, _) = item { (content, frame) } else { nil } }
        let (content, frame) = try XCTUnwrap(strips.first)
        XCTAssertEqual(strips.count, 1)
        XCTAssertEqual(frame.minX, 0)
        XCTAssertEqual(frame.width, 393)
        XCTAssertGreaterThan(content.size.width, 393)
        XCTAssertGreaterThan(frame.minY, bubbles[0].frame.maxY)
        XCTAssertLessThan(frame.maxY, bubbles[1].frame.minY)
        XCTAssertEqual(plan.selection?.texts.map(\.layout.string.string).first, "Here they are:")
        XCTAssertEqual(plan.selection?.texts.map(\.layout.string.string).last, "All green.")
        XCTAssertTrue(plan.revealable)
        XCTAssertEqual(plan.revealMap?.size, plan.size)
    }

    /// A reply many screens tall, parted by tables, shows its words at its
    /// top when the reader scrolls up to it from its foot, and still has
    /// views only for the part near the screen.
    func testATallReplyWithTablesShowsItsWordsAtItsTop() async throws {
        let paragraph = "The example is an issue tracker backend. Its definitions generate its types, its schema, its service and its client, and both versions pass the same tests."
        let long = Array(repeating: paragraph, count: 16).joined(separator: "\n\n")
        let table = "| Change | By hand |\n|---|---|\n| Add a due date | 4 |\n| Add labels | 56 |"
        let text = ["First words.", long, table, long, table, long, "Last words."].joined(separator: "\n\n")
        var key = ChatPlanner.Key(width: 393, maxContentWidth: ContentWidth.maxWidth, environment: nil)
        key.bubbles = true
        let item = ChatItem(id: "a", role: .agent, pieces: [.text(text)], delivery: .sent, time: Self.start)
        let plan = try await unwrapped(ChatPlanner(syntax: CodeSyntaxService()).plans([item], key: key, copied: nil).first)
        XCTAssertGreaterThan(plan.size.height, 3000)
        let view = ChatPlanView(frame: CGRect(origin: .zero, size: plan.size))
        view.cutsTallPlans = true
        func words() -> String {
            func texts(_ view: UIView) -> [ChatTextView] {
                view.isHidden ? [] : ((view as? ChatTextView).map { [$0] } ?? []) + view.subviews.flatMap(texts)
            }
            return texts(view).compactMap { $0.layout?.string.string }.joined(separator: "\n")
        }
        let screen: CGFloat = 600
        view.band = CGRect(x: 0, y: plan.size.height - screen, width: 393, height: screen)
        view.apply(plan)
        XCTAssertTrue(words().contains("Last words."))
        XCTAssertFalse(words().contains("First words."), "the whole reply has views")
        view.band = CGRect(x: 0, y: 0, width: 393, height: screen)
        XCTAssertTrue(words().contains("First words."), "its top is an empty bubble")
        XCTAssertFalse(words().contains("Last words."), "the whole reply has views")
    }

    /// A finished activity's card is a card of its own, in no bubble and with
    /// no time; the words around it keep theirs. Any other Gen UI card stays
    /// in the words' bubble.
    func testAFinishedActivitysCardIsInNoBubble() async throws {
        let json = #"{"genuiRender":1,"compiler":"1.0.0","root":"c","elements":{"c":{"type":"box","props":{"role":"card"},"children":["t"]},"t":{"type":"text","props":{"spans":[{"text":"Landed"}],"role":"title"}}},"fallback":"Landed"}"#
        let document = GenUIMessage.document(try JSONDecoder().decode(JSONValue.self, from: Data(json.utf8)))
        func card(_ id: String, _ name: String) -> ChatItem {
            ChatItem(id: id, role: .tool(.init(name: name, status: "completed", presentation: .init(type: "gen_ui"))),
                     pieces: [.genUI(toolCallId: id, document: document)], delivery: .sent, turn: "r", madeAt: Self.start)
        }
        func words(_ id: String) -> ChatItem { ChatItem(id: id, role: .agent, pieces: [.text("Done \(id).")], delivery: .sent, turn: "r", madeAt: Self.start) }
        let items = [words("a"), card("activity", "python"), words("b"), card("shown", "gen_ui")]
        XCTAssertEqual(items.map(\.isActivityCard), [false, true, false, false])
        let runs = ChatPlanner.runs(items, me: "steve", agents: true)
        XCTAssertEqual(runs.map(\.endsRun), [true, true, false, true])
        XCTAssertEqual(runs.map { $0.time != nil }, [true, false, false, true])
        var key = ChatPlanner.Key(width: 393, maxContentWidth: ContentWidth.maxWidth, environment: nil)
        key.bubbles = true
        let plans = await ChatPlanner(syntax: CodeSyntaxService()).plans(items, key: key, copied: nil)
        func bubbles(_ plan: ChatRowPlan) -> [ChatBox] { plan.items.compactMap { if case .box(let box) = $0, box.radii != nil { box } else { nil } } }
        func embed(_ plan: ChatRowPlan) -> CGRect? { plan.items.lazy.compactMap { if case .embed(_, let frame) = $0 { frame } else { nil } }.first }
        XCTAssertEqual(plans.map { bubbles($0).count }, [1, 0, 1, 1])
        XCTAssertFalse(plans[1].items.contains { if case .text = $0 { true } else { false } }, "no time")
        let alone = try XCTUnwrap(embed(plans[1])), held = try XCTUnwrap(embed(plans[3]))
        XCTAssertEqual(alone.minX, MessageLayout.Metrics.plainEdge, accuracy: 0.01)
        // It ends on the composer's other edge, past where a bubble of words stops.
        XCTAssertEqual(alone.maxX, 393 - MessageLayout.Metrics.faceInset, accuracy: 0.01)
        XCTAssertEqual(bubbles(plans[3])[0].frame.maxX, 393 - MessageLayout.Metrics.messagingOpposite, accuracy: 0.01)
        XCTAssertGreaterThan(held.minX, alone.minX)
    }

    /// An artifact is a card already: it stands on the wallpaper as wide as
    /// the widest bubble and raised as they are, in none of them. The words
    /// before it keep their time, and how the turn ended keeps its row.
    func testAnArtifactsCardIsInNoBubble() async throws {
        let artifact = Artifact(id: "art", version: 1, type: "html", title: "Motion Lab", followsLatest: true)
        func card(_ id: String) -> ChatItem {
            ChatItem(id: id, role: .tool(.init(name: "create_artifact", status: "completed", presentation: .init(type: "artifact"))),
                     pieces: [.artifact(artifact)], delivery: .sent, turn: "r", madeAt: Self.start)
        }
        let words = ChatItem(id: "a", role: .agent, pieces: [.text("Here it is.")], delivery: .sent, turn: "r", madeAt: Self.start)
        let ended = ChatItem(id: "r:status", role: .turnEnd(.init(reason: "completed", durationMs: 12_000, tools: 1, copyText: nil)), pieces: [], delivery: .sent, turn: "r")
        let items = [words, card("one"), card("two"), ended]
        let runs = ChatPlanner.runs(items, me: "steve", agents: true)
        XCTAssertEqual(runs.map(\.continues), [false, false, true, false])
        XCTAssertEqual(runs.map { $0.time != nil }, [true, false, false, false])
        var key = ChatPlanner.Key(width: 393, maxContentWidth: ContentWidth.maxWidth, environment: nil)
        key.bubbles = true
        let plans = await ChatPlanner(syntax: CodeSyntaxService()).plans(items, key: key, copied: nil)
        XCTAssertEqual(plans.map(\.id), ["a", "one", "two", "r:status"])
        func boxes(_ plan: ChatRowPlan) -> [ChatBox] { plan.items.compactMap { if case .box(let box) = $0 { box } else { nil } } }
        for plan in plans[1...2] {
            XCTAssertFalse(boxes(plan).contains { $0.radii != nil }, "in no bubble")
            let ground = try XCTUnwrap(boxes(plan).first)
            XCTAssertEqual(ground.frame.minX, MessageLayout.Metrics.plainEdge, accuracy: 0.01)
            XCTAssertEqual(ground.frame.width, AgentCardLayout.cardWidth(width: 393, maxContentWidth: ContentWidth.maxWidth, faces: false), accuracy: 0.01)
            XCTAssertEqual(ground.frame.height, ArtifactCardLayout.height(width: ground.frame.width), accuracy: 0.01)
            XCTAssertEqual(ground.fill, Palette.agentBubble)
            XCTAssertEqual(ground.depth, Palette.bubbleDepth)
            XCTAssertNil(ground.border)
            XCTAssertTrue(plan.hits.contains { if case .openArtifact = $0.action { $0.frame == ground.frame } else { false } })
        }
        key.bubbles = false
        let plain = await ChatPlanner(syntax: CodeSyntaxService()).plans([card("one")], key: key, copied: nil)
        XCTAssertEqual(boxes(plain[0]).first?.fill, Palette.cardFill, "without bubbles, as it was")
    }

    /// Pictures and files a call showed are on the wallpaper under its
    /// line, the only thing in a bubble; without bubbles, as they were.
    func testWhatACallShowedIsInNoBubble() async throws {
        func media(_ json: String) throws -> Media {
            Media(toolCallId: "c", index: json.contains("image") ? 0 : 1, item: try JSONDecoder().decode(AgentWire.MediaItem.self, from: Data(json.utf8)))
        }
        let picture = try media(#"{"kind":"image","name":"walk.png","mimeType":"image/png","size":10,"width":1080,"height":1920}"#)
        let file = try media(#"{"kind":"file","name":"report.pdf","mimeType":"application/pdf","size":10}"#)
        let item = ChatItem(id: "c", role: .tool(.init(name: "show_file", status: "completed", presentation: .init(type: "media"))),
                            pieces: [.gallery([picture], columns: 0), .file(file)], delivery: .sent, turn: "r", madeAt: Self.start)
        var key = ChatPlanner.Key(width: 393, maxContentWidth: ContentWidth.maxWidth, environment: nil)
        key.bubbles = true
        key.agentFace = .happy
        let plan = try await unwrapped(ChatPlanner(syntax: CodeSyntaxService()).plans([item], key: key, copied: nil).first)
        let boxes = plan.items.compactMap { if case .box(let box) = $0 { box } else { nil } }
        let bubbles = boxes.filter { $0.radii != nil }
        XCTAssertEqual(bubbles.map(\.fill), [Palette.quietBubble], "only the call's line")
        let shown = try XCTUnwrap(plan.items.lazy.compactMap { if case .media(_, let frame) = $0 { frame } else { nil } }.first)
        let card = try XCTUnwrap(boxes.first { $0.fill == Palette.agentBubble })
        XCTAssertEqual(shown.minX, bubbles[0].frame.minX, accuracy: 0.01)
        XCTAssertEqual(card.frame.minX, shown.minX, accuracy: 0.01)
        XCTAssertGreaterThan(shown.minY, bubbles[0].frame.maxY)
        XCTAssertGreaterThan(card.frame.minY, shown.maxY)
        XCTAssertTrue(plan.hits.contains { if case .openMedia = $0.action { $0.frame == shown } else { false } })
        let face = try XCTUnwrap(plan.items.lazy.compactMap { if case .face(_, let frame) = $0 { frame } else { nil } }.first)
        XCTAssertEqual(face.maxY, card.frame.maxY, accuracy: 0.01)
        key.bubbles = false
        let plain = try await unwrapped(ChatPlanner(syntax: CodeSyntaxService()).plans([item], key: key, copied: nil).first)
        XCTAssertFalse(plain.items.contains { if case .box(let box) = $0 { box.fill == Palette.agentBubble } else { false } })
    }

    func testAnAgentsReplyEndsTheRun() {
        var items = items()
        items.insert(ChatItem(id: "a", role: .agent, pieces: [.text("Sure.")], delivery: .sent, time: Self.start + 40_000), at: 2)
        let runs = ChatPlanner.runs(items, me: "steve")
        XCTAssertEqual(runs.map(\.continues), [false, true, false, false, false])
        XCTAssertEqual(runs.filter { $0.role == .user }.map(\.endsRun), [false, true, true, true])
    }
}
#endif
