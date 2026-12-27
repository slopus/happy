import Foundation
@testable import HappyCore
import HappyWire
import XCTest

/// The new sidebar's store: what was kept shows first, a change shows at
/// once and goes out in order under one mutation ID for every attempt, the
/// server's answer settles it, and an older read never puts back what a
/// change moved.
final class SidebarArrangementStoreTests: XCTestCase {
    /// A server as the routes reach it: reads answer `layout`, changes are
    /// recorded and answered by `answer`, or fail with what `failures` holds.
    actor Server: SidebarArrangementRoutes {
        var layout: JSONValue
        var reads = 0
        var sent: [SidebarArrangement.Request] = []
        var failures: [Error] = []
        var answer: (SidebarArrangement.Request) -> JSONValue

        init(layout: JSONValue, answer: @escaping (SidebarArrangement.Request) -> JSONValue = { _ in .object([:]) }) {
            self.layout = layout
            self.answer = answer
        }

        func set(layout: JSONValue) { self.layout = layout }
        func fail(_ errors: [Error]) { failures = errors }
        func answering(_ answer: @escaping (SidebarArrangement.Request) -> JSONValue) { self.answer = answer }

        func sidebarArrangement() async throws -> JSONValue {
            reads += 1
            return layout
        }

        func changeSidebarArrangement(_ request: SidebarArrangement.Request) async throws -> JSONValue {
            sent.append(request)
            if !failures.isEmpty { throw failures.removeFirst() }
            return answer(request)
        }
    }

    final class Keep: MessagingKeep, @unchecked Sendable {
        private let lock = NSLock()
        private var values: [String: JSONValue] = [:]
        func read(_ key: String) async -> JSONValue? { lock.withLock { values[key] } }
        func write(_ key: String, _ value: JSONValue) async { lock.withLock { values[key] = value } }
    }

    final class IDs: @unchecked Sendable {
        private let lock = NSLock()
        private var next = 0
        func make() -> String { lock.withLock { next += 1; return "m\(next)" } }
    }

    private func eventually(_ timeout: Double = 3, _ condition: () async -> Bool, file: StaticString = #filePath, line: UInt = #line) async {
        let end = Date().addingTimeInterval(timeout)
        while Date() < end {
            if await condition() { return }
            try? await Task.sleep(for: .milliseconds(5))
        }
        let held = await condition()
        XCTAssertTrue(held, "never came true", file: file, line: line)
    }

    private func store(_ server: Server, keep: Keep? = nil, ids: IDs = IDs()) -> SidebarArrangementStore {
        SidebarArrangementStore(routes: server, keep: keep, makeID: { ids.make() }, sleep: { _ in await Task.yield() })
    }

    private var sidebar: JSONValue { SidebarArrangementTests.sidebar() }

    func testNothingChangesBeforeTheLayoutIsKnown() async {
        let server = Server(layout: .object([:]))
        let store = store(server)
        await store.start()
        await eventually { await server.reads == 1 }
        await store.itemRemove("task:crash")
        let state = await store.current
        XCTAssertFalse(state.loaded)
        XCTAssertEqual(state.spaces.map(\.name), ["Home"], "the default Home meanwhile")
        let sent = await server.sent
        XCTAssertEqual(sent, [])
    }

    func testAChangeShowsAtOnceAndGoesOutInOrderOnceOnline() async {
        let server = Server(layout: sidebar)
        let store = store(server)
        await store.start()
        await eventually { await store.current.loaded }
        await store.itemPin("task:crash", kind: .list)
        await store.itemRemove("task:landing")
        let state = await store.current
        XCTAssertEqual(state.space.widgets[0].items, ["nav:activity", "nav:artifacts", "task:crash"])
        XCTAssertEqual(state.space.recents, [])
        let none = await server.sent
        XCTAssertEqual(none, [], "offline: kept, not sent")
        await store.setOnline(true)
        await eventually { await server.sent.count == 2 }
        let sent = await server.sent
        XCTAssertEqual(sent.map(\.path), ["/v0/sidebar/entries/move", "/v0/sidebar/entries/remove"])
        XCTAssertEqual(sent.map { $0.body["mutationId"] }, ["m1", "m2"])
    }

