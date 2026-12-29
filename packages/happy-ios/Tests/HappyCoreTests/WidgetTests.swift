import Foundation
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

/// Widgets in the screens' language: the same version read again, in whose
/// words, and never in a language the screens have left.
extension WidgetTests {
    /// The screens' language, for a library of its own.
    private final class Screens: @unchecked Sendable {
        private let lock = NSLock()
        private var code: String?
        init(_ code: String?) { self.code = code }
        var language: String? {
            get { lock.withLock { code } }
            set { lock.withLock { code = newValue } }
        }
    }

    private static func translated(_ name: String, version: String = "1", language: String = "de", status: JSONValue = .string("ready")) throws -> Widget {
        guard case .object(var served) = served(id: "a", name: name, version: version) else { throw XCTSkip() }
        served["translation"] = .object(["language": .string(language), "status": status])
        return try XCTUnwrap(Widget.read(.object(served)))
    }

    private static func hint(_ language: String, id: String = "a", version: String = "1") -> JSONValue {
        .object(["type": .string("widget.translated"), "payload": .object(["widgetId": .string(id), "version": .string(version), "language": .string(language)])])
    }

    private func library(_ routes: FakeWidgetRoutes, _ screens: Screens) -> WidgetLibrary {
        WidgetLibrary(routes: routes, spoken: { screens.language }, makeID: { "m" })
    }

    func testATranslationIsReadAsItsWordsWhateverItsStatus() throws {
        let plain = try XCTUnwrap(Widget.read(Self.served(id: "a", name: "Bereitstellungen", version: "1")))
        for status in ["original", "ready", "pending", "unavailable", "someday"] {
            XCTAssertEqual(try Self.translated("Bereitstellungen", status: .string(status)), plain, "\(status) is an ordinary card")
        }
        XCTAssertEqual(try Self.translated("Bereitstellungen", status: .number(7)), plain, "a strange one never loses the card")
        let event = try XCTUnwrap(Widget.Event.read(Self.hint("zh-Hant", version: "7")))
        XCTAssertEqual(event, .init(widgetId: "a", version: "7", language: "zh-Hant"))
    }

    func testReadsNameTheLanguageOnlyWhereTheServerTranslates() async throws {
        let transport = WidgetTransport()
        let client = AgentClient(transport: transport, token: "t")
        _ = try await client.widgets(language: "zh-Hans")
        _ = try await client.widget("a/b", language: "pt")
        _ = try await client.widgets(language: nil)
        _ = try await client.widget("a", language: nil)
        let paths = await transport.paths
        XCTAssertEqual(paths, ["/v0/widgets?language=zh-Hans", "/v0/widgets/a%2Fb?language=pt", "/v0/widgets", "/v0/widgets/a"])

        let routes = FakeWidgetRoutes(), screens = Screens("de")
        let library = library(routes, screens)
        await library.start()
        screens.language = "fr"
        await library.languageChanged()
        await library.receiveTranslated(Self.hint("fr"))
        var asked = await routes.asked
        XCTAssertEqual(asked, [nil], "a server without it is asked once, as before")
        await library.setTranslated(true)
        await library.setTranslated(true)
        asked = await routes.asked
        XCTAssertEqual(asked, [nil, "fr"], "and in the language once it has it")
    }

    func testNoLanguageIsAskedForBeforeTheScreensHaveOne() async throws {
        let routes = FakeWidgetRoutes(), screens = Screens(nil)
        let library = library(routes, screens)
        await library.start(translated: true)
        screens.language = "en"
        await library.languageChanged()
        let asked = await routes.asked
        XCTAssertEqual(asked, [nil, "en"])
    }

    func testAFinishedTranslationReplacesTheSameVersion() async throws {
        let routes = FakeWidgetRoutes()
        await routes.set([try Self.translated("Deploys", status: .string("pending"))], in: "de")
        let library = library(routes, Screens("de"))
        await library.start(translated: true)
        await routes.set([try Self.translated("Bereitstellungen")], in: "de")
        await library.receiveTranslated(Self.hint("ru"))
        await library.receiveTranslated(Self.hint("de", id: "other"))
        var asked = await routes.asked
        XCTAssertEqual(asked, ["de"], "another language's, and a widget not held, are not read")
        await library.receiveTranslated(Self.hint("de"))
        var names = await library.current.widgets.map(\.name)
        XCTAssertEqual(names, ["Bereitstellungen"])
        asked = await routes.asked
        XCTAssertEqual(asked, ["de", "de"])
        // An older version still never replaces a newer one.
        await routes.set([try Self.translated("Alt", version: "0")], in: "de")
        await library.receiveTranslated(Self.hint("de", version: "0"))
        await library.resync()
        names = await library.current.widgets.map(\.name)
        XCTAssertEqual(names, ["Bereitstellungen"])
    }

