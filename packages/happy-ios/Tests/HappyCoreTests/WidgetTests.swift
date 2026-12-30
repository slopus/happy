import Foundation
import HappyCrypto
import HappyTestSupport
import HappyWire
import XCTest
@testable import HappyCore

/// Widgets: the server's shape read, the library kept live by its event,
/// deletes, the sidebar's `widget:` items, and a presented widget's card.
final class WidgetTests: XCTestCase {
    /// `GET /v0/widgets/:id` from happy-cluster's own tests.
    static func served(id: String = "evlfbiljyljurct27m8x6uhg", name: String = "Deploys", version: String = "01a29035-0001", updatedAt: Double = 1_797_715_748_402,
                       createdBy: String? = "u-1") -> JSONValue {
        let image: JSONValue = .object(["alt": .string("Chart"), "file": .string("media/0"), "role": .string("figure"), "shape": .string("landscape"),
                                        "width": .number(4), "height": .number(2), "viewer": .object(["group": .string("image"), "index": .number(0)])])
        let render: JSONValue = .object([
            "genuiRender": .number(1), "compiler": .string("1.0.0"), "root": .string("card"),
            "viewers": .object(["image": .array([.object(["alt": .string("Chart"), "file": .string("media/0"), "width": .number(4), "height": .number(2)])])]),
            "elements": .object([
                "card": .object(["type": .string("box"), "props": .object(["gap": .string("blocks"), "role": .string("card")]), "children": .array([.string("image"), .string("button")])]),
                "image": .object(["type": .string("image"), "props": image]),
                "button": .object(["type": .string("button"), "props": .object(["label": .string("Open"), "action": .object(["type": .string("open"), "url": .string("https://example.com/deploys")]), "variant": .string("primary")])]),
            ]),
        ])
        return .object([
            "id": .string(id), "name": .string(name), "description": .string("Production deploys today"), "render": render,
            "images": .array([.object(["file": .string("media/0"), "digest": .string("7d79"), "mimeType": .string("image/png"), "size": .number(102), "width": .number(4), "height": .number(2)])]),
            "version": .string(version), "ownerAgentId": .string("a-1"), "createdByUserId": createdBy.map(JSONValue.string) ?? .null,
            "createdAt": .number(1_797_715_748_402), "updatedAt": .number(updatedAt),
        ])
    }

    func testTheServersWidgetIsReadWithItsPicturesAndDigests() throws {
        let widget = try XCTUnwrap(Widget.read(Self.served()))
        XCTAssertEqual(widget.name, "Deploys")
        XCTAssertEqual(widget.description, "Production deploys today")
        XCTAssertNotNil(widget.document.tree(), "a picture the widget holds keeps its card")
        XCTAssertEqual(widget.pictures["media/0"]?.index, 0)
        XCTAssertEqual(widget.digests["media/0"], "7d79")
        XCTAssertEqual(widget.createdByUserId, "u-1")
        XCTAssertTrue(widget.deletable(by: "u-1", owner: false))
        XCTAssertFalse(widget.deletable(by: "u-2", owner: false))
        XCTAssertTrue(widget.deletable(by: "u-2", owner: true))
        XCTAssertNil(Widget.read(.object(["id": .string("x")])), "no name, no version: nothing")
    }

    func testTheSidebarDrawsItsOwnCardWhereTheServerSendsOne() throws {
        let whole = try XCTUnwrap(Widget.read(Self.served()))
        XCTAssertEqual(whole.document(in: .sidebar), whole.document, "one card everywhere")
        func with(_ sidebar: JSONValue) throws -> Widget {
            guard case .object(var served) = Self.served() else { throw XCTSkip() }
            served["renders"] = .object(["sidebar": sidebar, "watch": .object([:])])
            return try XCTUnwrap(Widget.read(.object(served)))
        }
        let hidden = try with(.object([
            "genuiRender": .number(1), "root": .string("card"),
            "elements": .object([
                "card": .object(["type": .string("box"), "props": .object(["gap": .string("blocks"), "role": .string("card")]), "children": .array([.string("text")])]),
                "text": .object(["type": .string("text"), "props": .object(["spans": .array([.object(["text": .string("3 deploys")])])])]),
            ]),
        ]))
        XCTAssertEqual(Set(hidden.document(in: .sidebar).elements.keys), ["card", "text"])
        XCTAssertEqual(hidden.document(in: nil), whole.document, "everywhere else it is whole")
        for strange in [JSONValue.null, .number(7), .object([:]), .object(["genuiRender": .number(1), "root": .string("gone"), "elements": .object([:])])] {
            XCTAssertEqual(try with(strange).document(in: .sidebar), whole.document)
        }
    }