    func testARetrySendsTheSameMutationID() async {
        let server = Server(layout: sidebar)
        await server.fail([URLError(.timedOut), AgentClientError.status(503, code: nil, message: nil)])
        let store = store(server)
        await store.start()
        await store.setOnline(true)
        await eventually { await store.current.loaded }
        await store.itemOpened("bot:research")
        await eventually { await server.sent.count == 3 }
        let ids = await server.sent.map { $0.body["mutationId"] }
        XCTAssertEqual(ids, ["m1", "m1", "m1"])
        let queued = await store.queued
        XCTAssertEqual(queued, [])
    }

    func testARefusalGoesAndSaysWhy() async {
        let server = Server(layout: sidebar)
        await server.fail([AgentClientError.status(409, code: "too_many_pinned", message: "Too many")])
        let store = store(server)
        await store.start()
        await store.setOnline(true)
        await eventually { await store.current.loaded }
        let readsBefore = await server.reads
        await store.itemPin("task:crash", kind: .list)
        await eventually { await store.current.failure != nil }
        let state = await store.current
        XCTAssertEqual(state.failure, "A pinned group holds at most 96 items.")
        XCTAssertEqual(state.space.recents, ["task:landing", "task:crash"], "the server's layout shows again")
        await eventually { await server.reads > readsBefore }
    }

    /// A drag set down sends one move with its widget and the item above it,
    /// and is put back when the server refuses it.
    func testADraggedEntryShowsAtOnceAndGoesBackWhenRefused() async {
        let server = Server(layout: sidebar)
        let store = store(server)
        await store.start()
        await store.setOnline(true)
        await eventually { await store.current.loaded }
        await server.fail([AgentClientError.status(409, code: "too_many_pinned", message: "Too many")])
        await store.itemMove("task:landing", widgetId: "pins", after: .after("nav:activity"))
        await eventually { await store.current.failure != nil }
        let sent = await server.sent.last?.body
        XCTAssertEqual(sent?["item"], "task:landing")
        XCTAssertEqual(sent?["widgetId"], "pins")
        XCTAssertEqual(sent?["afterItem"], "nav:activity")
        let state = await store.current
        XCTAssertEqual(state.space.widgets.first { $0.id == "pins" }?.items, ["nav:activity", "nav:artifacts"], "put back")
        XCTAssertEqual(state.space.recents, ["task:landing", "task:crash"])
    }

    func testAnOlderReadNeverPutsBackWhatAChangeMoved() async {
        let server = Server(layout: SidebarArrangementTests.sidebar(revision: 5))
        await server.answering { _ in
            var moved = SidebarArrangementTests.sidebar(revision: 6, extra: [])
            // The server's answer: crash pinned.
            if case .object(var object) = moved, case .array(var entries) = object["entries"] {
                entries.removeAll { $0["item"] == "task:crash" && $0["spaceId"] == "home" }
                entries.append(["spaceId": "home", "item": "task:crash", "widgetId": "pins", "orderKey": "z"])
                object["entries"] = .array(entries)
                moved = .object(object)
            }
            return moved
        }
        let store = store(server)
        await store.start()
        await store.setOnline(true)
        await eventually { await store.current.loaded }
        await store.itemPin("task:crash", kind: .list)
        await eventually { await store.queued.isEmpty }
        // A read begun before the change lands after it.
        await server.set(layout: SidebarArrangementTests.sidebar(revision: 5))
        await store.resync()
        await eventually { await server.reads >= 2 }
        try? await Task.sleep(for: .milliseconds(50))
        let state = await store.current
        XCTAssertEqual(state.space.widgets[0].items.last, "task:crash")
    }

    func testOnlyANewerRevisionReadsAgain() async {
        let server = Server(layout: SidebarArrangementTests.sidebar(revision: 7))
        let store = store(server)
        await store.start()
        await eventually { await store.current.loaded }
        let reads = await server.reads
        await store.receive(["type": "sidebar.updated", "payload": ["revision": .number(7)]])
        await store.receive(["type": "sidebar.updated", "payload": ["revision": .number(3)]])
        try? await Task.sleep(for: .milliseconds(50))
        let same = await server.reads
        XCTAssertEqual(same, reads, "not above what is held")
        await server.set(layout: SidebarArrangementTests.sidebar(revision: 8))
        await store.receive(["type": "sidebar.updated", "payload": ["revision": .number(8), "mutationId": "x"]])
        await eventually { await server.reads == reads + 1 }
    }

