#if canImport(UIKit)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyWire
import SafariServices
import UIKit
import XCTest

/// Happy Cloud's token endpoint alone, for the step outside the chat.
private struct Tokens: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse { throw URLError(.notConnectedToInternet) }
}

private struct NoSockets: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection { throw URLError(.notConnectedToInternet) }
}

/// A server with Add a card to do. Asking Stripe again (`/v0/payments/sync`)
/// can be made to hang, as on a slow network.
private actor CardServer: AgentTransport {
    private(set) var asked: [String] = []
    private var status = "open"
    private var slow = false

    func hang() { slow = true }
    func turn(_ status: String) { self.status = status }
    func count(_ request: String) -> Int { asked.filter { $0 == request }.count }

    private var onboarding: String {
        #"{"finished":false,"completed":true,"blocking":[],"gates":[{"id":"paymentMethod","scope":"server","requirement":"optional","status":"\#(status)","blocking":false,"canComplete":true,"data":{"hasPaymentMethod":\#(status == "done")}}]}"#
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        let request = "\(method) \(path)"
        asked.append(request)
        func ok(_ text: String) -> HTTP1Response { HTTP1Response(status: 200, body: Data(text.utf8)) }
        switch request {
        case "GET /v0/health": return ok(#"{"ready":true}"#)
        case "GET /v0/onboarding": return ok(onboarding)
        // Stripe's page, one of its own each time; nothing answers there.
        case "POST /v0/payments/setup": return ok(#"{"url":"https://127.0.0.1:9/\#(count(request))"}"#)
        case "POST /v0/payments/sync":
            if slow { try await Task.sleep(for: .seconds(600)) }
            return ok("{}")
        case "POST /v0/onboarding/gates/paymentMethod/skip":
            status = "skipped"
            return ok(onboarding)
        default: return ok("{}")
        }
    }
    func browserConnection() async throws -> any BrowserStream { throw BrowserError.unavailable }
    func close() {}
}

/// Add a card in the onboarding chat, done for real (`ClientStepHost`):
/// Stripe's page holds nothing. It can be opened again, or the step
/// skipped, at any time, and only the server's word that a card is on file
/// turns the card done (Kirill, 2026-12-22).
@MainActor
final class HostedChatCardStepTests: XCTestCase {
    private var window: UIWindow!
    private var screen: UIViewController!
    private var server: CardServer!
    private var host: ClientStepHost!
    private let card = SetupStepCard(item: "a1", step: "paymentMethod")

    override func setUp() async throws {
        try await super.setUp()
        screen = UIViewController()
        window = hostedKeyWindow(in: try await hostedActiveScene(), root: screen)
        server = CardServer()
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil, rnServerImport: { .confirmed(ServerConfig.defaultServerURL) })
        host = ClientStepHost(client: AgentClient(transport: server, token: "t"), context: AppContext(account: account, variant: .preview, version: "test"), handle: "Acme")
        await host.read()
        XCTAssertEqual(phase, .pending)
    }

    override func tearDown() async throws {
        window.rootViewController?.presentedViewController?.dismiss(animated: false)
        window.isHidden = true
        window = nil
        host = nil
        try await super.tearDown()
    }

    private var phase: SetupStepCard.Phase? { host.live["paymentMethod"]?.phase }
    private var page: SFSafariViewController? { screen.presentedViewController as? SFSafariViewController }

    private func until(_ what: String, _ seconds: Double = 8, line: UInt = #line, _ condition: () async -> Bool) async throws {
        let deadline = ContinuousClock.now + .milliseconds(Int(TestTime.budget(seconds) * 1000))
        while ContinuousClock.now < deadline {
            if await condition() { return }
            try await Task.sleep(for: .milliseconds(20))
        }
        XCTFail("never: \(what)", line: line)
        throw CancellationError()
    }

    /// Taps Add a card and gives Stripe's page, the `time`th opened.
    private func openStripe(_ time: Int) async throws -> SFSafariViewController {
        host.perform(.primary, on: card, from: screen)
        XCTAssertEqual(phase, .working, "while Stripe's address is asked for")
        try await until("Stripe's page, time \(time)") { self.page.map { !$0.isBeingPresented } ?? false }
        let setups = await server.count("POST /v0/payments/setup")
        XCTAssertEqual(setups, time)
        return try XCTUnwrap(page)
    }

    /// Its Close button.
    private func close(_ page: SFSafariViewController) async throws {
        page.dismiss(animated: false)
        host.safariViewControllerDidFinish(page)
        try await until("the page gone") { self.screen.presentedViewController == nil }
    }

    func testStripeOpensAgainAndTheStepCanBeSkippedWithNothingToWaitOut() async throws {
        // Stripe never answers: the card must not wait on it.
        await server.hang()
        let first = try await openStripe(1)
        XCTAssertEqual(phase, .pending, "its page open, the card is the person's")
        try await close(first)
        XCTAssertEqual(phase, .pending, "closed with no card: nothing to wait out")
        let second = try await openStripe(2)
        XCTAssertNotIdentical(first, second)
        try await close(second)
        host.perform(.skip, on: card, from: screen)
        try await until("skipped") { self.phase == .skipped }
    }

    func testOnlyACardOnFileTurnsTheCardDone() async throws {
        _ = try await openStripe(1)
        XCTAssertEqual(phase, .pending)
        // Linked: Stripe's page goes by itself and the card says so.
        await server.turn("done")
        await host.read()
        guard case .done? = phase else { return XCTFail("\(String(describing: phase))") }
        try await until("Stripe's page put away") { self.screen.presentedViewController == nil }
    }

    /// The step outside the chat (`OnboardingCardViewController`): the person's again as soon as Stripe's page closes,
    /// while the server is still asking Stripe.
    func testTheStepOutsideTheChatIsThePersonsAsSoonAsStripeCloses() async throws {
        await server.hang()
        let server = server!, name = "acme", origin = HappyCloud.server(named: name), method = HappyCloud.method(server: origin)
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in server },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) }, transport: Tokens(), connector: NoSockets())
        await account.agentConnections.setForeground(false)
        await account.restore()
        let grant = OAuthGrant(refreshToken: "refresh", refreshUrl: method.refreshUrl, clientId: method.clientId, resource: method.resource, audience: origin + "/")
        let id = try await account.agentConnections.addServer(AgentOrigin(origin), signIn: .init(method: method, grant: grant, userId: "u1"),
                                                              access: .init(token: "t", expiresAt: .distantFuture), name: "Acme").id
        addTeardownBlock { @MainActor in Session.forget(id) }
        let context = AppContext(account: account, variant: .preview, version: "test")
        let session = try XCTUnwrap(Session.session(for: id, context: context))
        let step = OnboardingCardViewController(context: context, session: session, optional: true, skippable: true)
        let navigation = UINavigationController(rootViewController: step)
        window.rootViewController = navigation
        window.layoutIfNeeded()
        for time in 1...2 {
            step.primary.tapped()
            XCTAssertTrue(step.primary.isLoading)
            try await until("Stripe's page, time \(time)") { (navigation.presentedViewController as? SFSafariViewController).map { !$0.isBeingPresented } ?? false }
            let page = try XCTUnwrap(navigation.presentedViewController as? SFSafariViewController)
            page.dismiss(animated: false)
            step.safariViewControllerDidFinish(page)
            try await until("the step the person's again, time \(time)") { navigation.presentedViewController == nil && step.view.window != nil && !step.primary.isLoading }
            XCTAssertTrue(step.primary.isEnabled)
            XCTAssertEqual(step.navigationItem.rightBarButtonItem?.title, "Skip")
            XCTAssertEqual(step.navigationItem.rightBarButtonItem?.isEnabled, true)
        }
        let setups = await server.count("POST /v0/payments/setup")
        XCTAssertEqual(setups, 2, "a page of its own each time")
    }

    /// The app's download code on the computer card's scanner says so, as on every other.
    func testTheDownloadCodeOnTheComputerCardSaysSo() async throws {
        let original = CameraEnvironment.engine
        defer { CameraEnvironment.engine = original }
        let camera = FixtureCamera()
        CameraEnvironment.engine = { camera }
        host.perform(.primary, on: SetupStepCard(item: "c1", step: "computer"), from: screen)
        try await until("the scanner") { camera.state.running && self.screen.presentedViewController?.isBeingPresented == false }
        camera.read(["https://link.happy.engineering/download"])
        try await until("the download code's alert") { (self.screen.presentedViewController as? UIAlertController)?.title == Strings.Scan.downloadCodeTitle }
    }
}
#endif