    func testAListAskedForBeforeATranslationDoesNotUndoIt() async throws {
        let routes = FakeWidgetRoutes()
        await routes.set([try Self.translated("Deploys")], in: "de")
        let library = library(routes, Screens("de"))
        await library.start(translated: true)
        await routes.holdNextList()
        let reading = Task { await library.resync() }
        await routes.untilHeld()
        await routes.set([try Self.translated("Bereitstellungen")], in: "de")
        await library.receiveTranslated(Self.hint("de"))
        await routes.release()
        await reading.value
        let names = await library.current.widgets.map(\.name)
        XCTAssertEqual(names, ["Bereitstellungen"])
    }

    func testALanguageSwitchKeepsWhatIsHeldAndDropsTheOldLanguagesAnswers() async throws {
        let routes = FakeWidgetRoutes(), screens = Screens("de")
        await routes.set([try Self.translated("Bereitstellungen")], in: "de")
        await routes.set([try Self.translated("Развёртывания", language: "ru")], in: "ru")
        let library = library(routes, screens)
        await library.start(translated: true)
        await routes.set([try Self.translated("Zu spät", version: "2")], in: "de")
        // A list and one widget on their way in German as the screens turn Russian.
        await routes.holdNextList()
        let list = Task { await library.resync() }
        await routes.untilHeld()
        await routes.holdNextWidget()
        let one = Task { await library.receiveTranslated(Self.hint("de")) }
        await routes.untilHeld(2)
        screens.language = "ru"
        await library.languageChanged()
        var names = await library.current.widgets.map(\.name)
        XCTAssertEqual(names, ["Bereitstellungen"], "what is held stays until the new language answers")
        let states = await library.states()
        await routes.release()
        await list.value
        await one.value
        names = await library.current.widgets.map(\.name)
        XCTAssertEqual(names, ["Развёртывания"])
        await library.stop()
        var seen: Set<String> = []
        for await state in states {
            seen.formUnion(state.widgets.map(\.name))
            if !state.loaded { break }
        }
        XCTAssertFalse(seen.contains("Zu spät"))
        let asked = await routes.asked
        XCTAssertEqual(asked, ["de", "de", "de", "ru"])
    }
}

/// Keeps the paths asked for, and answers with nothing.
private actor WidgetTransport: AgentTransport {
    var paths: [String] = []
    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        paths.append(path)
        return .init(status: path.hasPrefix("/v0/widgets/") ? 404 : 200, body: Data(#"{"widgets":[]}"#.utf8))
    }
    func close() async {}
}

actor FakeWidgetRoutes: WidgetRoutes {
    private var held: [Widget] = []
    private var translated: [String: [Widget]] = [:]
    /// The language of every read, in order.
    private(set) var asked: [String?] = []
    private var holdsList = false
    private var holdsWidget = false
    private var waiting: [CheckedContinuation<Void, Never>] = []
    private var refusing: Int?
    private(set) var deleted: [String] = []

    func set(_ widgets: [Widget]) { held = widgets }
    func refuseDelete(_ status: Int = 403) { refusing = status }

    func set(_ widgets: [Widget], in language: String) { translated[language] = widgets }

    /// The next read is answered, as things stood when it was asked, only at `release`.
    func holdNextList() { holdsList = true }
    func holdNextWidget() { holdsWidget = true }
    func untilHeld(_ count: Int = 1) async { while waiting.count < count { await Task.yield() } }
    func release() {
        waiting.forEach { $0.resume() }
        waiting = []
    }

    private func answer(_ language: String?) -> [Widget] {
        asked.append(language)
        return language.flatMap { translated[$0] } ?? held
    }

    func widgets(language: String?) async throws -> [Widget] {
        let answer = Widget.sorted(answer(language))
        if holdsList { holdsList = false; await withCheckedContinuation { waiting.append($0) } }
        return answer
    }
    func widget(_ id: String, language: String?) async throws -> Widget? {
        let answer = answer(language).first { $0.id == id }
        if holdsWidget { holdsWidget = false; await withCheckedContinuation { waiting.append($0) } }
        return answer
    }
    func deleteWidget(_ id: String, mutationId: String) async throws {
        deleted.append(id)
        if let refusing { throw AgentClientError.status(refusing, code: "refused", message: "No") }
    }
}
