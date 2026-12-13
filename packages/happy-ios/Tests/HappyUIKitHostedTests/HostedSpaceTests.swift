#if canImport(UIKit)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyWire
import UIKit
import WebKit
import XCTest

/// Use the actual WKWebView, CONNECT proxy and CORS preflight. Only the far
/// end of the authenticated transport is fake. The HTML sees no credential.
@MainActor
final class HostedSpaceTests: XCTestCase {
    func testViewerRechecksAccessOnChangeAndResumeAndClosesWhenCapabilityGoesAway() async throws {
        try await exerciseAccessChanges(make: { SpaceViewController(session: $0, id: SpaceTestServer.id, preview: true) }) { screen, visible in
            !screen.children.isEmpty == visible && (visible || screen.contentUnavailableConfiguration != nil)
        }
    }

    func testJoinedAndDiscoverReconcileWithoutManualRefresh() async throws {
        try await exerciseAccessChanges(make: SpacesViewController.init(session:)) { screen, visible in
            guard let list = screen.view.subviews.compactMap({ $0 as? CardListView }).first else { return false }
            let ids = list.items.map(\.id)
            if !visible { return ids == ["spaces:note"] }
            return ids.filter { !$0.hasPrefix("spaces:") } == [SpaceTestServer.id, SpaceTestServer.other]
        }
    }

    private func exerciseAccessChanges(make: (Session) -> UIViewController, matches: (UIViewController, Bool) -> Bool) async throws {
        let server = SpaceTestServer()
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "spaces-test", credentialStore: InMemoryCredentialStore(), storeDirectory: nil, agentTransport: { _ in server })
        await account.agentConnections.setForeground(false)
        let connection = try await account.agentConnections.add(AgentConnectionCredentials(address: "space-test", port: 1, deviceID: UUID().uuidString, deviceToken: "test-session"), name: "Test")
        let context = AppContext(account: account, variant: .development, version: "test")
        let session = try XCTUnwrap(Session.session(for: connection.id, context: context))
        let served = try await session.client.health()
        await session.store.externalCapabilities(served.capabilities)
        let screen = make(session)
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: UINavigationController(rootViewController: screen))
        defer {
            window.isHidden = true
            Session.forget(connection.id)
            Task { try? await account.agentConnections.remove(connection.id) }
        }
        func expectAccess(_ visible: Bool) async throws {
            for _ in 0..<100 {
                if matches(screen, visible) { return }
                try await Task.sleep(for: .milliseconds(50))
            }
            XCTFail("\(type(of: screen)) should show Space content: \(visible)")
        }
        try await expectAccess(true)
        await server.setAllowed(false)
        await session.store.externalEvent(.object(["type": .string("spaces.changed"), "payload": .object([:])]))
        try await expectAccess(false)
        await server.setAllowed(true)
        await session.store.externalOpened(missedBefore: nil)
        try await expectAccess(true)
        await session.store.externalCapabilities(nil)
        try await expectAccess(false)
    }

    func testOpaquePreviewCanWriteOnlyItsOwnAppAPI() async throws {
        let server = SpaceTestServer()
        let client = AgentClient(transport: server, token: "test-session")
        let edition = try await client.spaceEdition(SpaceTestServer.id, preview: true)
        let page = try await BrowserPage.space(client: client, edition: edition, preview: true)
        let browser = BrowserViewController(url: page.url, page: page)
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: UINavigationController(rootViewController: browser))
        defer { window.isHidden = true }
        for _ in 0..<150 {
            try await Task.sleep(for: .milliseconds(100))
            if let title = browser.web?.title, title == "finished" || title.hasPrefix("failed") { break }
        }
        XCTAssertEqual(browser.web?.title, "finished")
        let requests = await server.requests
        let base = "/v0/spaces/" + SpaceTestServer.id
        XCTAssertEqual(requests.map(\.line), ["GET \(base)/versions/3/files/index.html HTTP/1.1", "GET \(base)/preview/api/v1/kv/test HTTP/1.1", "PUT \(base)/preview/api/v1/kv/test HTTP/1.1"])
        XCTAssertTrue(requests.allSatisfy { $0.value("authorization") == "Bearer test-session" && $0.value("origin") == nil })
        XCTAssertEqual(requests.last?.value("if-match"), "revision")
    }
}

