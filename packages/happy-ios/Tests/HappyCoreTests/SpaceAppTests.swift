import Foundation
import HappyWire
import XCTest
@testable import HappyCore

final class SpaceAppTests: XCTestCase {
    static let id = "testspace123456789012345"
    static let revision = "42a9e04d-42be-4c15-88ed-dc466cb11ccc"
    static let object = #"{"id":"\#(id)","type":"html","title":"Ballot","version":"\#(revision)","ownerUserId":"user","publishedVersion":1,"draftVersion":2,"sharing":{"kind":"users","userIds":[]}}"#

    func testPreviewShortcutBecomesLiveInPlaceOnlyAfterMetadataConfirmsPublication() throws {
        let draft = SpaceApp.Opened(id: Self.id, title: "Draft", preview: true)
        let other = SpaceApp.Opened(id: "testspace123456789012346", title: "Check-in", preview: false)
        let published = Self.object.replacingOccurrences(of: "\"draftVersion\":2", with: "\"draftVersion\":null")
        let live = try JSONDecoder().decode(SpaceApp.self, from: Data(published.utf8))
        var opened = OpenedSpaces()
        opened.open(draft)
        opened.open(other)
        opened.reconcile(draft, with: live)
        XCTAssertEqual(opened.items, [other, .init(id: Self.id, title: "Ballot", preview: false)])
        opened.close(Self.id)
        opened.reconcile(draft, with: live)
        XCTAssertEqual(opened.items, [other])
        opened.open(draft)
        let empty = published.replacingOccurrences(of: "\"publishedVersion\":1", with: "\"publishedVersion\":null")
        opened.reconcile(draft, with: try JSONDecoder().decode(SpaceApp.self, from: Data(empty.utf8)))
        XCTAssertEqual(opened.items, [other])
    }

    func testOnlyConfirmedDenialOrDisappearanceClosesARunningApp() {
        for code in [401, 403, 404, 410, 429, 500, 503] {
            XCTAssertEqual(SpaceApp.lostAccess(AgentClientError.status(code, code: nil, message: nil)), code <= 410)
        }
        XCTAssertTrue(SpaceApp.lostAccess(AgentClientError.revoked))
        XCTAssertTrue(SpaceApp.lostAccess(BrowserError.forbidden))
        XCTAssertTrue(SpaceApp.lostAccess(BrowserError.upstream(401)))
        XCTAssertFalse(SpaceApp.lostAccess(URLError(.timedOut)))
        XCTAssertFalse(SpaceApp.lostAccess(AgentClientError.invalidResponse))
        XCTAssertFalse(SpaceApp.shouldRetry(AgentClientError.invalidResponse))
        XCTAssertFalse(SpaceApp.shouldRetry(AgentClientError.status(422, code: nil, message: nil)))
        XCTAssertTrue(SpaceApp.shouldRetry(URLError(.timedOut)))
        XCTAssertTrue(SpaceApp.shouldRetry(AgentClientError.status(503, code: nil, message: nil)))
        XCTAssertEqual([0, 1, 2, 5, 500].map(SpaceApp.retryDelay), [1, 2, 4, 30, 30].map { .seconds($0) })
    }

    func testOnlyTheActiveViewerMayRecoverItsPlaceUntilManualRemoval() {
        let a = SpaceApp.Opened(id: Self.id, title: "Ballot", preview: true)
        let b = SpaceApp.Opened(id: "testspace123456789012346", title: "Check-in", preview: false)
        let viewer = UUID()
        var opened = OpenedSpaces()
        opened.open(a, viewer: viewer)
        opened.open(b)
        opened.reconcile(a, with: nil)
        opened.restore(a, viewer: UUID())
        XCTAssertEqual(opened.items, [b])
        opened.restore(a, viewer: viewer)
        XCTAssertEqual(opened.items, [b, a])
        opened.reconcile(a, with: nil)
        opened.close(a.id)
        opened.restore(a, viewer: viewer)
        XCTAssertEqual(opened.items, [b])
        opened.open(a, viewer: viewer)
        opened.reconcile(a, with: nil)
        opened.endViewing(viewer)
        opened.restore(a, viewer: viewer)
        XCTAssertEqual(opened.items, [b])
    }

