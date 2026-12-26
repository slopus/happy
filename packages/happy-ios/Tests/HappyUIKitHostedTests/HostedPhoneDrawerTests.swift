#if canImport(UIKit)
import Foundation
@testable import HappyCore
import HappyLayout
import HappyWire
@testable import HappyUI
import UIKit
import XCTest

/// A Happy Cloud server with everything the drawer lists: the Chief of
/// Staff, another bot, two tasks, a project, a document, a todo list and a
/// calendar, Plugins and Pipelines, and a Surface kept for a rich document
/// (Kirill's "Pluggable compute") beside one whose document the reader
/// can't see.
private final class DrawerCloud: AgentTransport, @unchecked Sendable {
    static let health = #"{"ready":true,"capabilities":{"pipelines":true,"plugins":true,"features":true}}"#
    static let bootstrap = #"""
    {"cursor":"cursor-1","profile":{"userId":"me","name":"Robin"},"userSettings":[],
     "projects":[{"id":"p1","name":"happy","status":"active","orderKey":"a","agents":[{"id":"root","workspaceId":"p1","title":"Root chat","status":"idle"}]}],
     "workspaces":[],
     "bots":[
       {"id":"happy","name":"Happy","systemKey":"chief_of_staff","isAdmin":true,"kind":"personal","status":"active","agent":{"id":"bot-agent","workspaceId":"bot-work","status":"idle"}},
       {"id":"research","name":"Research","kind":"personal","status":"active","agent":{"id":"research-agent","workspaceId":"research-work","status":"idle"}}],
     "tasks":[
       {"id":"ship","name":"Ship the cache","status":"active","agent":{"id":"ship-agent","workspaceId":"ship-work","status":"idle"}},
       {"id":"notes","name":"Write the release notes","status":"active","agent":{"id":"notes-agent","workspaceId":"notes-work","status":"idle"}}],
     "taskMemberships":[{"taskId":"ship"},{"taskId":"notes"}],
     "surfaces":[
       {"id":"plan","name":"Launch plan","type":"document","members":[{"userId":"me","orderKey":"a"}]},
       {"id":"groceries","name":"Groceries","type":"todo","members":[{"userId":"me","orderKey":"b"}]},
       {"id":"family","name":"Family","type":"calendar","members":[{"userId":"me","orderKey":"c"}]},
       {"id":"pluggable","name":"Pluggable compute, Boat sandbox","type":"artifact","chatAgentId":"pluggable-chat","members":[{"userId":"me","orderKey":"d"}],
        "target":{"type":"artifact","state":"available","artifactId":"doc1","name":"Pluggable compute, Boat sandbox","hasImage":false,"version":"01"}},
       {"id":"hidden","name":"Hidden","type":"artifact","members":[{"userId":"me","orderKey":"e"}],"target":{"type":"artifact","state":"unavailable"}}],
     "health":\#(health)}
    """#
    static let surfaces = #"""
    {"surfaces":[{"id":"plan","type":"document","name":"Launch plan"},{"id":"spec","type":"document","name":"API spec"},
     {"id":"groceries","type":"todo","name":"Groceries"},{"id":"family","type":"calendar","name":"Family"}]}
    """#

    private let lock = NSLock()
    private var streams: [AsyncThrowingStream<Data, Error>.Continuation] = []

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        func answer(_ text: String, _ status: Int = 200) -> HTTP1Response {
            HTTP1Response(status: status, headers: ["content-type": "application/json"], body: Data(text.utf8))
        }
        switch (method, path.split(separator: "?").first.map(String.init) ?? path) {
        case ("GET", "/v0/bootstrap/desktop"): return answer(Self.bootstrap)
        case ("GET", "/v0/health"): return answer(Self.health)
        case ("GET", "/v0/features"): return answer(#"{"features":[{"id":"pipelines","available":true}]}"#)
        case ("GET", "/v0/surfaces"): return answer(Self.surfaces)
        case ("GET", "/v0/plugins"): return answer(#"{"plugins":[{"id":"github","name":"GitHub","kind":"integration","description":"Repositories, issues and pull requests.","version":"1.0.0","tools":[],"auth":{"required":true,"methods":[]}}]}"#)
        case ("GET", "/v0/plugins/installations"): return answer(#"{"installations":[],"canManage":true}"#)
        case ("GET", "/v0/pipelines"): return answer(#"{"pipelines":[]}"#)
        case ("GET", "/v0/artifacts/doc1"): return answer(#"{"artifact":{"id":"doc1","type":"rich_document","title":"Pluggable compute, Boat sandbox","latestVersion":1}}"#)
        default: return answer("{}", 404)
        }
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream {
        let (body, continuation) = AsyncThrowingStream<Data, Error>.makeStream()
        lock.withLock { streams.append(continuation) }
        continuation.yield(Data("event: hello\ndata: {\"cursor\":\"cursor-1\",\"resumed\":false,\"gap\":false}\n\n".utf8))
        return HTTP1Stream(status: 200, body: body)
    }

    func reset() async {}
    func close() async {
        let streams = lock.withLock { defer { self.streams = [] }; return self.streams }
        streams.forEach { $0.finish() }
    }
}

/// The iPhone's drawer (Steve): home lists the bots, tasks and projects, ☰
/// before its face in the bar opens the drawer, and the drawer lists Home,
/// the places and the other Surfaces, Settings at its foot. A place becomes the root
/// with ☰ where back would be, Settings as well, with Plugins last in its
/// Agents group; Home comes back as it was. Pictures go to
/// `.context/evidence/todos`.
@MainActor
/// A Happy CLI account's relay, out of reach: its home shows what it has.
private struct NoNetwork: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        throw URLError(.notConnectedToInternet)
    }
}

private struct ForeverConnecting: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection {
        try await Task.sleep(for: .seconds(3_600))
        throw URLError(.timedOut)
    }
}

final class HostedPhoneDrawerTests: HostedTodoCase {
    private struct Rig {
        let context: AppContext
        let session: Session
        let id: String
        let home: AgentHomeViewController
        let shell: ShellViewController
        let navigation: UINavigationController
        let window: UIWindow
    }

    private func rig(splits: Bool = false, name: String = "Studio") async throws -> Rig {
        let cloud = DrawerCloud()
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "phone-drawer",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in cloud })
        await account.agentConnections.setForeground(false)
        let server = HappyCloud.server(named: "drawer-\(UUID().uuidString.prefix(8).lowercased())")
        let connection = try await account.agentConnections.addServer(AgentOrigin(server),
            signIn: ServerSignInRecord(method: HappyCloud.method(server: server), grant: OAuthGrant(clientId: "test"), userId: "me"),
            access: OAuthAccess(token: "test", expiresAt: nil), name: name)
        NetworkPath.shared.force(true)
        let context = AppContext(account: account, variant: .preview, version: "test")
        let session = try XCTUnwrap(Session.session(for: connection.id, context: context))
        let home = AgentHomeViewController(context: context, id: connection.id)
        let navigation = UINavigationController(rootViewController: home)
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        let shell = ShellViewController(context: context, phone: navigation, splits: splits)
        let scene = try await hostedActiveScene()
        let previous = scene.keyWindow
        let window = hostedKeyWindow(in: scene, root: shell)
        window.overrideUserInterfaceStyle = .light
        shell.view.layoutIfNeeded()
        addTeardownBlock { @MainActor [context] in
            _ = context
            window.isHidden = true
            previous?.makeKey()
            await session.engine.stop()
            Session.forget(connection.id)
            try? await account.agentConnections.remove(connection.id)
        }
        await session.engine.start()
        try await wait("home live, its places listed") {
            session.home.live && session.home.rows.contains { $0.targetKind == "pipelines" } && session.home.rows.contains { $0.id == "task:notes" }
        }
        return Rig(context: context, session: session, id: connection.id, home: home, shell: shell, navigation: navigation, window: window)
    }

    private func settled(_ navigation: UINavigationController) async throws {
        try await wait("settled") { navigation.transitionCoordinator == nil }
        try await Task.sleep(for: .milliseconds(450))
    }

    private static func subview<T: UIView>(_ type: T.Type, in view: UIView) -> T? {
        if let match = view as? T { return match }
        for child in view.subviews {
            if let match = subview(type, in: child) { return match }
        }
        return nil
    }

    private func drawn(_ list: SidebarList) -> [String] { list.rows.map(\.id) }

    func testHomeTheDrawerAPlaceAndSettings() async throws {
        let rig = try await rig()
        try await settled(rig.navigation)
        let drawer = try XCTUnwrap(PhoneDrawer.of(rig.navigation), "no drawer on the phone's home")

        // Home: the bots under their title, the tasks, the project with its
        // conversation; no place or Surface.
        let homeList = try XCTUnwrap(Self.subview(SidebarList.self, in: rig.home.view))
        try await wait("home's bots, tasks and projects") { self.drawn(homeList).contains("session:root") }
        XCTAssertEqual(drawn(homeList), ["direct:bots", "bot:happy", "bot:research", "direct:tasks", "task:ship", "task:notes", "direct:projects", "project:p1", "session:root"])
        // ☰ at the left opens the drawer and the face, the bar's title,
        // the accounts' menu, which switches; the call is the bar's one
        // other button, no settings.
        let left = rig.home.navigationItem.leftBarButtonItems ?? []
        XCTAssertEqual(left.map { $0.customView?.accessibilityIdentifier ?? $0.accessibilityIdentifier }, ["drawer-menu"])
        XCTAssertEqual(left.first?.accessibilityLabel, Strings.Drawer.open)
        let face = try XCTUnwrap(rig.home.navigationItem.titleView as? AccountSwitcherButton)
        XCTAssertEqual(face.accessibilityLabel, Strings.AccountSwitcher.switcher)
        XCTAssertTrue(face.showsMenuAsPrimaryAction)
        XCTAssertNotNil(face.menu)
        XCTAssertFalse((rig.home.navigationItem.rightBarButtonItems ?? []).contains { $0.accessibilityIdentifier == "settings" })
        capture(rig.window, "drawer-home")

        // Open: Home lit, then the places in the drawer's order, and under
        // the divider the Surface kept for a document, not the one whose
        // document the reader can't see nor the calendar, an artifact.
        // Settings at the foot.
        drawer.open(animated: false)
        try await wait("the drawer's rows") { self.drawn(drawer.list).contains("direct:pipelines") }
        XCTAssertEqual(drawn(drawer.list).filter { $0 != "direct:feed" }, [
            "drawer:home", "direct:artifacts", "direct:plugins", "direct:pipelines", "drawer:surfaces", "surface:pluggable",
        ])
        XCTAssertEqual(drawer.list.selectedRowId, Drawer.homeId)
        if #available(iOS 26.0, *) {
            XCTAssertTrue(drawer.list.edge.topEdgeEffect.isHidden, "The navigation bar must not shade the drawer's Home row")
        }
        XCTAssertEqual(drawn(drawer.foot), [Drawer.settingsId])
        XCTAssertEqual(drawer.progress, 1)
        try await Task.sleep(for: .milliseconds(450))
        capture(rig.window, "drawer-open")
        rig.window.overrideUserInterfaceStyle = .dark
        try await Task.sleep(for: .milliseconds(450))
        capture(rig.window, "drawer-open")
        rig.window.overrideUserInterfaceStyle = .light

        // Artifacts: the root, in home's place, ☰ where back would be.
        drawer.select(try XCTUnwrap(drawer.list.rows.first { $0.id == "direct:artifacts" }))
        try await settled(rig.navigation)
        let documents = try XCTUnwrap(rig.navigation.viewControllers.first as? ArtifactsViewController, "\(rig.navigation.viewControllers)")
        XCTAssertEqual(rig.navigation.viewControllers.count, 1)
        XCTAssertEqual(documents.navigationItem.leftBarButtonItem?.accessibilityIdentifier, "drawer-menu")
        XCTAssertTrue(PhoneDrawer.of(rig.navigation) === drawer, "the drawer stays with the stack")
        XCTAssertTrue(rig.shell.agentHome === rig.home, "the home behind Artifacts")
        XCTAssertEqual(drawer.progress, 0)
        try await Task.sleep(for: .milliseconds(300))
        capture(rig.window, "drawer-artifacts")

        // Opened again over Artifacts, Artifacts is lit.
        drawer.open(animated: false)
        XCTAssertEqual(drawer.list.selectedRowId, "direct:artifacts")
        try await Task.sleep(for: .milliseconds(450))
        capture(rig.window, "drawer-open-artifacts")

        // A screen pushed over the place: no drawer over it, and back is the place.
        drawer.close(animated: false)
        rig.navigation.pushViewController(UIViewController(), animated: false)
        XCTAssertFalse(drawer.canOpen)
        rig.navigation.popViewController(animated: false)
        XCTAssertTrue(rig.navigation.topViewController === documents)
        XCTAssertTrue(drawer.canOpen)

        // Home again: the same one, as it was.
        drawer.open(animated: false)
        drawer.select(try XCTUnwrap(drawer.list.rows.first { $0.id == Drawer.homeId }))
        try await settled(rig.navigation)
        XCTAssertEqual(rig.navigation.viewControllers.count, 1)
        XCTAssertTrue(rig.navigation.viewControllers.first === rig.home)
        XCTAssertEqual(drawn(homeList), ["direct:bots", "bot:happy", "bot:research", "direct:tasks", "task:ship", "task:notes", "direct:projects", "project:p1", "session:root"])

        // Settings at the foot is a place too: the root, with ☰, and the drawer opens over it.
        drawer.open(animated: false)
        drawer.select(try XCTUnwrap(drawer.foot.rows.first))
        try await settled(rig.navigation)
        let settings = try XCTUnwrap(rig.navigation.topViewController as? SettingsViewController)
        XCTAssertEqual(rig.navigation.viewControllers.count, 1)
        XCTAssertEqual(settings.navigationItem.leftBarButtonItem?.accessibilityIdentifier, "drawer-menu")
        XCTAssertTrue(drawer.canOpen)
        // Plugins ends the Agents group, where the server serves them, and opens its page.
        try await wait("Plugins in Settings") { settings.shownRow("plugins") != nil }
        let agents = try XCTUnwrap(settings.shownRowIDs.first { $0.contains("plugins") })
        XCTAssertEqual(agents.last, "plugins")
        XCTAssertEqual(Array(agents.suffix(3)), ["usage", "system-monitor", "plugins"])
        XCTAssertEqual(settings.shownRow("plugins")?.title, "Plugins")
        settings.tapRow("plugins")
        try await settled(rig.navigation)
        XCTAssertTrue(rig.navigation.topViewController is PluginsViewController)
        XCTAssertFalse(drawer.canOpen, "a screen pushed over Settings keeps its back swipe")
        rig.navigation.popToRootViewController(animated: false)
        try await settled(rig.navigation)
        drawer.open(animated: false)
        drawer.select(try XCTUnwrap(drawer.list.rows.first { $0.id == Drawer.homeId }))
        try await settled(rig.navigation)

        // The picture: Settings scrolled to Plugins.
        SettingsViewController.open(context: rig.context, computer: rig.id, reveal: "plugins", from: rig.home)
        try await settled(rig.navigation)
        try await Task.sleep(for: .milliseconds(1200))
        capture(rig.window, "settings-plugins")
    }

    /// Settings at the drawer's foot (Kirill: hard to click, its pill
    /// squashed): a whole 48 row, wider and taller than 44, on screen
    /// above the home indicator, and a capsule, corners half its height.
    /// While the drawer is out nothing else stands over it: the screen's
    /// toolbar is away.
    func testTheDrawersSettingsIsAWholeCapsuleToTap() async throws {
        let rig = try await rig()
        try await settled(rig.navigation)
        let drawer = try XCTUnwrap(PhoneDrawer.of(rig.navigation))
        drawer.open(animated: false)
        try await Task.sleep(for: .milliseconds(300))
        rig.window.layoutIfNeeded()
        let row = try XCTUnwrap(drawer.foot.view(for: Drawer.settingsId))
        let box = row.convert(row.box, to: rig.window)
        XCTAssertEqual(box.height, 48)
        XCTAssertGreaterThanOrEqual(box.width, 44)
        XCTAssertLessThanOrEqual(box.maxY, rig.window.bounds.maxY - rig.window.safeAreaInsets.bottom, "under the home indicator")
        XCTAssertEqual(row.fillCorners.radius, box.height / 2, "a squashed pill")
        XCTAssertEqual(row.fillCorners.mask, [.layerMinXMinYCorner, .layerMaxXMinYCorner, .layerMinXMaxYCorner, .layerMaxXMaxYCorner])
        XCTAssertTrue(drawer.isOut)
        XCTAssertTrue(rig.navigation.isToolbarHidden, "home's toolbar takes the touches over the drawer")
        let hit = rig.window.hitTest(CGPoint(x: box.midX, y: box.midY), with: nil)
        XCTAssertTrue(hit.map { $0.isDescendant(of: drawer.foot) } == true, "a tap in Settings lands on \(String(describing: hit))")
        capture(rig.window, "drawer-settings-capsule")
        drawer.select(try XCTUnwrap(drawer.foot.rows.first))
        try await settled(rig.navigation)
        XCTAssertTrue(rig.navigation.topViewController is SettingsViewController)
    }

    /// Every row of the drawer and its Settings opens its screen under a
    /// finger (Kirill: "this button is no longer clickable", the document
    /// kept as a Surface): a touch through the window, its recognizers and
    /// the drawer's swipes, not a call to `select`. The document opens in
    /// its editor by its artifact ID, as Artifacts opens it, the root with
    /// ☰, lit in the drawer.
    func testEachDrawerRowOpensUnderAFinger() async throws {
        try XCTSkipUnless(HostedFinger.available, "no touches to make here")
        let rig = try await rig()
        try await settled(rig.navigation)
        let drawer = try XCTUnwrap(PhoneDrawer.of(rig.navigation))

        func tap(_ id: String, in list: SidebarList) async throws {
            drawer.open(animated: false)
            rig.window.layoutIfNeeded()
            try await wait("\(id) drawn") { list.view(for: id) != nil }
            let row = try XCTUnwrap(list.view(for: id))
            let box = row.convert(row.box, to: rig.window)
            let center = CGPoint(x: box.midX, y: box.midY)
            let hit = rig.window.hitTest(center, with: nil)
            XCTAssertTrue(hit.map { $0.isDescendant(of: row) } == true, "a tap on \(id) lands on \(String(describing: hit))")
            try await HostedFinger.tap(at: center, in: rig.window)
            try await wait("\(id) opened, the drawer in") { drawer.shownId == id && !drawer.isOut }
            try await settled(rig.navigation)
            XCTAssertEqual(rig.navigation.viewControllers.count, 1, id)
            if id != Drawer.homeId {
                XCTAssertEqual(rig.navigation.viewControllers.first?.navigationItem.leftBarButtonItem?.accessibilityIdentifier, "drawer-menu", id)
            }
        }

        try await wait("the drawer's rows") { self.drawn(drawer.list).contains("surface:pluggable") }
        let rows = drawer.list.rows.filter { $0.kind == .space && $0.id != Drawer.homeId }
        XCTAssertTrue(rows.contains { $0.id == "surface:pluggable" })
        for row in rows {
            try await tap(row.id, in: drawer.list)
            let root = try XCTUnwrap(rig.navigation.viewControllers.first)
            switch row.targetKind {
            case "feed": XCTAssertTrue(root is FeedViewController, "\(root)")
            case "artifacts": XCTAssertTrue(root is ArtifactsViewController, "\(root)")
            case "plugins": XCTAssertTrue(root is PluginsViewController, "\(root)")
            case "pipelines": XCTAssertTrue(root is PipelinesViewController, "\(root)")
            default:
                let document = try XCTUnwrap(root as? DocumentViewController, "the kept document opens \(root)")
                XCTAssertEqual(document.artifactId, "doc1")
                drawer.open(animated: false)
                XCTAssertEqual(drawer.list.selectedRowId, "surface:pluggable", "the document lit")
                try await Task.sleep(for: .milliseconds(300))
                capture(rig.window, "drawer-open-document")
                drawer.close(animated: false)
            }
        }
        try await tap(Drawer.homeId, in: drawer.list)
        XCTAssertTrue(rig.navigation.viewControllers.first === rig.home)
        try await tap(Drawer.settingsId, in: drawer.foot)
        XCTAssertTrue(rig.navigation.viewControllers.first is SettingsViewController)
    }

    /// A swipe from inside opens the drawer over a root: from 40 in, and
    /// not on text or a list that scrolls sideways. Over a screen pushed on
    /// home (a chat) it does not: every swipe there is back's, the edge's
    /// and iOS 26's from anywhere alike. Home picked over the pushed screen
    /// is home alone.
    func testASwipeOverAPushedScreenGoesBack() async throws {
        let rig = try await rig()
        try await settled(rig.navigation)
        let drawer = try XCTUnwrap(PhoneDrawer.of(rig.navigation))
        let host = try XCTUnwrap(rig.navigation.view)
        XCTAssertTrue(drawer.canOpen)

        let pushed = UIViewController()
        pushed.view.backgroundColor = .systemBackground
        let text = UITextView(frame: CGRect(x: 0, y: 200, width: 390, height: 100))
        let sideways = UIScrollView(frame: CGRect(x: 0, y: 320, width: 390, height: 80))
        sideways.contentSize = CGSize(width: 1000, height: 80)
        let plain = UIView(frame: CGRect(x: 0, y: 420, width: 390, height: 100))
        let row = UIView(frame: plain.bounds)
        let rowSwipe = UIPanGestureRecognizer()
        row.addGestureRecognizer(rowSwipe)
        plain.addSubview(row)
        [text, sideways, plain].forEach(pushed.view.addSubview)
        rig.navigation.pushViewController(pushed, animated: false)
        try await settled(rig.navigation)
        XCTAssertFalse(drawer.canOpen, "a swipe over a pushed screen is back's")
        XCTAssertFalse(drawer.gestureRecognizerShouldBegin(drawer.inside), "no swipe from inside over a pushed screen")

        func point(_ x: CGFloat, on view: UIView) -> CGPoint {
            CGPoint(x: x, y: view.convert(view.bounds, to: host).midY)
        }
        XCTAssertFalse(drawer.swipeStarts(at: point(12, on: plain), on: plain), "the edge's strip is back's")
        XCTAssertFalse(drawer.swipeStarts(at: point(39, on: plain), on: plain), "the edge's strip is back's")
        XCTAssertTrue(drawer.swipeStarts(at: point(40, on: plain), on: plain))
        XCTAssertTrue(drawer.swipeStarts(at: point(200, on: row), on: row))
        XCTAssertFalse(drawer.swipeStarts(at: point(200, on: text), on: text), "text selects and edits sideways")
        XCTAssertFalse(drawer.swipeStarts(at: point(200, on: sideways), on: sideways), "a list that scrolls sideways")

        XCTAssertEqual(rig.navigation.interactivePopGestureRecognizer?.isEnabled, true, "back from the edge")
        if #available(iOS 26.0, *) {
            let content = try XCTUnwrap(rig.navigation.interactiveContentPopGestureRecognizer)
            XCTAssertTrue(drawer.gestureRecognizer(drawer.inside, shouldBeRequiredToFailBy: content), "iOS 26's swipe back waits for the drawer's")
            XCTAssertFalse(drawer.gestureRecognizer(drawer.inside, shouldRequireFailureOf: content))
        }
        let edge = try XCTUnwrap(rig.navigation.interactivePopGestureRecognizer)
        XCTAssertFalse(drawer.gestureRecognizer(drawer.inside, shouldRequireFailureOf: edge))
        XCTAssertFalse(drawer.gestureRecognizer(drawer.inside, shouldBeRequiredToFailBy: edge))
        XCTAssertTrue(drawer.gestureRecognizer(drawer.inside, shouldRequireFailureOf: rowSwipe), "a row's own swipe first")
        XCTAssertTrue(drawer.gestureRecognizer(drawer.inside, shouldBeRequiredToFailBy: sideways.panGestureRecognizer), "scrolling waits")
        XCTAssertFalse(drawer.gestureRecognizer(drawer.inside, shouldRequireFailureOf: sideways.panGestureRecognizer))

        // Something presented over it: no drawer.
        let sheet = UIViewController()
        rig.navigation.present(sheet, animated: false)
        XCTAssertFalse(drawer.canOpen)
        sheet.dismiss(animated: false)
        try await settled(rig.navigation)

        // Home picked over the pushed screen: home alone, as it was.
        drawer.select(try XCTUnwrap(drawer.list.rows.first { $0.id == Drawer.homeId }))
        try await settled(rig.navigation)
        XCTAssertEqual(rig.navigation.viewControllers.count, 1)
        XCTAssertTrue(rig.navigation.viewControllers.first === rig.home)
        XCTAssertEqual(drawer.shownId, Drawer.homeId)
    }

    /// Pipelines the drawer made the root goes back to home once the
    /// account no longer has it; the call's home does the same from any place.
    func testHomeComesBackFromAPlace() async throws {
        let rig = try await rig()
        try await settled(rig.navigation)
        let drawer = try XCTUnwrap(PhoneDrawer.of(rig.navigation))
        drawer.open(animated: false)
        drawer.select(try XCTUnwrap(drawer.list.rows.first { $0.id == "direct:pipelines" }))
        try await settled(rig.navigation)
        XCTAssertFalse(rig.navigation.viewControllers.first === rig.home)
        rig.navigation.pushViewController(UIViewController(), animated: false)
        _ = await CallScreens.home(in: rig.shell)
        try await settled(rig.navigation)
        XCTAssertEqual(rig.navigation.viewControllers.count, 1)
        XCTAssertTrue(rig.navigation.viewControllers.first === rig.home)
        XCTAssertEqual(drawer.shownId, Drawer.homeId)
    }

    /// Another root on the stack (another account's home, Start) lets the
    /// drawer go.
    func testAnotherRootLetsTheDrawerGo() async throws {
        let rig = try await rig()
        try await settled(rig.navigation)
        XCTAssertNotNil(PhoneDrawer.of(rig.navigation))
        rig.shell.setStack([UIViewController()], animated: false)
        XCTAssertNil(PhoneDrawer.of(rig.navigation))
        XCTAssertNil(rig.shell.agentHome)
    }

    /// A Happy CLI account's home on an iPhone has the drawer too: ☰ at the
    /// left and no gear, no places, Settings at the foot as the root with
    /// ☰, and Home back to the same home, which the shell still finds
    /// behind Settings (a notification's chat opens over it).
    func testALegacyHomeHasTheDrawerWithSettingsAndNoPlaces() async throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .phone, "an iPad keeps its sidebar")
        NetworkPath.shared.force(true)
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) },
            transport: NoNetwork(), connector: ForeverConnecting())
        try await account.signIn(Credentials(token: "t", secret: Data(repeating: 7, count: 32)))
        let session = try XCTUnwrap(account.session)
        let store = session.store
        try await Task.detached { try SeededAccount.seed(store) }.value
        let context = AppContext(account: account, variant: .preview, version: "test")
        let home = LegacyHomeViewController(context: context, session: session)
        let navigation = UINavigationController(rootViewController: home)
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        let shell = ShellViewController(context: context, phone: navigation, splits: false)
        let scene = try await hostedActiveScene()
        let previous = scene.keyWindow
        let window = hostedKeyWindow(in: scene, root: shell)
        addTeardownBlock { @MainActor in
            window.isHidden = true
            previous?.makeKey()
            await account.signOut()
        }
        shell.view.layoutIfNeeded()
        try await wait("the drawer") { PhoneDrawer.of(navigation) != nil }
        try await settled(navigation)
        let drawer = try XCTUnwrap(PhoneDrawer.of(navigation))
        XCTAssertTrue(drawer.home === home)
        XCTAssertEqual(home.navigationItem.leftBarButtonItem?.accessibilityIdentifier, "drawer-menu")
        XCTAssertTrue(home.navigationItem.titleView === home.navigationItem.accountSwitcher)
        XCTAssertFalse((home.navigationItem.rightBarButtonItems ?? []).contains { $0.accessibilityIdentifier == "settings" })
        XCTAssertTrue(shell.legacyHome === home)
        XCTAssertTrue(drawer.canOpen)

        drawer.open(animated: false)
        XCTAssertTrue(drawer.isOut)
        XCTAssertEqual(drawn(drawer.list), [Drawer.homeId], "a Happy CLI home has no places")
        XCTAssertEqual(drawer.list.selectedRowId, Drawer.homeId)
        drawer.select(try XCTUnwrap(drawer.foot.rows.first))
        try await settled(navigation)
        let settings = try XCTUnwrap(navigation.topViewController as? SettingsViewController)
        XCTAssertEqual(navigation.viewControllers.count, 1)
        XCTAssertEqual(settings.navigationItem.leftBarButtonItem?.accessibilityIdentifier, "drawer-menu")
        XCTAssertTrue(shell.legacyHome === home, "the home behind Settings")
        XCTAssertTrue(drawer.canOpen)

        drawer.open(animated: false)
        drawer.select(try XCTUnwrap(drawer.list.rows.first { $0.id == Drawer.homeId }))
        try await settled(navigation)
        XCTAssertEqual(navigation.viewControllers.count, 1)
        XCTAssertTrue(navigation.viewControllers.first === home)
        XCTAssertEqual(drawer.shownId, Drawer.homeId)
        capture(window, "drawer-legacy-home")
    }

    /// An iPhone Duo open: home is the split's sidebar, listed as the iPad's
    /// (the places open from New Tab), with neither ☰ nor a drawer. Narrowed
    /// to one stack (folded) the drawer is back; a place it made the root,
    /// widened again, opens beside home in the main panel, without ☰.
    func testAsTheSplitsSidebarHomeHasNoDrawer() async throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .phone, "the drawer is an iPhone's")
        let rig = try await rig(splits: true)
        let shell = rig.shell
        try XCTSkipUnless(shell.isExpanded, "a phone's window roomy enough for the split: an iPhone Duo open")
        let home = rig.home
        let homeList = try XCTUnwrap(Self.subview(SidebarList.self, in: home.view))
        func left() -> [String?] { (home.navigationItem.leftBarButtonItems ?? []).map { $0.customView?.accessibilityIdentifier ?? $0.accessibilityIdentifier } }
        func resize(_ width: CGFloat) {
            rig.window.frame = CGRect(x: 0, y: 0, width: width, height: rig.window.bounds.height)
            rig.window.layoutIfNeeded()
        }

        // Home's own trait follows once it shows; open in portrait the
        // sidebar is put away over the main panel.
        try await wait("home in the sidebar") { shell.sidebar.viewControllers.first === home }
        XCTAssertTrue(shell.sidebar.traitCollection.isSidebarColumn)
        try await wait("the iPad's list") { self.drawn(homeList).contains("direct:bots") }
        XCTAssertFalse(self.drawn(homeList).contains("direct:artifacts"), "the places are New Tab's")
        XCTAssertNil(PhoneDrawer.of(shell.sidebar))
        XCTAssertNil(PhoneDrawer.of(shell.phone))
        XCTAssertEqual(left(), ["account-switcher"])

        // Narrowed: the phone's home, its drawer and ☰.
        let wide = rig.window.bounds.width
        resize(600)
        try await wait("one stack") { !shell.isExpanded }
        try await settled(shell.phone)
        let drawer = try XCTUnwrap(PhoneDrawer.of(shell.phone), "the drawer back with the one stack")
        XCTAssertTrue(drawer.home === home)
        XCTAssertFalse(self.drawn(homeList).contains("direct:artifacts"), "the places are the drawer's")
        XCTAssertEqual(left(), ["drawer-menu"])
        XCTAssertEqual(home.navigationItem.titleView?.accessibilityIdentifier, "account-switcher", "the switcher is the title")

        // Artifacts from the drawer, the root; widened, beside home.
        drawer.open(animated: false)
        try await wait("the drawer's rows") { self.drawn(drawer.list).contains("direct:artifacts") }
        drawer.select(try XCTUnwrap(drawer.list.rows.first { $0.id == "direct:artifacts" }))
        try await settled(shell.phone)
        let artifacts = try XCTUnwrap(shell.phone.viewControllers.first as? ArtifactsViewController)
        XCTAssertEqual(artifacts.navigationItem.leftBarButtonItem?.accessibilityIdentifier, "drawer-menu")
        resize(wide)
        try await wait("split again") { shell.isExpanded }
        XCTAssertEqual(shell.sidebar.viewControllers, [home])
        XCTAssertEqual(shell.main.viewControllers, [artifacts])
        XCTAssertNotEqual(artifacts.navigationItem.leftBarButtonItem?.accessibilityIdentifier, "drawer-menu", "no ☰ for a drawer that's gone")
        XCTAssertNil(PhoneDrawer.of(shell.phone))
        XCTAssertFalse(self.drawn(homeList).contains("direct:artifacts"), "the places are New Tab's")
        XCTAssertEqual(left(), ["account-switcher"])

        // Narrowed again: home, then Artifacts over it, and a drawer on Home.
        resize(600)
        try await wait("one stack") { !shell.isExpanded }
        try await settled(shell.phone)
        XCTAssertEqual(shell.phone.viewControllers, [home, artifacts])
        XCTAssertEqual(PhoneDrawer.of(shell.phone)?.shownId, Drawer.homeId)
    }

    /// Launched into an iPhone Duo's open sidebar, a long account name's
    /// switcher is in the window. Its room counted the iPad's bar; an
    /// iPhone's keeps 20 points more, and dropped the switcher it couldn't fit.
    func testAsTheSplitsSidebarALongSwitcherIsInTheWindow() async throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .phone, "an iPhone's bar as the sidebar's")
        let rig = try await rig(splits: true, name: "The Studio’s Personal MacBook Pro")
        try XCTSkipUnless(rig.shell.isExpanded, "a phone's window roomy enough for the split: an iPhone Duo open")
        try await wait("home in the sidebar") { rig.shell.sidebar.viewControllers.first === rig.home }
        // Shown, as it opens when it was left open; put back as it was.
        let hidden = !rig.shell.showsSidebar
        rig.shell.setSidebarHidden(false)
        addTeardownBlock { @MainActor in rig.shell.setSidebarHidden(hidden) }
        try await wait("home as the sidebar") {
            rig.window.layoutIfNeeded()
            return rig.home.traitCollection.isSidebarColumn
        }
        try await wait("the switcher beside the account") { rig.home.navigationItem.accountSwitcher != nil }
        let switcher = try XCTUnwrap(rig.home.navigationItem.accountSwitcher)
        let bar = rig.shell.sidebar.navigationBar
        let shown = "\(switcher.bounds.size) of \(switcher.maximumWidth), the bar's margins \(bar.layoutMargins), \(rig.home.navigationItem.rightBarButtonItems?.count ?? 0) on the right"
        try await wait("the switcher in the window: \(shown)") { switcher.window != nil }
        XCTAssertTrue(bar.bounds.contains(switcher.convert(switcher.bounds, to: bar)), "the switcher is inside the sidebar's bar")
        capture(rig.window, "duo-sidebar-switcher")
    }
}
#endif
