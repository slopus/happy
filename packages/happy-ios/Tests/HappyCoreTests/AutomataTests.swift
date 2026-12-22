import Foundation
import XCTest
@testable import HappyCore
import HappyWire

/// Automata (happy-cluster API.md, "Automata"): the wire as the server
/// writes it, which conversations open as one, the chat's display filter,
/// and the canvas kept from `automaton.canvas`.
final class AutomataTests: XCTestCase {
    private static let automatonJSON = #"""
    {"id":"a1","name":"Release Captain","username":"release-captain","avatar":null,"agentId":"ag1","agent":{"id":"ag1"},
     "createdByUser":"u1","status":{"state":"ongoing","outcome":null,"title":"Shipping 2026.12.6","summary":"Waiting on the Android build.",
     "status":{"label":"Building","icon":"hammer"},"updatedAt":1000,"agentId":"ag1"},"replyPending":{"since":5000},
     "model":{"providerId":"anthropic","modelId":"opus","effort":"high","serviceTier":null},"instructions":null,
     "version":"v1","createdAt":10,"updatedAt":1000,"archivedAt":null}
    """#

    func testAnAutomatonDecodesWhatItsChatAndCardNeed() throws {
        let one = try JSONDecoder().decode(Automaton.self, from: Data(Self.automatonJSON.utf8))
        XCTAssertEqual(one.agentId, "ag1")
        XCTAssertEqual(one.status?.pill, .init(label: "Building", icon: "hammer"))
        XCTAssertEqual(one.replyPendingSince, 5000)
        let quiet = try JSONDecoder().decode(Automaton.self, from: Data(#"{"id":"a1","name":"A","replyPending":null}"#.utf8))
        XCTAssertNil(quiet.replyPendingSince)
        XCTAssertNil(try JSONDecoder().decode(Automaton.self, from: Data(#"{"id":"a1","name":"A"}"#.utf8)).replyPendingSince, "a server that doesn't say yet: nothing waits")
    }

    // MARK: Reduced or full

    private func home(automata: [Automaton] = [], archived: [Automaton] = [], rows: [Row] = [], unjoined: [Row] = [], settled: Bool = false) -> HomeSnapshot {
        var home = HomeSnapshot()
        home.automata = Automaton.byAgent(automata)
        home.automataArchived = Automaton.byAgent(archived)
        home.allRows = rows
        home.unjoinedTasks = unjoined
        home.automataSettled = settled
        return home
    }

    func testAnAutomatonsConversationIsReducedHoweverItIsOpened() {
        let one = Automaton(id: "a1", name: "Captain", agentId: "ag1")
        XCTAssertEqual(ConversationKind.of("ag1", home: home(automata: [one], settled: true)), .automation(one))
        XCTAssertEqual(ConversationKind.of("ag1", home: home(automata: [one])), .automation(one), "as kept from last time, before the first read")
        let shared = Row(id: "s", nodeId: "s", kind: .space, label: "Captain", mark: .placeholder(seed: "a1"), agentId: "ag1", targetKind: "automaton")
        XCTAssertEqual(ConversationKind.of("ag1", home: home(automata: [one], rows: [shared], settled: true)), .automation(one))
        XCTAssertEqual(ConversationKind.of("ag1", home: home(archived: [one], settled: true)), .automation(one), "an archived one keeps its chat")
    }

    func testAColdOpenShowsNeitherUntilTheAutomataAreKnown() {
        XCTAssertEqual(ConversationKind.of("ag1", home: home()), .undecided)
        XCTAssertEqual(ConversationKind.of("ag1", home: home(settled: true)), .agent, "read, and none of them")
    }

    func testAnythingThatNamesAnAutomatonOpensItsChatBeforeTheListIsRead() {
        let hint = Automaton.hint(id: "a1", name: "Captain", agentId: "ag1")
        var shared = Row(id: "s", nodeId: "s", kind: .space, label: "Captain", mark: .placeholder(seed: "a1"), agentId: "ag1", targetKind: "automaton")
        shared.targetId = "a1"
        XCTAssertEqual(ConversationKind.of("ag1", home: home(rows: [shared])), .automation(hint), "its row on home")
        var home = home()
        home.shares = [Shares.Entry(item: .automaton("a1"), title: "Captain", byUserId: "u", at: 1, new: true, agentId: "ag1")]
        XCTAssertEqual(ConversationKind.of("ag1", home: home), .automation(hint), "its share")
        XCTAssertEqual(ConversationKind.of("ag2", home: home), .undecided)
        XCTAssertEqual(ConversationKind.of("ag1", home: self.home(), evidence: .init(automaton: hint)), .automation(hint), "the inbox or a search")
        let nameless = ConversationEvidence(automaton: .hint(id: "a1", name: "", agentId: "ag1"))
        XCTAssertTrue(ConversationKind.of("ag1", home: self.home(), evidence: nameless).isUnnamed)
        var titled = nameless
        titled.title = "Captain"
        XCTAssertEqual(ConversationKind.of("ag1", home: self.home(), evidence: titled), .automation(hint), "the inbox, before the automata are read")
        XCTAssertFalse(ConversationKind.automation(hint).isUnnamed)
        let replied = ConversationEvidence(repliesAsAutomaton: true, title: "Captain")
        XCTAssertEqual(ConversationKind.of("ag1", home: self.home(), evidence: replied), .automation(.hint(id: "", name: "Captain", agentId: "ag1")), "its own transcript")
        // The list's word stands over a hint, and a hint never takes its place.
        let one = Automaton(id: "a1", name: "Captain", agentId: "ag1", canShare: true)
        XCTAssertEqual(ConversationKind.automation(hint).followed(by: .automation(one)), .automation(one))
        XCTAssertEqual(ConversationKind.automation(one).followed(by: .automation(hint)), .automation(one))
    }

    func testAListThatCannotBeReadNeverMakesItAnyAgents() {
        var missed = home()
        missed.automataMissed = true
        XCTAssertEqual(ConversationKind.of("ag1", home: missed), .unknown)
        XCTAssertEqual(ConversationKind.undecided.followed(by: .unknown), .unknown)
        XCTAssertEqual(ConversationKind.unknown.followed(by: .undecided), .unknown, "what is shown isn't hidden again")
        XCTAssertEqual(ConversationKind.unknown.followed(by: .agent), .agent)
        let one = Automaton(id: "a1", name: "Captain", agentId: "ag1")
        XCTAssertEqual(ConversationKind.unknown.followed(by: .automation(one)), .automation(one))
        XCTAssertEqual(ConversationKind.agent.followed(by: .unknown), .agent)
        // An ordinary chat opens whole without the list: made by another agent, or opened here before.
        XCTAssertEqual(ConversationKind.of("ag1", home: missed, evidence: .init(isChild: true)), .agent)
        XCTAssertEqual(ConversationKind.of("ag1", home: home(), evidence: .init(wasOrdinary: true)), .agent)
        XCTAssertEqual(ConversationKind.of("ag1", home: home(automata: [one]), evidence: .init(wasOrdinary: true)), .automation(one))
    }

    func testAConversationSaysWhatItIsAsItIsRead() {
        var chat = ChatSnapshot()
        chat.items = [tool("c1", "bash", text: "ls")]
        var evidence = ConversationEvidence()
        evidence.hear(chat)
        XCTAssertEqual(evidence, .init())
        chat.items.append(tool("c2", "automaton_log", text: "Picked it up"))
        chat.title = "Captain"
        evidence.hear(chat)
        XCTAssertEqual(evidence, .init(repliesAsAutomaton: true, title: "Captain"))
        var child = ChatSnapshot()
        child.parentAgentId = "root"
        var other = ConversationEvidence()
        other.hear(child)
        XCTAssertTrue(other.isChild)
    }

    func testAnAgentHomeKnowsNeverWaits() {
        let task = Row(id: "t", nodeId: "t", kind: .session, label: "Task", mark: .placeholder(seed: "t"), agentId: "ag2")
        XCTAssertEqual(ConversationKind.of("ag2", home: home(rows: [task])), .agent)
        XCTAssertEqual(ConversationKind.of("ag2", home: home(unjoined: [task])), .agent)
        XCTAssertEqual(ConversationKind.of("ag1", home: home(rows: [task])), .undecided)
    }

    func testAnOpenScreenNeverFallsBackToTheFullTranscript() {
        let one = Automaton(id: "a1", name: "Captain", agentId: "ag1")
        XCTAssertEqual(ConversationKind.undecided.followed(by: .agent), .agent)
        XCTAssertEqual(ConversationKind.undecided.followed(by: .automation(one)), .automation(one))
        XCTAssertEqual(ConversationKind.agent.followed(by: .undecided), .agent, "coming back to the app hides nothing")
        XCTAssertEqual(ConversationKind.agent.followed(by: .automation(one)), .automation(one), "one the list lacked is an automation's from then on")
        XCTAssertEqual(ConversationKind.automation(one).followed(by: .agent), .automation(one))
        XCTAssertEqual(ConversationKind.automation(one).followed(by: .undecided), .automation(one))
        var renamed = one
        renamed.name = "Skipper"
        XCTAssertEqual(ConversationKind.automation(one).followed(by: .automation(renamed)), .automation(renamed))
    }

    func testAWaitShowsFromTheSendUntilTheServersWord() {
        var wait = ReplyWait()
        wait.hear(nil)
        XCTAssertNil(wait.since)
        wait.ask(at: 10)
        XCTAssertEqual(wait.since, 10, "at once")
        wait.hear(nil)
        XCTAssertEqual(wait.since, 10, "a list read before the send landed clears nothing")
        wait.hear(12)
        XCTAssertEqual(wait.since, 12)
        wait.ask(at: 20)
        XCTAssertEqual(wait.since, 12, "the first wait stands")
        wait.hear(nil)
        XCTAssertNil(wait.since, "its reply came")
        wait.ask(at: 30)
        wait.giveUp()
        XCTAssertNil(wait.since)
    }

    // MARK: The chat

    private func tool(_ id: String, _ name: String, text: String? = nil, status: String = "completed", presentation: AgentWire.Presentation? = nil) -> ChatItem {
        let arguments: JSONValue? = text.map { .object(["text": .string($0)]) }
        return ChatItem(id: id, role: .tool(ChatItem.Tool(name: name, status: status, presentation: presentation, callId: id, arguments: arguments)),
                        pieces: [], delivery: .sent, turn: "r1", madeAt: 100).stamped()
    }

    func testTheChatShowsPeopleRepliesAndCardsAlone() throws {
        var genUI = AgentWire.Presentation(type: "gen_ui")
        genUI.document = nil
        let items: [ChatItem] = [
            ChatItem(id: "m1", role: .user, pieces: [.text("Ship it")], delivery: .sent, turn: "r1", time: 1).stamped(),
            ChatItem(id: "m2", role: .agent, pieces: [.text("I'll think about it")], delivery: .sent, turn: "r1").stamped(),
            ChatItem(id: "t0", role: .thinking, pieces: [.text("hmm")], delivery: .sent, turn: "r1").stamped(),
            tool("c1", "automaton_log", text: "Picked up the release"),
            tool("c2", "bash", text: "ls"),
            tool("c3", "automaton_reply", text: "On it. **Building** now."),
            tool("c4", "automaton_reply", text: "   "),
            tool("c5", "automaton_reply", text: "Refused", status: "failed"),
            ChatItem(id: "c6", role: .tool(ChatItem.Tool(name: "gen_ui", status: "completed", presentation: genUI, callId: "c6")),
                     pieces: [.genUI(toolCallId: "c6", document: GenUIRenderDocument(fallback: "Card", root: nil, elements: [:]))], delivery: .sent, turn: "r1").stamped(),
            // On its way, or refused: a card with nothing to show.
            ChatItem(id: "c7", role: .tool(ChatItem.Tool(name: "gen_ui", status: "running", callId: "c7")), pieces: [], delivery: .sent, turn: "r1").stamped(),
            ChatItem(id: "q1", role: .collaborator(agentId: "sub", explanation: nil), pieces: [.text("Done")], delivery: .sent).stamped(),
            ChatItem(id: "r1:status", role: .turnEnd(ChatItem.TurnEnd(reason: "completed", durationMs: 1, tools: 4, copyText: nil)), pieces: [], delivery: .sent, turn: "r1"),
        ]
        let shown = AutomatonTranscript.shown(items)
        XCTAssertEqual(shown.map(\.id), ["m1", "c3", "c6"])
        XCTAssertEqual(shown[1].role, .agent, "a reply is the agent's own message")
        XCTAssertEqual(shown[1].text, "On it. **Building** now.")
        XCTAssertNil(shown[1].turn, "nothing folds an automaton's chat")
        XCTAssertEqual(AutomatonTranscript.shown(items).map(\.revision), shown.map(\.revision), "the same items make the same rows")
        XCTAssertNotEqual(shown[1].revision, 0)

        let log = AutomatonTranscript.log(items)
        XCTAssertEqual(log, [AutomatonLogLine(id: "c1", text: "Picked up the release", at: 100)])
    }

    /// A sticker it sent is its reply: kept, alone; one refused is not,
    /// nor one another tool looked at.
    func testAStickerItSentShows() {
        let media = Media(toolCallId: "c", index: 0, item: .init(kind: "image", name: "sticker.webp", mimeType: "image/webp", size: 9, width: 512, height: 256, sticker: StickerMark(description: "Confetti", emoji: ["🎉"])))
        func sent(_ id: String, _ status: String, _ pieces: [ChatItem.Piece], by tool: String = "send_sticker") -> ChatItem {
            ChatItem(id: id, role: .tool(.init(name: tool, status: status, callId: id)), pieces: pieces, delivery: .sent, turn: "r1").stamped()
        }
        let shown = AutomatonTranscript.shown([sent("a", "completed", [.sticker(media)]), sent("b", "failed", [.sticker(media)]), sent("c", "running", []), sent("d", "completed", [.text("x"), .sticker(media)]),
                                               sent("e", "completed", [.sticker(media)], by: "list_stickers")])
        XCTAssertEqual(shown.map(\.id), ["a", "d"])
        XCTAssertEqual(shown.map(\.pieces), [[.sticker(media)], [.sticker(media)]])
        XCTAssertEqual(shown.map(\.turn), [nil, nil])
    }

    func testThinkingShowsOnlyWhileAReplyIsPending() {
        XCTAssertNil(AutomatonTranscript.activity(replyPendingSince: nil))
        XCTAssertEqual(AutomatonTranscript.activity(replyPendingSince: 42), Activity(phase: .thinking, startedAt: 42))
    }

    // MARK: The canvas

    private static let canvasJSON = #"""
    {"widgets":[
      {"id":"plan","x":14,"y":0,"w":10,"h":8,"title":"Plan","content":{"kind":"markdown","text":"# Steps"},"needsInput":false,"auto":false,"version":"w1"},
      {"id":"ask","x":14,"y":10,"w":10,"h":10,"title":"Which track?","content":{"kind":"genui","render":{"genuiRender":1},"images":[],
        "form":{"mode":"background","state":"open","expiresAt":null,"submission":null}},"needsInput":true,"auto":false,"version":"w2"},
      {"id":"page","x":-14,"y":0,"w":12,"h":10,"title":null,"content":{"kind":"html","digest":"h1","size":300},"needsInput":false,"version":"w3"},
      {"id":"doc","x":-14,"y":12,"w":8,"h":6,"title":"Notes","content":{"kind":"file","digest":"f1","name":"notes.pdf","mediaType":"application/pdf","size":2048},"version":"w4"},
      {"id":"act","x":0,"y":18,"w":12,"h":8,"title":null,"content":{"kind":"activity","activityId":"act1"},"auto":true,"version":"w5"}],
     "arrows":[{"id":"e1","from":{"widget":"base","side":"right","index":4},"to":{"widget":"plan","side":"left","index":4},
       "shape":"elbow","line":"dashed","width":2,"color":"accent","heads":"end","label":"plan"}],
     "version":"c1","base":{"id":"base","x":0,"y":0,"w":12,"h":16},"unit":24}
    """#

    func testACanvasDecodesEveryKind() throws {
        let canvas = AutomataWire.Canvas.decode(try JSONValue.decode(Data(Self.canvasJSON.utf8)))
        XCTAssertEqual(canvas.widgets.map(\.content.kind), ["markdown", "genui", "html", "file", "activity"])
        XCTAssertEqual(canvas.widgets[1].needsInput, true)
        if case .genui(_, _, let form) = canvas.widgets[1].content { XCTAssertEqual(form?.state, .open) } else { XCTFail() }
        XCTAssertTrue(canvas.widgets[4].auto)
        XCTAssertEqual(canvas.arrows.first?.shape, "elbow")
        XCTAssertEqual(canvas.arrows.first?.from, AutomataWire.Point(widget: "base", side: "right", index: 4))
        XCTAssertEqual(canvas.version, "c1")
    }

    func testAChangeKeepsWhatItLeavesOutUntilReadWhole() throws {
        let canvas = AutomataWire.Canvas.decode(try JSONValue.decode(Data(Self.canvasJSON.utf8)))
        // The form answered: the event carries the form, not the render.
        let change = try XCTUnwrap(AutomataWire.CanvasChange.decode(try JSONValue.decode(Data(#"""
        {"automatonId":"a1","previousVersion":"c1","version":"c2",
         "upserted":{"widgets":[{"id":"ask","x":14,"y":10,"w":10,"h":10,"title":"Which track?","content":{"kind":"genui",
           "form":{"mode":"background","state":"submitted","expiresAt":null,"submission":{"element":"go","values":{"track":"beta"},"userId":"u1","at":9}}},
           "needsInput":false,"version":"w2b"},
           {"id":"plan","x":14,"y":0,"w":10,"h":8,"title":"Plan","content":{"kind":"markdown"},"needsInput":false,"version":"w1"}],"arrows":[]},
         "removed":{"widgets":["page"],"arrows":[]}}
        """#.utf8))))
        let next = change.applied(to: canvas)
        XCTAssertEqual(next.version, "c2")
        XCTAssertEqual(next.widgets.map(\.id), ["plan", "ask", "doc", "act"])
        XCTAssertEqual(next.widgets[0].content, .markdown(text: "# Steps"), "the same version keeps its text")
        XCTAssertTrue(next.widgets[1].content.partial, "a new version is read whole")
        XCTAssertFalse(next.widgets[1].needsInput)

        let gone = try XCTUnwrap(AutomataWire.CanvasChange.decode(try JSONValue.decode(Data(
            #"{"automatonId":"a1","version":"c3","upserted":{"widgets":[],"arrows":[]},"removed":{"widgets":["plan"],"arrows":[]}}"#.utf8))))
        XCTAssertTrue(gone.applied(to: canvas).arrows.isEmpty, "a removed widget takes its arrows")
    }

    func testFormRepliesAsTheServerAnswers() {
        let widget = #"{"id":"ask","x":0,"y":20,"w":4,"h":4,"content":{"kind":"genui","form":null},"version":"v9"}"#
        XCTAssertEqual(AutomataWire.FormReply.of(status: 409, body: Data(#"{"widget":\#(widget)}"#.utf8)),
                       .replaced(AutomataWire.Widget(id: "ask", x: 0, y: 20, w: 4, h: 4, content: .genui(render: nil, images: nil, form: nil), version: "v9")))
        XCTAssertEqual(AutomataWire.FormReply.of(status: 422, body: Data(#"{"code":"invalid_answers","fields":[{"name":"track","message":"Pick one"}]}"#.utf8)),
                       .invalid(["track": "Pick one"]))
        XCTAssertEqual(AutomataWire.FormReply.of(status: 503, body: Data()), .failed)
    }

    func testTheCanvasFeedReadsPartialWidgetsWhole() async throws {
        let routes = FakeAutomata(canvas: AutomataWire.Canvas.decode(try JSONValue.decode(Data(Self.canvasJSON.utf8))))
        let feed = AutomatonCanvasFeed.standalone(automatonId: "a1", routes: routes)
        await feed.hold()
        for _ in 0..<50 where await !feed.current.loaded { try await Task.sleep(for: .milliseconds(10)) }
        let loaded = await feed.current
        XCTAssertEqual(loaded.needingInput.map(\.id), ["ask"])
        await feed.receive(AutomataWire.CanvasChange(automatonId: "a1", previousVersion: "c1", version: "c2",
            widgets: [AutomataWire.Widget(id: "plan", x: 14, y: 0, w: 10, h: 8, content: .markdown(text: nil), version: "w1b")],
            arrows: [], removedWidgets: [], removedArrows: []))
        for _ in 0..<50 where await feed.current.canvas.widgets[0].content.partial { try await Task.sleep(for: .milliseconds(10)) }
        let read = await feed.current
        XCTAssertEqual(read.canvas.widgets[0].content, .markdown(text: "read whole"))
    }

    func testAnEndedActivityGoesWithItsArrows() async throws {
        var canvas = AutomataWire.Canvas.decode(try JSONValue.decode(Data(Self.canvasJSON.utf8)))
        canvas.arrows.append(AutomataWire.Arrow(id: "e2", from: .init(widget: "base", side: "bottom", index: 2), to: .init(widget: "act", side: "top", index: 2)))
        canvas.arrows.append(AutomataWire.Arrow(id: "e3", from: .init(widget: "gone", side: "bottom", index: 2), to: .init(widget: "plan", side: "top", index: 2)))
        XCTAssertEqual(canvas.shown().arrows.map(\.id), ["e1", "e2"], "an arrow needs both its ends")
        let feed = AutomatonCanvasFeed.standalone(automatonId: "a1", routes: FakeAutomata(canvas: canvas))
        await feed.hold()
        for _ in 0..<50 where await !feed.current.loaded { try await Task.sleep(for: .milliseconds(10)) }
        await feed.receiveActivity(.object(["id": .string("act1"), "state": .string("ongoing")]))
        var state = await feed.current
        XCTAssertEqual(state.activityNews, ["act1": 1])
        XCTAssertTrue(state.shown.widgets.contains { $0.id == "act" })
        await feed.receiveActivity(.object(["id": .string("act1"), "state": .string("completed")]))
        state = await feed.current
        XCTAssertFalse(state.shown.widgets.contains { $0.id == "act" })
        XCTAssertEqual(state.shown.arrows.map(\.id), ["e1"])
    }

    func testAnEventThatCannotBeReadHasTheCanvasReadAgain() async throws {
        let bad = try XCTUnwrap(AutomataWire.CanvasChange.decode(try JSONValue.decode(Data(
            #"{"automatonId":"a1","version":"c2","upserted":{"widgets":[{"id":"x"}],"arrows":[]},"removed":{"widgets":[],"arrows":[]}}"#.utf8))))
        XCTAssertTrue(bad.unreadable)
        let routes = FakeAutomata(canvas: AutomataWire.Canvas.decode(try JSONValue.decode(Data(Self.canvasJSON.utf8))))
        let feed = AutomatonCanvasFeed.standalone(automatonId: "a1", routes: routes)
        await feed.hold()
        for _ in 0..<50 where await !feed.current.loaded { try await Task.sleep(for: .milliseconds(10)) }
        await feed.receive(bad)
        for _ in 0..<50 where routes.reads < 2 { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(routes.reads, 2)
        // One after a change never heard, too.
        await feed.receive(AutomataWire.CanvasChange(automatonId: "a1", previousVersion: "c8", version: "c9", widgets: [], arrows: [], removedWidgets: [], removedArrows: []))
        for _ in 0..<50 where routes.reads < 3 { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(routes.reads, 3)
    }

    func testAFormIsAnsweredThenDismissed() async throws {
        let id = AutomataFixtures.captain.id
        let feed = AutomatonCanvasFeed.standalone(automatonId: id, routes: AutomataFixtures.Server())
        await feed.hold()
        for _ in 0..<50 where await !feed.current.loaded { try await Task.sleep(for: .milliseconds(10)) }
        await feed.dismiss(widgetId: "ship")
        var state = await feed.current
        XCTAssertTrue(state.canvas.widgets.contains { $0.id == "ship" }, "an open form stays")
        _ = await feed.submit(widgetId: "ship", element: "go", values: ["track": .string("beta")])
        state = await feed.current
        XCTAssertTrue(state.needingInput.isEmpty)
        XCTAssertEqual(state.canvas.widgets.first { $0.id == "ship" }?.isAnswered, true)
        await feed.dismiss(widgetId: "ship")
        state = await feed.current
        XCTAssertFalse(state.canvas.widgets.contains { $0.id == "ship" })
    }
}

private final class FakeAutomata: AutomatonCanvasRoutes, @unchecked Sendable {
    let canvas: AutomataWire.Canvas
    init(canvas: AutomataWire.Canvas) { self.canvas = canvas }

    private let lock = NSLock()
    private var read = 0
    var reads: Int { lock.withLock { read } }

    func canvas(_ automatonId: String) async throws -> AutomataWire.Canvas {
        lock.withLock { read += 1 }
        return canvas
    }
    func dismissCanvasWidget(_ automatonId: String, widgetId: String, version: String) async throws {}
    func canvasWidget(_ automatonId: String, _ widgetId: String) async throws -> AutomataWire.Widget {
        AutomataWire.Widget(id: widgetId, x: 14, y: 0, w: 10, h: 8, content: .markdown(text: "read whole"), version: "w1b")
    }
    func submitCanvasForm(_ automatonId: String, widgetId: String, submission: AutomataWire.FormSubmission) async -> AutomataWire.FormReply { .failed }
}
