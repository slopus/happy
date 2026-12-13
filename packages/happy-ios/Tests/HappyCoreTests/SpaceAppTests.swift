import Foundation
import HappyWire
import XCTest
@testable import HappyCore

final class SpaceAppTests: XCTestCase {
    static let id = "testspace123456789012345"
    static let revision = "42a9e04d-42be-4c15-88ed-dc466cb11ccc"
    static let object = #"{"id":"\#(id)","type":"html","title":"Ballot","version":"\#(revision)","ownerUserId":"user","publishedVersion":1,"draftVersion":2,"sharing":{"kind":"users","userIds":[]}}"#

    func testSpacesAreACapabilityGatedPlaceBesideArtifacts() throws {
        let desktop = try JSONDecoder().decode(DesktopSnapshot.self, from: Data(#"{"cursor":"c","projects":[],"workspaces":[],"bots":[],"tasks":[],"taskMemberships":[],"surfaces":[]}"#.utf8))
        for enabled in [false, true] {
            let rows = SidebarRows.make(desktop, settings: [:], spaces: enabled, plugins: true)
            let items = Drawer.items(rows, home: Drawer.homeRow(label: "Home"))
            XCTAssertEqual(items.compactMap(\.targetKind), enabled ? ["home", "artifacts", "spaces", "plugins"] : ["home", "artifacts", "plugins"])
            XCTAssertFalse(Drawer.home(rows).contains { $0.targetKind == "spaces" })
        }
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

    init(enabled: Bool = true) { self.enabled = enabled }
    func close() {}
    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) throws -> HTTP1Response {
        let object = SpaceAppTests.object
        if method == "GET" { reads.append(path) }
        else { writes.append((method, path, headers["If-Match"], try body.map { try JSONValue.decode($0) })) }
        let answer: String
        if path == "/v0/health" {
            answer = #"{"capabilities":{"spaces":\#(enabled)}}"#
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
        let stream = await store.events(matching: ["spaces.changed"], onResume: true)
        await store.externalEvent(.object(["type": .string("spaces.changed"), "payload": .object([:])]))
        await store.externalOpened(missedBefore: nil)
        await store.externalOpened(missedBefore: "c")
        var iterator = stream.makeAsyncIterator()
        guard case .event? = await iterator.next(), case .resync(let start, _, _)? = await iterator.next(),
              case .resync(let missed, _, _)? = await iterator.next() else { return XCTFail("Missing update") }
        XCTAssertNil(start)
        XCTAssertEqual(missed, "c")
    }
}
