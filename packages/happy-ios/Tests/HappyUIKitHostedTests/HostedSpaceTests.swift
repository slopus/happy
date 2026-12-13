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
    func testOpenedRowsMoveToFrontAndSwipeRemovesOnlyTheShortcut() async throws {
        try XCTSkipUnless(HostedFinger.available, "Touch simulation unavailable")
        let desktop = try JSONDecoder().decode(DesktopSnapshot.self, from: Data(#"{"cursor":"c","projects":[],"workspaces":[],"bots":[{"id":"first","name":"Helper","status":"active","agent":{"id":"a","workspaceId":"w","status":"idle"}},{"id":"second","name":"Planner","status":"active","agent":{"id":"b","workspaceId":"w","status":"idle"}}],"tasks":[{"id":"t","name":"Work","status":"active","agent":{"id":"c","workspaceId":"w","status":"idle"}}],"taskMemberships":[{"taskId":"t"}],"surfaces":[]}"#.utf8))
        let controller = UIViewController()
        let navigation = UINavigationController(rootViewController: controller)
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: navigation)
        defer { window.isHidden = true }
        let drawer: PhoneDrawer?
        let list: SidebarList
        if UIDevice.current.userInterfaceIdiom == .phone {
            let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "space-drawer",
                credentialStore: InMemoryCredentialStore(), storeDirectory: nil, agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore())
            let context = AppContext(account: account, variant: .preview, version: "test")
            let phone = PhoneDrawer.attach(home: controller, context: context, id: "test", to: navigation)
            phone.open(animated: false)
            list = phone.list
            drawer = phone
        } else {
            drawer = nil
            list = SidebarList()
            controller.view.addSubview(list)
            list.frame = controller.view.bounds
        }
        let a = SpaceApp.Opened(id: SpaceTestServer.id, title: "Ballot", preview: false)
        let b = SpaceApp.Opened(id: SpaceTestServer.other, title: "Check-in", preview: false)
        var opened = OpenedSpaces()
        func apply() {
            let rows = SidebarRows.make(desktop, settings: [:], openedSpaces: opened.items)
            list.apply(UIDevice.current.userInterfaceIdiom == .phone ? Drawer.items(rows, home: Drawer.homeRow(label: "Home")) : rows)
            window.layoutIfNeeded()
        }
        list.onSelect = { row in if let item = row.openSpace { opened.open(item) } }
        list.spaceRemoval = { row in
            guard let item = row.openSpace else { return nil }
            return MenuItem(title: Strings.Spaces.removeFromSidebar, icon: "remove-circle-outline") { opened.close(item.id) }
        }
        apply()
        let original = list.rows
        opened.open(a)
        opened.open(b)
        apply()
        func waitForRow(_ item: SpaceApp.Opened, position: Int) async throws -> SidebarItemView {
            for _ in 0..<80 {
                if let view = list.view(for: item.row.id), let firstID = list.rows.first(where: { $0.openSpace != nil })?.id, let first = list.view(for: firstID),
                   (position == 0 ? first === view : first.convert(first.box, to: list).minY < view.convert(view.box, to: list).minY) { return view }
                try await Task.sleep(for: .milliseconds(50))
            }
            throw BrowserError.timeout
        }
        let second = try await waitForRow(a, position: 1)
        XCTAssertEqual(list.rows.compactMap(\.openSpace), [b, a])
        func point(_ view: SidebarItemView, dx: CGFloat = 0, dy: CGFloat = 0) -> CGPoint {
            view.convert(CGPoint(x: view.box.maxX - 32 + dx, y: view.box.midY + dy), to: window)
        }
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertNil(second.frames.trailing)
        try await HostedFinger.tap(at: point(second), in: window)
        apply()
        let first = try await waitForRow(a, position: 0)
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertEqual(list.rows.compactMap(\.openSpace), [a, b])
        XCTAssertEqual(first.accessibilityCustomActions?.map(\.name), [Strings.Spaces.removeFromSidebar])
        // An interrupted drag never executes even when it crossed the full-swipe threshold.
        try await HostedFinger.drag(from: point(first), to: point(first, dx: -first.box.width * 0.8), in: window, cancelled: true)
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertEqual(first.reveal, 0)
        XCTAssertEqual(opened.items, [a, b])
        for cancel in [true, false] {
            try await HostedFinger.drag(from: point(first), to: point(first, dx: -95), in: window)
            try await Task.sleep(for: .milliseconds(500))
            XCTAssertEqual(first.reveal, 84)
            XCTAssertTrue(drawer?.isOut ?? true)
            XCTAssertEqual(opened.items, [a, b])
            try await HostedFinger.tap(at: point(first, dx: cancel ? -125 : 0), in: window)
            try await Task.sleep(for: .milliseconds(550))
            if cancel {
                XCTAssertEqual(first.reveal, 0)
                XCTAssertEqual(opened.items, [a, b])
            }
        }
        apply()
        let last = try await waitForRow(b, position: 0)
        let index = try XCTUnwrap(list.rows.firstIndex(where: { $0.label == "Spaces" }))
        XCTAssertEqual(list.rows[index].kind, .section)
        XCTAssertEqual(list.rows[index - 1].label, "Planner")
        XCTAssertEqual(list.rows[index - 2].label, "Helper")
        XCTAssertTrue(list.rows[..<index].contains { $0.targetKind == "artifacts" })
        if UIDevice.current.userInterfaceIdiom == .pad {
            XCTAssertTrue(list.rows[(index + 2)...].contains { $0.targetKind == "task" })
        }
        XCTAssertEqual(list.rows.compactMap(\.openSpace), [b])
        try await Task.sleep(for: .milliseconds(500))
        try await HostedFinger.drag(from: point(last), to: point(last, dx: -last.box.width * 0.8), in: window)
        try await Task.sleep(for: .milliseconds(550))
        apply()
        XCTAssertEqual(list.rows.first?.targetKind, UIDevice.current.userInterfaceIdiom == .phone ? "home" : "artifacts")
        XCTAssertEqual(list.rows, original)
        // With enough content to scroll, vertical movement over a shortcut
        // scrolls the list and a leftward gesture elsewhere closes the drawer.
        for i in 0..<40 { opened.open(.init(id: "example-\(i)", title: "Space \(i)", preview: false)) }
        opened.open(a)
        apply()
        let scrollRow = try await waitForRow(a, position: 0)
        try await Task.sleep(for: .milliseconds(550))
        let offset = list.contentOffsetY
        try await HostedFinger.drag(from: point(scrollRow), to: point(scrollRow, dy: -85), in: window)
        try await Task.sleep(for: .milliseconds(600))
        XCTAssertGreaterThan(list.contentOffsetY, offset)
        XCTAssertEqual(scrollRow.reveal, 0)
        if let drawer {
            XCTAssertTrue(drawer.isOut)
            try await HostedFinger.drag(from: CGPoint(x: 290, y: 100), to: CGPoint(x: 24, y: 100), in: window)
            try await Task.sleep(for: .milliseconds(550))
            XCTAssertFalse(drawer.isOut)
        }
    }

    func testViewerRechecksAccessOnChangeAndResumeAndClosesWhenCapabilityGoesAway() async throws {
        try await exerciseAccessChanges(make: { SpaceViewController(session: $0, id: SpaceTestServer.id, preview: true) }) { screen, visible in
            !screen.children.isEmpty == visible && (visible || screen.contentUnavailableConfiguration != nil)
        }
    }

    func testJoinedAndDiscoverReconcileWithoutManualRefresh() async throws {
        var selected = false
        try await exerciseAccessChanges(make: ArtifactsViewController.init(session:)) { screen, visible in
            guard let sections = screen.navigationItem.titleView as? UISegmentedControl else {
                return selected && !visible && screen.children.isEmpty && screen.navigationItem.searchController?.searchBar.placeholder == Strings.Artifacts.search
            }
            if !selected {
                XCTAssertEqual(sections.titleForSegment(at: 0), Strings.Artifacts.title)
                XCTAssertEqual(sections.titleForSegment(at: 1), Strings.Spaces.title)
                for index in [1, 0, 1] {
                    sections.selectedSegmentIndex = index
                    sections.sendActions(for: .valueChanged)
                    XCTAssertEqual(screen.navigationItem.searchController?.searchBar.placeholder, index == 0 ? Strings.Artifacts.search : Strings.Spaces.search)
                }
                selected = true
            }
            guard let panel = screen.children.compactMap({ $0 as? SpacesViewController }).first else { return false }
            let ids = panel.list.items.map(\.id)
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

    func testMemberConsentRevocationPolicyAndStalePreviewPrompt() async throws {
        let server = SpaceTestServer()
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "space-memory",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in server })
        await account.agentConnections.setForeground(false)
        let origin = "https://space-test.invalid"
        let connection = try await account.agentConnections.addServer(AgentOrigin(origin),
            signIn: ServerSignInRecord(method: HappyCloud.method(server: origin), grant: OAuthGrant(clientId: "test"), userId: "me"),
            access: OAuthAccess(token: "test", expiresAt: nil), name: "Spaces")
        let context = AppContext(account: account, variant: .preview, version: "test")
        let session = try XCTUnwrap(Session.session(for: connection.id, context: context))
        await session.store.externalCapabilities(try await session.client.health().capabilities)
        let screen = ArtifactsViewController(session: session)
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: UINavigationController(rootViewController: screen))
        defer {
            window.isHidden = true
            Session.forget(connection.id)
            Task { try? await account.agentConnections.remove(connection.id) }
        }
        func until(_ condition: () -> Bool) async throws {
            for _ in 0..<100 {
                if condition() { return }
                try await Task.sleep(for: .milliseconds(50))
            }
            throw BrowserError.timeout
        }
        try await until { screen.navigationItem.titleView is UISegmentedControl }
        let sections = try XCTUnwrap(screen.navigationItem.titleView as? UISegmentedControl)
        sections.selectedSegmentIndex = 1
        sections.sendActions(for: .valueChanged)
        let panel = try XCTUnwrap(screen.children.compactMap { $0 as? SpacesViewController }.first)
        func rowActions() -> [UIAction] {
            let menu = panel.list.menu?(SpaceTestServer.id)
            return menu?.children.compactMap { $0 as? UIMenu }.flatMap { $0.children.compactMap { $0 as? UIAction } } ?? []
        }
        try await until { !rowActions().isEmpty }
        let preview = try XCTUnwrap(rowActions().first { $0.identifier.rawValue == "space-preview" })
        preview.performWithSender(nil, target: nil)
        try await until { screen.presentedViewController is SpaceViewController && screen.presentedViewController?.transitionCoordinator == nil }
        let viewer = try XCTUnwrap(screen.presentedViewController as? SpaceViewController)
        XCTAssertEqual(viewer.modalPresentationStyle, .fullScreen)
        XCTAssertNil(viewer.navigationController)
        XCTAssertNil(viewer.navigationItem.rightBarButtonItems)
        let back = try XCTUnwrap(viewer.view.subviews.compactMap { $0 as? UIButton }.first { $0.accessibilityIdentifier == "space-back" })
        try await until { viewer.children.first != nil }
        let browser = try XCTUnwrap(viewer.children.first as? BrowserViewController)
        try await until { browser.web?.title == "finished" }
        let web = try XCTUnwrap(browser.web)
        let initial = try await web.evaluateJavaScript("window.firstInsets") as? [Double]
        XCTAssertEqual(initial, [Double(back.frame.maxY + 8), Double(viewer.view.safeAreaInsets.right), Double(viewer.view.safeAreaInsets.bottom), Double(viewer.view.safeAreaInsets.left)])
        viewer.additionalSafeAreaInsets = UIEdgeInsets(top: 20, left: 7, bottom: 9, right: 8)
        viewer.view.layoutIfNeeded()
        try await Task.sleep(for: .milliseconds(150))
        let updated = try await web.evaluateJavaScript("window.insetChanges.at(-1)") as? [Double]
        XCTAssertEqual(updated, [Double(back.frame.maxY + 8), Double(viewer.view.safeAreaInsets.right), Double(viewer.view.safeAreaInsets.bottom), Double(viewer.view.safeAreaInsets.left)])
        let unchanged = try await web.evaluateJavaScript("window.firstInsets") as? [Double]
        XCTAssertEqual(unchanged, initial)
        back.sendActions(for: .touchUpInside)
        try await until { screen.presentedViewController == nil && screen.view.window != nil && !rowActions().isEmpty }
        XCTAssertEqual(sections.selectedSegmentIndex, 1)
        func prompt() async throws -> UIAlertController {
            try await until { !rowActions().isEmpty && screen.presentedViewController == nil }
            let manage = try XCTUnwrap(rowActions().first { $0.identifier.rawValue == "space-memory-preview" })
            manage.performWithSender(nil, target: nil)
            try await until { screen.presentedViewController is UIAlertController && screen.presentedViewController?.transitionCoordinator == nil }
            return try XCTUnwrap(screen.presentedViewController as? UIAlertController)
        }
        func select(_ action: UIAlertAction) throws {
            // Same hosted-test technique as HostedInstantSignOutTests.
            typealias Handler = @convention(block) (UIAlertAction) -> Void
            let handler = unsafeBitCast(try XCTUnwrap(action.value(forKey: "handler") as AnyObject?), to: Handler.self)
            handler(action)
        }
        for enabled in [true, false] {
            let alert = try await prompt()
            XCTAssertEqual(alert.title, Strings.Spaces.memory(true))
            if enabled { XCTAssertTrue(alert.message?.contains("team’s real Memory") == true) }
            let action = try XCTUnwrap(alert.actions.first { $0.title == (enabled ? Strings.Spaces.memoryAllow : Strings.Spaces.memoryRevoke) })
            alert.dismiss(animated: false)
            try select(action)
            try await Task.sleep(for: .milliseconds(150))
        }
        await server.setMayWrite(false)
        let denied = try await prompt()
        XCTAssertEqual(denied.actions.map(\.title), [Strings.Common.ok])
        denied.dismiss(animated: false)
        await server.setMayWrite(true)
        let stale = try await prompt()
        let allow = try XCTUnwrap(stale.actions.first { $0.title == Strings.Spaces.memoryAllow })
        await server.setAllowed(false)
        await session.store.externalEvent(.object(["type": .string("spaces.changed"), "payload": .object([:])]))
        try await until { rowActions().isEmpty && screen.presentedViewController == nil }
        try select(allow)
        try await Task.sleep(for: .milliseconds(150))
        let writes = await server.memoryChanges
        XCTAssertEqual(writes, ["PUT", "DELETE"])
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
    private var mayWrite = true
    func setMayWrite(_ value: Bool) { mayWrite = value }
    private(set) var memoryChanges: [String] = []
    private(set) var requests: [BrowserHTTPHead] = []

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        if path == "/v0/health" { return HTTP1Response(status: 200, body: Data(#"{"capabilities":{"spaces":true}}"#.utf8)) }
        if path.hasPrefix("/v0/spaces?joined=") {
            let joined = path.contains("joined=true")
            let space = #"{"id":"\#(joined ? Self.id : Self.other)","title":"Test","type":"html","ownerUserId":"owner","version":"42a9e04d-42be-4c15-88ed-dc466cb11ccc","publishedVersion":2,"draftVersion":3,"joined":\#(joined)}"#
            let answer = #"{"spaces":[\#(allowed ? space : "")],"nextPageCursor":null}"#
            return HTTP1Response(status: 200, body: Data(answer.utf8))
        }
        let base = "/v0/spaces/\(Self.id)"
        if path == base + "/preview/api/v1/memory/access", method == "GET" {
            let write = memoryChanges.last == "PUT"
            let grant = write ? #"{"access":"write"}"# : "null"
            let result = #"{"access":"\#(write ? "write" : "read")","maySeekWrite":\#(mayWrite),"grant":\#(grant)}"#
            return HTTP1Response(status: 200, body: Data(result.utf8))
        }
        if path == base + "/preview/memory-access" {
            memoryChanges.append(method)
            if method == "DELETE" { return HTTP1Response(status: 204) }
            return HTTP1Response(status: 200, body: Data(#"{"grant":{"access":"write"}}"#.utf8))
        }
        guard path == base + "/versions/preview" else { throw BrowserError.forbidden }
        if !allowed { return HTTP1Response(status: 403, body: Data()) }
        let answer = #"""
        {"space":{"id":"\#(Self.id)","title":"Test","type":"html","ownerUserId":"owner","version":"42a9e04d-42be-4c15-88ed-dc466cb11ccc","publishedVersion":2,"draftVersion":3,"joined":false},
         "version":{"number":3,"title":"Test","spaceId":"\#(Self.id)","entryPath":"index.html","files":[{"path":"index.html","mimeType":"text/html","size":500}]}}
        """#
        return HTTP1Response(status: 200, body: Data(answer.utf8))
    }

    func browserConnection() async throws -> any BrowserStream { Socket(server: self) }
    func close() async {}

    private func answer(_ head: BrowserHTTPHead) -> Data {
        requests.append(head)
        let html = #"""
        <!doctype html><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>waiting</title><script>
        window.firstInsets = ['top','right','bottom','left'].map(k=>parseFloat(document.documentElement.style.getPropertyValue('--happy-inset-' + k)) || 0);
        window.insetChanges = [];
        addEventListener('happy:insetschange', ({detail:d}) => window.insetChanges.push([d.top,d.right,d.bottom,d.left]));
        (async function() {
          if (!(await fetch('/api/v1/kv/test')).ok) throw Error('GET failed');
          if (self.origin !== 'null') throw Error('expected opaque sandbox');
          const response = await fetch('/api/v1/kv/test', {method:'PUT',headers:{'content-type':'application/json','if-match':'revision'},body:'{}'});
          if (!response.ok || (await response.json()).ok !== true) throw Error('PUT failed');
          if (response.headers.get('Authorization')) throw Error('credentials exposed');
          const grant = await fetch('/memory-access', {method:'PUT',headers:{'content-type':'application/json'},body:'{"access":"write"}'}).then(r=>r.ok,()=>false);
          if (grant) throw Error('page granted itself Memory access');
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