    func testCapabilityCycleRetainsOnlyAnActiveViewersPlaceAndRestoresItsAuthorizedScope() throws {
        let viewer = UUID()
        let preview = SpaceApp.Opened(id: Self.id, title: "Private preview", preview: true)
        let other = SpaceApp.Opened(id: "testspace123456789012346", title: "Check-in", preview: false)
        var opened = OpenedSpaces()
        opened.open(other)
        opened.open(preview, viewer: viewer)
        opened.lostCapability()
        XCTAssertTrue(opened.items.isEmpty)
        opened.restore(other, viewer: viewer)
        XCTAssertTrue(opened.items.isEmpty)
        opened.restore(preview, viewer: viewer)
        let published = Self.object.replacingOccurrences(of: "\"draftVersion\":2", with: "\"draftVersion\":null")
        opened.reconcile(preview, with: try JSONDecoder().decode(SpaceApp.self, from: Data(published.utf8)))
        XCTAssertEqual(opened.items.first?.preview, false)
        opened.restore(preview, viewer: viewer)
        XCTAssertEqual(opened.items, [preview])
        opened.close(preview.id)
        opened.lostCapability()
        opened.restore(preview, viewer: viewer)
        XCTAssertTrue(opened.items.isEmpty)
    }

    func testDrawerOnlyListsIndividuallyOpenedSpacesAndReusesTheRowAcrossScopes() throws {
        let desktop = try JSONDecoder().decode(DesktopSnapshot.self, from: Data(#"{"cursor":"c","projects":[],"workspaces":[],"bots":[],"tasks":[],"taskMemberships":[],"surfaces":[]}"#.utf8))
        let live = SpaceApp.Opened(id: Self.id, title: "Live", preview: false)
        let draft = SpaceApp.Opened(id: Self.id, title: "Draft", preview: true)
        let space = try JSONDecoder().decode(SpaceApp.self, from: Data(Self.object.utf8))
        let other = SpaceApp.Opened(id: "testspace123456789012346", title: "Check-in", preview: false)
        var opened = OpenedSpaces()
        func drawer(_ account: OpenedSpaces) -> [Row] {
            let rows = SidebarRows.make(desktop, settings: [:], openedSpaces: account.items, plugins: true)
            XCTAssertEqual(rows.first?.label, "Artifacts")
            XCTAssertEqual(rows.compactMap(\.openSpace), account.items)
            if !account.items.isEmpty { XCTAssertEqual(rows[2].label, "Spaces") }
            XCTAssertFalse(Drawer.home(rows).contains { $0.id.hasPrefix("open-spaces:") })
            XCTAssertFalse(Drawer.home(rows).contains { $0.openSpace != nil })
            return Drawer.items(rows, home: Drawer.homeRow(label: "Home"))
        }
        opened.open(live)
        opened.open(other)
        XCTAssertEqual(drawer(opened).compactMap(\.openSpace), [other, live])
        opened.reconcile(live, with: space)
        XCTAssertEqual(drawer(opened).compactMap(\.openSpace).map(\.id), [other.id, live.id])
        opened.open(live)
        XCTAssertEqual(drawer(opened).compactMap(\.openSpace), [live, other])
        opened.open(draft)
        opened.open(draft)
        let rows = drawer(opened)
        XCTAssertEqual(rows.compactMap(\.targetKind), ["home", "artifacts", "plugins", "openSpace", "openSpace"])
        XCTAssertEqual(rows[3].label, "Spaces")
        XCTAssertEqual(rows.suffix(3).map(\.kind), [.section, .space, .space])
        XCTAssertFalse(rows.suffix(2).contains(where: \.hasTrailingMark))
        XCTAssertEqual(rows.compactMap(\.openSpace), [draft, other])
        let empty = drawer(OpenedSpaces())
        XCTAssertEqual(empty.compactMap(\.targetKind), ["home", "artifacts", "plugins"])
        XCTAssertEqual(empty.map(\.kind), [.space, .space, .space])
        opened.reconcile(live, with: nil)
        XCTAssertEqual(opened.items, [draft, other])
        opened.close(Self.id)
        opened.reconcile(draft, with: space)
        XCTAssertEqual(drawer(opened).compactMap(\.openSpace), [other])
        opened.open(live)
        opened.reconcile(live, with: nil)
        XCTAssertEqual(opened.items, [other])
    }

    func testLinkKeepsItsModeAndLabelAndNeverCrossesInstallations() throws {
        let root = "happy://spaces/\(Self.id)"
        var references = References()
        for preview in [true, false] {
            references.servesSpaces = false
            let url = root + (preview ? "?preview=true" : "")
            let link = try XCTUnwrap(HappyLink(url))
            XCTAssertEqual(link.target, .reference(.init(kind: .space, id: Self.id, preview: preview)))
            XCTAssertEqual(link.url, url)
            XCTAssertEqual(ChatLinks.kind(url, references: references), .words)
            references.servesSpaces = true
            XCTAssertEqual(ChatLinks.kind(url, references: references), .here(link, busy: false))
            XCTAssertEqual(HappyReferences.markdown("Open \(url).", view: references.view), "Open [\(url)](\(url)).")
            XCTAssertEqual(HappyReferences.markdown("`\(url)`", view: references.view), "`\(url)`")
            let label = "[Our lunch](\(url))"
            XCTAssertEqual(HappyReferences.markdown(label, view: references.view), label)
            let other = try XCTUnwrap(HappyLink(link.target, instanceId: "otherteam123456789012345").url)
            XCTAssertEqual(ChatLinks.kind(other, references: references), .words)
        }
        for suffix in ["/", "?preview=false", "?preview=1", "?preview=true&preview=true", "?version=2", "#other", "\n"] {
            XCTAssertNil(HappyLink(root + suffix))
        }
        XCTAssertNil(HappyLink("happy://spaces/short"))
    }

    func testOnlyCompletedSpaceToolsShowCardsAndTheySurviveFoldingWhenEnabled() throws {
        let result = try JSONValue.decode(Data("{\"space\":\(Self.object)}".utf8))
        let tool = ChatItem.Tool(name: "save_space_draft", status: "completed", result: result)
        XCTAssertEqual(tool.spaceResult?.preview, true)
        XCTAssertEqual(tool.spaceResult?.version, 2)
        XCTAssertEqual(ChatItem.Tool(name: "publish_space", status: "completed", result: result).spaceResult?.version, 1)
        XCTAssertNil(ChatItem.Tool(name: "publish_space", status: "failed", result: result).spaceResult)
        XCTAssertNil(ChatItem.Tool(name: "some_tool", status: "completed", result: result).spaceResult)
        let items = [ChatItem(id: "call", role: .tool(tool), pieces: [], delivery: .sent, turn: "t"),
                     ChatItem(id: "reply", role: .agent, pieces: [.text("Here it is")], delivery: .sent, turn: "t"),
                     ChatItem(id: "end", role: .turnEnd(.init(reason: "completed", durationMs: nil, tools: 1, copyText: nil)), pieces: [], delivery: .sent, turn: "t")]
        for grouped in [true, false] {
            for serves in [true, false] {
                var memory = ToolSections.Memory()
                let shown = TurnFold.shown(items, working: false, queued: 0, grouped: grouped, expanded: [], memory: &memory, spaces: serves)
                XCTAssertEqual(shown.contains { $0.id == "call" }, serves)
            }
        }
    }

    func testSpaceAppRoutesAreScopedEvenForEncodedPaths() throws {
        let base = "/v0/spaces/\(Self.id)"
        for preview in [true, false] {
            let files = BrowserFiles.space(id: Self.id, version: 3, preview: preview)
            XCTAssertEqual(try BrowserPolicy.path(target: "/api/v1/kv/test?q=a%20b", files: files), base + (preview ? "/preview" : "") + "/api/v1/kv/test?q=a%20b")
            XCTAssertEqual(try BrowserPolicy.path(target: "/img/logo.png", files: files), base + "/versions/3/files/img/logo.png")
            XCTAssertEqual(try BrowserPolicy.path(target: "/memory-access", files: files), base + "/versions/3/files/memory-access")
            for method in ["PUT", "DELETE"] {
                let grant = BrowserHTTPHead(line: "\(method) /memory-access HTTP/1.1", fields: [("Host", "page.invalid"), ("Origin", "null")])
                let host = try XCTUnwrap(BrowserPolicy.Authority(url: URL(string: "http://page.invalid/")!))
                XCTAssertThrowsError(try grant.spacePreflight(files: files, authority: host))
            }
            for target in ["/api", "/api/v0/foo", "//other", "/api/v1/%2e%2e/owner", "/api/v1/%252e%252e", "/api/v1/a%2fb", "/a\\b"] {
                XCTAssertThrowsError(try BrowserPolicy.path(target: target, files: files), target)
            }
            let head = BrowserHTTPHead(line: "POST /api/v1/kv HTTP/1.1", fields: [("Cookie", "page"), ("Origin", "null"), ("X-Happy-Dev-User", "other"), ("Authorization", "page"), ("If-Match", "rev")])
            let request = try head.filesRequest(files, credential: "native")
            XCTAssertEqual(request.value("authorization"), "Bearer native")
            XCTAssertEqual(request.value("if-match"), "rev")
            for field in ["cookie", "x-happy-dev-user", "origin"] { XCTAssertNil(request.value(field)) }
        }
    }

    func testNoWidenedFilePolicyAndNoRedirectsOrGenericCORS() throws {
        let policy = "sandbox allow-scripts; connect-src 'self'"
        let head = BrowserHTTPHead(line: "HTTP/1.1 200 OK", fields: [("Set-Cookie", "page"), ("Content-Security-Policy", policy), ("Access-Control-Allow-Origin", "*")])
        let response = try head.spaceResponse(host: "s.happy-artifact.invalid")
        XCTAssertEqual(response.value("Content-Security-Policy"), "sandbox allow-scripts; connect-src http://s.happy-artifact.invalid")
        XCTAssertEqual(response.value("Access-Control-Allow-Origin"), "null")
        XCTAssertNil(response.value("Set-Cookie"))
        XCTAssertThrowsError(try BrowserHTTPHead(line: "HTTP/1.1 302 Found", fields: []).spaceResponse(host: "s.happy-artifact.invalid"))
        let allowed = try XCTUnwrap(BrowserPolicy.Authority(url: URL(string: "http://sample.invalid/")!))
        let files = BrowserFiles.space(id: Self.id, version: 1, preview: false)
        var preflight = BrowserHTTPHead(line: "OPTIONS /api/v1/kv/test HTTP/1.1", fields: [("Host", "sample.invalid"), ("Origin", "null"), ("Access-Control-Request-Method", "PUT"), ("Access-Control-Request-Headers", "if-match,content-type")])
        XCTAssertEqual(try preflight.spacePreflight(files: files, authority: allowed)?.value("Access-Control-Allow-Origin"), "null")
        preflight.fields[1].1 = "https://another.invalid"
        XCTAssertThrowsError(try preflight.spacePreflight(files: files, authority: allowed))
    }
}

private actor SpaceTransport: AgentTransport {
    let enabled: Bool
    private(set) var reads: [String] = []
    private(set) var writes: [(method: String, path: String, ifMatch: String?, json: JSONValue?)] = []
    enum Policy { case enabled, denied, absent }
    private var policy = Policy.enabled
    private var grants = Set<String>()
    func setPolicy(_ next: Policy) { policy = next }

    let object: String
    init(enabled: Bool = true, object: String = SpaceAppTests.object) { self.enabled = enabled; self.object = object }
    func close() {}
    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) throws -> HTTP1Response {
        if method == "GET" { reads.append(path) }
        else { writes.append((method, path, headers["If-Match"], try body.map { try JSONValue.decode($0) })) }
        let answer: String
        if path == "/v0/health" {
            answer = #"{"capabilities":{"spaces":\#(enabled)}}"#
        } else if path.hasSuffix("/api/v1/memory/access") || path.hasSuffix("/memory-access") {
            let check = path.hasSuffix("/api/v1/memory/access")
            let scope = credential + String(path.dropLast(check ? "/api/v1/memory/access".count : "/memory-access".count))
            if check && policy == .absent { return HTTP1Response(status: 403, body: Data(#"{"code":"feature_not_installed"}"#.utf8)) }
            if method == "PUT" {
                guard policy == .enabled else { return HTTP1Response(status: 403, body: Data()) }
                grants.insert(scope)
            }
            if method == "DELETE" {
                grants.remove(scope)
                return HTTP1Response(status: 204, body: Data())
            }
            let grant = grants.contains(scope) ? #"{"access":"write"}"# : "null"
            answer = check ? #"{"access":"\#(grants.contains(scope) ? "write" : "read")","maySeekWrite":\#(policy == .enabled),"grant":\#(grant)}"# : #"{"grant":\#(grant)}"#
        } else if path.hasPrefix("/v0/spaces?") {
            answer = #"{"spaces":[\#(object)],"nextPageCursor":"more","cursor":"1"}"#
        } else if path.hasSuffix("/versions/preview") || path.hasSuffix("/versions/latest") {
            // The server returns live even when the caller asks for preview.
            answer = #"{"space":\#(object),"version":{"number":1,"title":"Test","spaceId":"\#(SpaceAppTests.id)","entryPath":"index.html","files":[{"path":"index.html","mimeType":"text/html","size":9}]}}"#
        } else if path.hasSuffix("/join") || path.hasSuffix("/leave") {
            answer = #"{"spaceId":"\#(SpaceAppTests.id)","joined":\#(path.hasSuffix("/join"))}"#
        } else { answer = #"{"space":\#(object)}"# }
        return HTTP1Response(status: 200, body: Data(answer.utf8))
    }
}

extension SpaceAppTests {
    func testCatalogSkipsUnsupportedEntriesAndIndividualReadsStayStrict() async throws {
        let unknown = [Self.object.replacingOccurrences(of: "html", with: "future"),
                       Self.object.replacingOccurrences(of: Self.revision, with: "unknown"),
                       Self.object.replacingOccurrences(of: "users", with: "organization"), "null", "{}"]
        let mixed = (unknown + [Self.object]).joined(separator: ",")
        let client = AgentClient(transport: SpaceTransport(object: mixed), token: "test")
        let first = try await client.spacePages(query: "", joined: true, through: 1)
        XCTAssertEqual(first.items.map(\.id), [Self.id])
        XCTAssertEqual(first.cursor, "more")
        let pages = try await client.spacePages(query: "", joined: true, through: 5, startingWith: first)
        XCTAssertEqual(pages.count, 2)
        XCTAssertNil(pages.cursor, "A repeated cursor must not offer Show more forever")
        for bad in unknown {
            let strict = AgentClient(transport: SpaceTransport(object: bad), token: "test")
            do { _ = try await strict.spaceApp(Self.id); XCTFail("Accepted unsupported metadata") } catch {}
            do { _ = try await strict.spaceEdition(Self.id, preview: false); XCTFail("Accepted unsupported edition") } catch {}
        }
    }

    func testMemberMemoryGrantsAreSeparateByViewerSpaceAndScopeAndRevocableWhenAbsent() async throws {
        let server = SpaceTransport()
        let client = AgentClient(transport: server, token: "me", signsIn: true)
        let other = AgentClient(transport: server, token: "another", signsIn: true)
        let id = Self.id, path = "/v0/spaces/" + id
        for preview in [true, false] {
            let base = path + (preview ? "/preview" : "")
            let before = try await client.spaceMemory(id, preview: preview)
            XCTAssertEqual(before, .init(access: .read, maySeekWrite: true, canRevoke: false))
            let checks = await server.reads
            XCTAssertEqual(checks.last, base + "/api/v1/memory/access")
            try await client.setSpaceMemoryWrite(id, preview: preview, enabled: true)
            let mine = try await client.spaceMemory(id, preview: preview)
            XCTAssertEqual(mine, .init(access: .write, maySeekWrite: false, canRevoke: true))
            let differentMode = try await client.spaceMemory(id, preview: !preview)
            let differentSpace = try await client.spaceMemory("testspace123456789012346", preview: preview)
            let differentUser = try await other.spaceMemory(id, preview: preview)
            XCTAssertEqual([differentMode, differentSpace, differentUser], [before, before, before])
            await server.setPolicy(.absent)
            let offline = try await client.spaceMemory(id, preview: preview)
            XCTAssertEqual(offline, .init(access: nil, maySeekWrite: false, canRevoke: true))
            let reads = await server.reads
            XCTAssertEqual(reads.last, base + "/memory-access")
            try await client.setSpaceMemoryWrite(id, preview: preview, enabled: false)
            let gone = try await client.spaceMemory(id, preview: preview)
            XCTAssertEqual(gone, .init(access: nil, maySeekWrite: false, canRevoke: false))
            let changes = await server.writes.suffix(2)
            XCTAssertEqual(changes.map(\.method), ["PUT", "DELETE"])
            XCTAssertEqual(changes.map(\.path), Array(repeating: base + "/memory-access", count: 2))
            XCTAssertEqual(changes.map(\.json), [.object(["access": .string("write")]), nil])
            XCTAssertTrue(changes.allSatisfy { $0.ifMatch == nil })
            await server.setPolicy(.enabled)
            let restored = try await client.spaceMemory(id, preview: preview)
            XCTAssertEqual(restored, before)
        }
    }

    func testMemoryPolicyDenialAndSignedOutRequestsFailClosed() async throws {
        let server = SpaceTransport()
        let paired = AgentClient(transport: server, token: "device")
        do { _ = try await paired.spaceMemory(Self.id, preview: false); XCTFail("No signed-in member") } catch BrowserError.forbidden {}
        do { try await paired.setSpaceMemoryWrite(Self.id, preview: true, enabled: true); XCTFail("No signed-in member") } catch BrowserError.forbidden {}
        let reads = await server.reads, writes = await server.writes
        XCTAssertTrue(reads.isEmpty && writes.isEmpty)
        await server.setPolicy(.denied)
        let client = AgentClient(transport: server, token: "me", signsIn: true)
        let denied = try await client.spaceMemory(Self.id, preview: true)
        XCTAssertEqual(denied, .init(access: .read, maySeekWrite: false, canRevoke: false))
        do { try await client.setSpaceMemoryWrite(Self.id, preview: true, enabled: true); XCTFail("Denied") } catch AgentClientError.status(403, _, _) {}
        let unchanged = try await client.spaceMemory(Self.id, preview: true)
        XCTAssertEqual(unchanged, denied)
    }

    func testCatalogQueriesAndManagerWritesUseTheVisibleRevision() async throws {
        let server = SpaceTransport()
        let client = AgentClient(transport: server, token: "test")
        let page = try await client.spaceApps(query: "tacos & tea", joined: false, cursor: "a+b")
        let reads = await server.reads
        XCTAssertEqual(reads.last, "/v0/spaces?joined=false&limit=50&q=tacos%20%26%20tea&pageCursor=a%2Bb")
        let space = try XCTUnwrap(page.spaces.first)
        try await client.setSpaceJoined(space.id, joined: true)
        try await client.setSpaceJoined(space.id, joined: false)
        _ = try await client.changeSpace(space, .publish)
        _ = try await client.changeSpace(space, .discard)
        _ = try await client.changeSpace(space, .shareWithUsers(["person"]))
        let writes = await server.writes
        XCTAssertEqual(writes.map(\.path), ["join", "leave", "publish", "discard", "sharing"].map { "/v0/spaces/\(space.id)/" + $0 })
        XCTAssertEqual(writes.map(\.ifMatch), [nil, nil, Self.revision, Self.revision, Self.revision])
        XCTAssertEqual(writes[2].json?["draftVersion"], .number(2))
        XCTAssertEqual(writes[4].method, "PUT")
        XCTAssertEqual(writes[4].json?["userIds"], .array([.string("person")]))
    }

    func testMissingCapabilityMakesNoSpaceRequestAndAPreviewNeverBecomesLive() async throws {
        let off = SpaceTransport(enabled: false)
        do {
            _ = try await AgentClient(transport: off, token: "test").spaceEdition(Self.id, preview: false)
            XCTFail("Unsupported")
        } catch BrowserError.unavailable {}
        let reads = await off.reads
        XCTAssertEqual(reads, ["/v0/health"])
        let client = AgentClient(transport: SpaceTransport(), token: "test")
        _ = try await client.spaceEdition(Self.id, preview: false)
        do {
            _ = try await client.spaceEdition(Self.id, preview: true)
            XCTFail("Wrong edition")
        } catch AgentClientError.invalidResponse {}
    }

    func testSpaceInvalidationsIncludeEventsGapsAndGaplessResumes() async throws {
        let store = Store(client: AgentClient(transport: SpaceTransport(), token: "test"))
        let stream = await store.events(matching: SpaceApp.refreshEvents, onResume: true)
        let changes = ["spaces.changed", "policies.changed", "member.joined", "member.removed", "team.updated", "role.updated", "features.updated"]
        for change in changes { await store.externalEvent(.object(["type": .string(change), "payload": .object([:])])) }
        await store.externalOpened(missedBefore: nil)
        await store.externalOpened(missedBefore: "c")
        var iterator = stream.makeAsyncIterator()
        for change in changes {
            guard case .event(let event)? = await iterator.next() else { return XCTFail("Missing change: \(change)") }
            XCTAssertEqual(event["type"]?.stringValue, change)
        }
        guard case .resync(let start, _, _)? = await iterator.next(),
              case .resync(let missed, _, _)? = await iterator.next() else { return XCTFail("Missing update") }
        XCTAssertNil(start)
        XCTAssertEqual(missed, "c")
    }
}