private actor SpaceTestServer: AgentTransport {
    static let id = "testspace123456789012345"
    static let other = "testspace123456789012346"
    private var allowed = true
    func setAllowed(_ allowed: Bool) { self.allowed = allowed }
    private(set) var requests: [BrowserHTTPHead] = []

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        if path == "/v0/health" { return HTTP1Response(status: 200, body: Data(#"{"capabilities":{"spaces":true}}"#.utf8)) }
        if path.hasPrefix("/v0/spaces?joined=") {
            let joined = path.contains("joined=true")
            let space = #"{"id":"\#(joined ? Self.id : Self.other)","title":"Test","type":"html","ownerUserId":"owner","version":"42a9e04d-42be-4c15-88ed-dc466cb11ccc","publishedVersion":2,"joined":\#(joined)}"#
            let answer = #"{"spaces":[\#(allowed ? space : "")],"nextPageCursor":null}"#
            return HTTP1Response(status: 200, body: Data(answer.utf8))
        }
        guard path == "/v0/spaces/\(Self.id)/versions/preview" else { throw BrowserError.forbidden }
        if !allowed { return HTTP1Response(status: 403, body: Data()) }
        let answer = #"""
        {"space":{"id":"\#(Self.id)","title":"Test","type":"html","ownerUserId":"owner","version":"42a9e04d-42be-4c15-88ed-dc466cb11ccc","publishedVersion":2,"draftVersion":3},
         "version":{"number":3,"title":"Test","spaceId":"\#(Self.id)","entryPath":"index.html","files":[{"path":"index.html","mimeType":"text/html","size":500}]}}
        """#
        return HTTP1Response(status: 200, body: Data(answer.utf8))
    }

    func browserConnection() async throws -> any BrowserStream { Socket(server: self) }
    func close() async {}

    private func answer(_ head: BrowserHTTPHead) -> Data {
        requests.append(head)
        let html = #"""
        <!doctype html><title>waiting</title><script>
        (async function() {
          if (!(await fetch('/api/v1/kv/test')).ok) throw Error('GET failed');
          if (self.origin !== 'null') throw Error('expected opaque sandbox');
          const response = await fetch('/api/v1/kv/test', {method:'PUT',headers:{'content-type':'application/json','if-match':'revision'},body:'{}'});
          if (!response.ok || (await response.json()).ok !== true) throw Error('PUT failed');
          if (response.headers.get('Authorization')) throw Error('credentials exposed');
          const escaped = await fetch('https://forbidden.invalid/anything').then(()=>true,()=>false);
          if (escaped) throw Error('offsite');
          document.title = 'finished';
        })().catch(error=>document.title='failed: '+error);
        </script>
        """#
        let entry = head.line.contains("/files/index.html")
        let type = entry ? "text/html" : "application/json"
        let text = entry ? html : #"{"ok":true}"#
        let policy = entry ? "Content-Security-Policy: sandbox allow-scripts; default-src 'none'; script-src 'self' 'unsafe-inline'; connect-src 'self' data: blob:\r\n" : ""
        return Data("HTTP/1.1 200 OK\r\n\(policy)Content-Type: \(type)\r\nContent-Length: \(text.utf8.count)\r\nConnection: close\r\n\r\n\(text)".utf8)
    }

    private actor Socket: BrowserStream {
        let server: SpaceTestServer
        var response = Data()
        init(server: SpaceTestServer) { self.server = server }
        func write(_ data: Data) async throws {
            if let (request, _) = try BrowserHTTPHead.parse(data) { response = await server.answer(request) }
        }
        func read(maximumBytes: Int) async throws -> Data {
            let part = Data(response.prefix(maximumBytes))
            response.removeFirst(part.count)
            return part
        }
        func close() async {}
    }
}
#endif
