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
    let delay: Duration
    var asked: [String] = []

    init(_ onboarding: String, delay: Duration = .seconds(1.5)) {
        self.onboarding = onboarding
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
            onboarding = HostedOnboardingLaunchTests.finished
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
    /// last run left marked. Only then does the window come up.
    private func launch(_ server: Server, walking: Bool, style: UIUserInterfaceStyle = .unspecified) async throws -> App {
        let network = Tokens()
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(),
            agentTransport: { _ in server },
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
        // Until the step is over home, the gradient is over it.
        try await until("the step") {
            if walk(app) == nil { XCTAssertNotNil(cover(app), "home glimpsed before the step") }
            return walk(app)?.viewControllers.first is OnboardingInferenceViewController
        }
        try await until("the gradient goes") { cover(app) == nil }
        XCTAssertTrue(OnboardingCache.walking(app.id))

        // Its bar says which server this is, and switches.
        let navigation = try XCTUnwrap(walk(app))
        navigation.view.layoutIfNeeded()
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

    /// For review, only where `HAPPY_SHOTS_DIR` is set: the gradient at
    /// launch and the step with its switcher, open and closed, light and dark.
    func testShots() async throws {
        guard let dir = ProcessInfo.processInfo.environment["HAPPY_SHOTS_DIR"] else { throw XCTSkip("renders only for review") }
        let device = ProcessInfo.processInfo.environment["SIMULATOR_DEVICE_NAME"]?.replacingOccurrences(of: " ", with: "-") ?? "device"
        for style in [UIUserInterfaceStyle.light, .dark] {
            let name = "\(device)-\(style == .dark ? "dark" : "light")"
            let app = try await launch(Server(Self.optional), walking: true, style: style)
            try await Task.sleep(for: .milliseconds(300))
            try shot(app.window, "\(dir)/launch-cover-\(name).png")
            try await until("the step") { walk(app) != nil && cover(app) == nil }
            try await Task.sleep(for: .seconds(1.5))
            try shot(app.window, "\(dir)/step-switcher-\(name).png")
            if HostedFinger.available, let face = walk(app)?.switcher?.view {
                try await HostedFinger.tap(at: face.convert(CGPoint(x: face.bounds.midX, y: face.bounds.midY), to: app.window), in: app.window)
                try await Task.sleep(for: .seconds(1.5))
                try shot(app.window, "\(dir)/step-switcher-menu-\(name).png")
                try await HostedFinger.tap(at: CGPoint(x: app.window.bounds.midX, y: app.window.bounds.midY), in: app.window)
                try await Task.sleep(for: .seconds(3))
            }
            app.window.rootViewController?.presentedViewController?.dismiss(animated: false)
            app.window.isHidden = true
        }
    }

    private func shot(_ window: UIWindow, _ path: String) throws {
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