    func testASpaceMadeHereIsShownAndLaterChangesFollowTheServersName() async {
        let server = Server(layout: sidebar) { request in
            // The whole sidebar after it, with the space the server made and named.
            guard request.path == "/v0/sidebar/spaces", case .object(var made) = SidebarArrangementTests.sidebar(revision: 4),
                  case .array(var spaces) = made["spaces"] else { return .object([:]) }
            spaces.append(["id": "s9", "name": "Space 3", "orderKey": "c", "widgets": .array([["id": "w9", "kind": "list", "orderKey": "a"]])])
            made["spaces"] = .array(spaces)
            made["spaceId"] = "s9"
            return .object(made)
        }
        let store = store(server)
        await store.start()
        await eventually { await store.current.loaded }
        await store.spaceCreate()
        var state = await store.current
        XCTAssertEqual(state.spaces.map(\.name), ["Home", "Work", "Space 3"])
        XCTAssertEqual(state.space.name, "Space 3", "the new space shows")
        await store.spaceRename(state.spaceId, name: "  Ideas\u{7}  ")
        await store.widgetCreate(.icons)
        state = await store.current
        XCTAssertEqual(state.space.name, "Ideas")
        XCTAssertEqual(state.space.widgets.map(\.kind), [.icons, .list], "a new widget goes first")
        await store.setOnline(true)
        await eventually { await server.sent.count == 3 }
        let sent = await server.sent
        XCTAssertEqual(sent.map(\.method), ["POST", "PATCH", "POST"])
        XCTAssertEqual(sent.map(\.path), ["/v0/sidebar/spaces", "/v0/sidebar/spaces/s9", "/v0/sidebar/spaces/s9/widgets"])
        XCTAssertEqual(sent[1].body["name"], "Ideas")
        state = await store.current
        XCTAssertEqual(state.spaceId, "s9", "the shown space follows its name")
    }

    func testAFolderMadeHereShowsAtOnceAndLaterChangesFollowTheServersName() async {
        let server = Server(layout: sidebar) { request in
            guard request.path == "/v0/sidebar/folders", case .object(var made) = SidebarArrangementTests.sidebar(revision: 4),
                  case .array(var entries) = made["entries"] else { return .object([:]) }
            entries.removeAll { $0["item"] == "task:crash" && $0["spaceId"] == "home" }
            entries.append(["spaceId": "home", "item": "folder:f9", "widgetId": .null, "orderKey": "b"])
            made["entries"] = .array(entries)
            made["folders"] = .array([["id": "f9", "name": "Launch", "items": .array(["task:crash"]), "createdBy": "u1", "revision": 1, "shared": .bool(false)]])
            made["folderId"] = "f9"
            return .object(made)
        }
        let keep = Keep()
        let store = store(server, keep: keep)
        await store.start()
        await eventually { await store.current.loaded }
        let local = await store.folderCreate(items: ["task:crash"], name: "  Launch\u{7} ")
        let id = try? XCTUnwrap(local)
        var state = await store.current
        XCTAssertEqual(state.space.recents, ["task:landing", "folder:\(id ?? "")"], "where its first item stood")
        XCTAssertEqual(state.folders.map(\.name), ["Launch"])
        XCTAssertEqual(state.spaceFolders.map(\.items), [["task:crash"]])
        await store.folderFold(id ?? "")
        await store.folderItemMove(id ?? "", item: "task:landing", after: .first)
        state = await store.current
        XCTAssertEqual(state.collapsed, [id ?? ""])
        XCTAssertEqual(state.folders.first?.items, ["task:landing", "task:crash"])
        await store.setOnline(true)
        await eventually { await server.sent.count == 2 }
        let sent = await server.sent
        XCTAssertEqual(sent.map(\.path), ["/v0/sidebar/folders", "/v0/sidebar/folders/f9/items/move"])
        XCTAssertEqual(sent[0].body, ["spaceId": "home", "name": "Launch", "items": ["task:crash"], "mutationId": "m2"])
        XCTAssertEqual(sent[1].body["afterItem"], .null)
        state = await store.current
        XCTAssertEqual(state.collapsed, ["f9"], "folded under the server's name")
        // Folding is this phone's alone, and kept.
        await store.finish()
        let again = self.store(server, keep: keep)
        await again.start()
        let kept = await again.current
        XCTAssertEqual(kept.collapsed, ["f9"])
    }

