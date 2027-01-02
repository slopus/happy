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

    /// The person may write here, so home has compose.
    let writes: Bool
    init(writes: Bool = false) { self.writes = writes }

    /// How many entries of the person's inbox are unread; nil where the
    /// server keeps none.
    var inbox: Int? {
        get { lock.withLock { unread } }
        set { lock.withLock { unread = newValue } }
    }
    private var unread: Int?

    private func withInbox(_ text: String) -> String {
        guard let inbox else { return text }
        return text.replacingOccurrences(of: #""capabilities":{"#, with: #""capabilities":{"inbox":true,"#)
            .replacingOccurrences(of: #""userSettings":[]"#, with: #""userSettings":[],"inboxUnread":\#(inbox)"#)
    }

    /// Says it on every open stream.
    func say(_ type: String, _ payload: String) {
        let open = lock.withLock { streams }
        for stream in open { stream.yield(Data("event: \(type)\ndata: {\"cursor\":\"cursor-2\",\"type\":\"\(type)\",\"occurredAt\":1,\"payload\":\(payload)}\n\n".utf8)) }
    }

    private let lock = NSLock()
    private var streams: [AsyncThrowingStream<Data, Error>.Continuation] = []

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        func answer(_ text: String, _ status: Int = 200) -> HTTP1Response {
            HTTP1Response(status: status, headers: ["content-type": "application/json"], body: Data(text.utf8))
        }
        switch (method, path.split(separator: "?").first.map(String.init) ?? path) {
        case ("GET", "/v0/bootstrap/desktop"): return answer(withInbox(Self.bootstrap))
        case ("GET", "/v0/health"): return answer(withInbox(Self.health))
        case ("GET", "/v0/permissions") where writes: return answer(#"{"granted":["content.write"]}"#)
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
        let cloud: DrawerCloud
    }

    /// The drawer is an iPhone's: an iPad has the same places, and Settings,
    /// in its sidebar (`testAnIPadsPlacesOpenFromNewTabBesideTheSidebar`,
    /// `HostedSidebarChromeTests.testAnAgentsSettingsAndComposeAreAtTheFoot`).
    private func rig(splits: Bool = false, inbox: Int? = nil) async throws -> Rig {
        if !splits { try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .phone, "an iPad keeps its sidebar") }
        let cloud = DrawerCloud(writes: splits)
        cloud.inbox = inbox
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "phone-drawer",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in cloud })
        await account.agentConnections.setForeground(false)
        let server = HappyCloud.server(named: "drawer-\(UUID().uuidString.prefix(8).lowercased())")
        let connection = try await account.agentConnections.addServer(AgentOrigin(server),
            signIn: ServerSignInRecord(method: HappyCloud.method(server: server), grant: OAuthGrant(clientId: "test"), userId: "me"),
            access: OAuthAccess(token: "test", expiresAt: nil), name: "Studio")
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
        return Rig(context: context, session: session, id: connection.id, home: home, shell: shell, navigation: navigation, window: window, cloud: cloud)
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

        // Open: Home lit, then the places in the drawer's order, and none
        // of the Surfaces a Happy Cloud server still lists for older apps.
        // Settings at the foot.
        drawer.open(animated: false)
        try await wait("the drawer's rows") { self.drawn(drawer.list).contains("direct:pipelines") }
        XCTAssertEqual(drawn(drawer.list).filter { $0 != "direct:feed" }, [
            "drawer:home", "direct:artifacts", "direct:plugins", "direct:pipelines", "direct:memory",
        ])
        XCTAssertEqual(drawer.list.selectedRowId, Drawer.homeId)
        if #available(iOS 26.0, *) {
            XCTAssertTrue(drawer.list.edge.topEdgeEffect.isHidden, "The navigation bar must not shade the drawer's Home row")
        }
        XCTAssertEqual(drawn(drawer.foot), [Drawer.feedbackId, Drawer.settingsId])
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
        drawer.select(try XCTUnwrap(drawer.foot.rows.last))
        try await settled(rig.navigation)
        let settings = try XCTUnwrap(rig.navigation.topViewController as? SettingsViewController)
        XCTAssertEqual(rig.navigation.viewControllers.count, 1)
        XCTAssertEqual(settings.navigationItem.leftBarButtonItem?.accessibilityIdentifier, "drawer-menu")
        XCTAssertTrue(drawer.canOpen)
        // Plugins ends the Agents group, where the server serves them, and opens its page.
        try await wait("Plugins in Settings") { settings.shownRow("plugins") != nil }
        let agents = try XCTUnwrap(settings.shownRowIDs.first { $0.contains("plugins") })
        XCTAssertEqual(agents.last, "plugins")
        XCTAssertEqual(Array(agents.suffix(2)), ["usage", "plugins"])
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
    /// above the home indicator, at the foot of the card it shares with
    /// Send feedback, whose corners it has.
    /// While the drawer is out nothing else stands over it: the screen's
    /// toolbar is away.
    func testTheDrawersSettingsIsAWholeRowToTap() async throws {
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
        XCTAssertEqual(row.fillCorners.radius, GroupedSidebarMetrics.radius)
        XCTAssertEqual(row.fillCorners.mask, [.layerMinXMaxYCorner, .layerMaxXMaxYCorner])
        let feedback = try XCTUnwrap(drawer.foot.view(for: Drawer.feedbackId))
        XCTAssertEqual(feedback.convert(feedback.box, to: rig.window).maxY, box.minY)
        XCTAssertEqual(feedback.fillCorners.mask, [.layerMinXMinYCorner, .layerMaxXMinYCorner])
        XCTAssertTrue(drawer.isOut)
        XCTAssertTrue(rig.navigation.isToolbarHidden, "home's toolbar takes the touches over the drawer")
        let hit = rig.window.hitTest(CGPoint(x: box.midX, y: box.midY), with: nil)
        XCTAssertTrue(hit.map { $0.isDescendant(of: drawer.foot) } == true, "a tap in Settings lands on \(String(describing: hit))")
        capture(rig.window, "drawer-foot")
        drawer.select(try XCTUnwrap(drawer.foot.rows.last))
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

        let rows = drawer.list.rows.filter { $0.kind == .space && $0.id != Drawer.homeId }
        XCTAssertFalse(rows.contains(where: \.isSurface))
        for row in rows {
            try await tap(row.id, in: drawer.list)
            let root = try XCTUnwrap(rig.navigation.viewControllers.first)
            switch row.targetKind {
            case "feed": XCTAssertTrue(root is FeedViewController, "\(root)")
            case "artifacts": XCTAssertTrue(root is ArtifactsViewController, "\(root)")
            case "plugins": XCTAssertTrue(root is PluginsViewController, "\(root)")
            case "pipelines": XCTAssertTrue(root is PipelinesViewController, "\(root)")
            case "memory": XCTAssertTrue(root is MemoryViewController, "\(root)")
            default:
                XCTFail("\(row.id) opens \(root)")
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

    /// An iPad's counterpart of the drawer: its places open from compose's
    /// New Tab, in the main panel with home still beside them, a
    /// call's way home reaches that home from any of them, and another root
    /// takes the home away.
    func testAnIPadsPlacesOpenFromNewTabBesideTheSidebar() async throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "an iPhone has the drawer")
        let rig = try await rig(splits: true)
        try await wait("split") { rig.shell.isExpanded }
        XCTAssertNil(PhoneDrawer.of(rig.navigation), "a drawer beside the sidebar")
        let list = try XCTUnwrap(Self.subview(SidebarList.self, in: rig.home.view))
        XCTAssertTrue(drawn(list).contains("task:notes"), "\(drawn(list))")
        XCTAssertFalse(drawn(list).contains { ["direct:artifacts", "direct:plugins", "direct:pipelines", "direct:memory"].contains($0) }, "a place among the sidebar's rows")
        let places: [(NewTabViewController.Option, UIViewController.Type)] = [
            (.artifacts, ArtifactsViewController.self), (.plugins, PluginsViewController.self),
            (.activity, FeedViewController.self), (.memory, MemoryViewController.self),
        ]
        for (place, kind) in places {
            try await wait("compose") { !rig.home.bottomBar.compose.isHidden }
            rig.home.bottomBar.compose.sendActions(for: .primaryActionTriggered)
            try await wait("New Tab for \(place)") { rig.shell.topViewController is NewTabViewController && rig.shell.stackTransition == nil }
            (rig.shell.topViewController as? NewTabViewController)?.open(place)
            try await wait("\(place) opened") { rig.shell.topViewController.map { type(of: $0) == kind } == true && rig.shell.stackTransition == nil }
            XCTAssertEqual(rig.shell.stack.count, 2, "\(place): \(rig.shell.stack)")
            XCTAssertTrue(rig.shell.agentHome === rig.home)
            XCTAssertNotNil(rig.home.viewIfLoaded?.window, "home isn't beside \(place)")
        }
        rig.shell.topViewController?.navigationController?.pushViewController(UIViewController(), animated: false)
        XCTAssertTrue(rig.shell.agentHome === rig.home)
        _ = await CallScreens.home(in: rig.shell)
        try await wait("home alone") { rig.shell.stackTransition == nil && rig.shell.stack == [rig.home] }
        XCTAssertNotNil(rig.home.viewIfLoaded?.window)
        rig.shell.setStack([UIViewController()], animated: false)
        XCTAssertNil(rig.shell.agentHome)
    }

    private func newTab(_ rig: Rig) async throws -> (NewTabViewController, NewTabRow) {
        let list = NewTabViewController(session: rig.session)
        rig.shell.setStack(rig.shell.stack + [list], animated: false)
        rig.window.layoutIfNeeded()
        try await settled(rig.navigation)
        func find(_ view: UIView) -> UIView? { view.accessibilityIdentifier == "new-tab-go-activity" ? view : view.subviews.lazy.compactMap(find).first }
        return (list, try XCTUnwrap(find(list.view) as? NewTabRow))
    }

    /// Beside an iPad's sidebar, which has no Activity row, New Tab's row
    /// counts what is unread there, as it changes; its words stay where they
    /// are, and a narrow window, which has the drawer, leaves it to that.
    func testAnIPadsNewTabCountsActivity() async throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "an iPhone's drawer counts it")
        let rig = try await rig(splits: true)
        try await wait("split") { rig.shell.isExpanded }
        func unread(_ count: Int) async { await rig.session.engine.feed.bootstrap(unread: count, highlights: count, cursor: nil, capabilities: FeedCapabilities(feed: true, highlights: true)) }
        await unread(0)
        let (_, row) = try await newTab(rig)
        try await wait("Activity") { row.isEnabled }
        func words() -> [CGRect] { row.layoutIfNeeded(); return row.subviews.compactMap { ($0 as? UILabel)?.frame } }
        let detail = NewTabViewController.Option.activity.detail, still = words()
        XCTAssertNil(row.count)
        XCTAssertEqual(row.accessibilityValue, detail)
        try await Task.sleep(for: .milliseconds(600))
        capture(rig.window, "new-tab-0")

        for (count, style) in [(3, UIUserInterfaceStyle.light), (1200, .dark)] {
            await unread(count)
            try await wait("\(count) unread") { row.count == count }
            XCTAssertEqual(row.accessibilityLabel, "Activity")
            XCTAssertEqual(row.accessibilityValue, "\(Strings.Feed.unreadCount(count)), \(detail)")
            XCTAssertEqual(words(), still, "the words moved for \(count)")
            for next in [style, style == .dark ? .light : .dark] {
                rig.window.overrideUserInterfaceStyle = next
                try await Task.sleep(for: .milliseconds(600))
                capture(rig.window, "new-tab-\(count)")
            }
        }

        // The largest text, and right to left: the count has its own room.
        rig.window.traitOverrides.preferredContentSizeCategory = .accessibilityExtraExtraExtraLarge
        rig.window.overrideUserInterfaceStyle = .light
        rig.window.layoutIfNeeded()
        (row.superview as? UIScrollView)?.scrollRectToVisible(row.frame.insetBy(dx: 0, dy: -row.frame.height), animated: false)
        try await Task.sleep(for: .milliseconds(600))
        let end = try XCTUnwrap(row.subviews.last?.frame)
        XCTAssertGreaterThanOrEqual(end.width, SidebarLineChanges.width(count: 1200, textScale: TextEnvironment(row.traitCollection).scale.multiplier))
        for frame in words() { XCTAssertLessThan(frame.maxX, end.minX) }
        capture(rig.window, "new-tab-1200-largest")
        rig.window.traitOverrides.layoutDirection = .rightToLeft
        rig.window.layoutIfNeeded()
        try await Task.sleep(for: .milliseconds(600))
        for frame in words() { XCTAssertFalse(frame.intersects(row.subviews.last?.frame ?? .infinite)) }
        capture(rig.window, "new-tab-1200-largest-rtl")
        rig.window.traitOverrides.remove(UITraitLayoutDirection.self)
        rig.window.traitOverrides.remove(UITraitPreferredContentSizeCategory.self)
        rig.window.layoutIfNeeded()

        await unread(0)
        try await wait("nothing unread") { row.count == nil }
        XCTAssertEqual(row.accessibilityValue, detail)
        XCTAssertEqual(words(), still, "the words moved as the count went")

        await unread(3)
        try await wait("3 unread again") { row.count == 3 }
        rig.window.frame.size.width = 390
        rig.window.layoutIfNeeded()
        try await wait("one column, with the drawer's count alone") { !rig.shell.isExpanded && row.count == nil }
    }

    private func placed(_ list: NewTabViewController) -> [NewTabRow] {
        func all(_ view: UIView) -> [NewTabRow] { (view as? NewTabRow).map { [$0] } ?? view.subviews.flatMap(all) }
        return all(list.view).sorted { $0.frame.minY < $1.frame.minY }
    }

    /// Beside an iPad's sidebar New Tab has the drawer's Inbox too, right
    /// above Activity, counted as it is read, and opens it in the panel.
    func testAnIPadsNewTabHasTheInbox() async throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "an iPhone's drawer has it")
        let rig = try await rig(splits: true, inbox: 2)
        try await wait("split") { rig.shell.isExpanded }
        let (list, activity) = try await newTab(rig)
        let rows = placed(list)
        let at = try XCTUnwrap(rows.firstIndex { $0 === activity })
        let inbox = rows[at - 1]
        XCTAssertEqual(inbox.accessibilityIdentifier, "new-tab-go-inbox")
        XCTAssertEqual(inbox.accessibilityLabel, Strings.Inbox.title)
        let detail = NewTabViewController.Option.inbox.detail
        for count in [2, 1200, 0] {
            if count != 2 { rig.cloud.say("inbox.updated", "{\"unread\":\(count)}") }
            try await wait("\(count) unread") { count == 0 ? inbox.count == nil : inbox.count == min(count, InboxList.unreadCap) }
            XCTAssertEqual(inbox.accessibilityValue, inbox.count.map { "\(Strings.Feed.unreadCount($0)), \(detail)" } ?? detail)
            for style in [UIUserInterfaceStyle.light, .dark] where count == 2 {
                rig.window.overrideUserInterfaceStyle = style
                try await Task.sleep(for: .milliseconds(600))
                capture(rig.window, "new-tab-inbox")
            }
        }
        list.open(.inbox)
        try await wait("the inbox") { rig.shell.topViewController is InboxViewController && rig.shell.stackTransition == nil }
        XCTAssertEqual(rig.shell.stack.count, 2)
    }

    /// The server's answer may come with the page already there: its rows
    /// stay where they are, and the Inbox is there the next time.
    func testALateInboxMovesNoRow() async throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "an iPhone's drawer has it")
        let rig = try await rig(splits: true)
        try await wait("split") { rig.shell.isExpanded }
        let (list, _) = try await newTab(rig)
        let before = placed(list).map(\.accessibilityIdentifier), frames = placed(list).map(\.frame)
        XCTAssertFalse(before.contains("new-tab-go-inbox"))
        rig.cloud.inbox = 3
        // Read again, as after a change of network.
        await rig.session.engine.moved()
        try await wait("home's Inbox") { rig.session.home.allRows.contains { $0.targetKind == "inbox" } }
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertEqual(placed(list).map(\.accessibilityIdentifier), before)
        XCTAssertEqual(placed(list).map(\.frame), frames)
        rig.shell.setStack([rig.home], animated: false)
        let (again, _) = try await newTab(rig)
        XCTAssertTrue(placed(again).contains { $0.accessibilityIdentifier == "new-tab-go-inbox" && $0.count == 3 })
        // One column has the drawer, which has it.
        rig.window.frame.size.width = 390
        rig.window.layoutIfNeeded()
        try await wait("one column, without it") { !rig.shell.isExpanded && !self.placed(again).contains { $0.accessibilityIdentifier == "new-tab-go-inbox" } }
    }

    /// An iPhone's New Tab leaves the count to its drawer.
    func testAPhonesNewTabCountsNothing() async throws {
        let rig = try await rig(inbox: 2)
        await rig.session.engine.feed.bootstrap(unread: 3, highlights: 3, cursor: nil, capabilities: FeedCapabilities(feed: true, highlights: true))
        try await wait("the drawer's count") { rig.session.home.allRows.first { $0.targetKind == "feed" }?.count == 3 }
        let (list, row) = try await newTab(rig)
        XCTAssertFalse(placed(list).contains { $0.accessibilityIdentifier == "new-tab-go-inbox" })
        XCTAssertTrue(row.isEnabled)
        XCTAssertNil(row.count)
        XCTAssertFalse(row.holdsCount)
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
        drawer.select(try XCTUnwrap(drawer.foot.rows.last))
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
}
#endif
