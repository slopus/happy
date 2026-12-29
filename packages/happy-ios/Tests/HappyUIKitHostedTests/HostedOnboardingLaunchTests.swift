#if canImport(UIKit)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyWire
import UIKit
import XCTest

/// Happy Cloud's token endpoint, as a phone renews its access. Nothing else answers.
private final class Tokens: HTTPTransport, @unchecked Sendable {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        guard "\(request.method) \(request.url.path)" == "POST /token" else { throw URLError(.notConnectedToInternet) }
        return HTTPResponse(status: 200, body: Data(#"{"token_type":"Bearer","access_token":"\#(Self.token)","expires_in":3600}"#.utf8))
    }

    static var token: String {
        func encode(_ object: [String: Any]) -> String {
            CanonicalBase64URL.encode(try! JSONSerialization.data(withJSONObject: object, options: .sortedKeys))
        }
        return encode(["alg": "RS256", "typ": "JWT"]) + "." + encode(["aud": HappyCloud.server(named: "acme") + "/", "sub": "alex"]) + ".c2ln"
    }
}

/// A Happy Cloud server whose onboarding answers late, as over a phone's
/// network at launch; a skip finishes it.
private actor Server: AgentTransport {
    var onboarding: String
    /// What each skip leaves, in turn; then finished.
    var then: [String]
    let delay: Duration
    var asked: [String] = []

    init(_ onboarding: String, then: [String] = [], delay: Duration = .seconds(1.5)) {
        self.onboarding = onboarding
        self.then = then
        self.delay = delay
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        asked.append("\(method) \(path)")
        switch path {
        case "/v0/health": return HTTP1Response(status: 200, body: Data(#"{"ready":true}"#.utf8))
        case "/v0/onboarding":
            try await Task.sleep(for: delay)
            return HTTP1Response(status: 200, body: Data(onboarding.utf8))
        case let skip where skip.hasPrefix("/v0/onboarding/gates/"):
            onboarding = then.isEmpty ? HostedOnboardingLaunchTests.finished : then.removeFirst()
            return HTTP1Response(status: 200, body: Data(onboarding.utf8))
        default: return HTTP1Response(status: 200, body: Data("{}".utf8))
        }
    }
    func browserConnection() async throws -> any BrowserStream { throw BrowserError.unavailable }
    func close() {}
}

private struct NoSockets: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection { throw URLError(.notConnectedToInternet) }
}

/// Launched into a server whose onboarding this phone left under way (Steve,
/// 2026-12-15): the gradient from the first frame, then the step, never
/// home first. Once onboarding is over the mark goes, and the next launch
/// is home's. The walk's bar shows which server it is, as home's does.
@MainActor
final class HostedOnboardingLaunchTests: XCTestCase {
    /// Connect your AI, optional and open.
    nonisolated static let optional = #"{"finished":false,"completed":true,"blocking":[],"gates":[{"id":"inference","scope":"member","requirement":"optional","status":"open","blocking":false,"canComplete":true,"data":{}}]}"#
    /// Connect your AI, then Invite your teammates, both optional; the
    /// phone puts its computer's step between them.
    nonisolated static let twoSteps = #"{"finished":false,"completed":true,"blocking":[],"gates":[{"id":"inference","scope":"member","requirement":"optional","status":"open","blocking":false,"canComplete":true,"data":{}},{"id":"teammates","scope":"member","requirement":"optional","status":"open","blocking":false,"canComplete":true,"data":{}}]}"#
    nonisolated static let secondStep = #"{"finished":false,"completed":true,"blocking":[],"gates":[{"id":"inference","scope":"member","requirement":"optional","status":"skipped","blocking":false,"canComplete":true,"data":{}},{"id":"teammates","scope":"member","requirement":"optional","status":"open","blocking":false,"canComplete":true,"data":{}}]}"#
    nonisolated static let finished = #"{"finished":true,"completed":true,"blocking":[],"gates":[]}"#

    override func setUp() {
        super.setUp()
        LegacyFonts.registerBundledFonts()
    }

    private struct App {
        let account: AccountController
        let window: UIWindow
        let coordinator: AppCoordinator
        let id: String
    }

    private func until(_ what: String, _ seconds: Double = 10, file: StaticString = #filePath, line: UInt = #line, _ condition: () async -> Bool) async throws {
        let deadline = ContinuousClock.now + .milliseconds(Int(seconds * 1000))
        while ContinuousClock.now < deadline {
            if await condition() { return }
            try await Task.sleep(for: .milliseconds(20))
        }
        XCTFail("never: \(what)", file: file, line: line)
        throw CancellationError()
    }

    private func stack(in window: UIWindow) -> UINavigationController? {
        var queue = [window.rootViewController].compactMap { $0 }
        while !queue.isEmpty {
            let next = queue.removeFirst()
            if let navigation = next as? UINavigationController { return navigation }
            queue += next.children
        }
        return nil
    }

    /// Signed in to acme already, as after a restart; `walking` is what the
    /// last run left marked; `others`, servers signed in to beside it.
    /// Only then does the window come up.
    private func launch(_ server: Server, walking: Bool, others: [String] = [], style: UIUserInterfaceStyle = .unspecified,
                        directory: CloudDirectory? = nil, studio: Server? = nil) async throws -> App {
        let network = Tokens()
        let studioURL = HappyCloud.server(named: "studio")
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(),
            cloudDirectory: directory,
            agentTransport: { credentials in credentials.publicUrl == studioURL ? studio ?? server : server },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) },
            transport: network, connector: NoSockets())
        account.agentConnections.tokens = OAuthTokenClient(http: network)
        await account.agentConnections.setForeground(false)
        await account.restore()
        let origin = HappyCloud.server(named: "acme")
        let method = HappyCloud.method(server: origin)
        let grant = OAuthGrant(refreshToken: "refresh", refreshUrl: method.refreshUrl, clientId: method.clientId, resource: method.resource, audience: origin + "/")
        let id = try await account.agentConnections.addServer(AgentOrigin(origin), signIn: .init(method: method, grant: grant, userId: "u1"),
                                                              access: .init(token: Tokens.token, expiresAt: .distantFuture), name: "Acme").id
        for other in others { try await add(other, to: account) }
        try await account.switchAccount(to: id)
        Session.forget(id)
        OnboardingCache.keepWalking(walking, for: id)
        let context = AppContext(account: account, variant: .preview, version: "test")
        let scene = try await hostedActiveScene()
        let hostWindow = scene.keyWindow
        let window = UIWindow(windowScene: scene)
        let coordinator = AppCoordinator(window: window, context: context)
        addTeardownBlock { @MainActor in
            OnboardingCache.keepWalking(false, for: id)
            Session.forget(id)
            window.rootViewController?.presentedViewController?.dismiss(animated: false)
            window.isHidden = true
            hostWindow?.makeKey()
        }
        coordinator.start()
        // The theme the coordinator applied, for a shot in light or dark.
        if style != .unspecified { window.overrideUserInterfaceStyle = style }
        let app = App(account: account, window: window, coordinator: coordinator, id: id)
        // Home is installed once the accounts are restored; checked here as
        // soon as it is in the window, before a frame of it can be drawn.
        try await until("home in the window", 5) {
            window.layoutIfNeeded()
            return home(app)?.viewIfLoaded?.window != nil
        }
        return app
    }

    /// Another Happy Cloud server signed in to, not opened.
    private func add(_ name: String, to account: AccountController) async throws {
        let origin = HappyCloud.server(named: name)
        let method = HappyCloud.method(server: origin)
        let grant = OAuthGrant(refreshToken: "refresh-\(name)", refreshUrl: method.refreshUrl, clientId: method.clientId, resource: method.resource, audience: origin + "/")
        _ = try await account.agentConnections.addServer(AgentOrigin(origin), signIn: .init(method: method, grant: grant, userId: "u-\(name)"),
                                                         access: .init(token: Tokens.token, expiresAt: .distantFuture), name: name.capitalized, select: false)
    }

    private func home(_ app: App) -> AgentHomeViewController? { stack(in: app.window)?.viewControllers.first as? AgentHomeViewController }

    private func walk(_ app: App) -> OnboardingNavigationController? {
        guard let flow = home(app)?.presentedViewController as? OnboardingNavigationController, !flow.isBeingPresented else { return nil }
        return flow
    }

    private func cover(_ app: App) -> UIView? {
        var queue: [UIView] = [app.window]
        while !queue.isEmpty {
            let next = queue.removeFirst()
            if next.accessibilityIdentifier == "onboarding-cover" { return next }
            queue += next.subviews
        }
        return nil
    }

    func testALaunchIntoAWalkUnderWayShowsTheGradientThenTheStepNeverHome() async throws {
        let server = Server(Self.optional)
        let app = try await launch(server, walking: true)
        XCTAssertNotNil(cover(app), "the gradient from the first frame")
        XCTAssertEqual((cover(app) as? OnboardingCoverView)?.showsHeader, false, "no header on the cover either")
        // Until the step is over home, the gradient is over it.
        try await until("the step") {
            if walk(app) == nil { XCTAssertNotNil(cover(app), "home glimpsed before the step") }
            return walk(app)?.viewControllers.first is OnboardingInferenceViewController
        }
        try await until("the gradient goes") { cover(app) == nil }
        XCTAssertTrue(OnboardingCache.walking(app.id))

        // The only account here: no header on the step (Kirill, 2026-12-15).
        let navigation = try XCTUnwrap(walk(app))
        navigation.view.layoutIfNeeded()
        XCTAssertFalse(navigation.showsHeader)
        XCTAssertNil(navigation.viewControllers.first?.navigationItem.titleView)
        XCTAssertFalse(try XCTUnwrap(navigation.switcher).view.isDescendant(of: navigation.navigationBar))
        XCTAssertNil(navigation.view.viewWithAccessibilityIdentifier("onboarding-progress"))

        // Skipped from the bar, onboarding is over: home, and the mark is gone.
        let step = try XCTUnwrap(navigation.viewControllers.first as? OnboardingInferenceViewController)
        XCTAssertEqual(step.navigationItem.rightBarButtonItem?.accessibilityIdentifier, "onboarding-secondary")
        step.secondary?.tapped()
        try await until("home, nothing over it") { self.home(app)?.presentedViewController == nil }
        try await until("the mark goes") { !OnboardingCache.walking(app.id) }
    }

    /// An older build may have made a chat's server active already. Don't
    /// skip its required gate, but let the person reach a different server.
    func testRequiredSetupCanReturnToTheDirectoryWithOneLocalConnection() async throws {
        let api = DirectoryAPI()
        let directory = CloudDirectory(backend: NamespacedKeychainBackend(base: SecurityKeychainBackend(), namespace: UUID().uuidString), http: api)
        directory.setForeground(false)
        var grant = CloudAccount.session
        grant.refreshToken = "r-maya"
        let owner = CloudAccount(access: .init(token: "maya", expiresAt: .distantFuture), grant: grant, http: api, now: Date.init)
        let entry = try await directory.keep(owner)
        addTeardownBlock { @MainActor in try? await directory.remove(entry) }
        let required = #"{"finished":false,"completed":false,"blocking":["inference"],"gates":[{"id":"inference","scope":"member","requirement":"required","status":"open","blocking":true,"canComplete":true,"data":{}}]}"#
        let server = Server(required, delay: .milliseconds(50))
        let studio = Server(Self.finished, delay: .milliseconds(50))
        let app = try await launch(server, walking: true, directory: directory, studio: studio)
        try await until("required setup") { walk(app)?.topViewController is OnboardingInferenceViewController }
        let navigation = try XCTUnwrap(walk(app))
        XCTAssertFalse(navigation.showsHeader)
        let gate = try XCTUnwrap(navigation.topViewController as? OnboardingInferenceViewController)
        XCTAssertNil(gate.secondary)
        let menu = try XCTUnwrap(gate.navigationItem.rightBarButtonItem?.menu)
        let picker = try XCTUnwrap(menu.children.compactMap { $0 as? UIAction }.first { $0.title == Strings.CloudConnect.serversTitle })
        picker.performWithSender(nil, target: nil)
        try await until("available servers") {
            let flow = navigation.presentedViewController as? CloudNavigationController
            return flow?.isBeingPresented == false && (flow?.topViewController as? CloudGroupsViewController)?.sections.first?.rows.count == 2
        }
        let flow = try XCTUnwrap(navigation.presentedViewController as? CloudNavigationController)
        let close = try XCTUnwrap(flow.topViewController?.navigationItem.leftBarButtonItem?.primaryAction)
        close.performWithSender(nil, target: nil)
        try await until("back to the same required step") { navigation.presentedViewController == nil && navigation.topViewController === gate }
        XCTAssertEqual(app.account.agentConnections.activeID, app.id)
        XCTAssertFalse(app.account.isAddingAccount)
        // A successful admission from the directory opens its new server
        // while both the picker and the previous server's walk are presented.
        picker.performWithSender(nil, target: nil)
        try await until("directory reopened") {
            let next = navigation.presentedViewController as? CloudNavigationController
            return next?.isBeingPresented == false && next?.topViewController is CloudGroupsViewController
        }
        let groups = try XCTUnwrap((navigation.presentedViewController as? CloudNavigationController)?.topViewController as? CloudGroupsViewController)
        try await add("studio", to: app.account)
        let other = try XCTUnwrap(app.account.agentConnections.usable.first { $0.id != app.id })
        defer { Session.forget(other.id); OnboardingCache.keepWalking(false, for: other.id) }
        let previous = try XCTUnwrap(home(app))
        try await CloudScreens.open(other.id, context: groups.context, from: groups)
        XCTAssertEqual(app.account.agentConnections.activeID, other.id)
        try await until("second home installed") { self.home(app) != nil && self.home(app) !== previous }
        try await until("picker dismissed") { navigation.presentedViewController == nil }
        try await until("first server's walk dismissed") { navigation.presentingViewController == nil }
        try await until("finished server visible") { self.home(app)?.viewIfLoaded?.window != nil && self.home(app)?.presentedViewController == nil }
        let requests = await server.asked
        XCTAssertFalse(requests.contains { $0.contains("/gates/") })
    }

    /// Beside another server, the cover and the step both have home's
    /// switcher as their header, where home has it.
    func testBesideAnotherAccountTheCoverAndTheStepShowTheSwitcher() async throws {
        let app = try await launch(Server(Self.optional), walking: true, others: ["beta"])
        let covering = try XCTUnwrap(cover(app) as? OnboardingCoverView)
        XCTAssertTrue(covering.showsHeader, "the cover's header")
        try await until("the step") { walk(app)?.viewControllers.first is OnboardingInferenceViewController }
        try await until("the gradient goes") { cover(app) == nil }

        // Its bar says which server this is, and switches.
        let navigation = try XCTUnwrap(walk(app))
        navigation.view.layoutIfNeeded()
        XCTAssertTrue(navigation.showsHeader)
        let switcher = try XCTUnwrap(navigation.switcher)
        XCTAssertTrue(switcher.view.isDescendant(of: navigation.navigationBar), "the step's title")
        XCTAssertTrue(navigation.viewControllers.first?.navigationItem.titleView === switcher.view)
        XCTAssertEqual(switcher.view.accessibilityIdentifier, "account-switcher")
        XCTAssertTrue(switcher.view.accessibilityValue?.contains("Acme") == true, "\(switcher.view.accessibilityValue ?? "")")
        XCTAssertTrue(switcher.view.showsMenuAsPrimaryAction)
        let face = switcher.view.convert(switcher.view.bounds, to: navigation.view)
        XCTAssertEqual(face.midX, navigation.view.bounds.midX, accuracy: 1)
        XCTAssertTrue(navigation.navigationBar.frame.contains(face), "\(face) in the bar")
        XCTAssertNil(navigation.view.viewWithAccessibilityIdentifier("onboarding-progress"), "the switcher, not the progress")

        // Skipped from the bar, onboarding is over: home, and the mark is gone.
        let step = try XCTUnwrap(navigation.viewControllers.first as? OnboardingInferenceViewController)
        XCTAssertEqual(step.navigationItem.rightBarButtonItem?.accessibilityIdentifier, "onboarding-secondary")
        step.secondary?.tapped()
        try await until("home, nothing over it") { self.home(app)?.presentedViewController == nil }
        try await until("the mark goes") { !OnboardingCache.walking(app.id) }
    }

    /// The header follows the accounts while the step is up: another one
    /// signed in to brings it, and it goes with that one.
    func testTheHeaderComesAndGoesWithAnotherAccount() async throws {
        let app = try await launch(Server(Self.optional), walking: true)
        try await until("the step") { walk(app)?.viewControllers.first is OnboardingInferenceViewController && cover(app) == nil }
        let navigation = try XCTUnwrap(walk(app))
        let step = try XCTUnwrap(navigation.viewControllers.first)
        let switcher = try XCTUnwrap(navigation.switcher)
        XCTAssertNil(step.navigationItem.titleView)

        try await add("beta", to: app.account)
        try await until("the header") { step.navigationItem.titleView === switcher.view }
        navigation.view.layoutIfNeeded()
        XCTAssertTrue(switcher.view.isDescendant(of: navigation.navigationBar))
        // Get help or Skip stays where it was.
        XCTAssertEqual(step.navigationItem.rightBarButtonItem?.accessibilityIdentifier, "onboarding-secondary")

        let beta = try XCTUnwrap(app.account.accounts.first { $0.id != app.id }).id
        try await app.account.agentConnections.remove(beta)
        try await until("no header") { step.navigationItem.titleView == nil }
        XCTAssertEqual(step.navigationItem.rightBarButtonItem?.accessibilityIdentifier, "onboarding-secondary")
    }

    /// The flow up to the server being created is a modal with no header,
    /// ever (Kirill, 2026-12-15): Connect and Happy Cloud's sign-in have
    /// their own bar (Close, ⋯), beside another account or alone.
    func testConnectNeverShowsTheSwitcher() async throws {
        for others in [[], ["beta"]] {
            let app = try await launch(Server(Self.finished), walking: false, others: others)
            XCTAssertEqual(app.account.accounts.count, 1 + others.count)
            let home = try XCTUnwrap(home(app))
            let context = AppContext(account: app.account, variant: .preview, version: "test")
            context.welcomeVariant = .computerFirst
            AccountAdding.connect(context: context, from: home)
            try await until("Connect") { (home.presentedViewController as? CloudNavigationController)?.isBeingPresented == false }
            let flow = try XCTUnwrap(home.presentedViewController as? CloudNavigationController)
            flow.view.layoutIfNeeded()
            let start = try XCTUnwrap(flow.viewControllers.first as? StartViewController)
            XCTAssertNil(start.navigationItem.titleView, "\(others)")
            XCTAssertNil(flow.navigationBar.viewWithAccessibilityIdentifier("account-switcher"), "\(others)")
            XCTAssertEqual(start.navigationItem.leftBarButtonItem?.accessibilityIdentifier, "start-close")
            XCTAssertEqual(start.navigationItem.rightBarButtonItem?.accessibilityIdentifier, "intro-more")
            XCTAssertTrue(app.account.isAddingAccount)
            XCTAssertNil(OnboardingScan.source(start, context: context))
            let steps: [UIViewController] = [
                StartViewController(context: context, role: .setup(.computer)),
                InstallDesktopViewController(context: context),
                CloudScreens.first(context: context),
                CloudEmailViewController(context: context, http: Tokens()),
                CloudEmailCodeViewController(context: context, email: "test@example.com", http: Tokens(), sentAt: Date()),
                CloudServersViewController(context: context),
                CloudCreateViewController(context: context),
            ]
            for step in steps {
                flow.setViewControllers([start, step], animated: false)
                flow.view.layoutIfNeeded()
                let screen = "\(type(of: step)), \(others)"
                XCTAssertNil(step.navigationItem.titleView, screen)
                XCTAssertNil(flow.navigationBar.viewWithAccessibilityIdentifier("account-switcher"), screen)
                XCTAssertFalse(step.navigationItem.hidesBackButton, screen)
                XCTAssertNotNil(step.navigationItem.rightBarButtonItem?.menu, screen)
            }
            flow.popToRootViewController(animated: false)
            start.navigationItem.leftBarButtonItem?.primaryAction?.performWithSender(nil, target: nil)
            try await until("Close") { home.presentedViewController == nil }
            XCTAssertFalse(app.account.isAddingAccount)
            XCTAssertEqual(app.account.accounts.count, 1 + others.count)
            XCTAssertTrue(self.home(app) === home)
            app.window.isHidden = true
        }
    }

    func testALaunchIntoAWalkFinishedElsewhereGoesHomeAndForgetsIt() async throws {
        let app = try await launch(Server(Self.finished), walking: true)
        XCTAssertNotNil(cover(app))
        try await until("the gradient goes") { cover(app) == nil }
        XCTAssertNil(home(app)?.presentedViewController)
        XCTAssertFalse(OnboardingCache.walking(app.id))
    }

    func testALaunchAfterOnboardingIsHomeAtOnce() async throws {
        let app = try await launch(Server(Self.finished), walking: false)
        XCTAssertNil(cover(app))
        try await Task.sleep(for: .seconds(2))
        XCTAssertNil(cover(app))
        XCTAssertNil(home(app)?.presentedViewController)
    }

    /// No answer at all: home after a bounded wait, never a gradient for good.
    func testAServerThatNeverAnswersGivesWayToHome() async throws {
        let app = try await launch(Server(Self.optional, delay: .seconds(60)), walking: true)
        XCTAssertNotNil(cover(app))
        try await until("home, after the wait", 9) { cover(app) == nil }
        XCTAssertNil(home(app)?.presentedViewController)
    }

    /// For review, only where `HAPPY_SHOTS_DIR` is set: a walk of two
    /// steps with acme the only account and beside beta, light and dark,
    /// the cover at launch, each step, and beside beta Connect and Happy
    /// Cloud's sign-in, which have no header.
    func testShots() async throws {
        guard let dir = ProcessInfo.processInfo.environment["HAPPY_SHOTS_DIR"] else { throw XCTSkip("renders only for review") }
        let device = ProcessInfo.processInfo.environment["SIMULATOR_DEVICE_NAME"]?.replacingOccurrences(of: " ", with: "-") ?? "device"
        for style in [UIUserInterfaceStyle.light, .dark] {
            for others in [[], ["beta"]] {
                let name = "\(device)-\(others.isEmpty ? "single" : "multi")-\(style == .dark ? "dark" : "light")"
                let server = Server(Self.twoSteps, then: [Self.secondStep])
                let app = try await launch(server, walking: true, others: others, style: style)
                try await Task.sleep(for: .milliseconds(300))
                try await shot(app.window, "\(dir)/\(name)-0-cover.png")
                try await until("the first step") { walk(app)?.viewControllers.first is OnboardingInferenceViewController && cover(app) == nil }
                try await Task.sleep(for: .seconds(1.5))
                try await shot(app.window, "\(dir)/\(name)-1-ai.png")
                let first = try XCTUnwrap(walk(app)?.viewControllers.first as? OnboardingInferenceViewController)
                first.secondary?.tapped()
                // Skipped, it stays with Continue in its action's place.
                try await until("skipped") { await server.asked.contains { $0.contains("/v0/onboarding/gates/") } }
                try await Task.sleep(for: .seconds(1))
                first.primary.tapped()
                // The next step, whichever the phone shows (its computer's, here).
                try await until("the second step") { (walk(app)?.viewControllers.first).map { $0 !== first && $0 is CloudStageViewController } == true }
                try await Task.sleep(for: .seconds(1.5))
                try await shot(app.window, "\(dir)/\(name)-2-next.png")
                if !others.isEmpty, let home = home(app) {
                    home.presentedViewController?.dismiss(animated: false)
                    try await until("home alone") { home.presentedViewController == nil }
                    let context = AppContext(account: app.account, variant: .preview, version: "test")
                    AccountAdding.connect(context: context, from: home)
                    try await until("Connect") { (home.presentedViewController as? CloudNavigationController)?.isBeingPresented == false }
                    try await Task.sleep(for: .seconds(1.5))
                    try await shot(app.window, "\(dir)/\(name)-3-connect.png")
                    let flow = try XCTUnwrap(home.presentedViewController as? CloudNavigationController)
                    flow.pushViewController(CloudScreens.first(context: context), animated: false)
                    try await Task.sleep(for: .seconds(1.5))
                    try await shot(app.window, "\(dir)/\(name)-4-cloud-sign-in.png")
                }
                app.window.rootViewController?.presentedViewController?.dismiss(animated: false)
                app.window.isHidden = true
            }
        }
    }

    /// The window as the app draws it. With `HAPPY_SHOTS_SCREEN` set, the
    /// simulator's own picture instead, which draws glass truly: the test
    /// leaves `<path>.ready` and waits for whoever watches for it to take
    /// the picture (`xcrun simctl io <udid> screenshot <path>`) and remove it.
    private func shot(_ window: UIWindow, _ path: String) async throws {
        if ProcessInfo.processInfo.environment["HAPPY_SHOTS_SCREEN"] != nil {
            let ready = path + ".ready"
            XCTAssertTrue(FileManager.default.createFile(atPath: ready, contents: nil))
            try await until("the picture", 30) { !FileManager.default.fileExists(atPath: ready) }
            return
        }
        try draw(window, path)
    }

    private func draw(_ window: UIWindow, _ path: String) throws {
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        try XCTUnwrap(image.pngData()).write(to: URL(fileURLWithPath: path))
    }
}

private extension UIView {
    func viewWithAccessibilityIdentifier(_ identifier: String) -> UIView? {
        if accessibilityIdentifier == identifier { return self }
        for view in subviews { if let found = view.viewWithAccessibilityIdentifier(identifier) { return found } }
        return nil
    }
}
#endif
