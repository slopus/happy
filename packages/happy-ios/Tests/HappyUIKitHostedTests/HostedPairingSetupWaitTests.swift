#if canImport(UIKit)
import Foundation
@testable import HappyCore
import HappyCrypto
@testable import HappyUI
import HappyWire
import UIKit
import XCTest

private struct NoNetwork: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse { throw URLError(.notConnectedToInternet) }
}

private struct NoSockets: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection { throw URLError(.notConnectedToInternet) }
}

private func bytes(_ hex: String) -> Data {
    Data(stride(from: 0, to: hex.count, by: 2).map { offset in
        let start = hex.index(hex.startIndex, offsetBy: offset)
        return UInt8(hex[start..<hex.index(start, offsetBy: 2)], radix: 16)!
    })
}

/// A computer a phone pairs with (the handshake's fixed vector,
/// `PairingServiceTests`) and then asks about its setup: `setup` is what
/// `GET /v0/onboarding` answers, nil for a computer with no such route. An
/// older one (`asksThere`) finishes the handshake only once answered there.
private actor Computer: AgentTransport {
    var setup: String?
    var revoked = false
    var down = false
    var answeredThere = true
    var ending = "completed"
    var asked: [String] = []

    init(setup: String?, asksThere: Bool = false, ending: String = "completed") {
        self.setup = setup; answeredThere = !asksThere; self.ending = ending
    }
    func say(_ setup: String?) { self.setup = setup }
    func revoke() { revoked = true }
    func go(down: Bool) { self.down = down }
    func answerThere() { answeredThere = true }
    func requests(_ suffix: String) -> [String] { asked.filter { $0.hasSuffix(suffix) } }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        asked.append("\(method) \(path)")
        func json(_ object: [String: Any]) throws -> HTTP1Response { HTTP1Response(status: 200, body: try JSONSerialization.data(withJSONObject: object)) }
        if path.hasPrefix("/v0/mobile-connector/handshake") {
            if path.hasSuffix("/handshake"), method == "POST" {
                return try json(["handshakeId": CanonicalBase64URL.encode(Data(repeating: 6, count: 32)),
                                 "publicKey": CanonicalBase64URL.encode(bytes("ce8d3ad1ccb633ec7b70c17814a5c76ecd029685050d344745ba05870e587d59")),
                                 "nonce": CanonicalBase64URL.encode(Data(repeating: 5, count: 32)), "expiresAt": Date().addingTimeInterval(60).timeIntervalSince1970 * 1000])
            }
            if path.hasSuffix("/reveal") || path.hasSuffix("/confirm") { return try json(["status": "verifying"]) }
            if path.hasSuffix("/reject") { return try json(["status": "rejected"]) }
            // The long poll: held until the computer has its own answer.
            for _ in 0..<200 where !answeredThere { try await Task.sleep(for: .milliseconds(20)) }
            try await Task.sleep(for: .milliseconds(150))
            return try json(["status": ending, "deviceId": "dvVectorDevice",
                             "mac": CanonicalBase64URL.encode(bytes("81fa0f2f506f539f4ca3f22eeeac675850f3cd902719f14799fc6519266893c9"))])
        }
        if down { throw URLError(.cannotConnectToHost) }
        if revoked { return HTTP1Response(status: 401) }
        switch path {
        case "/v0/health": return HTTP1Response(status: 200, body: Data(#"{"ready":true,"version":{"protocol":27}}"#.utf8))
        case "/v0/config": return HTTP1Response(status: 200, body: Data(#"{"config":{"node":{"name":"Kirill’s MacBook Pro","avatar":null}}}"#.utf8))
        case "/v0/onboarding":
            guard let setup else { return HTTP1Response(status: 404, body: Data(#"{"code":"not_found","error":"Not found."}"#.utf8)) }
            return HTTP1Response(status: 200, body: Data(setup.utf8))
        default: throw URLError(.cannotConnectToHost)
        }
    }
    func close() {}
}

/// Direct pairing from the first screen on: one answer on the phone, then
/// the computer's home by itself, or Continue setup on your computer while
/// the computer says its setup isn't complete, with nothing between and
/// nothing to press.
@MainActor
final class HostedPairingSetupWaitTests: XCTestCase {
    private static let incomplete = #"{"completed":false,"blocking":[],"gates":[]}"#
    private static let complete = #"{"completed":true,"blocking":[],"gates":[]}"#

    override func setUp() {
        super.setUp()
        LegacyFonts.registerBundledFonts()
        OnboardingDriver.setupInterval = .milliseconds(100)
    }

    override func tearDown() {
        OnboardingDriver.setupInterval = .seconds(3)
        super.tearDown()
    }

    /// Every root that went in, as the stack stood then.
    @MainActor
    private final class Roots {
        struct Installed {
            var stack: [UIViewController]
            var pushed: Bool
            var fades: Int
        }
        var installed: [Installed] = []
        nonisolated(unsafe) private var token: NSObjectProtocol?

        init(window: UIWindow, navigation: UINavigationController) {
            token = NotificationCenter.default.addObserver(forName: AppCoordinator.rootDidChange, object: window, queue: nil) { [weak self, weak navigation] _ in
                MainActor.assumeIsolated {
                    guard let self, let navigation else { return }
                    let layer = navigation.view.layer
                    let fades = (layer.animationKeys() ?? []).compactMap { layer.animation(forKey: $0) as? CATransition }.filter { $0.type == .fade }.count
                    // The wait coming up over home is a transition too; a push is one whose destination is on the stack.
                    let arriving = navigation.transitionCoordinator?.viewController(forKey: .to)
                    self.installed.append(Installed(stack: navigation.viewControllers, pushed: arriving.map { navigation.viewControllers.contains($0) } ?? false, fades: fades))
                }
            }
        }

        deinit { if let token { NotificationCenter.default.removeObserver(token) } }
    }

    private struct App {
        let account: AccountController
        let context: AppContext
        let navigation: UINavigationController
        let window: UIWindow
        let coordinator: AppCoordinator
        let roots: Roots
    }

    private func until(_ what: String, _ seconds: Double = 8, file: StaticString = #filePath, line: UInt = #line, _ condition: () async -> Bool) async throws {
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

    private func directory() throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("pairing-wait-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return url
    }

    /// The app at launch, with whatever `store` and `directory` kept.
    private func launch(_ computer: Computer, store: any AgentConnectionCredentialStore = InMemoryAgentConnectionCredentialStore(), directory: URL? = nil) async throws -> App {
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: directory,
            agentConnectionCredentialStore: store, agentTransport: { _ in computer },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) },
            transport: NoNetwork(), connector: NoSockets())
        await account.agentConnections.setForeground(false)
        await account.restore()
        let context = AppContext(account: account, variant: .preview, version: "test")
        let scene = try await hostedActiveScene()
        let hostWindow = scene.keyWindow
        let window = UIWindow(windowScene: scene)
        let coordinator = AppCoordinator(window: window, context: context)
        coordinator.start()
        addTeardownBlock { @MainActor in
            for connection in account.agentConnections.accounts { Session.forget(connection.id) }
            window.rootViewController?.presentedViewController?.dismiss(animated: false)
            window.isHidden = true
            hostWindow?.makeKey()
        }
        let navigation = try XCTUnwrap(stack(in: window))
        try await until("a root") { !navigation.viewControllers.isEmpty }
        try await Task.sleep(for: .milliseconds(400))
        return App(account: account, context: context, navigation: navigation, window: window, coordinator: coordinator, roots: Roots(window: window, navigation: navigation))
    }

    /// The pairing screen over the first screen, its emoji up.
    private func scan(_ app: App, _ computer: Computer) async throws -> (AgentPairingViewController, AgentPairingView) {
        XCTAssertTrue(app.navigation.viewControllers.first is StartViewController, "\(app.navigation.viewControllers)")
        let payload: [String: Any] = ["v": 1, "a": "tcFixedVectorAddress", "p": 24781, "t": CanonicalBase64URL.encode(Data(repeating: 3, count: 32)),
                                      "n": "Kirill’s MacBook Pro", "e": Date().addingTimeInterval(60).timeIntervalSince1970 * 1000]
        let link = try PairingLink(PairingLink.prefix + CanonicalBase64URL.encode(JSONSerialization.data(withJSONObject: payload)))
        let service = PairingService(link: link, transport: computer, crypto: try PairingCrypto(privateKey: Data(repeating: 1, count: 32), nonce: Data(repeating: 4, count: 32)))
        let pairing = AgentPairingViewController(context: app.context, link: link, start: .scan, service: service)
        app.navigation.pushViewController(pairing, animated: false)
        let screen = try XCTUnwrap(pairing.view as? AgentPairingView)
        try await until("the emoji") { !screen.accept.isHidden && screen.accept.isEnabled }
        XCTAssertEqual(screen.emoji.string, "🌀 👗 ⏳ 👟")
        return (pairing, screen)
    }

    private func labels(in view: UIView) -> [String] {
        let own = (view as? StyledLabel).flatMap { $0.isHidden || $0.string.isEmpty ? nil : [$0.string] } ?? []
        return own + view.subviews.flatMap { $0.isHidden ? [] : labels(in: $0) }
    }

    private func home(_ app: App) -> AgentHomeViewController? { app.navigation.viewControllers.first as? AgentHomeViewController }

    /// Continue setup on your computer, standing over home.
    private func wait(over app: App) -> OnboardingNoticeViewController? {
        guard let flow = home(app)?.presentedViewController as? OnboardingNavigationController, !flow.isBeingDismissed, !flow.isBeingPresented else { return nil }
        return flow.viewControllers.first as? OnboardingNoticeViewController
    }

    private func mark(_ app: App) -> SetupWait? { app.account.agentConnections.active?.setup }

    // MARK: One tap, then by itself

    func testOneTapThenTheWaitForSetupThenHomeByItself() async throws {
        let computer = Computer(setup: Self.incomplete)
        let app = try await launch(computer)
        let (pairing, screen) = try await scan(app, computer)

        // The person's one answer.
        screen.accept.onTap?()
        try await until("waiting, both answers faded") { !screen.accept.isEnabled && !screen.decline.isEnabled }
        XCTAssertEqual(labels(in: screen).filter { $0 != AgentPairingView.question && $0 != AgentPairingView.title && $0 != "Kirill’s MacBook Pro" && !["Emoji match", "Don’t match"].contains($0) }, [AgentPairingView.waiting],
                       "one line while it finishes: no success, nothing to press")

        // Its home takes the pairing screen's place, dissolving, never pushed, with nothing between.
        try await until("the computer's home alone on the stack") { self.home(app) != nil && app.navigation.viewControllers.count == 1 }
        XCTAssertEqual(app.roots.installed.count, 1, "\(app.roots.installed.map(\.stack))")
        let shown = try XCTUnwrap(app.roots.installed.first)
        XCTAssertEqual(shown.stack.count, 1)
        XCTAssertFalse(shown.pushed, "home was pushed forward")
        XCTAssertGreaterThan(shown.fades, 0, "the pairing screen didn't dissolve into what follows")
        XCTAssertFalse(app.navigation.viewControllers.contains(pairing))

        // The computer said its setup isn't complete: the wait, at once, with a way past it.
        XCTAssertEqual(mark(app), .waiting)
        try await until("Continue setup on your computer") { self.wait(over: app) != nil }
        let step = try XCTUnwrap(wait(over: app))
        step.view.layoutIfNeeded()
        XCTAssertEqual(step.titleLabel.string, "Continue setup on your computer")
        XCTAssertEqual(step.bodyLabel.string, "Happy will open here when setup is complete.")
        XCTAssertTrue(step.primary.isHidden, "nothing to press but the way past")
        XCTAssertEqual(step.secondary?.title, "Skip")
        XCTAssertEqual(step.secondary?.isHidden, false)
        XCTAssertEqual(step.navigationItem.rightBarButtonItem?.accessibilityIdentifier, "onboarding-secondary", "Skip in ⋯'s place")
        XCTAssertNil(step.navigationItem.leftBarButtonItem)
        XCTAssertTrue(step.navigationItem.hidesBackButton)

        // Asked again while it shows, and it stays while the answer is the same.
        let before = await computer.requests("/v0/onboarding").count
        try await until("asked again") { await computer.requests("/v0/onboarding").count >= before + 3 }
        XCTAssertNotNil(wait(over: app))

        // Setup ends on the computer: home, by itself.
        await computer.say(Self.complete)
        try await until("home, with nothing over it") { self.home(app)?.presentedViewController == nil }
        XCTAssertNil(mark(app))
        XCTAssertEqual(app.navigation.viewControllers.count, 1)
        // Never asked again, and never completed from the phone.
        let after = await computer.requests("/v0/onboarding").count
        try await Task.sleep(for: .milliseconds(500))
        let later = await computer.requests("/v0/onboarding").count
        XCTAssertEqual(later, after)
        let asked = await computer.asked
        XCTAssertEqual(asked.filter { $0.contains("/v0/onboarding") && !$0.hasPrefix("GET /v0/onboarding") }, [])
        XCTAssertFalse(asked.contains { $0.contains("/complete") || $0.contains("/skip") })
        XCTAssertEqual(asked.filter { $0.hasSuffix("/handshake/confirm") }.count, 1, "one answer, sent once")
        withExtendedLifetime(app.coordinator) {}
    }

    func testAComputerThatIsReadyOpensWithNothingBetween() async throws {
        // Ready, an older computer with no such route, and one that answers without the flag.
        for setup in [Self.complete, nil, #"{"gates":[]}"#] {
            let computer = Computer(setup: setup)
            let app = try await launch(computer)
            let (_, screen) = try await scan(app, computer)
            screen.accept.onTap?()
            try await until("the computer's home") { self.home(app) != nil && app.navigation.viewControllers.count == 1 }
            XCTAssertNil(mark(app), setup ?? "no route")
            try await Task.sleep(for: .milliseconds(700))
            XCTAssertNil(home(app)?.presentedViewController, "\(setup ?? "no route"): something came up over home")
            XCTAssertEqual(app.roots.installed.count, 1)
            XCTAssertEqual(app.roots.installed.first?.pushed, false, "home was pushed forward")
            XCTAssertGreaterThan(app.roots.installed.first?.fades ?? 0, 0, "the pairing screen didn't dissolve into home")
            let asked = await computer.requests("/v0/onboarding")
            XCTAssertEqual(asked, ["GET /v0/onboarding"], "asked once, as it paired")
            app.window.isHidden = true
        }
    }

    /// An older computer asks there too: the phone's one tap stands, and it
    /// goes on by itself once the computer has its answer.
    func testAnOlderComputersOwnConfirmationIsWaitedForWithNoSecondTapHere() async throws {
        let computer = Computer(setup: Self.complete, asksThere: true)
        let app = try await launch(computer)
        let (pairing, screen) = try await scan(app, computer)
        screen.accept.onTap?()
        try await Task.sleep(for: .milliseconds(600))
        XCTAssertTrue(app.navigation.topViewController === pairing, "it went on before the computer answered")
        XCTAssertTrue(app.account.agentConnections.accounts.isEmpty, "paired before the computer's proof")
        XCTAssertTrue(labels(in: screen).contains(AgentPairingView.waiting))
        XCTAssertFalse(screen.accept.isEnabled)
        await computer.answerThere()
        try await until("the computer's home") { self.home(app) != nil && app.navigation.viewControllers.count == 1 }
        let confirms = await computer.requests("/handshake/confirm")
        XCTAssertEqual(confirms.count, 1)
        XCTAssertNil(home(app)?.presentedViewController)
    }

    // MARK: The ways out

    func testOpenAnywayOpensHomeAndIsNeverAskedAgain() async throws {
        let computer = Computer(setup: Self.incomplete)
        let store = InMemoryAgentConnectionCredentialStore()
        let directory = try directory()
        let app = try await launch(computer, store: store, directory: directory)
        let (_, screen) = try await scan(app, computer)
        screen.accept.onTap?()
        try await until("Continue setup on your computer") { self.wait(over: app) != nil }
        let step = try XCTUnwrap(wait(over: app))
        await step.secondary?.action?()
        try await until("home, with nothing over it") { self.home(app)?.presentedViewController == nil }
        XCTAssertNil(mark(app))
        // The computer still says it isn't complete: home stays.
        let asked = await computer.requests("/v0/onboarding").count
        try await Task.sleep(for: .milliseconds(600))
        XCTAssertNil(home(app)?.presentedViewController)
        let later = await computer.requests("/v0/onboarding").count
        XCTAssertEqual(later, asked, "asked after Open anyway")
        app.window.isHidden = true

        // Launched again: home, and nothing is asked.
        let again = try await launch(computer, store: store, directory: directory)
        try await until("home at launch") { self.home(again) != nil }
        try await Task.sleep(for: .milliseconds(600))
        XCTAssertNil(home(again)?.presentedViewController)
        XCTAssertNil(mark(again))
        let relaunched = await computer.requests("/v0/onboarding").count
        XCTAssertEqual(relaunched, asked)
    }

    func testTheWaitIsThereAfterARelaunchAndEndsByItself() async throws {
        let computer = Computer(setup: Self.incomplete)
        let store = InMemoryAgentConnectionCredentialStore()
        let directory = try directory()
        let app = try await launch(computer, store: store, directory: directory)
        let (_, screen) = try await scan(app, computer)
        screen.accept.onTap?()
        try await until("Continue setup on your computer") { self.wait(over: app) != nil }
        try await Task.sleep(for: .milliseconds(100))
        app.window.isHidden = true

        let again = try await launch(computer, store: store, directory: directory)
        XCTAssertEqual(mark(again), .waiting)
        try await until("the wait, at launch") { self.wait(over: again) != nil }
        XCTAssertEqual(wait(over: again)?.titleLabel.string, "Continue setup on your computer")
        await computer.say(Self.complete)
        try await until("home, with nothing over it") { self.home(again)?.presentedViewController == nil }
        XCTAssertNil(mark(again))
    }

    /// Unpaired on the computer while the phone waits: the wait goes, and
    /// home shows what it shows of a pairing that is gone.
    func testAPairingRemovedOnTheComputerEndsTheWait() async throws {
        let computer = Computer(setup: Self.incomplete)
        let app = try await launch(computer)
        let (_, screen) = try await scan(app, computer)
        screen.accept.onTap?()
        try await until("Continue setup on your computer") { self.wait(over: app) != nil }
        await computer.revoke()
        try await until("home, with nothing over it") { self.home(app)?.presentedViewController == nil }
        XCTAssertNil(mark(app))
    }

    /// The computer stops answering while the phone waits (asleep, off the
    /// network): home shows, saying what the link is doing, and the wait is
    /// back only if the computer, answering again, still says so.
    func testAComputerThatStopsAnsweringGivesWayToHomeUntilItAnswers() async throws {
        let computer = Computer(setup: Self.incomplete)
        let app = try await launch(computer)
        let (_, screen) = try await scan(app, computer)
        screen.accept.onTap?()
        try await until("Continue setup on your computer") { self.wait(over: app) != nil }
        await computer.go(down: true)
        try await until("home, with nothing over it") { self.home(app)?.presentedViewController == nil }
        XCTAssertEqual(mark(app), .waiting, "no answer says nothing of its setup")
        await computer.go(down: false)
        try await until("the wait, again") { self.wait(over: app) != nil }
        await computer.go(down: true)
        try await until("home, with nothing over it") { self.home(app)?.presentedViewController == nil }
        await computer.say(Self.complete)
        await computer.go(down: false)
        try await until("told its setup is complete") { self.mark(app) == nil }
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertNil(home(app)?.presentedViewController)
    }

    /// A computer that was here before is never asked and never held,
    /// whatever it says.
    func testAComputerPairedBeforeIsNeverHeld() async throws {
        let computer = Computer(setup: Self.incomplete)
        let store = InMemoryAgentConnectionCredentialStore()
        let directory = try directory()
        let first = AgentConnections(credentials: store, directory: directory, makeTransport: { _ in computer })
        await first.setForeground(false)
        _ = try await first.add(AgentConnectionCredentials(address: "tcBefore", port: 24781, deviceID: "device", deviceToken: "token"), name: "Mac")
        let app = try await launch(computer, store: store, directory: directory)
        try await until("home at launch") { self.home(app) != nil }
        try await Task.sleep(for: .milliseconds(700))
        XCTAssertNil(home(app)?.presentedViewController)
        let asked = await computer.requests("/v0/onboarding")
        XCTAssertEqual(asked, [])
    }

    // MARK: Refusing and failing, as before

    func testDontMatchGoesBackAndPairsNothing() async throws {
        let computer = Computer(setup: Self.complete)
        let app = try await launch(computer)
        let (pairing, screen) = try await scan(app, computer)
        screen.decline.onTap?()
        try await until("back on the first screen") { !app.navigation.viewControllers.contains(pairing) }
        XCTAssertTrue(app.navigation.viewControllers.first is StartViewController)
        try await until("the computer is told") { await !computer.requests("/handshake/reject").isEmpty }
        XCTAssertTrue(app.account.agentConnections.accounts.isEmpty)
        let confirms = await computer.requests("/handshake/confirm")
        XCTAssertEqual(confirms, [])
    }

    func testRefusedOnTheComputerSaysSoWithTheWayBack() async throws {
        let computer = Computer(setup: Self.complete, ending: "rejected")
        let app = try await launch(computer)
        let (pairing, screen) = try await scan(app, computer)
        screen.accept.onTap?()
        try await until("the refusal") { screen.question.string == PairingError.rejected.localizedDescription }
        XCTAssertTrue(screen.accept.isHidden)
        XCTAssertEqual(screen.decline.title, "Back")
        XCTAssertTrue(app.navigation.topViewController === pairing)
        XCTAssertTrue(app.account.agentConnections.accounts.isEmpty)
        XCTAssertEqual(app.roots.installed.count, 0)
        screen.decline.onTap?()
        try await until("back on the first screen") { !app.navigation.viewControllers.contains(pairing) }
    }
}
#endif