    /// The sidebar with one folder, `x` or as named, wearing `avatar`.
    private static func pictured(_ revision: Int, _ avatar: JSONValue, id: String = "x", items: [JSONValue] = []) -> JSONValue {
        guard case .object(var fields) = SidebarArrangementTests.sidebar(revision: revision), case .array(var entries) = fields["entries"] else { return .null }
        entries.append(["spaceId": "home", "item": .string("folder:" + id), "widgetId": .null, "orderKey": "0"])
        fields["entries"] = .array(entries)
        fields["folders"] = .array([.object(["id": .string(id), "name": "Launch", "items": .array(items), "revision": .number(Double(revision)), "avatar": avatar])])
        fields["folderId"] = .string(id)
        return .object(fields)
    }

    final class Pictures: PictureKeep, @unchecked Sendable {
        private let lock = NSLock()
        private var held: [String: Data] = [:]
        var paths: [String] { lock.withLock { held.keys.sorted() } }
        func picture(_ path: String, thumbhash: String?) -> Data? { lock.withLock { held[path] } }
        func keepPicture(_ data: Data, path: String, thumbhash: String?) { lock.withLock { held[path] = data } }
        func dropPicture(_ path: String) { lock.withLock { held[path] = nil } }
    }

    /// Someone else's change arrives live, and an older read changes nothing.
    func testAFoldersPictureArrivesLive() async {
        let server = Server(layout: Self.pictured(3, .null))
        let store = store(server)
        await store.start()
        await eventually { await store.current.loaded }
        await server.set(layout: Self.pictured(6, ["kind": "emoji", "emoji": "🎨"]))
        await store.receive(.object(["type": "sidebar.updated", "payload": .object(["revision": 6])]))
        await eventually { await store.current.folders.first?.avatar?.emoji == "🎨" }
        await store.finish()
    }

    /// A folder the server has not heard of takes a picture at once, offline
    /// too: sent after its creation, to the folder the server named, and
    /// drawn the same before and after. A sheet still open on the ID it was
    /// made under changes the same folder.
    func testANewFolderTakesAPictureBeforeTheServerHasIt() async {
        let rocket = EntityPick.icon(EntityIcon(name: "rocket", color: "#1a73e8"))
        let icon: JSONValue = ["kind": "icon", "source": "catalog", "name": "rocket", "color": "#1a73e8", "darkColor": "#8ab4f8"]
        let server = Server(layout: sidebar) { request in
            switch (request.method, request.path) {
            case ("POST", "/v0/sidebar/folders"): Self.pictured(4, .null, id: "f9")
            case ("PUT", _) where request.body["kind"] == "icon": Self.pictured(5, icon, id: "f9")
            default: Self.pictured(6, ["kind": "emoji", "emoji": "🎨"], id: "f9")
            }
        }
        let keep = Keep(), ids = IDs()
        let first = store(server, keep: keep, ids: ids)
        await first.start()
        await eventually { await first.current.loaded }
        let local = await first.folderCreate(name: "Launch") ?? ""
        XCTAssertTrue(SidebarArrangementStore.isLocal(local))
        await first.folderPick(local, rocket, darkColor: "#8ab4f8")
        let before = await first.current.folders.first?.mark
        XCTAssertEqual(before, .icon(path: rocket.path, face: EntityFace(color: "#1a73e8", darkColor: "#8ab4f8")))
        let none = await server.sent
        XCTAssertEqual(none, [])
        // Kept over a launch, still unsent.
        await first.finish()
        let store = store(server, keep: keep, ids: ids)
        await store.start()
        await eventually { await store.current.folders.first?.avatar?.name == "rocket" }
        await store.setOnline(true)
        await eventually { await store.queued.isEmpty }
        var sent = await server.sent
        XCTAssertEqual(sent.map(\.path), ["/v0/sidebar/folders", "/v0/sidebar/folders/f9/avatar"])
        XCTAssertEqual(sent.last?.body, rocket.body)
        let after = await store.current.folders.first
        XCTAssertEqual(after?.id, "f9")
        XCTAssertEqual(after?.mark, before, "nothing is drawn anew")
        await store.folderPick(local, .emoji("🎨"))
        let emoji = await store.current.folders.first?.avatar?.emoji
        XCTAssertEqual(emoji, "🎨")
        await eventually { await store.queued.isEmpty }
        sent = await server.sent
        XCTAssertEqual(sent.last?.path, "/v0/sidebar/folders/f9/avatar")
        await store.finish()
    }

