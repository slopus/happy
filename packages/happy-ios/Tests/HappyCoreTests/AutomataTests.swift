import Foundation
import XCTest
@testable import HappyCore
import HappyWire

/// Automata (happy-cluster API.md, "Automata"): the wire as the server
/// writes it, the list kept from its events, the canvas kept from
/// `automaton.canvas`, home's rows, and the chat's display filter.
final class AutomataTests: XCTestCase {
    private static let automatonJSON = #"""
    {"id":"a1","name":"Release Captain","username":"release-captain","avatar":null,"agentId":"ag1","agent":{"id":"ag1"},
     "createdByUser":"u1","status":{"state":"ongoing","outcome":null,"title":"Shipping 2026.12.6","summary":"Waiting on the Android build.",
     "status":{"label":"Building","icon":"hammer"},"updatedAt":1000,"agentId":"ag1"},
     "model":{"providerId":"anthropic","modelId":"opus","effort":"high","serviceTier":null},"instructions":null,
     "version":"v1","createdAt":10,"updatedAt":1000,"archivedAt":null}
    """#

    private func automaton() throws -> AutomataWire.Automaton {
        try JSONDecoder().decode(AutomataWire.Automaton.self, from: Data(Self.automatonJSON.utf8))
    }

    func testAnAutomatonDecodesAsTheServerWritesIt() throws {
        let one = try automaton()
        XCTAssertEqual(one.agentId, "ag1")
        XCTAssertEqual(one.status.state, "ongoing")
        XCTAssertEqual(one.status.status?.label, "Building")
        XCTAssertNil(one.replyPending, "a server that doesn't say yet: nothing waits")
        XCTAssertFalse(one.isArchived)
        XCTAssertEqual(one.avatarPath, "/v0/automata/a1/avatar")
    }

    // MARK: The list's events

    func testUpdatedChangesOnlyWhatItNames() throws {
        let list = [try automaton()]
        let payload = try JSONValue.decode(Data(#"{"automatonId":"a1","previousVersion":"v1","version":"v2","changes":{"name":"Captain","replyPending":{"since":5000},"updatedAt":2000}}"#.utf8))
        let next = AutomataLibrary.reduce(list, type: "automaton.updated", payload: payload)
        XCTAssertEqual(next.list?.first?.name, "Captain")
        XCTAssertEqual(next.list?.first?.replyPending, AutomataWire.ReplyPending(since: 5000))
        XCTAssertEqual(next.list?.first?.version, "v2")
        XCTAssertEqual(next.list?.first?.status, list[0].status)
        XCTAssertNil(next.refetch)

        let cleared = AutomataLibrary.reduce(next.list!, type: "automaton.updated",
            payload: try JSONValue.decode(Data(#"{"automatonId":"a1","version":"v3","changes":{"replyPending":null}}"#.utf8)))
        XCTAssertNil(cleared.list?.first?.replyPending, "its reply came")
    }

    func testStatusArchiveAndAnUnknownOne() throws {
        let list = [try automaton()]
        let status = AutomataLibrary.reduce(list, type: "automaton.status", payload: try JSONValue.decode(Data(
            #"{"automatonId":"a1","version":"v2","changes":{"status":{"state":"blocked","title":"Needs a key","summary":"","updatedAt":3},"updatedAt":3}}"#.utf8)))
        XCTAssertEqual(status.list?.first?.status.state, "blocked")
        let archived = AutomataLibrary.reduce(list, type: "automaton.archived", payload: try JSONValue.decode(Data(#"{"automatonId":"a1","archivedAt":99}"#.utf8)))
        XCTAssertEqual(archived.list?.first?.archivedAt, 99)
        let stranger = AutomataLibrary.reduce(list, type: "automaton.status", payload: try JSONValue.decode(Data(#"{"automatonId":"zz","changes":{}}"#.utf8)))
        XCTAssertNil(stranger.list)
        XCTAssertEqual(stranger.refetch, "zz", "one not held is read")
    }

    // MARK: Home

    func testHomeListsLiveAutomataRightAfterTheBots() throws {
        let desktop = try JSONDecoder().decode(DesktopSnapshot.self, from: Data(#"""
        {"cursor":"c1","profile":{"userId":"u1"},"userSettings":[],"projects":[],"workspaces":[],
         "bots":[{"id":"cos","name":"Chief of Staff","systemKey":"chief_of_staff","status":"active","agent":{"id":"cos-agent","workspaceId":"w","status":"idle"}}],
         "tasks":[{"id":"t1","name":"One","agent":{"id":"t1-agent","workspaceId":"t","status":"idle"}}],"taskMemberships":[{"taskId":"t1"}],"surfaces":[]}
        """#.utf8))
        var gone = try automaton()
        gone.id = "a2"; gone.name = "Old"; gone.archivedAt = 5
        var pictured = try automaton()
        pictured.id = "a3"; pictured.name = "Pictured"; pictured.avatar = AutomataWire.Avatar(thumbhash: "TH", digest: "d")
        let rows = SidebarRows.make(desktop, settings: [:], automata: [try automaton(), gone, pictured])
        let labels = rows.filter { $0.kind != .separator }.map(\.label)
        let bot = try XCTUnwrap(labels.firstIndex(of: "Chief of Staff"))
        XCTAssertEqual(Array(labels[(bot + 1)...(bot + 2)]), ["Release Captain", "Pictured"])
        XCTAssertFalse(labels.contains("Old"), "archived ones are hidden")
        let row = try XCTUnwrap(rows.first { $0.label == "Release Captain" })
        XCTAssertEqual(row.targetKind, SidebarRows.automatonKind)
        XCTAssertEqual(row.targetId, "a1")
        XCTAssertEqual(row.agentId, "ag1", "it opens its root agent's conversation")
        XCTAssertEqual(row.mark, .placeholder(seed: "a1"))
        XCTAssertEqual(rows.first { $0.label == "Pictured" }?.mark, .image(path: "/v0/automata/a3/avatar", thumbhash: "TH"))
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

    func testThinkingShowsOnlyWhileAReplyIsPending() {
        XCTAssertNil(AutomatonTranscript.activity(replyPending: nil))
        XCTAssertEqual(AutomatonTranscript.activity(replyPending: AutomataWire.ReplyPending(since: 42)), Activity(phase: .thinking, startedAt: 42))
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
}

private final class FakeAutomata: AutomataRoutes, @unchecked Sendable {
    let canvas: AutomataWire.Canvas
    init(canvas: AutomataWire.Canvas) { self.canvas = canvas }

    func automata() async throws -> [AutomataWire.Automaton] { [] }
    func automaton(_ id: String) async throws -> AutomataWire.Automaton { throw AgentClientError.invalidResponse }
    func canvas(_ automatonId: String) async throws -> AutomataWire.Canvas { canvas }
    func canvasWidget(_ automatonId: String, _ widgetId: String) async throws -> AutomataWire.Widget {
        AutomataWire.Widget(id: widgetId, x: 14, y: 0, w: 10, h: 8, content: .markdown(text: "read whole"), version: "w1b")
    }
    func submitCanvasForm(_ automatonId: String, widgetId: String, submission: AutomataWire.FormSubmission) async -> AutomataWire.FormReply { .failed }
}