    /// `served` with these fields put in, or taken out where nil.
    private func widget(_ fields: [String: JSONValue?]) throws -> Widget {
        guard case .object(var served) = Self.served() else { throw XCTSkip() }
        for (name, value) in fields { served[name] = value }
        return try XCTUnwrap(Widget.read(.object(served)))
    }

    func testAScriptIsReadInItsTwoShapesAndNothingElseChangesAWidget() throws {
        let plain = try XCTUnwrap(Widget.read(Self.served()))
        XCTAssertNil(plain.script)
        XCTAssertNil(plain.live)
        let tree: JSONValue = .object(["type": .string("card")])

        let both = try widget(["script": .object(["code": .string("x"), "ui": tree, "files": .object([:])])])
        XCTAssertEqual(both.script, WidgetScript(code: "x", ui: #"{"type":"card"}"#, files: "{}"))
        XCTAssertEqual(both.document(in: nil), plain.document, "drawn at once")

        let code = try widget(["render": nil, "script": .object(["code": .string("x")])])
        XCTAssertEqual(code.script?.isWhole, true)
        XCTAssertNil(code.document(in: nil).tree())
        XCTAssertEqual(code.document(in: nil).fallback, L.native_widgets_loading)

        // No code, or a tree with no card to stand for it: as before there were scripts.
        for strange in [JSONValue.null, .number(1), .object([:]), .object(["code": .string("")]), .object(["code": .number(1)])] {
            XCTAssertEqual(try widget(["script": strange]), plain)
        }
        let bare = try widget(["render": nil, "script": .object(["code": .string("x"), "ui": tree])])
        XCTAssertEqual(bare, try widget(["render": nil]))
    }

    func testAScriptsFilesAreHandedOnAsTheServerNamesThem() throws {
        let image: JSONValue = .object(["file": .string("media/0"), "digest": .string("7d79"), "mimeType": .string("image/png"), "width": .number(4), "height": .number(2)])
        let ui: JSONValue = .object(["type": .string("card"), "children": .array([.object(["type": .string("image"), "src": .string("media/0"), "alt": .string("Chart")])])])
        let shown = try widget(["script": .object(["code": .string("x"), "ui": ui, "files": .object(["media/0": image])])])
        let script = try XCTUnwrap(shown.script)
        XCTAssertEqual(try JSONValue.decode(Data(XCTUnwrap(script.files).utf8)), .object(["media/0": image]))
        XCTAssertEqual(try JSONValue.decode(Data(XCTUnwrap(script.ui).utf8)), ui)
        XCTAssertNotNil(shown.document(in: nil).tree(), "its render is drawn at once")
        // The first contract's name is no longer read.
        XCTAssertNil(try widget(["script": .object(["code": .string("x"), "ui": ui, "images": .object(["media/0": image])])]).script?.files)
    }

    func testAScriptsCardStandsInForTheServersAndTheSidebarKeepsItsOwn() throws {
        func card(_ words: String) -> GenUIRenderDocument {
            GenUIRenderDocument(fallback: "", root: "t", elements: ["t": .object(["type": .string("text"), "props": .object(["spans": .array([.object(["text": .string(words)])])])])])
        }
        var shown = try widget(["script": .object(["code": .string("x"), "ui": .object([:])])])
        shown.renders = [.sidebar: card("server's sidebar")]
        shown.live = .init(serial: 1, document: nil, running: true)
        XCTAssertEqual(shown.document(in: .sidebar), card("server's sidebar"), "until the script draws")
        shown.live = .init(serial: 2, document: card("whole"), sidebar: card("small"), running: true)
        XCTAssertEqual(shown.document(in: nil), card("whole"))
        XCTAssertEqual(shown.document(in: .sidebar), card("small"))
        shown.live = .init(serial: 3, document: card("whole"), running: true)
        XCTAssertEqual(shown.document(in: .sidebar), card("whole"), "with no sidebar of its own, never the server's behind it")

        var code = try widget(["render": nil, "script": .object(["code": .string("x")])])
        code.live = .init(serial: 4, document: nil, running: false, failed: true)
        XCTAssertEqual(code.document(in: nil).fallback, L.native_genui_unavailable)
    }

    func testOnlyAScriptsOwnTapNamesAHandler() {
        func action(_ name: String, _ input: JSONValue) -> GenUIAction { .tool(name: name, input: input) }
        XCTAssertEqual(WidgetScript.tap(action("widget.tap", .object(["handler": .number(7)]))), 7)
        XCTAssertNil(WidgetScript.tap(action("widget.tap", .object(["handler": .number(7.5)]))))
        XCTAssertNil(WidgetScript.tap(action("widget.tap", .object([:]))))
        XCTAssertNil(WidgetScript.tap(action("deploy", .object(["handler": .number(7)]))))
        XCTAssertNil(WidgetScript.tap(.copy("widget.tap")))
        XCTAssertFalse(GenUIMessage.enables(action("widget.tap", .object(["handler": .number(7)]))), "never a message's")
    }

    func testAScriptsCardIsHeldToWhatAWidgetsIs() {
        func render(_ element: String) -> String { #"{"genuiRender":1,"root":"a","elements":{"a":\#(element)}}"# }
        XCTAssertNotNil(WidgetScript.card(render(#"{"type":"text","props":{"spans":[{"text":"4"}]}}"#), pictures: []))
        let picture = render(#"{"type":"image","props":{"file":"media/0","width":4,"height":2}}"#)
        XCTAssertNil(WidgetScript.card(picture, pictures: []), "a picture the widget doesn't hold")
        XCTAssertNil(WidgetScript.card("not json", pictures: []))
    }

    static func hash(_ text: String) -> String { Hashing.sha256(Data(text.utf8)).map { String(format: "%02x", $0) }.joined() }

    func testAPreambleIsNamedByAHashAndNothingElse() throws {
        let hash = Self.hash("x")
        XCTAssertEqual(try widget(["preamble": .string(hash)]).preamble, hash)
        for strange in ["", "../../drafts.json", hash.uppercased(), String(hash.dropLast()), hash + "0"] {
            XCTAssertNil(try widget(["preamble": .string(strange)]).preamble)
        }
    }

    /// A deploy changes the preamble and no version, and announces nothing.
    func testTheLibraryTakesAChangedPreambleAtTheSameVersion() async throws {
        let routes = FakeWidgetRoutes(), library = WidgetLibrary(routes: routes, makeID: { "m" })
        let old = Self.hash("old"), new = Self.hash("new")
        await routes.set([try widget(["preamble": .string(old)])])
        await library.start()
        var held = await library.current.widgets.first?.preamble
        XCTAssertEqual(held, old)
        await routes.set([try widget(["preamble": .string(new)])])
        await library.resync()
        held = await library.current.widgets.first?.preamble
        XCTAssertEqual(held, new)
    }

    /// A picture is asked for once, whoever shows it: many places at a time,
    /// another widget, another position, another launch.
    func testAFileIsAskedForOnceForItsDigest() async throws {
        actor Server {
            var asked: [String] = []
            func get(_ id: String, _ index: Int, _ digest: String) async throws -> Data? {
                asked.append("\(id)/\(index)")
                try await Task.sleep(for: .milliseconds(30))
                return digest == WidgetTests.hash("gone") ? nil : Data((digest == WidgetTests.hash("bad") ? "not it" : "sun").utf8)
            }
        }
        let folder = TestScratch.directory.appendingPathComponent("files-\(UUID())"), server = Server(), sun = Self.hash("sun")
        func opened() -> WidgetBytes { WidgetBytes(offline: OfflineFile(directory: folder)) { try await server.get($0, $1, $2) } }
        let first = opened()
        await withTaskGroup(of: Data?.self) { group in
            for index in 0..<5 { group.addTask { await first.read(index < 3 ? "one" : "two", index: index, digest: sun) } }
            for await data in group { XCTAssertEqual(data, Data("sun".utf8)) }
        }
        var asked = await server.asked.count
        XCTAssertEqual(asked, 1)
        let again = await opened().read("three", index: 7, digest: sun)
        XCTAssertEqual(again, Data("sun".utf8))
        asked = await server.asked.count
        XCTAssertEqual(asked, 1, "the next launch has it")

        for name in ["gone", "bad"] {
            let nothing = await first.read("one", index: 0, digest: Self.hash(name))
            XCTAssertNil(nothing)
        }
        // Damaged on disk: never shown, read again.
        try Data("oops".utf8).write(to: folder.appendingPathComponent("widget-files/\(sun)"))
        let mended = await first.read("one", index: 0, digest: sun)
        XCTAssertEqual(mended, Data("sun".utf8))
        asked = await server.asked.count
        XCTAssertEqual(asked, 4)
    }

    func testTheFilesShownLongestAgoGoWhenThereAreTooMany() throws {
        let file = OfflineFile(directory: TestScratch.directory.appendingPathComponent("files-\(UUID())"))
        func age(_ name: String, _ seconds: Double) throws {
            try FileManager.default.setAttributes([.modificationDate: Date(timeIntervalSinceNow: -seconds)], ofItemAtPath: file.directory.appendingPathComponent("widget-files/\(name)").path)
        }
        for (index, name) in ["a", "b", "c"].enumerated() {
            file.keep(Data(count: 40), as: name, in: .widgetFiles)
            try age(name, Double(100 - index))
        }
        XCTAssertNotNil(file.kept("a", in: .widgetFiles), "shown now")
        file.keep(Data(count: 40), as: "d", in: .widgetFiles, most: (.max, 120))
        XCTAssertEqual(["a", "b", "c", "d"].filter { file.kept($0, in: .widgetFiles) != nil }, ["a", "c", "d"])
    }

    func testAPreambleIsKeptOnDiskCheckedAndTheOldestDropped() async throws {
        actor Server {
            var asked = 0
            var bytes: [String: Data] = [:]
            func put(_ name: String, _ text: String) { bytes[name] = Data(text.utf8) }
            func get(_ hash: String) -> Data? { asked += 1; return bytes[hash] }
        }
        let folder = TestScratch.directory.appendingPathComponent("preambles-\(UUID())"), server = Server()
        func opened() -> WidgetTexts { WidgetTexts(offline: OfflineFile(directory: folder), in: .preambles, download: { await server.get($0) }, reread: {}) }
        let one = Self.hash("one")
        var answer = await opened().read(one)
        XCTAssertEqual(answer, .gone)
        await server.put(one, "two")
        answer = await opened().read(one)
        XCTAssertEqual(answer, .failed, "not what the hash names")
        await server.put(one, "one")
        answer = await opened().read(one)
        XCTAssertEqual(answer, .text("one"))
        answer = await opened().read(one)
        XCTAssertEqual(answer, .text("one"))
        var asked = await server.asked
        XCTAssertEqual(asked, 3, "the last from disk")

        // Changed on disk: refused, downloaded again and put right.
        let file = folder.appendingPathComponent("widget-preambles/\(one)")
        try Data("oops".utf8).write(to: file)
        answer = await opened().read(one)
        XCTAssertEqual(answer, .text("one"))
        XCTAssertEqual(try Data(contentsOf: file), Data("one".utf8))
        asked = await server.asked
        XCTAssertEqual(asked, 4)

        // The last few used stay.
        for index in 0..<5 {
            let text = "next \(index)"
            await server.put(Self.hash(text), text)
            _ = await opened().read(Self.hash(text))
            _ = await opened().read(one)
        }
        let kept = try FileManager.default.contentsOfDirectory(atPath: file.deletingLastPathComponent().path)
        XCTAssertEqual(Set(kept), Set([one] + (2..<5).map { Self.hash("next \($0)") }))
    }

    func testAWidgetsPagesAreItsOwnAndNoOtherCardShowsOne() throws {
        let digest = String(repeating: "a", count: 64), style = String(repeating: "b", count: 64)
        func served(_ pages: String) throws -> Widget {
            try XCTUnwrap(Widget.read(JSONValue.decode(Data("""
            {"id":"w1","name":"Flight","version":"1","pageStyle":"\(style)","pages":\(pages),"render":{"genuiRender":1,"root":"card","elements":{
              "card":{"type":"box","props":{"role":"card","flush":true},"children":["page"]},
              "page":{"type":"html","props":{"file":"media/2","title":"SU543","height":"tall"}}}}}
            """.utf8))))
        }
        let widget = try served(#"[{"file":"media/2","digest":"\#(digest)","mimeType":"text/html","size":1}]"#)
        XCTAssertEqual(widget.pages, ["media/2": 2])
        XCTAssertEqual(widget.digests["media/2"], digest)
        XCTAssertEqual(widget.pageStyle, style)
        guard case .box(let box, let children) = widget.document.tree()?.kind else { return XCTFail("a card") }
        XCTAssertTrue(box.flush)
        XCTAssertEqual(children.map(\.kind), [.html(GenUIHTML(file: "media/2", title: "SU543", height: .tall))])

        // One it doesn't hold, one that is no page, and one with no digest to check it by.
        for pages in ["[]", #"[{"file":"media/1","digest":"\#(digest)","mimeType":"text/html"}]"#,
                      #"[{"file":"media/2","digest":"\#(digest)","mimeType":"image/png"}]"#, #"[{"file":"media/2","digest":"x","mimeType":"text/html"}]"#] {
            guard case .box(_, let left) = try served(pages).document.tree()?.kind else { return XCTFail("a card") }
            XCTAssertEqual(left, [], pages)
        }
    }

    func testAPageReachesOnlyItsWidgetsPageAPI() throws {
        let files = BrowserFiles.widget(id: "w1")
        XCTAssertEqual(try BrowserPolicy.path(target: "/api/v1/kv/entry?key=a%20b", files: files), "/v0/widgets/w1/api/v1/kv/entry?key=a%20b")
        for target in ["/", "/index.html", "/api/v1", "/api/v2/x", "/api/v1/../../w2/api/v1/x", "/api/v1/%2e%2e/x", "/v0/widgets", "//example.com/api/v1/x"] {
            XCTAssertThrowsError(try BrowserPolicy.path(target: target, files: files), target)
        }
        XCTAssertThrowsError(try BrowserPolicy.path(target: "/api/v1/x", files: .widget(id: "../w2")))
    }

    func testAPageIsItsStylesThenItsFileAndManyWaitOnOneRequest() async {
        XCTAssertEqual(WidgetPageStyles.document(Data("<p>é".utf8), styles: "p{}"), Data("<!doctype html><style>p{}</style><p>é".utf8))
        let css = Data("p{}".utf8), hash = Hashing.sha256(css).map { String(format: "%02x", $0) }.joined()
        let asked = Tally(), styles = WidgetPageStyles(WidgetTexts(offline: nil, in: .pageStyles, download: { _ in
            await asked.add()
            try await Task.sleep(for: .milliseconds(30))
            return css
        }, reread: {}))
        await withTaskGroup(of: WidgetTexts.Answer.self) { group in
            for _ in 0..<8 { group.addTask { await styles.read(hash) } }
            for await answer in group { XCTAssertEqual(answer, .text("p{}")) }
        }
        _ = await styles.read(hash)
        let count = await asked.count
        XCTAssertEqual(count, 1)
    }

    func testAListIsNewestUpdatedFirst() {
        let list = Widget.list(.object(["widgets": .array([Self.served(id: "old", updatedAt: 1), Self.served(id: "new", updatedAt: 2), .string("junk")])]))
        XCTAssertEqual(list.map(\.id), ["new", "old"])
    }

    func testSidebarItemsNameWidgetsAndTheirPage() {
        XCTAssertTrue(SidebarArrangement.isItem("widget:w1"))
        XCTAssertTrue(SidebarArrangement.isItem("nav:widgets"))
        XCTAssertFalse(SidebarArrangement.isItem("widget:"))
        XCTAssertFalse(SidebarArrangement.startingPins.contains(Widget.navItem), "no space pins Widgets by default")
        XCTAssertEqual(Widget.id(item: "widget:w1"), "w1")
        let widget = Widget.read(Self.served(id: "w1"))!
        XCTAssertEqual(SidebarArrangementRows.item(WidgetRows.row(widget)), "widget:w1")
        XCTAssertEqual(SidebarArrangementRows.item(WidgetRows.place()), "nav:widgets")
        XCTAssertFalse(SidebarArrangementRows.listed("widget:w1"), "a widget shows only where it is placed")
    }

    func testAPinnedWidgetIsItsCardInAListAndATileAmongIcons() {
        let widget = Widget.read(Self.served(id: "w1"))!
        let rows = WidgetRows.inserting([widget], into: [])
        let listed = SidebarArrangementRows.make(rows, space: .init(id: "s", name: "Home", widgets: [.init(id: "l", kind: .list, items: ["widget:w1"])]))
        XCTAssertEqual(listed.first { $0.id == "widget:w1" }?.kind, .card)
        let icons = SidebarArrangementRows.make(rows, space: .init(id: "s", name: "Home", widgets: [.init(id: "i", kind: .icons, items: ["widget:w1"])]))
        let tile = icons.first { $0.kind == .tiles }?.tiles.first
        XCTAssertEqual(tile?.label, "Deploys")
        XCTAssertEqual(tile?.kind, .space, "a compact named tile")
        let unplaced = SidebarArrangementRows.make(rows, space: .init(id: "s", name: "Home"))
        XCTAssertFalse(unplaced.contains { $0.id == "widget:w1" })
    }

    func testAPresentedWidgetIsAGenUICardWithAnExtraFieldThatNeverBreaksIt() throws {
        let json = #"{"type":"tool_call","id":"c1","name":"widget_present","status":"completed","presentation":{"type":"gen_ui","document":{"genuiRender":1,"root":"t","elements":{"t":{"type":"text","props":{"text":"Hi"}}}},"widget":{"id":"w1","name":"Deploys"}}}"#
        let block = try JSONDecoder().decode(AgentWire.Block.self, from: Data(json.utf8))
        guard case .toolCall(_, _, _, let presentation?, _, _, _, _) = block else { return XCTFail("no presentation") }
        XCTAssertEqual(presentation.type, "gen_ui")
        XCTAssertEqual(presentation.widget, .init(id: "w1", name: "Deploys"))
        let odd = #"{"type":"tool_call","id":"c1","name":"widget_present","status":"completed","presentation":{"type":"gen_ui","document":{"genuiRender":1},"widget":"strange"}}"#
        guard case .toolCall(_, _, _, let kept?, _, _, _, _) = try JSONDecoder().decode(AgentWire.Block.self, from: Data(odd.utf8)) else { return XCTFail("a strange widget field lost the card") }
        XCTAssertEqual(kept.type, "gen_ui")
        XCTAssertEqual(kept.widget?.id, "")
    }

    func testShownIsLiveGoneLoadingOrUnserved() {
        let widget = Widget.read(Self.served(id: "w1"))!
        XCTAssertEqual(WidgetShown.of("w1", in: nil), .unserved)
        XCTAssertEqual(WidgetShown.of("w1", in: .init(loaded: false)), .loading)
        XCTAssertEqual(WidgetShown.of("w1", in: .init(loaded: true)), .gone)
        XCTAssertEqual(WidgetShown.of("w1", in: .init(loaded: true, widgets: [widget])), .live(widget))
    }

    func testTheLibraryFollowsItsEventAndKeepsADeleteGone() async throws {
        let routes = FakeWidgetRoutes()
        await routes.set([Widget.read(Self.served(id: "a", version: "1", updatedAt: 1))!, Widget.read(Self.served(id: "b", version: "1", updatedAt: 5))!])
        let library = WidgetLibrary(routes: routes, makeID: { "m" })
        await library.start()
        var state = await library.current
        XCTAssertEqual(state.widgets.map(\.id), ["b", "a"])
        // Updated: read again by itself.
        await routes.set([Widget.read(Self.served(id: "a", name: "Renamed", version: "2", updatedAt: 9))!, Widget.read(Self.served(id: "b", version: "1", updatedAt: 5))!])
        await library.receive(.object(["type": .string("widget.updated"), "payload": .object(["widgetId": .string("a"), "version": .string("2"), "deleted": .bool(false)])]))
        state = await library.current
        XCTAssertEqual(state.widgets.map(\.name), ["Renamed", "Deploys"])
        // Deleted by an event: gone, and a stale list read doesn't bring it back.
        await library.receive(.object(["type": .string("widget.updated"), "payload": .object(["widgetId": .string("b"), "version": .string("2"), "deleted": .bool(true)])]))
        await library.resync()
        state = await library.current
        XCTAssertEqual(state.widgets.map(\.id), ["a"])
        // A refused delete comes back.
        await routes.refuseDelete()
        do { try await library.delete("a"); XCTFail("refused") } catch {}
        state = await library.current
        XCTAssertEqual(state.widgets.map(\.id), ["a"])
        let deletes = await routes.deleted
        XCTAssertEqual(deletes, ["a"])
    }

    func testOnlyItsCreatorOrAnOwnerIsOfferedDeleteInTheSidebar() {
        let mine = Widget.read(Self.served(id: "w1", createdBy: "u-1"))!
        let state = WidgetLibrary.State(loaded: true, widgets: [mine])
        XCTAssertEqual(state.deletable(item: "widget:w1", userId: "u-1", owner: false, gated: true)?.id, "w1")
        XCTAssertNil(state.deletable(item: "widget:w1", userId: "u-2", owner: false, gated: true))
        XCTAssertEqual(state.deletable(item: "widget:w1", userId: "u-2", owner: true, gated: true)?.id, "w1")
        XCTAssertEqual(state.deletable(item: "widget:w1", userId: nil, owner: false, gated: false)?.id, "w1", "a server that gates nothing")
        XCTAssertNil(state.deletable(item: "bot:w1", userId: "u-1", owner: true, gated: true), "only a widget's entry")
        XCTAssertNil(state.deletable(item: "widget:gone", userId: "u-1", owner: true, gated: true))
    }

    func testADeleteAnsweredWith404StaysGone() async throws {
        let routes = FakeWidgetRoutes()
        await routes.set([Widget.read(Self.served(id: "a"))!])
        let library = WidgetLibrary(routes: routes, makeID: { "m" })
        await library.start()
        await routes.refuseDelete(404)
        try await library.delete("a")
        let state = await library.current
        XCTAssertEqual(state.widgets.map(\.id), [], "already deleted: it stays gone")
    }
}

private actor Tally {
    private(set) var count = 0
    func add() { count += 1 }
}

actor FakeWidgetRoutes: WidgetRoutes {
    private var held: [Widget] = []
    private var refusing: Int?
    private(set) var deleted: [String] = []

    func set(_ widgets: [Widget]) { held = widgets }
    func refuseDelete(_ status: Int = 403) { refusing = status }

    func widgets() async throws -> [Widget] { Widget.sorted(held) }
    func widget(_ id: String) async throws -> Widget? { held.first { $0.id == id } }
    func deleteWidget(_ id: String, mutationId: String) async throws {
        deleted.append(id)
        if let refusing { throw AgentClientError.status(refusing, code: "refused", message: "No") }
    }
}