    /// A photo shows from this phone until the server has it, then from what
    /// was sent, under the path the server serves it at.
    func testAFoldersPhotoShowsAtOnceAndIsNotReadBack() async throws {
        let server = Server(layout: Self.pictured(3, .null)) { _ in Self.pictured(4, ["kind": "image", "thumbhash": "abc", "source": "user"]) }
        await server.fail([URLError(.timedOut)])
        let pictures = Pictures(), ids = IDs()
        let store = SidebarArrangementStore(routes: server, keep: nil, pictures: pictures, makeID: { ids.make() }, sleep: { _ in await Task.yield() })
        await store.start()
        await eventually { await store.current.loaded }
        let jpeg = Data([1, 2, 3])
        await store.folderPhoto("x", jpeg: jpeg)
        guard case .image(let path, nil)? = await store.current.folders.first?.mark else { return XCTFail("no photo") }
        XCTAssertEqual(pictures.picture(path, thumbhash: nil), jpeg)
        await store.setOnline(true)
        await eventually { await store.queued.isEmpty }
        let sent = await server.sent
        XCTAssertEqual(sent.map(\.jpeg), [jpeg, jpeg], "tried again")
        guard case .image(let served, "abc")? = await store.current.folders.first?.mark else { return XCTFail("not the server's") }
        await eventually { pictures.paths == [served] }
        XCTAssertEqual(pictures.picture(served, thumbhash: "abc"), jpeg)
        await store.finish()
    }

    /// On a cluster, a folder holding a vault under its old name keeps the
    /// vault under its own, and a photo given offline is still sent after a launch.
    func testAFolderOfAClustersVaultsTakesAPhotoOffline() async throws {
        let after = Self.pictured(4, ["kind": "image", "thumbhash": "abc", "source": "user"], items: ["surface:v1"])
        let server = Server(layout: Self.pictured(3, .null, items: ["surface:v1"])) { _ in after }
        let keep = Keep(), ids = IDs(), pictures = Pictures(), jpeg = Data([1, 2, 3])
        func launch() -> SidebarArrangementStore {
            SidebarArrangementStore(routes: server, keep: keep, pictures: pictures, vaults: true, makeID: { ids.make() }, sleep: { _ in await Task.yield() })
        }
        let first = launch()
        await first.start()
        await eventually { await first.current.loaded }
        await first.folderPhoto("x", jpeg: jpeg)
        await first.finish()
        let store = launch()
        await store.start()
        await eventually { await store.queued.count == 1 }
        await store.setOnline(true)
        await eventually { await store.queued.isEmpty }
        let sent = await server.sent
        XCTAssertEqual(sent.map(\.jpeg), [jpeg])
        let folder = await store.current.folders.first
        XCTAssertEqual(folder?.items, ["vault:v1"])
        guard case .image(_, "abc")? = folder?.mark else { return XCTFail("not the server's") }
        await store.finish()
    }

    /// A picture the server refuses goes, the one before shows again, and why is said.
    func testARefusedFolderPictureIsPutBack() async {
        let server = Server(layout: Self.pictured(3, ["kind": "emoji", "emoji": "🎨"]))
        await server.fail([AgentClientError.status(400, code: nil, message: "No.")])
        let store = store(server)
        await store.start()
        await eventually { await store.current.loaded }
        await store.folderPhoto("x", jpeg: nil)
        let removed = await store.current.folders.first
        XCTAssertNil(removed?.mark)
        await store.setOnline(true)
        await eventually { await store.queued.isEmpty }
        let state = await store.current
        XCTAssertEqual(state.folders.first?.avatar?.emoji, "🎨")
        let sent = await server.sent
        XCTAssertEqual(sent.map(\.method), ["DELETE"])
        await store.finish()
    }

