import Foundation
@testable import HappyCore
import HappyTestSupport
import HappyWire
import XCTest

/// Vaults as their own items: a Happy Cloud server's come from
/// `/v0/vaults`, are `vault:<id>` in the sidebar and `happy://vaults/<id>`
/// in links, and nothing of its Surfaces is asked, heard or drawn. A Happy
/// Agent daemon keeps its vaults as Surfaces, exactly as before.
final class VaultItemsTests: XCTestCase {
    private func folder() -> URL {
        let url = TestScratch.directory.appendingPathComponent("vault-items-\(UUID().uuidString)")
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return url
    }

    private func engine(_ server: VaultItemsServer, cloud: Bool = true, directory: URL? = nil) -> SyncEngine {
        SyncEngine(client: AgentClient(transport: server, token: "t", signsIn: cloud, cluster: cloud), directory: directory, cloud: cloud, rereadInterval: .zero)
    }

    private func eventually(_ what: String, file: StaticString = #filePath, line: UInt = #line, _ check: () async throws -> Bool) async throws {
        for _ in 0..<400 {
            if try await check() { return }
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTFail(what, file: file, line: line)
    }

    private func home(_ engine: SyncEngine) async -> HomeSnapshot? {
        var snapshots = await engine.snapshots().makeAsyncIterator()
        return await snapshots.next()
    }

    // MARK: The two kinds of server

    /// Opening home, the Files page, a vault, search, its shares, a visit
    /// and a rename on a cluster, and its old events, ask nothing of
    /// `/v0/surfaces`.
    func testAClusterIsNeverAskedForItsSurfaces() async throws {
        let server = VaultItemsServer()
        let engine = engine(server)
        await engine.start()
        try await eventually("the vault is in the sidebar") { await self.home(engine)?.arranged?.contains { $0.targetKind == "vault" } == true }

        let files = SurfaceCatalogFeed(engine: engine)
        await files.start()
        try await eventually("Files lists the vaults") {
            var states = await files.states().makeAsyncIterator()
            return await states.next()?.surfaces.map(\.id) == ["v1", "v2"]
        }
        for await update in engine.spaces.updates where update.references.surfaces["v1"]?.name == "Designs" { break }

        let client = engine.client
        _ = try await client.vaultEntries("v1", parentId: nil, pageCursor: nil)
        let found = try await client.search("design", v2: true)
        XCTAssertEqual(found.results.map(\.type), ["surface", "vault_file"], "one that names no vault is something older apps shared")
        _ = try await client.putViewers(streamId: "s", targets: [.vault("v1")])
        await engine.visited(Vaults.item("v2"))
        await engine.join(surfaceId: "v1")
        try await engine.renameVault("v1", name: "Design files")
        try await eventually("its name changes at once") { await self.home(engine)?.arranged?.contains { $0.label == "Design files" } == true }
        await server.setVaults(#"[{"id":"v1","name":"Brand","access":"write"},{"id":"v2","name":"Policy","access":"read","policyVault":true}]"#)
        await server.emit("vault.updated", ["vault": .object(["id": "v1", "name": "Brand"])])
        try await eventually("a name changed elsewhere shows") { await self.home(engine)?.arranged?.contains { $0.label == "Brand" } == true }

        let before = await server.asked.filter { $0.path == "/v0/bootstrap/desktop" || $0.path == "/v0/vaults" }.count
        await server.emit("surface.updated", ["surfaceId": "v1", "changes": .object(["name": "Old name"])])
        await server.emit("surface.created", ["surface": .object(["id": "s9", "type": "document", "name": "Notes"])])
        try await Task.sleep(for: .milliseconds(300))
        let after = await server.asked.filter { $0.path == "/v0/bootstrap/desktop" || $0.path == "/v0/vaults" }.count
        XCTAssertEqual(after, before, "surface.* is for older apps")

        await server.setVaults(#"[{"id":"v2","name":"Policy","access":"read","policyVault":true}]"#)
        await server.emit("vault.updated", ["vault": .object(["id": "v1", "name": "Design files"])])
        try await eventually("a vault the person may no longer read goes") { await self.home(engine)?.arranged?.contains { $0.targetId == "v1" } == false }

        await files.stop()
        await engine.stop()
        let asked = await server.asked
        XCTAssertEqual(asked.map(\.path).filter { $0.hasPrefix("/v0/surfaces") }, [])
        XCTAssertTrue(asked.contains { $0.path == "/v0/vaults" })
        XCTAssertTrue(asked.contains { $0.path.hasPrefix("/v0/vaults/v1/items") })
        let rename = asked.first { $0.method == "PATCH" }
        XCTAssertEqual(rename?.path, "/v0/vaults/v1")
        XCTAssertEqual(rename?.body?["name"], "Design files")
        let sent = try XCTUnwrap(asked.first { $0.path == "/v0/search" }?.body?["types"]?.arrayValue?.compactMap(\.stringValue))
        XCTAssertTrue(sent.contains("vault"))
        XCTAssertFalse(sent.contains("surface"))
        XCTAssertEqual(asked.first { $0.path.hasPrefix("/v0/viewers/") }?.body?["targets"]?.arrayValue?.first?["type"], "vault")
    }

    /// Without `vaultsApi` a cluster shows no vaults, and nothing older is
    /// asked for them.
    func testAClusterWithoutTheVaultRoutesHasNoVaults() async throws {
        let server = VaultItemsServer(capabilities: #"{"vaults":true,"sidebarLayout":true}"#)
        let engine = engine(server)
        await engine.start()
        try await eventually("home is read") { await self.home(engine)?.live == true }
        let vaults = try await engine.client.catalog()
        XCTAssertNil(vaults)
        _ = try await engine.client.search("design", v2: true)
        try await Task.sleep(for: .milliseconds(200))
        let rows = await home(engine).map { $0.allRows + ($0.arranged ?? []) } ?? []
        XCTAssertFalse(rows.isEmpty || rows.contains { $0.isSurface || $0.targetKind == "files" })
        await engine.stop()
        let asked = await server.asked
        XCTAssertFalse(asked.contains { $0.path.hasPrefix("/v0/surfaces") || $0.path.hasPrefix("/v0/vaults") })
        let types = asked.first { $0.path == "/v0/search" }?.body?["types"]?.arrayValue?.compactMap(\.stringValue) ?? []
        XCTAssertFalse(types.isEmpty)
        XCTAssertEqual(types.filter { ["surface", "vault", "vault_file", "vault_folder"].contains($0) }, [])
    }

    /// A Happy Agent's vaults stay Surfaces: its routes, its events, its
    /// `surface:<id>` items and its links, whatever its health says.
    func testAHappyAgentKeepsItsVaultsAsSurfaces() async throws {
        let server = VaultItemsServer()
        let engine = engine(server, cloud: false)
        await engine.start()
        let client = engine.client
        XCTAssertFalse(client.servesVaults)
        let surfaces = try await client.catalog()
        XCTAssertEqual(surfaces?.map(\.id), ["v1", "s1"])
        _ = try await client.vaultEntries("v1", parentId: nil, pageCursor: nil)
        let found = try await client.search("design")
        XCTAssertEqual(found.results.map(\.key), ["surface:v1", "surface:s1", "vault_file:f1"])
        try await client.renameVault("v1", name: "Design files")
        try await eventually("home is read") { await self.home(engine)?.live == true }
        let reads = await server.asked.filter { $0.path == "/v0/bootstrap/desktop" }.count
        await server.emit("surface.updated", ["surfaceId": "v1"])
        try await eventually("home is read again on its Surfaces' events") { await server.asked.filter { $0.path == "/v0/bootstrap/desktop" }.count > reads }
        await engine.join(surfaceId: "s1")
        try await eventually("joined") { await server.asked.contains { $0.path == "/v0/surfaces/s1/join" } }
        await engine.stop()
        let asked = await server.asked
        XCTAssertFalse(asked.contains { $0.path.hasPrefix("/v0/vaults") })
        XCTAssertTrue(asked.contains { $0.path == "/v0/surfaces" })
        XCTAssertTrue(asked.contains { $0.path.hasPrefix("/v0/surfaces/vault/v1/items") })
        XCTAssertTrue(asked.contains { $0.method == "PATCH" && $0.path == "/v0/surfaces/v1" })
        XCTAssertNil(asked.first { $0.path == "/v0/search" }?.body?["types"])
        XCTAssertEqual(client.vaultContentPath("v1", "f1", version: 2), "/v0/surfaces/vault/v1/files/f1/versions/2/content")
    }

    // MARK: Kept offline by an older app

    /// The vaults kept as Surfaces are there before the server answers.
    func testVaultsKeptAsSurfacesAreThereOffline() async throws {
        let directory = folder()
        let storage = try SyncStorage(url: directory.appendingPathComponent("direct.sqlite"))
        try await storage.commit(.init(value: Self.json(VaultItemsServer.bootstrap(capabilities: VaultItemsServer.all)), cursor: "c"), named: "desktop")
        let layout = try XCTUnwrap(SidebarArrangement.read(Self.json(VaultItemsServer.sidebar)))
        try await storage.commit(.init(value: Self.kept(layout, []), cursor: nil), named: SidebarArrangementStore.resource)
        try await storage.close()

        let server = VaultItemsServer(down: true)
        let engine = engine(server, directory: directory)
        await engine.start()
        try await eventually("the vault is there offline") { await self.home(engine)?.arranged?.contains { $0.targetKind == "vault" && $0.targetId == "v1" && $0.label == "Designs" } == true }
        let rows = await home(engine)?.arranged ?? []
        XCTAssertFalse(rows.contains { $0.targetKind == "surface" }, "a shared document that is no vault isn't drawn")
        await engine.stop()
    }

    /// What was changed in the sidebar offline, before the update, is kept
    /// and sent, under the vaults' own names, by the same mutation IDs.
    func testSidebarChangesQueuedBeforeTheUpdateAreSent() async throws {
        let directory = folder()
        let storage = try SyncStorage(url: directory.appendingPathComponent("direct.sqlite"))
        try await storage.commit(.init(value: Self.json(VaultItemsServer.bootstrap(capabilities: VaultItemsServer.all)), cursor: "c"), named: "desktop")
        let layout = try XCTUnwrap(SidebarArrangement.read(Self.json(VaultItemsServer.sidebar)))
        let queue: [SidebarArrangementStore.Queued] = [
            .init(op: .itemMove(spaceId: "home", item: "surface:v2", widgetId: nil, after: .after("surface:v1")), mutationId: "m1"),
            .init(op: .itemRemove(spaceId: "home", item: "surface:v1"), mutationId: "m2"),
        ]
        try await storage.commit(.init(value: Self.kept(layout, queue), cursor: nil), named: SidebarArrangementStore.resource)
        try await storage.saveIntent(Intent(id: "i1", kind: .join, target: "v2", value: .object(["kind": "surface"]), createdAt: 1))
        try await storage.close()

        let server = VaultItemsServer()
        let engine = engine(server, directory: directory)
        await engine.start()
        try await eventually("all of it is sent") { await server.asked.filter { $0.path.hasPrefix("/v0/sidebar/entries/") }.count >= 3 }
        await engine.stop()
        let asked = await server.asked.filter { $0.path.hasPrefix("/v0/sidebar/entries/") }
        let move = try XCTUnwrap(asked.first { $0.path.hasSuffix("/move") }?.body)
        XCTAssertEqual(move["mutationId"], "m1")
        XCTAssertTrue(["vault:v2", "surface:v2"].contains(move["item"]?.stringValue), "either name is the same vault to the server")
        XCTAssertEqual(asked.first { $0.path.hasSuffix("/remove") }?.body?["mutationId"], "m2")
        XCTAssertTrue(asked.contains { $0.path.hasSuffix("/open") }, "opening a vault offline puts it in the sidebar")
        let all = await server.asked
        XCTAssertFalse(all.contains { $0.path.hasPrefix("/v0/surfaces") })
    }

    /// The same copy on a Happy Agent connection stays as it was written.
    func testAHappyAgentsKeptLayoutIsLeftAlone() async throws {
        let keep = SidebarArrangementStoreTests.Keep()
        let layout = try XCTUnwrap(SidebarArrangement.read(Self.json(VaultItemsServer.sidebar)))
        let kept = try Self.kept(layout, [.init(op: .itemRemove(spaceId: "home", item: "surface:v1"), mutationId: "m1")])
        for vaults in [false, true] {
            await keep.write(SidebarArrangementStore.resource, kept)
            let server = SidebarArrangementStoreTests.Server(layout: .object([:]))
            let store = SidebarArrangementStore(routes: server, keep: keep, vaults: vaults)
            await store.start()
            let shown = await store.current
            XCTAssertEqual(shown.spaces.first?.recents, vaults ? ["task:t1", "vault:gone"] : ["task:t1", "vault:v1", "surface:gone"])
            await store.stop()
            let after = await keep.read(SidebarArrangementStore.resource)
            if vaults { XCTAssertNotEqual(after, kept) } else { XCTAssertEqual(after, kept) }
        }
    }

    /// A folder of a vault kept before reads back, and what a cluster sends reads the same.
    func testAnEntryNamesItsVaultEitherWay() throws {
        let entry = VaultEntry(id: "f1", surfaceId: "v1", parentId: nil, name: "Plan.md", kind: .file, version: "a")
        let kept = try JSONEncoder().encode(entry)
        XCTAssertEqual(try JSONDecoder().decode(VaultEntry.self, from: kept), entry)
        let sent = String(decoding: kept, as: UTF8.self).replacingOccurrences(of: #""surfaceId""#, with: #""vaultId""#)
        XCTAssertEqual(try JSONDecoder().decode(VaultEntry.self, from: Data(sent.utf8)), entry)
    }

    // MARK: The layout

    /// `surface:<id>` and `vault:<id>` are one item: the first place it has stands.
    func testBothNamesOfAVaultAreOneItem() throws {
        let read = try XCTUnwrap(SidebarArrangement.read(Self.json(VaultItemsServer.sidebar)))
        XCTAssertEqual(read.namingVaults().spaces.first?.recents, ["vault:v1", "task:t1", "vault:gone"])
        XCTAssertEqual(read.namingVaults(), read.namingVaults().namingVaults())
        XCTAssertEqual(SidebarArrangement.Op.itemMove(spaceId: "s", item: "surface:a", widgetId: nil, after: .after("surface:b")).namingVaults(),
                       .itemMove(spaceId: "s", item: "vault:a", widgetId: nil, after: .after("vault:b")))
        XCTAssertTrue(SidebarArrangement.isItem("vault:v1"))
    }

    // MARK: Links

    func testAVaultLinkReadsEitherWay() throws {
        XCTAssertEqual(HappyLink("happy://vaults/v1")?.target, .reference(.init(kind: .vault, id: "v1")))
        XCTAssertEqual(HappyLink("happy://vaults/v1")?.url, "happy://vaults/v1")
        XCTAssertEqual(HappyLink("happy://surfaces/v1")?.target, .reference(.init(kind: .surface, id: "v1")))
        for host in ["vaults", "surfaces"] {
            guard case .file(let file) = try XCTUnwrap(HappyLink("happy://\(host)/v1/files/docs/plan.md")).target else { return XCTFail(host) }
            XCTAssertEqual(file.target.vaultId, "v1")
            XCTAssertEqual(file.path, "docs/plan.md")
        }
        let web = "https://acme.\(HappyCloud.web)"
        let link = try XCTUnwrap(CloudWebLink.parse("\(web)/vaults/v1/files/plan.md"))
        XCTAssertEqual(CloudWebLink.format(link, server: "acme"), "\(web)/surfaces/v1/files/plan.md", "written as every app opens it")
        XCTAssertEqual(CloudWebLink.format(HappyLink(.reference(.init(kind: .vault, id: "v1"))), server: "acme"), "\(web)/surfaces/v1")
        XCTAssertNotNil(CloudWebLink.parse("\(web)/vaults/v1"))
    }

    /// Only a server whose other apps open it is written `happy://vaults/<id>`.
    func testAMentionIsWrittenAsTheServersAppsOpenIt() {
        var references = References()
        references.surfaces = ["v1": .init(id: "v1", type: "vault", name: "Designs")]
        func written() -> [String] { Mentions.Places(rows: [], references: references).surfaces.compactMap(Mentions.link) }
        XCTAssertEqual(written(), ["[Designs](happy://surfaces/v1)"])
        references.writesVaultLinks = true
        XCTAssertEqual(written(), ["[Designs](happy://vaults/v1)"])
        XCTAssertEqual(Mentions.shown("See [Designs](happy://vaults/v1)").text, "See @Designs")
    }

    /// No words on a cluster call anything a Surface.
    func testALinkSaysWhatItNamesAndNeverASurface() {
        var references = References()
        references.server = "acme"
        references.surfaces = ["v1": .init(id: "v1", type: "vault", name: "Designs")]
        references.chats = ["c1": .init(name: "general", isDM: false)]
        for kind in ["vault", "surface"] {
            XCTAssertEqual(references.view(.init(kind: kind, id: "v1")), .link("Designs"))
            XCTAssertFalse(references.view(.init(kind: kind, id: "gone")).label.localizedCaseInsensitiveContains("surface"))
        }
        XCTAssertEqual(references.view(.init(kind: "surface", id: "c1")), .link("# general"), "a channel's old link opens it")
        references.artifacts["a1"] = .active(title: "Notes", type: "rich_document", latestVersion: 1)
        XCTAssertEqual(references.view(.init(kind: "surface", id: "a1")), .link("Notes"), "a document kept its ID")
        XCTAssertEqual(LinkPreview.Happy(type: "vault", access: true).kindLabel, "Vault")
        references.server = nil
        XCTAssertEqual(references.view(.init(kind: "surface", id: "gone")).label, "an unavailable surface", "a Happy Agent says what it always did")
    }

    // MARK: Search

    /// A vault the server found and the one the phone holds are one result.
    func testAVaultIsFoundOnce() throws {
        func result(_ json: String) throws -> Search.Result { try JSONDecoder().decode(Search.Result.self, from: Data(json.utf8)) }
        let vault = AgentWire.Surface(id: "v1", type: "vault", name: "Designs", access: "write")
        let local = Search.local(rows: [], surfaces: [vault], cluster: true, query: "design")
        XCTAssertEqual(local.map(\.key), ["vault:v1"])
        XCTAssertEqual(local.map(\.detail), ["Vault"], "no one joins a cluster's vault")
        for json in [#"{"type":"surface","key":"surface:v1","rank":1,"surfaceId":"v1","vaultId":"v1","surfaceType":"vault","name":"Designs"}"#,
                     #"{"type":"vault","key":"vault:v1","rank":1,"vaultId":"v1","name":"Designs"}"#] {
            let result = try result(json)
            XCTAssertEqual(Search.fusionKey(result), "vault:v1")
            XCTAssertEqual(Search.shown(result, names: .init(surfaces: ["v1": vault]))?.opens, .surface(id: "v1", type: "vault", name: "Designs"))
        }
        let file = try result(#"{"type":"vault_file","key":"vault_file:f1","rank":1,"vaultId":"v1","fileId":"f1","name":"Plan.md","path":"/Plan.md","kind":"file"}"#)
        XCTAssertEqual(Search.shown(file, names: .init(surfaces: ["v1": vault]))?.opens, .vaultItem(surfaceId: "v1", itemId: "f1", folder: false, vaultName: "Designs"))
        XCTAssertEqual(Search.local(rows: [], surfaces: [vault], query: "design").map(\.key), ["surface:v1"])
    }

    /// Narrowed to one kind of thing, a cluster is asked for that kind's
    /// types, and a vault, of no kind, is among everything alone.
    func testANarrowedSearchLeavesVaultsOut() {
        func types(_ scope: Search.Scope) -> [String] {
            Search.request("design", v2: true, vaults: true, scope: scope)["types"]?.arrayValue?.compactMap(\.stringValue) ?? []
        }
        let vault = AgentWire.Surface(id: "v1", type: "vault", name: "Designs", access: "write")
        XCTAssertTrue(types(.everything).contains("vault"))
        XCTAssertFalse(types(.everything).contains("surface"))
        for scope in Search.Scope.allCases where scope != .everything {
            XCTAssertEqual(types(scope), scope.types)
            XCTAssertEqual(Search.local(rows: [], surfaces: [vault], cluster: true, query: "design", scope: scope).count, 0, scope.rawValue)
        }
    }

    // MARK: A vault the person may not read

    /// 403 and 404 are the same to the reader: it isn't available.
    func testAVaultTheReaderMayNotReadIsMissing() async throws {
        for status in [403, 404] {
            let server = VaultItemsServer(items: status)
            let library = engine(server).vaults
            var states = await library.states("v1", folder: nil).makeAsyncIterator()
            var last: VaultFolderState?
            while let state = await states.next() {
                last = state
                if state.status == .missing { break }
            }
            XCTAssertEqual(last?.status, .missing, "\(status)")
        }
    }

    /// No event says a vault was lost: the policy, member or team that took
    /// it away does. It leaves home, the Files page and what links name; an
    /// open folder says it isn't there, its copy goes from the phone, and an
    /// upload on its way is kept, failed. Given back, all of it returns.
    func testAccessLostAndGivenBackShowsWithoutARestart() async throws {
        let directory = folder()
        let server = VaultItemsServer()
        let engine = engine(server, directory: directory)
        await engine.start()
        try await eventually("the vault is in the sidebar") { await self.home(engine)?.arranged?.contains { $0.targetId == "v1" } == true }
        let files = SurfaceCatalogFeed(engine: engine)
        await files.start()
        let library = engine.vaults
        func root() async -> VaultFolderState? {
            var states = await library.states("v1", folder: nil).makeAsyncIterator()
            return await states.next()
        }
        func shown() async -> Bool {
            let arranged = await home(engine)?.arranged?.contains { $0.targetId == "v1" } == true
            var states = await files.states().makeAsyncIterator()
            let listed = await states.next()?.surfaces.contains { $0.id == "v1" } == true
            var updates = await engine.vaultLists().makeAsyncIterator()
            let held = await updates.next()??.contains { $0.id == "v1" } == true
            XCTAssertEqual([listed, held], [arranged, arranged])
            return arranged
        }
        let watched = await library.states("v1", folder: nil)
        let watching = Task { for await _ in watched {} }
        try await eventually("its file is read") { await root()?.entries.map(\.id) == ["f1"] }
        let kept = VaultLibrary.resource("v1", folder: nil)
        try await eventually("its folder is kept") { try await engine.cachedResource(kept) != nil }
        let file = directory.appendingPathComponent("photo.jpg")
        try Data("photo".utf8).write(to: file)
        await library.upload("v1", parentId: nil, file: file, name: "photo.jpg")

        let access = #"[{"id":"v1","name":"Designs","access":"write"},{"id":"v2","name":"Policy","access":"read","policyVault":true}]"#
        for type in ["policies.changed", "member.updated", "team.member.removed"] {
            await server.setVaults(#"[{"id":"v2","name":"Policy","access":"read","policyVault":true}]"#)
            let reads = await server.asked.filter { $0.path == "/v0/vaults" }.count
            for _ in 0..<5 { await server.emit(type, [:]) }
            try await eventually("\(type): it is gone") { await self.home(engine)?.arranged?.contains { $0.targetId == "v1" } == false }
            let visible = await shown()
            XCTAssertFalse(visible)
            try await eventually("\(type): its open folder isn't there") { await root()?.status == .missing }
            let state = await root()
            XCTAssertEqual(state?.entries, [])
            XCTAssertEqual(state?.uploads.map(\.name), ["photo.jpg"])
            XCTAssertEqual(state?.uploads.first?.phase, .failed("not_found"), "kept, to send again")
            XCTAssertTrue(FileManager.default.fileExists(atPath: file.path))
            try await eventually("\(type): its copy is gone") { try await engine.cachedResource(kept) == nil }
            try await Task.sleep(for: .milliseconds(200))
            let after = await server.asked.filter { $0.path == "/v0/vaults" }.count
            XCTAssertLessThanOrEqual(after - reads, 2, "\(type): a burst is one read")

            await server.setVaults(access)
            await server.emit(type, [:])
            try await eventually("\(type): it is back") { await self.home(engine)?.arranged?.contains { $0.targetId == "v1" } == true }
            try await eventually("\(type): its open folder is read again") { await root()?.entries.map(\.id) == ["f1"] }
            try await eventually("\(type): and kept again") { try await engine.cachedResource(kept) != nil }
        }

        // Taken away while the phone wasn't listening: read as the stream comes back.
        await server.setVaults("[]")
        await server.dropStreams()
        try await eventually("gone after a reconnect") { await self.home(engine)?.arranged?.contains { $0.targetId == "v1" } == false }
        watching.cancel()
        await files.stop()
        await engine.stop()
        let asked = await server.asked
        XCTAssertFalse(asked.contains { $0.method == "POST" && $0.path.hasPrefix("/v0/sidebar/") }, "the server keeps its place")
    }

    /// Every read of a `.artifact` a cluster still holds, its Trash
    /// included, is a file; a Happy Agent's is its app.
    func testAnArtifactIsAFileOnAClusterAndAnAppOnAHappyAgent() async throws {
        for cloud in [true, false] {
            let expected: VaultEntry.Kind = cloud ? .bundle : .artifact
            let client = AgentClient(transport: VaultItemsServer(holdsApp: true), token: "t", signsIn: cloud, cluster: cloud)
            let listed = try await client.vaultEntries("v1", parentId: nil, pageCursor: nil).items
            XCTAssertEqual(listed.map(\.kind), [expected])
            let read = try await client.vaultEntry("v1", "f1", folder: false).entry
            XCTAssertEqual(read.kind, expected)
            let trashed = try await client.vaultTrash("v1", pageCursor: nil).items
            XCTAssertEqual(trashed.map(\.entry.kind), [expected])
        }
    }

    // MARK: Fixtures

    private static func json(_ text: String) throws -> JSONValue { try JSONDecoder().decode(JSONValue.self, from: Data(text.utf8)) }

    private static func kept(_ layout: SidebarArrangement, _ queue: [SidebarArrangementStore.Queued]) throws -> JSONValue {
        try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(SidebarArrangementStore.Kept(confirmed: layout, queue: queue, named: [:], spaceId: nil, collapsed: nil)))
    }
}

/// A server with two vaults at both of its addresses, a Surface that is no
/// vault, and a sidebar that names the first vault twice. It records what
/// it was asked.
private actor VaultItemsServer: AgentTransport {
    struct Asked: Sendable { var method: String, path: String, body: JSONValue? }

    static let all = #"{"vaultsApi":true,"vaultLinks":true,"vaults":true,"sidebarLayout":true,"viewers":true,"searchV2":true}"#
    static let sidebar = #"""
    {"revision":3,"spaces":[{"id":"home","name":"Home","orderKey":"a","widgets":[]}],"hidden":[],
     "entries":[{"spaceId":"home","item":"surface:v1","widgetId":null,"orderKey":"a"},{"spaceId":"home","item":"task:t1","widgetId":null,"orderKey":"b"},
                {"spaceId":"home","item":"vault:v1","widgetId":null,"orderKey":"c"},{"spaceId":"home","item":"surface:gone","widgetId":null,"orderKey":"d"}]}
    """#
    static func bootstrap(capabilities: String) -> String {
        #"""
        {"cursor":"c","profile":{"userId":"u1"},"userSettings":[],"projects":[],"workspaces":[],"bots":[],
         "tasks":[{"id":"t1","name":"Fix it","status":"active","ownerUserId":"u1","agent":{"id":"a1","rootAgentId":"a1","title":"Fix","status":"idle"}}],
         "taskMemberships":[{"taskId":"t1","orderKey":"a"}],
         "surfaces":[{"id":"v1","type":"vault","name":"Designs","access":"write","members":[]},{"id":"s1","type":"document","name":"Shared notes","members":[]}],
         "health":{"ready":true,"capabilities":\#(capabilities)}}
        """#
    }

    private(set) var asked: [Asked] = []
    private var vaults = #"[{"id":"v1","name":"Designs","access":"write"},{"id":"v2","name":"Policy","access":"read","policyVault":true}]"#
    private var emitted = 0
    private let capabilities: String
    private let down: Bool
    private let items: Int
    private var streams: [AsyncThrowingStream<Data, Error>.Continuation] = []

    /// Its file is a `.artifact`, there from before.
    private let holdsApp: Bool
    private var file: String {
        holdsApp ? Self.file.replacingOccurrences(of: "design.md", with: "Site.artifact").replacingOccurrences(of: #""kind":"file""#, with: #""kind":"artifact""#) : Self.file
    }

    init(capabilities: String = VaultItemsServer.all, down: Bool = false, items: Int = 200, holdsApp: Bool = false) {
        self.holdsApp = holdsApp
        self.capabilities = capabilities
        self.down = down
        self.items = items
    }

    private static let file = #"{"id":"f1","vaultId":"v1","parentId":null,"name":"design.md","kind":"file","latestVersion":1,"size":4,"sha256":"a","mediaType":"text/markdown","artifact":null,"createdAt":1,"createdBy":{"userId":null,"agentId":null},"updatedAt":1,"updatedBy":{"userId":null,"agentId":null},"deletedAt":null,"version":"a"}"#

    /// The connection breaks; the phone opens another.
    func dropStreams() {
        streams.forEach { $0.finish(throwing: URLError(.networkConnectionLost)) }
        streams = []
    }

    func setVaults(_ json: String) { vaults = json }

    func emit(_ type: String, _ payload: [String: JSONValue]) {
        let event = JSONValue.object(["type": .string(type), "payload": .object(payload)])
        let data = String(decoding: (try? JSONEncoder().encode(event)) ?? Data(), as: UTF8.self)
        emitted += 1
        streams.forEach { $0.yield(Data("id: e\(emitted)\nevent: event\ndata: \(data)\n\n".utf8)) }
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) throws -> HTTP1Response {
        asked.append(.init(method: method, path: path, body: body.flatMap { try? JSONDecoder().decode(JSONValue.self, from: $0) }))
        if down { throw URLError(.notConnectedToInternet) }
        func json(_ text: String, status: Int = 200) -> HTTP1Response { .init(status: status, body: Data(text.utf8)) }
        let route = path.split(separator: "?").first.map(String.init) ?? path
        switch (method, route) {
        case (_, "/v0/health"): return json(#"{"ready":true,"capabilities":\#(capabilities)}"#)
        case (_, "/v0/bootstrap/desktop"): return json(Self.bootstrap(capabilities: capabilities))
        case (_, "/v0/sidebar"): return json(Self.sidebar)
        case ("POST", let route) where route.hasPrefix("/v0/sidebar/"): return json(Self.sidebar)
        case (_, "/v0/vaults"): return json(#"{"vaults":\#(vaults),"cursor":"c"}"#)
        case (_, "/v0/surfaces"): return json(#"{"surfaces":[{"id":"v1","type":"vault","name":"Designs"},{"id":"s1","type":"document","name":"Shared notes"}]}"#)
        case ("GET", let route) where holdsApp && route.hasSuffix("/trash"): return json(#"{"items":[{"item":\#(file),"path":"/Site.artifact"}],"nextPageCursor":null}"#)
        case ("GET", let route) where holdsApp && route.hasSuffix("/files/f1"): return json(#"{"file":\#(file),"path":"/Site.artifact","ancestors":[],"inTrash":false}"#)
        case (_, let route) where holdsApp && route.hasSuffix("/items"): return json(#"{"items":[\#(file)],"nextPageCursor":null}"#)
        case (_, let route) where route.hasSuffix("/items"):
            // A cluster refuses a vault it doesn't list for the person.
            if route == "/v0/vaults/v1/items", !vaults.contains(#""v1""#) { return json(#"{"code":"forbidden","error":"No."}"#, status: 403) }
            return items == 200 ? json(#"{"items":[\#(route == "/v0/vaults/v1/items" ? Self.file : "")],"nextPageCursor":null}"#) : json(#"{"code":"no","error":"No."}"#, status: items)
        case ("POST", "/v0/vault-uploads"): return json(#"{"upload":{"id":"u1","size":5,"received":0,"status":"receiving"}}"#, status: 201)
        case (_, let route) where route.hasPrefix("/v0/vault-uploads/"): throw URLError(.networkConnectionLost)
        case ("PATCH", _), ("POST", "/v0/surfaces/s1/join"): return json("{}")
        case ("POST", "/v0/search"):
            return json(#"""
            {"results":[{"type":"surface","key":"surface:v1","rank":1,"surfaceId":"v1","vaultId":"v1","surfaceType":"vault","name":"Designs"},
              {"type":"surface","key":"surface:s1","rank":2,"surfaceId":"s1","surfaceType":"document","name":"Design notes"},
              {"type":"vault_file","key":"vault_file:f1","rank":3,"surfaceId":"v1","vaultId":"v1","fileId":"f1","name":"design.md","path":"/design.md","kind":"file"}]}
            """#)
        case ("PUT", let route) where route.hasPrefix("/v0/viewers/"): return json(#"{"targets":[]}"#)
        case (_, "/v0/tasks"): return json(#"{"tasks":[]}"#)
        case (_, "/v0/bots"): return json(#"{"bots":[]}"#)
        default: return json(#"{"error":"Not found."}"#, status: 404)
        }
    }

    func stream(path: String, credential: String, headers: [String: String]) throws -> HTTP1Stream {
        if down { throw URLError(.notConnectedToInternet) }
        let (body, continuation) = AsyncThrowingStream<Data, Error>.makeStream()
        continuation.yield(Data("event: hello\ndata: {\"cursor\":\"c\",\"gap\":true}\n\n".utf8))
        streams.append(continuation)
        return .init(status: 200, body: body)
    }

    func reset() {}
    func close() {}
}
