#if canImport(UIKit)
import Foundation
@testable import HappyCore
import HappyLayout
import HappyWire
@testable import HappyUI
import UIKit
import XCTest

/// A Happy Cloud server with everything the drawer lists: the shared bot, a
/// personal one, two tasks, a project, a document, a todo list and a
/// calendar, Plugins and Pipelines, and a Surface kept for a rich document
/// (Kirill's "Pluggable compute") beside one whose document the reader
/// can't see.
private final class DrawerCloud: AgentTransport, @unchecked Sendable {
    static let health = #"{"ready":true,"capabilities":{"pipelines":true,"plugins":true,"features":true}}"#
    private let lock = NSLock()
    private var projectsHidden: Bool
    private var settingVersion = 1
    private var settingUpdatedAt = 1.0
    private var creationAttempts = 0
    private var streams: [AsyncThrowingStream<Data, Error>.Continuation] = []

    var creationRequestCount: Int { lock.withLock { creationAttempts } }

    init(projectsHidden: Bool) {
        self.projectsHidden = projectsHidden
    }

    private var settingJSON: String {
        #"{"key":"happy-desktop.projectsVisibility","value":{"projectsHidden":\#(projectsHidden)},"version":"\#(String(format: "%08d", settingVersion))","updatedAt":\#(settingUpdatedAt)}"#
    }