    func testAFoldersLinkJoinsItOrShowsItWhereItStands() async {
        let server = Server(layout: sidebar)
        let store = store(server)
        await store.start()
        await eventually { await store.current.loaded }
        await store.spaceActivate("work")
        await store.folderFold("new")
        await store.folderOpen("new")
        var state = await store.current
        XCTAssertEqual(state.space.recents.first, "folder:new", "joined on top of the shown space's recents")
        XCTAssertEqual(state.collapsed, [], "and unfolded")
        await store.spaceActivate("home")
        await store.folderOpen("new")
        state = await store.current
        XCTAssertEqual(state.spaceId, "work", "it stands in another space: that one shows")
        await store.setOnline(true)
        await eventually { await server.sent.count == 1 }
        let sent = await server.sent
        XCTAssertEqual(sent.map(\.path), ["/v0/sidebar/entries/open"], "joined once")
        XCTAssertEqual(sent.first?.body["item"], "folder:new")
    }

    /// The sidebar with folder "new" shared with the person, in Work.
    private static func sharing(_ revision: Int, new: Bool = true) -> JSONValue {
        guard case .object(var fields) = SidebarArrangementTests.sidebar(revision: revision, extra: [
            .object(["spaceId": "work", "item": "folder:new", "widgetId": .null, "orderKey": "0",
                     "shared": .object(["byUserId": "ann", "at": 1, "new": .bool(new), "title": "Plans"])]),
        ]) else { return .null }
        fields["folders"] = .array([.object(["id": "new", "name": "Plans", "items": .array(["task:crash"]), "revision": 1])])
        return .object(fields)
    }

    /// Its push may come before the layout does, or with an older one held.
    func testASharedFolderOpensOnceTheServersLayoutHasIt() async {
        let server = Server(layout: sidebar)
        let store = store(server)
        async let early = store.folderOpenShared("new")
        await store.start()
        await eventually { await store.current.loaded }
        // The layout read doesn't have it: asked for by its ID.
        await server.answering { _ in Self.sharing(5) }
        await store.setOnline(true)
        let opened = await early
        XCTAssertTrue(opened)
        let sent = await server.sent
        XCTAssertEqual(sent.map(\.path), ["/v0/sidebar/entries/open"])
        var state = await store.current
        XCTAssertEqual(state.shared["folder:new"]?.new, true)

        // Shared again while the layout held says it was seen: read again.
        await server.set(layout: Self.sharing(6, new: false))
        await store.resync()
        await eventually { await store.current.shared["folder:new"]?.new == false }
        await store.folderFold("new", collapsed: true)
        await store.spaceActivate("home")
        await server.set(layout: Self.sharing(7))
        let again = await store.folderOpenShared("new")
        XCTAssertTrue(again)
        state = await store.current
        XCTAssertEqual(state.spaceId, "work")
        XCTAssertEqual(state.collapsed, [])
        XCTAssertEqual(state.shared["folder:new"]?.new, true)
        await store.finish()
    }

    func testASharedFolderGoneIsAskedForOnce() async {
        let server = Server(layout: sidebar)
        await server.fail([AgentClientError.status(404, code: "not_found", message: nil)])
        let store = store(server)
        await store.start()
        await store.setOnline(true)
        let opened = await store.folderOpenShared("new")
        XCTAssertFalse(opened)
        try? await Task.sleep(for: .milliseconds(50))
        let sent = await server.sent
        XCTAssertEqual(sent.map(\.path), ["/v0/sidebar/entries/open"])
        let state = await store.current
        XCTAssertFalse(state.spaces.contains { $0.places("folder:new") })
        await store.finish()
    }

    func testAWaitForASharedFolderEnds() async {
        let store = store(Server(layout: .object([:])))
        await store.start()
        let waiting = Task { await store.folderOpenShared("new") }
        try? await Task.sleep(for: .milliseconds(30))
        waiting.cancel()
        let opened = await waiting.value
        XCTAssertFalse(opened, "another tap, or another server on screen")
        await store.finish()
    }

    func testTheLastSpaceIsNeverDeletedAndDeletingTheShownOneShowsTheNext() async {
        let server = Server(layout: sidebar)
        let store = store(server)
        await store.start()
        await eventually { await store.current.loaded }
        await store.spaceRemove("home")
        var state = await store.current
        XCTAssertEqual(state.spaces.map(\.id), ["work"])
        XCTAssertEqual(state.spaceId, "work")
        await store.spaceRemove("work")
        state = await store.current
        XCTAssertEqual(state.spaces.map(\.id), ["work"])
        await store.spaceStep(1)
        state = await store.current
        XCTAssertEqual(state.spaceId, "work", "past the end goes nowhere")
    }

    func testWhatWasKeptShowsFirstAndItsQueueGoesOut() async {
        let keep = Keep()
        let server = Server(layout: sidebar)
        let first = store(server, keep: keep)
        await first.start()
        await eventually { await first.current.loaded }
        await first.spaceActivate("work")
        await first.itemRemove("task:crash")
        await first.stop()
        await first.finish()

        // Launched again offline, with the server unreachable.
        let offline = Server(layout: .object([:]))
        let second = store(offline, keep: keep, ids: IDs())
        await second.start()
        let state = await second.current
        XCTAssertTrue(state.loaded)
        XCTAssertEqual(state.spaceId, "work")
        XCTAssertEqual(state.space.recents, [])
        XCTAssertEqual(state.space.hidden, ["task:crash"])
        await second.setOnline(true)
        await eventually { await offline.sent.count == 1 }
        let sent = await offline.sent
        XCTAssertEqual(sent.first?.body, ["spaceId": "work", "item": "task:crash", "mutationId": "m1"])
    }

    /// A visit names only what was opened, for every space; the sidebar it
    /// answers is kept.
    func testAVisitIsSentOnceForEverySpaceAndItsAnswerKept() async {
        let server = Server(layout: sidebar)
        let after = SidebarArrangementTests.sidebar(revision: 4, extra: [.object(["spaceId": "home", "item": "project:p1", "widgetId": .null, "orderKey": "0"])])
        await server.answering { _ in after }
        let store = store(server)
        await store.start()
        await store.setOnline(true)
        await eventually { await store.current.loaded }
        await store.visit("project:p1")
        await eventually { await store.current.space.recents.first == "project:p1" }
        let sent = await server.sent
        XCTAssertEqual(sent, [SidebarArrangement.Request(method: "POST", path: "/v0/sidebar/entries/open", body: ["item": "project:p1"])])
        let queued = await store.queued
        XCTAssertEqual(queued, [], "nothing waits to be sent again")
    }

    /// A server from before visits wants a space: the shown one's open goes
    /// instead, for an item this app knows; a key it keeps no item for, none.
    func testAServerWithoutVisitsGetsTheShownSpacesOpen() async {
        let server = Server(layout: sidebar)
        await server.fail([AgentClientError.status(400, code: "invalid_request", message: nil), AgentClientError.status(400, code: "invalid_request", message: nil)])
        let store = store(server)
        await store.start()
        await store.setOnline(true)
        await eventually { await store.current.loaded }
        await store.visit("nav:nowhere")
        await eventually { await server.sent.count == 1 }
        await store.visit("bot:research")
        await eventually { await server.sent.count == 3 }
        let sent = await server.sent
        XCTAssertEqual(sent.map(\.body), [["item": "nav:nowhere"], ["item": "bot:research"], ["spaceId": "home", "item": "bot:research", "mutationId": "m1"]])
    }

    /// A visit made offline, or before the store runs (a notification at
    /// launch), waits and goes once it can.
    func testAVisitWaitsUntilItCanGo() async {
        let server = Server(layout: sidebar)
        let store = store(server)
        await store.visit("channel:general")
        await store.start()
        await eventually { await store.current.loaded }
        await store.visit("task:crash")
        await store.visit("channel:general")
        try? await Task.sleep(for: .milliseconds(50))
        let none = await server.sent
        XCTAssertEqual(none, [], "offline: kept, not sent")
        await store.setOnline(true)
        await eventually { await server.sent.count == 2 }
        let sent = await server.sent
        XCTAssertEqual(Set(sent.map(\.body)), [["item": "task:crash"], ["item": "channel:general"]], "each once")
    }
}