    private var bootstrap: String { #"""
    {"cursor":"cursor-1","profile":{"userId":"me","name":"Robin"},
     "userSettings":[\#(settingJSON)],
     "projects":[
       {"id":"p1","name":"Test Flight Plan","status":"active","orderKey":"a","agents":[{"id":"root","workspaceId":"p1","title":"Root chat","status":"idle"}]},
       {"id":"p2","name":"Test Ground Plan","status":"active","orderKey":"b","agents":[{"id":"other","workspaceId":"p2","title":"Other chat","status":"idle"}]}],
     "workspaces":[],
     "bots":[
       {"id":"happy","name":"Happy","systemKey":"chief_of_staff","kind":"shared","status":"active","agent":{"id":"bot-agent","workspaceId":"bot-work","status":"idle"}},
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
     "health":\#(Self.health)}
    """# }
    static let surfaces = #"""
    {"surfaces":[{"id":"plan","type":"document","name":"Launch plan"},{"id":"spec","type":"document","name":"API spec"},
     {"id":"groceries","type":"todo","name":"Groceries"},{"id":"family","type":"calendar","name":"Family"}]}
    """#

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        func answer(_ text: String, _ status: Int = 200) -> HTTP1Response {
            HTTP1Response(status: status, headers: ["content-type": "application/json"], body: Data(text.utf8))
        }
        switch (method, path.split(separator: "?").first.map(String.init) ?? path) {
        case ("GET", "/v0/bootstrap/desktop"): return answer(lock.withLock { bootstrap })
        case ("POST", "/v0/agents"), ("POST", "/v0/tasks"), ("POST", "/v0/projects"), ("POST", "/v0/workspaces"):
            lock.withLock { creationAttempts += 1 }
            return answer("{}", 405)
        case ("PUT", "/v0/user-settings/happy-desktop.projectsVisibility"):
            let change = try JSONDecoder().decode(JSONValue.self, from: body ?? Data())
            guard case .bool(let hidden)? = change["value"]?["projectsHidden"],
                  let updatedAt = change["updatedAt"]?.numberValue else { return answer("{}", 400) }
            return lock.withLock {
                projectsHidden = hidden
                settingVersion += 1
                settingUpdatedAt = updatedAt
                return answer(#"{"setting":\#(settingJSON)}"#)
            }
        case ("GET", "/v0/agents/root/bootstrap"), ("GET", "/v0/agents/other/bootstrap"):
            let root = path.contains("/root/")
            return answer(#"{"agent":{"id":"\#(root ? "root" : "other")","workspaceId":"\#(root ? "p1" : "p2")","status":"idle"},"cursor":"history-1","pending":[]}"#)
        case ("GET", "/v0/agents/root/messages"), ("GET", "/v0/agents/other/messages"):
            let root = path.contains("/root/")
            return answer(#"""
            {"hasMore":false,"cursor":"history-1","runs":[{"id":"run-1","status":"completed","reason":"completed","startedAt":1762007400000,"endedAt":1762007430000,"usage":{},"messages":[
               {"id":"\#(root ? "flight-history" : "ground-history")","role":"agent","createdAt":1762007402000,"metadata":{},"content":[{"type":"text","text":"\#(root ? "Stored flight plan checkpoint" : "Stored ground plan checkpoint")"}]}]}]}
            """#)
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

/// The iPhone's drawer: Home lists bots, tasks and visible projects. ☰
/// before its face in the bar opens the drawer, and the drawer lists Home,
/// the places and the other Surfaces, Settings at its foot. A place becomes the root
/// with ☰ where back would be, Settings as well, with Plugins last in its
/// Agents group; Home comes back as it was. Pictures go to
/// `.context/evidence/todos`.
@MainActor
final class HostedPhoneDrawerTests: HostedTodoCase {
    private struct Rig {
        let transport: DrawerCloud
        let context: AppContext
        let session: Session
        let id: String
        let home: AgentHomeViewController
        let shell: ShellViewController
        let navigation: UINavigationController
        let window: UIWindow
    }

    private func rig(projectsHidden: Bool = false, paired: Bool = false) async throws -> Rig {
        let cloud = DrawerCloud(projectsHidden: projectsHidden)
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "phone-drawer",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in cloud })
        await account.agentConnections.setForeground(false)
        let server = HappyCloud.server(named: "drawer-\(UUID().uuidString.prefix(8).lowercased())")
        let id: String
        if paired {
            let credentials = try JSONDecoder().decode(AgentConnectionCredentials.self, from: Data(#"{"address":"drawer-test","port":1,"deviceID":"\#(UUID().uuidString)","deviceToken":"test"}"#.utf8))
            id = try await account.agentConnections.add(credentials, name: "Studio").id
        } else {
            id = try await account.agentConnections.addServer(AgentOrigin(server),
                signIn: ServerSignInRecord(method: HappyCloud.method(server: server), grant: OAuthGrant(clientId: "test"), userId: "me"),
                access: OAuthAccess(token: "test", expiresAt: nil), name: "Studio").id
        }
        NetworkPath.shared.force(true)
        let context = AppContext(account: account, variant: .preview, version: "test")
        let session = try XCTUnwrap(Session.session(for: id, context: context))
        let home = AgentHomeViewController(context: context, id: id)
        let navigation = UINavigationController(rootViewController: home)
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        let shell = ShellViewController(context: context, phone: navigation, splits: false)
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
            Session.forget(id)
            try? await account.agentConnections.remove(id)
        }
        await session.engine.start()
        try await wait("home live, its places listed") {
            session.home.live && (paired || session.home.rows.contains { $0.targetKind == "pipelines" }) && session.home.rows.contains { $0.id == "task:notes" }
        }
        return Rig(transport: cloud, context: context, session: session, id: id, home: home, shell: shell, navigation: navigation, window: window)
    }

    private func settled(_ navigation: UINavigationController) async throws {
        try await wait("settled") { navigation.transitionCoordinator == nil }
        try await Task.sleep(for: .milliseconds(450))
    }

    private static func subview<T: UIView>(_ type: T.Type, in view: UIView, where matches: (T) -> Bool = { _ in true }) -> T? {
        if let match = view as? T, matches(match) { return match }
        for child in view.subviews {
            if let match = subview(type, in: child, where: matches) { return match }
        }
        return nil
    }

    private func drawn(_ list: SidebarList) -> [String] { list.rows.map(\.id) }

    private let botAndTaskIDs = ["bot:happy", "direct:bots", "bot:research", "direct:tasks", "task:ship", "task:notes"]
    private let projectIDs = ["direct:projects", "project:p1", "session:root", "project:p2", "session:other"]

    func testHomeOpensTheProjectAndItsStoredConversation() async throws {
        let rig = try await rig()
        let homeList = try XCTUnwrap(Self.subview(SidebarList.self, in: rig.home.view))
        try await wait("project row mounted on Home") { homeList.mountedViews.contains { $0.row.id == "project:p1" } }
        XCTAssertEqual(drawn(homeList), botAndTaskIDs + projectIDs)
        capture(rig.window, "projects-visible")
        let project = try XCTUnwrap(homeList.mountedViews.first { $0.row.id == "project:p1" })
        XCTAssertTrue(project.accessibilityActivate())
        try await settled(rig.navigation)
        let shownProject = try XCTUnwrap(rig.navigation.topViewController)
        XCTAssertEqual(shownProject.navigationItem.title, "Test Flight Plan")
        let projectList = try XCTUnwrap(Self.subview(SidebarList.self, in: shownProject.view))
        try await wait("the project's conversation row is mounted") { projectList.mountedViews.contains { $0.row.id == "session:root" } }
        XCTAssertEqual(drawn(projectList), ["session:root"])
        capture(rig.window, "project-flight-plan")
        let conversation = try XCTUnwrap(projectList.mountedViews.first { $0.row.id == "session:root" })
        XCTAssertTrue(conversation.accessibilityActivate())
        try await settled(rig.navigation)
        let chat = try XCTUnwrap(rig.navigation.topViewController as? ChatViewController)
        try await wait("stored history text appears") {
            chat.plans.contains { $0.id == "flight-history" && $0.accessibilityLabel?.contains("Stored flight plan checkpoint") == true }
        }
        XCTAssertFalse(chat.plans.contains { $0.id == "ground-history" || $0.accessibilityLabel?.contains("Stored ground plan checkpoint") == true })
        try await Task.sleep(for: .milliseconds(350))
        capture(rig.window, "project-stored-history")
        XCTAssertEqual(rig.transport.creationRequestCount, 0)
    }

    func testHomeHonorsHideProjectsAndKeepsBotsAndTasks() async throws {
        let rig = try await rig(paired: true)
        let homeList = try XCTUnwrap(Self.subview(SidebarList.self, in: rig.home.view))
        let sharedRows = botAndTaskIDs
        let visibleRows = sharedRows + projectIDs
        try await wait("visible projects on paired Home") { self.drawn(homeList) == visibleRows }
        let drawer = try XCTUnwrap(PhoneDrawer.of(rig.navigation))

        for hidden in [true, false] {
            drawer.open(animated: false)
            drawer.select(try XCTUnwrap(drawer.foot.rows.first))
            try await settled(rig.navigation)
            let settings = try XCTUnwrap(rig.navigation.topViewController as? SettingsViewController)
            try await wait("Appearance settings") { settings.shownRow(SettingsIndex.appearance.id) != nil }
            settings.tapRow(SettingsIndex.appearance.id)
            try await settled(rig.navigation)
            let appearance = try XCTUnwrap(rig.navigation.topViewController as? SettingsPageViewController)
            let toggle = try XCTUnwrap(Self.subview(UISwitch.self, in: appearance.view) {
                $0.accessibilityIdentifier == "settings-toggle:\(SettingsIndex.hideProjects.id)"
            })
            XCTAssertEqual(toggle.isOn, !hidden)
            toggle.setOn(hidden, animated: false)
            toggle.sendActions(for: .valueChanged)
            try await wait("changed project preference") { DesktopSettingKeys.projectsHidden(rig.session.home.settings) == hidden }
            rig.navigation.popViewController(animated: false)
            drawer.open(animated: false)
            drawer.select(try XCTUnwrap(drawer.list.rows.first { $0.id == Drawer.homeId }))
            try await settled(rig.navigation)
            let expected = hidden ? sharedRows : visibleRows
            try await wait("updated Home row order") { self.drawn(homeList) == expected }
            capture(rig.window, hidden ? "projects-hidden" : "projects-restored")
        }
    }

    func testHomeTheDrawerAPlaceAndSettings() async throws {
        let rig = try await rig()
        try await settled(rig.navigation)
        let drawer = try XCTUnwrap(PhoneDrawer.of(rig.navigation), "no drawer on the phone's home")

        // Home shows work rows. Places and Surfaces are in the drawer.
        let homeList = try XCTUnwrap(Self.subview(SidebarList.self, in: rig.home.view))
        let homeIDs = botAndTaskIDs + projectIDs
        try await wait("home's project conversation") { self.drawn(homeList).contains("session:root") }
        XCTAssertEqual(drawn(homeList), homeIDs)
        // ☰ opens the drawer and the face after it the accounts' menu, which
        // switches; the call is the bar's one other button, no settings.
        let left = rig.home.navigationItem.leftBarButtonItems ?? []
        XCTAssertEqual(left.map { $0.customView?.accessibilityIdentifier ?? $0.accessibilityIdentifier }, ["drawer-menu", "account-switcher"])
        XCTAssertEqual(left.first?.accessibilityLabel, Strings.Drawer.open)
        let face = try XCTUnwrap(left.last?.customView as? AccountSwitcherButton)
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
        XCTAssertEqual(drawn(homeList), homeIDs)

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

    /// A swipe from inside opens the drawer over a screen pushed on home
    /// too (Steve, as Android's): from 40 in, and not on text or a list
    /// that scrolls sideways. The edge stays back's, iOS 26's back swipe
    /// from anywhere waits for the drawer's, and the drawer's waits for a
    /// row's own swipe. Home picked over the pushed screen is home alone.
    func testASwipeFromInsideOpensOverAPushedScreen() async throws {
        let rig = try await rig()
        try await settled(rig.navigation)
        let drawer = try XCTUnwrap(PhoneDrawer.of(rig.navigation))
        let host = try XCTUnwrap(rig.navigation.view)
        XCTAssertTrue(drawer.canOpen)
        XCTAssertTrue(drawer.canSwipeOpen)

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
        XCTAssertFalse(drawer.canOpen, "☰ and the edge are the root's")
        XCTAssertTrue(drawer.canSwipeOpen, "no swipe from inside over a pushed screen")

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
        XCTAssertFalse(drawer.canSwipeOpen)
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
}
#endif
