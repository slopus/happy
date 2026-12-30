#if canImport(UIKit)
import AVFoundation
@testable import HappyCore
import HappyCrypto
import HappyStore
@testable import HappyUI
import HappyWire
import UIKit
import XCTest

/// A QR code as the camera's metadata output hands it over. AVFoundation
/// makes these only from a live camera, which the simulator lacks, so this
/// one comes from the runtime with its text overridden.
private final class ScannedQR: AVMetadataMachineReadableCodeObject {
    nonisolated(unsafe) static var text: String?
    override var stringValue: String? { Self.text }
    override var type: AVMetadataObject.ObjectType { .qr }

    static func make(_ text: String) -> AVMetadataObject {
        Self.text = text
        // swiftlint:disable:next force_cast
        return (ScannedQR.self as NSObject.Type).init() as! AVMetadataObject
    }
}

/// The relay server's two auth calls a terminal approval makes; every other
/// call fails, as with no network.
private final class PairingServer: HTTPTransport, @unchecked Sendable {
    private let lock = NSLock()
    private var _requests: [HTTPRequest] = []
    var requests: [HTTPRequest] { lock.withLock { _requests } }

    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        lock.withLock { _requests.append(request) }
        switch (request.method, request.url.path) {
        case ("GET", "/v1/auth/request/status"):
            return HTTPResponse(status: 200, body: Data(#"{"status":"pending","supportsV2":true}"#.utf8))
        case ("POST", "/v1/auth/response"):
            return HTTPResponse(status: 200, body: Data(#"{"success":true}"#.utf8))
        default:
            throw URLError(.notConnectedToInternet)
        }
    }
}

/// Everything the three kinds of code ask of a network, with every request
/// kept: the relay's auth routes (a new account, a computer's approval,
/// another device's), Happy Cloud's phone pairing for Happy Desktop's code,
/// and a Happy Cloud server's identity. Nothing else answers.
private final class EveryNetwork: HTTPTransport, @unchecked Sendable {
    private let lock = NSLock()
    private var _requests: [HTTPRequest] = []
    var requests: [HTTPRequest] { lock.withLock { _requests } }
    /// What the phone pairing's redeem answers, as the contract's status and body.
    var redeem: (Int, String) {
        get { lock.withLock { _redeem } }
        set { lock.withLock { _redeem = newValue } }
    }
    private var _redeem = (202, #"{"state":"claimed"}"#)
    /// The Happy account's servers (`GET /v1/servers`).
    var servers: [String] {
        get { lock.withLock { _servers } }
        set { lock.withLock { _servers = newValue } }
    }
    private var _servers: [String] = []
    /// The Happy CLI account another phone gives this one.
    var approves: Data? {
        get { lock.withLock { _approves } }
        set { lock.withLock { _approves = newValue } }
    }
    private var _approves: Data?
    func asked(_ request: String) -> [HTTPRequest] { requests.filter { "\($0.method) \($0.url.path)" == request } }
    func forget() { lock.withLock { _requests = [] } }

    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        lock.withLock { _requests.append(request) }
        func ok(_ body: String) -> HTTPResponse { HTTPResponse(status: 200, body: Data(body.utf8)) }
        switch "\(request.method) \(request.url.path)" {
        case "POST /v1/auth": return ok(#"{"success":true,"token":"token-\#(UUID().uuidString)"}"#)
        case "GET /v1/auth/request/status": return ok(#"{"status":"pending","supportsV2":true}"#)
        // The signed-in phone that scans this one's Restore code approves it at once.
        case "POST /v1/auth/account/request":
            let body = try JSONDecoder().decode(AccountAuthRequest.self, from: request.body ?? Data())
            guard let secret = approves, let key = Base64.decode(body.publicKey) else { return ok(#"{"state":"requested"}"#) }
            return ok(#"{"state":"authorized","token":"restored","response":"\#(try Box.sealAnonymous(secret, recipientPublicKey: key).base64EncodedString())"}"#)
        case "POST /v1/auth/response", "POST /v1/auth/account/response": return ok(#"{"success":true}"#)
        case "POST /v1/invites/preview": return ok(#"{"server":{"name":"acme"},"roleName":"Viewer"}"#)
        case "POST /v1/phone-pairing/claim": return ok(#"{"emoji":["🐶","🍕","🚀","🌵"],"expiresAt":4102444800000}"#)
        case "POST /v1/phone-pairing/redeem":
            let (status, body) = redeem
            return HTTPResponse(status: status, body: Data(body.utf8))
        case "POST /v1/phone-pairing/cancel": return HTTPResponse(status: 204, body: Data())
        case "GET /v1/me": return ok(#"{"account":{"id":"alex","username":"alex"}}"#)
        case "GET /v1/servers":
            let list = servers.map { #"{"id":"\#($0)","name":"\#($0)","url":"","role":"owner"}"# }.joined(separator: ",")
            return ok(#"{"account":{"id":"alex","username":"alex"},"servers":[\#(list)]}"#)
        case "GET /v0/authentication": return ok(#"{"authenticated":true,"userId":"u1","methods":[]}"#)
        default: throw URLError(.notConnectedToInternet)
        }
    }
}

/// A Happy Cloud server's daemon, ready and saying nothing more.
private struct ReadyDaemon: AgentTransport {
    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        HTTP1Response(status: 200, body: Data((path == "/v0/health" ? #"{"ready":true}"# : "{}").utf8))
    }
    func browserConnection() async throws -> any BrowserStream { throw BrowserError.unavailable }
    func close() async {}
}

private struct NoSockets: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection {
        throw URLError(.notConnectedToInternet)
    }
}

/// A code read by the camera, from the metadata delegate on: the scanner
/// closes, the code is routed, the computer is approved on the server and
/// the person is told. This is the path Steve's scans take after the
/// camera; only the camera itself is stood in for.
@MainActor
final class HostedQRScannerTests: XCTestCase {
    /// happy-cli's code for a fresh key (HappyCodeProducerTests).
    private let cliCode = "happy://terminal?kBukXBnw_3YJE7lEpK-ikL1EuSGfcgvR-W6WpOsDKTc"
    private var window: UIWindow?

    override func tearDown() async throws {
        window?.isHidden = true
        window = nil
        try await super.tearDown()
    }

    private func wait(_ seconds: Double = 5, _ condition: @autoclosure () -> Bool, file: StaticString = #filePath, line: UInt = #line) async throws {
        try await wait(seconds, condition, file: file, line: line)
    }

    private func wait(_ seconds: Double = 5, _ condition: () -> Bool, file: StaticString = #filePath, line: UInt = #line) async throws {
        let deadline = ContinuousClock.now + .seconds(seconds)
        while !condition(), ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertTrue(condition(), "never reached the expected state", file: file, line: line)
    }

    private func signedIn(_ server: PairingServer) async throws -> AppContext {
        let controller = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()),
            clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(),
            storeDirectory: nil,
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) },
            transport: server,
            connector: NoSockets()
        )
        try await controller.signIn(Credentials(token: "t", secret: Data(repeating: 1, count: 32)))
        return AppContext(account: controller, variant: .development, version: "test")
    }

    /// The screen a scan starts from, and the scanner once it is up.
    private func openScanner(_ start: (UIViewController) -> Void) async throws -> (UINavigationController, QRScannerViewController) {
        let navigation = UINavigationController(rootViewController: UIViewController())
        window = hostedKeyWindow(in: try await hostedActiveScene(), root: navigation)
        let host = try XCTUnwrap(navigation.topViewController)
        start(host)
        try await wait { (navigation.presentedViewController as? QRScannerViewController).map { !$0.isBeingPresented } ?? false }
        return (navigation, try XCTUnwrap(navigation.presentedViewController as? QRScannerViewController))
    }

    private func deliver(_ objects: [AVMetadataObject], to scanner: QRScannerViewController) {
        let output = AVCaptureMetadataOutput()
        let core = (scanner.camera as! DeviceCamera).core
        core.metadataOutput(output, didOutput: objects, from: AVCaptureConnection(inputPorts: [], output: output))
    }

    func testACLICodeTheCameraReadsConnectsTheComputer() async throws {
        let server = PairingServer()
        let context = try await signedIn(server)
        var result: HappyScan.Result?
        let (navigation, scanner) = try await openScanner { host in
            Task { result = await HappyScan.scan(intent: .connect, context: context, on: host) }
        }
        deliver([ScannedQR.make(cliCode)], to: scanner)

        try await wait { result != nil }
        XCTAssertEqual(result, .computerConnected)
        XCTAssertNil(scanner.presentingViewController, "the scanner closes once it has read a code")
        let approval = try XCTUnwrap(server.requests.first { $0.method == "POST" && $0.url.path == "/v1/auth/response" }, "the computer was never approved")
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: try XCTUnwrap(approval.body)) as? [String: Any])
        let key = try XCTUnwrap(HappyCode(cliCode).terminalKey)
        XCTAssertEqual(body["publicKey"] as? String, key.base64EncodedString())
        try await wait { navigation.presentedViewController is UIAlertController }
        let alert = try XCTUnwrap(navigation.presentedViewController as? UIAlertController)
        XCTAssertEqual(alert.title, Strings.Common.success)
        XCTAssertEqual(alert.message, Strings.Modals.terminalConnectedSuccessfully)
        await context.account.signOut()
    }

    /// The output reports the same code frame after frame until the
    /// scanner is gone: only the first counts.
    func testACodeReadOverAndOverFinishesOnce() async throws {
        var reads: [String?] = []
        let (navigation, scanner) = try await openScanner { host in
            Task { reads.append(await HappyScan.read(from: host)) }
        }
        deliver([ScannedQR.make(cliCode), ScannedQR.make(cliCode)], to: scanner)
        deliver([ScannedQR.make("happy:///account?other")], to: scanner)
        try await wait { !reads.isEmpty && navigation.presentedViewController == nil }
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(reads, [cliCode])
    }

    /// A batch with nothing readable in it (a code whose bytes aren't text)
    /// leaves the scanner open.
    func testNothingReadableKeepsScanning() async throws {
        let (navigation, scanner) = try await openScanner { host in
            Task { _ = await HappyScan.read(from: host) }
        }
        ScannedQR.text = nil
        deliver([(ScannedQR.self as NSObject.Type).init() as! AVMetadataObject], to: scanner)
        deliver([], to: scanner)
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertTrue(navigation.presentedViewController === scanner)
        scanner.camera.onCodes?(["done"])
        try await wait { navigation.presentedViewController == nil }
    }

    /// The simulator has no camera: the scanner says so at once, without
    /// asking for one.
    func testWithoutACameraTheScannerSaysSo() async throws {
        let (_, scanner) = try await openScanner { host in
            Task { _ = await HappyScan.read(from: host) }
        }
        try await wait { scanner.camera.state.availability == .noCamera }
        scanner.view.layoutIfNeeded()
        let texts = scanner.view.subviews.compactMap { ($0 as? StyledLabel).flatMap { $0.isHidden ? nil : $0.string } }
        XCTAssertEqual(texts, [Strings.Scanner.unavailable])
        scanner.camera.onCodes?(["done"])
    }

    // MARK: Every kind of code, from the camera on

    private let keyText = CanonicalBase64URL.encode(Data(repeating: 9, count: 32))
    private var terminalCode: String { "happy://terminal?" + keyText }
    /// happy-cli's web sign-in, as pasted or read.
    private var webTerminalCode: String { "https://app.happy.engineering/terminal/connect#key=" + keyText }
    private var accountCode: String { "happy:///account?" + keyText }
    /// Happy Desktop's code for this phone, signed in to Happy Cloud there.
    private var cloudCode: String { PhonePairingLink.prefix + CanonicalBase64URL.encode(Data(repeating: 4, count: 32)) }
    /// Happy Desktop's retired code for approving its sign-in here.
    private var retiredCode: String {
        HappyCode.retiredDesktopSignInPrefix + CanonicalBase64URL.encode(Data(repeating: 4, count: 32)) + "." + CanonicalBase64URL.encode(Data(repeating: 5, count: 32))
    }

    /// A computer's direct pairing bundle, as `happy://direct?` and as
    /// Happy Desktop's `https://link.happy.page/#1/direct?` link.
    private func directCodes() throws -> (raw: String, wrapped: String) {
        let bundle: [String: Any] = ["v": 1, "a": "tcAddress", "p": 24781, "t": CanonicalBase64URL.encode(Data(repeating: 3, count: 32)), "n": "Mac", "e": 2_000_000_000_000.0]
        let text = CanonicalBase64URL.encode(try JSONSerialization.data(withJSONObject: bundle))
        return (PairingLink.prefix + text, PairingLink.appLinkPrefix + text)
    }

    private func everything(_ network: EveryNetwork) -> AppContext {
        let controller = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            cloudDirectory: .hosted(), agentTransport: { _ in ReadyDaemon() },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) },
            transport: network, connector: NoSockets())
        controller.agentConnections.tokens = OAuthTokenClient(http: network)
        let context = AppContext(account: controller, variant: .development, version: "test")
        addTeardownBlock { @MainActor in
            CloudScreens.account = nil
            for entry in controller.cloudDirectory?.entries ?? [] { try? await controller.signOutCloud(entry) }
            let connections = controller.agentConnections
            for connection in connections.accounts {
                Session.forget(connection.id)
                try? await connections.remove(connection.id)
            }
            for _ in controller.accounts { await controller.signOut() }
        }
        return context
    }

    /// `code` from the camera's metadata delegate through the scanner to
    /// wherever `HappyScan` sends it: what the scan answered, and the
    /// stack it started from, as it is once the scanner has gone.
    private func camera(_ code: String, _ intent: ScanIntent, _ context: AppContext, file: StaticString = #filePath, line: UInt = #line) async throws -> (HappyScan.Result, UINavigationController) {
        window?.rootViewController?.presentedViewController?.dismiss(animated: false)
        window?.isHidden = true
        var result: HappyScan.Result?
        let (navigation, scanner) = try await openScanner { host in
            Task { result = await HappyScan.scan(intent: intent, context: context, on: host) }
        }
        deliver([ScannedQR.make(code)], to: scanner)
        try await wait(8, { result != nil }, file: file, line: line)
        XCTAssertNil(scanner.presentingViewController, "the scanner closes once it has read a code", file: file, line: line)
        return (try XCTUnwrap(result, file: file, line: line), navigation)
    }

    private func alert(over navigation: UINavigationController) async throws -> String {
        try await wait { navigation.presentedViewController is UIAlertController }
        let alert = try XCTUnwrap(navigation.presentedViewController as? UIAlertController)
        return "\(alert.title ?? "") | \(alert.message ?? "")"
    }

    /// The direct code, raw or in Happy Desktop's link, opens the pairing
    /// screen; nothing is asked of any HTTP server for it, the link's host
    /// least of all.
    private func pairs(_ intent: ScanIntent, _ context: AppContext, _ network: EveryNetwork) async throws {
        let direct = try directCodes()
        XCTAssertEqual(HappyCode(direct.raw), HappyCode(direct.wrapped), "the link is the same code")
        for code in [direct.raw, direct.wrapped] {
            network.forget()
            let (result, navigation) = try await camera(code, intent, context)
            XCTAssertEqual(result, .pairing, "\(code.prefix(34))")
            try await wait { navigation.topViewController is AgentPairingViewController }
            XCTAssertEqual(network.requests.map(\.url.absoluteString), [], "\(code.prefix(34))")
            navigation.popToRootViewController(animated: false)
        }
    }

    /// The step Happy Desktop's code opened, over `navigation`.
    private func pairingStep(over navigation: UIViewController) -> PhonePairingViewController? {
        var top: UIViewController = navigation
        while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
        return (top as? CloudNavigationController)?.topViewController as? PhonePairingViewController
    }

    /// Happy Desktop's code for this phone, signed in or out: the step
    /// claims it at Happy Cloud's API alone and shows its four emoji under
    /// "Confirm on your computer", with Cancel the only way out, which
    /// tells the API and closes. The retired approval code only says so.
    private func confirmsOnTheComputer(_ intent: ScanIntent, _ context: AppContext, _ network: EveryNetwork) async throws {
        network.forget()
        let (result, navigation) = try await camera(cloudCode, intent, context)
        XCTAssertEqual(result, .signingIn)
        try await wait { self.pairingStep(over: navigation)?.stage == .confirming(["🐶", "🍕", "🚀", "🌵"]) }
        let step = try XCTUnwrap(pairingStep(over: navigation))
        XCTAssertEqual(step.titleLabel.string, "Confirm on your computer")
        XCTAssertTrue(step.primary.isHidden)
        XCTAssertEqual(step.secondary?.title, "Cancel")
        XCTAssertNil(step.navigationItem.rightBarButtonItem)
        XCTAssertNil(step.navigationItem.leftBarButtonItem)
        // A relay account here polls its own server meanwhile; the code goes to the Cloud API alone.
        let pairingRequests = network.requests.filter { $0.url.path.hasPrefix("/v1/phone-pairing/") }
        XCTAssertEqual(pairingRequests.first.map { "\($0.method) \($0.url.absoluteString)" }, "POST \(HappyCloud.api)/v1/phone-pairing/claim")
        XCTAssertTrue(pairingRequests.allSatisfy { $0.url.absoluteString.hasPrefix(HappyCloud.api + "/v1/phone-pairing/") }, "nothing but the Cloud API")
        XCTAssertFalse(network.requests.contains { $0.url.host == "link.happy.page" }, "nothing to the link's host")
        step.secondary?.tapped()
        try await wait { self.pairingStep(over: navigation) == nil && network.asked("POST /v1/phone-pairing/cancel").count == 1 }
        XCTAssertEqual(context.account.agentConnections.accounts.count, 0, "nothing signed in")

        network.forget()
        let (retired, stack) = try await camera(retiredCode, intent, context)
        XCTAssertEqual(retired, .ended)
        let said = try await alert(over: stack)
        XCTAssertEqual(said, "\(Strings.Scan.retiredDesktopSignInTitle) | \(Strings.Scan.retiredDesktopSignIn)")
        XCTAssertEqual(network.requests.count, 0, "the retired code is sent nowhere")
        stack.presentedViewController?.dismiss(animated: false)
    }

    /// The app launched for someone whose Happy account has `servers` (nil:
    /// signed out), on Connect: past the slides, where an account with no
    /// server starts, or Create from computer on Your servers.
    private func connect(_ servers: [String]?, _ context: AppContext, _ network: EveryNetwork) async throws -> (AppCoordinator, ShellViewController, ConnectViewController) {
        CloudScreens.account = nil
        network.servers = servers ?? []
        await context.account.agentConnections.setForeground(false)
        await context.account.restore()
        if servers != nil { try await context.account.cloudDirectory?.keep(CloudAccount.preview(token: "fixture", refreshToken: "fresh", http: network)) }
        window?.isHidden = true
        let window = UIWindow(windowScene: try await hostedActiveScene())
        self.window = window
        let coordinator = AppCoordinator(window: window, context: context)
        coordinator.start()
        let shell = try XCTUnwrap(window.rootViewController as? ShellViewController)
        let navigation = shell.phone
        if servers == nil {
            try await wait { navigation.topViewController is StartViewController && navigation.transitionCoordinator == nil }
            try XCTUnwrap(navigation.topViewController as? StartViewController).goOn()
        } else if servers?.isEmpty == false {
            try await wait { (navigation.topViewController as? ServersViewController)?.sections.first?.home != nil && navigation.transitionCoordinator == nil }
            try XCTUnwrap(navigation.topViewController as? ServersViewController).primary.tapped()
        }
        try await wait { navigation.topViewController is ConnectViewController && navigation.topViewController?.viewIfLoaded?.window != nil && navigation.transitionCoordinator == nil }
        return (coordinator, shell, try XCTUnwrap(navigation.topViewController as? ConnectViewController))
    }

    /// Whose Connect it is: nobody's, an account's with no server, one's with a server.
    private static let states: [[String]?] = [nil, [], ["globex"]]

    /// Scan QR code, the camera and links from outside lead to one place
    /// from Connect, signed in or not. A switch prompt here would ask about a
    /// way never chosen.
    func testConnectRoutesScansAndLinksTheSameSignedInOrOut() async throws {
        for servers in Self.states { try await routes(servers) }
    }

    private func routes(_ servers: [String]?) async throws {
        let network = EveryNetwork()
        let context = everything(network)
        let original = OnboardingScan.confirm
        let inviteHTTP = CloudScreens.inviteHTTP
        defer { OnboardingScan.confirm = original; CloudScreens.inviteHTTP = inviteHTTP }
        OnboardingScan.confirm = { _, _ in XCTFail("No setup to switch from"); return false }
        CloudScreens.inviteHTTP = network
        let (coordinator, shell, connect) = try await self.connect(servers, context, network)
        let navigation = shell.phone, depth = navigation.viewControllers.count
        func ready() async throws {
            try await wait { navigation.topViewController === connect && navigation.transitionCoordinator == nil &&
                connect.viewIfLoaded?.window != nil && shell.presentedViewController == nil }
            XCTAssertTrue(context.account.accounts.isEmpty)
        }
        func scan(_ code: String) async throws {
            try await ready()
            connect.primary.tapped()
            try await wait { (shell.presentedViewController as? QRScannerViewController)?.isBeingPresented == false }
            let scanner = try XCTUnwrap(shell.presentedViewController as? QRScannerViewController)
            XCTAssertEqual(scanner.otherWays.map(\.title), [Strings.Start.enterLink, Strings.AccountKind.restoreCLIAccount])
            deliver([ScannedQR.make(code)], to: scanner)
        }
        func open(_ code: String) throws {
            XCTAssertTrue(coordinator.open(try XCTUnwrap(URL(string: code))))
        }
        let direct = try directCodes()
        let invite = "https://acme.\(HappyCloud.web)/join#" + String(repeating: "A", count: 43)
        for camera in [true, false] {
            try await ready()
            if camera { try await scan(direct.wrapped) } else { try open(direct.raw) }
            try await wait { navigation.topViewController is AgentPairingViewController && navigation.transitionCoordinator == nil }
            navigation.popViewController(animated: false)

            try await ready()
            if camera { try await scan(cloudCode) } else { try open(cloudCode) }
            try await wait { self.pairingStep(over: shell)?.stage == .confirming(["🐶", "🍕", "🚀", "🌵"]) }
            let pairing = try XCTUnwrap(pairingStep(over: shell))
            try await wait { pairing.navigationController?.isBeingPresented == false }
            pairing.secondary?.tapped()

            try await ready()
            if camera { try await scan(invite) } else { try open(invite) }
            try await wait {
                guard let page = navigation.topViewController as? CloudInviteViewController,
                      case .offered(let preview) = page.phase else { return false }
                return preview.server.name == "acme" && navigation.transitionCoordinator == nil
            }
            XCTAssertEqual(navigation.viewControllers.count, depth + 1)
            XCTAssertNil(CloudScreens.pendingJoin)
            XCTAssertEqual((navigation.topViewController as? CloudInviteViewController)?.primary.title,
                           servers == nil ? Strings.CloudConnect.inviteSignIn : Strings.CloudConnect.inviteJoin)
            XCTAssertTrue(network.asked("POST /v1/invites/accept").isEmpty)
            navigation.popViewController(animated: false)
        }
        try await ready()
        XCTAssertEqual(network.asked("POST /v1/invites/preview").count, 2)
        XCTAssertEqual(network.asked("POST /v1/phone-pairing/claim").count, 2)
        XCTAssertFalse(coordinator.open(try XCTUnwrap(URL(string: "https://example.invalid/other"))))
        try await scan("not a Happy code")
        try await wait { (shell.presentedViewController as? UIAlertController)?.title == Strings.Scan.notHappyTitle }
        shell.dismiss(animated: false)
        try await ready()
        try open("happy://cloud/join#short")
        try await wait { (navigation.topViewController as? CloudInviteViewController)?.phase == .refused(CloudInviteRefusal(.invalid)) }
        XCTAssertEqual(network.asked("POST /v1/invites/preview").count, 2)
        navigation.popViewController(animated: false)

        // The web's Open in Happy: where the account belongs, or signing in to have one.
        try await ready()
        try open("happy://cloud/servers")
        try await wait {
            guard navigation.transitionCoordinator == nil, let servers else { return navigation.topViewController is CloudWelcomeViewController && navigation.transitionCoordinator == nil }
            return servers.isEmpty ? navigation.topViewController === connect : navigation.topViewController is ServersViewController
        }
        XCTAssertEqual(navigation.viewControllers.count, servers == nil ? depth + 1 : 1)
        XCTAssertEqual(navigation.viewControllers.contains(connect), servers?.isEmpty ?? true, "over the Connect it was on")
        XCTAssertTrue(context.account.accounts.isEmpty)
    }

    /// Happy Desktop's pairing code scanned on Connect, approved on the
    /// computer: the phone opens that one server, with no Connect, list or
    /// other screen in between, and the account signed in here, if any, is
    /// as it was, with no card or membership for it.
    func testAScannedServerOpensDirectlySignedInOrOut() async throws {
        PhonePairingViewController.makeFlow = { try ServerSignInFlow.cloud($0, http: EveryNetwork(), makeTransport: { _ in ReadyDaemon() }) }
        addTeardownBlock { @MainActor in PhonePairingViewController.makeFlow = { try ServerSignInFlow.cloud($0) } }
        for servers in Self.states {
            let network = EveryNetwork()
            let context = everything(network)
            let (coordinator, shell, connect) = try await self.connect(servers, context, network)
            let connections = context.account.agentConnections
            let entries = context.account.cloudDirectory?.entries.map(\.id)
            connect.primary.tapped()
            try await wait { (shell.presentedViewController as? QRScannerViewController)?.isBeingPresented == false }
            deliver([ScannedQR.make(cloudCode)], to: try XCTUnwrap(shell.presentedViewController as? QRScannerViewController))
            try await wait { self.pairingStep(over: shell)?.stage == .confirming(["🐶", "🍕", "🚀", "🌵"]) }
            XCTAssertTrue(connections.accounts.isEmpty, "nothing before the computer's Match")
            let pairing = try XCTUnwrap(pairingStep(over: shell)?.navigationController)
            // Match, on the computer. From here every screen the person sees is written down.
            network.redeem = (200, try redeemed("acme"))
            var seen: [String] = []
            let home = { shell.phone.viewControllers.first is AgentHomeViewController }
            let deadline = ContinuousClock.now + .seconds(10)
            while ContinuousClock.now < deadline, !(home() && shell.presentedViewController == nil) {
                let shown = shell.presentedViewController === pairing ? pairing.topViewController : shell.presentedViewController ?? shell.phone.topViewController
                let name = shown.map { String(describing: type(of: $0)) } ?? "nothing"
                if seen.last != name { seen.append(name) }
                try await Task.sleep(for: .milliseconds(5))
            }
            XCTAssertTrue(home(), "\(String(describing: servers)): \(shell.phone.viewControllers)")
            XCTAssertEqual(seen, ["PhonePairingViewController"], "\(String(describing: servers)): a screen between the emoji and the server")
            XCTAssertEqual(connections.accounts.count, 1)
            let opened = try XCTUnwrap(connections.active)
            XCTAssertEqual(opened.server, HappyCloud.server(named: "acme"))
            XCTAssertNil(connections.membership(for: opened.id), "not the account's")
            XCTAssertEqual(context.account.cloudDirectory?.entries.map(\.id), entries, "no account added or lost")
            XCTAssertEqual(context.account.cloudDirectory?.entries.allSatisfy { $0.session != nil }, true)
            withExtendedLifetime(coordinator) {}
        }
    }

    /// The server scanned is one the account here has already joined: that
    /// connection opens, still the account's, and no second one is made.
    func testAScannedServerTheAccountHasOpensItsOwnConnection() async throws {
        PhonePairingViewController.makeFlow = { try ServerSignInFlow.cloud($0, http: EveryNetwork(), makeTransport: { _ in ReadyDaemon() }) }
        addTeardownBlock { @MainActor in PhonePairingViewController.makeFlow = { try ServerSignInFlow.cloud($0) } }
        let network = EveryNetwork()
        let context = everything(network)
        let (coordinator, shell, connect) = try await self.connect(["acme"], context, network)
        let origin = try AgentOrigin(HappyCloud.server(named: "acme"))
        let method = HappyCloud.method(server: origin.value)
        let grant = OAuthGrant(refreshToken: "account's", refreshUrl: method.refreshUrl, clientId: method.clientId, resource: method.resource, audience: origin.value + "/")
        let signedIn = ServerSignInFlow.SignedIn(origin: origin, record: ServerSignInRecord(method: method, grant: grant, userId: "u1"),
                                                 access: OAuthAccess(token: "account", expiresAt: .distantFuture))
        let id = try await context.account.addServer(signedIn, open: false, owner: context.account.cloudDirectory?.entries.first?.session, serverID: "acme").id
        let connections = context.account.agentConnections
        let membership = try XCTUnwrap(connections.membership(for: id))
        XCTAssertNil(connections.activeID)
        network.redeem = (200, try redeemed("acme"))
        await HappyScan.open(cloudCode, intent: .addAccount, context: context, on: connect, start: .scan)
        try await wait(10) { connections.activeID == id && shell.phone.viewControllers.first is AgentHomeViewController }
        XCTAssertEqual(connections.accounts.map(\.id), [id], "one row for one person on one server")
        XCTAssertEqual(connections.membership(for: id), membership)
        XCTAssertEqual(connections.credential(for: id)?.signIn?.grant.refreshToken, "account's", "its own sign-in, not the scan's")
        withExtendedLifetime(coordinator) {}
    }

    /// Add, then the code of the server already open, joined through the
    /// account or scanned before: all of Add goes, and home is as it was.
    func testScanningTheOpenServerInAddClosesAdd() async throws {
        PhonePairingViewController.makeFlow = { try ServerSignInFlow.cloud($0, http: EveryNetwork(), makeTransport: { _ in ReadyDaemon() }) }
        addTeardownBlock { @MainActor in PhonePairingViewController.makeFlow = { try ServerSignInFlow.cloud($0) } }
        for joined in [true, false] {
            let network = EveryNetwork()
            network.servers = ["acme"]
            let context = everything(network)
            let account = context.account, connections = account.agentConnections
            CloudScreens.account = nil
            await connections.setForeground(false)
            await account.restore()
            let owner = CloudAccount.preview(token: "fixture", refreshToken: "fresh", http: network)
            try await account.cloudDirectory?.keep(owner)
            let origin = try AgentOrigin(HappyCloud.server(named: "acme"))
            let method = HappyCloud.method(server: origin.value)
            let grant = OAuthGrant(refreshToken: "first", refreshUrl: method.refreshUrl, clientId: method.clientId, resource: method.resource, audience: origin.value + "/")
            let signedIn = ServerSignInFlow.SignedIn(origin: origin, record: ServerSignInRecord(method: method, grant: grant, userId: "u1"),
                                                     access: OAuthAccess(token: "account", expiresAt: .distantFuture))
            let id = try await account.addServer(signedIn, owner: joined ? owner : nil, serverID: joined ? "acme" : nil).id
            window?.isHidden = true
            let window = UIWindow(windowScene: try await hostedActiveScene())
            self.window = window
            let coordinator = AppCoordinator(window: window, context: context)
            coordinator.start()
            let shell = try XCTUnwrap(window.rootViewController as? ShellViewController)
            try await wait { shell.phone.topViewController is AgentHomeViewController && shell.phone.topViewController?.viewIfLoaded?.window != nil }
            let home = try XCTUnwrap(shell.phone.topViewController)

            AccountAdding.connect(context: context, from: home)
            try await wait { (shell.presentedViewController as? CloudNavigationController)?.isBeingPresented == false }
            let add = try XCTUnwrap(shell.presentedViewController as? CloudNavigationController)
            try XCTUnwrap(add.topViewController as? ServersViewController).primary.tapped()
            try await wait { add.topViewController is ConnectViewController && add.transitionCoordinator == nil }
            let connect = try XCTUnwrap(add.topViewController as? ConnectViewController)
            connect.primary.tapped()
            try await wait { (add.presentedViewController as? QRScannerViewController)?.isBeingPresented == false }
            deliver([ScannedQR.make(cloudCode)], to: try XCTUnwrap(add.presentedViewController as? QRScannerViewController))
            try await wait { self.pairingStep(over: shell)?.stage == .confirming(["🐶", "🍕", "🚀", "🌵"]) }
            try await wait { self.pairingStep(over: shell)?.navigationController?.isBeingPresented == false }
            network.redeem = (200, try redeemed("acme"))
            try await wait { self.pairingStep(over: shell) == nil }
            XCTAssertTrue(add.isBeingDismissed || add.presentingViewController == nil, "joined \(joined): the computer's screen between the emoji and the server")
            try await wait { shell.presentedViewController == nil }
            XCTAssertTrue(shell.phone.viewControllers == [home], "joined \(joined)")
            XCTAssertNotNil(home.viewIfLoaded?.window)
            XCTAssertEqual(connections.activeID, id)
            XCTAssertEqual(connections.accounts.map(\.id), [id])
            XCTAssertEqual(connections.credential(for: id)?.signIn?.grant.refreshToken, joined ? "first" : "fresh")
            XCTAssertFalse(account.isAddingAccount)
            withExtendedLifetime(coordinator) {}
        }
    }

    /// What Happy Cloud answers the phone once the computer said Match.
    private func redeemed(_ name: String) throws -> String {
        func encode(_ object: [String: Any]) throws -> String {
            CanonicalBase64URL.encode(try JSONSerialization.data(withJSONObject: object, options: .sortedKeys))
        }
        let token = try encode(["alg": "RS256", "typ": "JWT"]) + "." + encode(["aud": HappyCloud.server(named: name) + "/", "sub": "u1"]) + ".c2ln"
        return #"{"access_token":"\#(token)","token_type":"Bearer","expires_in":3600,"refresh_token":"fresh","accountLabel":"Alex","serverId":"416287e3-c53f-4610-8172-861c7bd5f865","serverName":"\#(name)"}"#
    }

    /// A code opened over the sign-in goes its own way too, and Back is the
    /// sign-in; signed in there with no server, the computer's screen takes their place.
    func testACodeOverTheSignInSwitchesNothing() async throws {
        let network = EveryNetwork()
        let context = everything(network)
        let original = OnboardingScan.confirm
        defer { OnboardingScan.confirm = original }
        OnboardingScan.confirm = { _, _ in XCTFail("No setup to switch from"); return false }
        let (coordinator, shell, connect) = try await self.connect(nil, context, network)
        let navigation = shell.phone
        connect.secondary.tapped()
        try await wait { navigation.topViewController is CloudWelcomeViewController && navigation.transitionCoordinator == nil }
        let welcome = try XCTUnwrap(navigation.topViewController as? CloudWelcomeViewController)
        XCTAssertTrue(coordinator.open(try XCTUnwrap(URL(string: directCodes().wrapped))))
        try await wait { navigation.topViewController is AgentPairingViewController && navigation.transitionCoordinator == nil }
        navigation.popViewController(animated: false)
        try await wait { welcome.viewIfLoaded?.window != nil && navigation.transitionCoordinator == nil }
        await welcome.signIn(with: .github) { CloudAccount.preview(token: "fixture", refreshToken: "fresh", http: network) }
        try await wait { (navigation.topViewController as? ConnectViewController)?.isSignedIn == true && navigation.transitionCoordinator == nil }
        XCTAssertFalse(navigation.viewControllers.contains(connect))
        XCTAssertEqual(navigation.viewControllers.count, 1)
        XCTAssertTrue(context.account.accounts.isEmpty)
    }

    // MARK: Older users, from the first screen's ⋯

    /// The app launched signed out on `variant`'s first screen.
    private func firstScreen(_ variant: WelcomeVariant, _ context: AppContext) async throws -> (AppCoordinator, ShellViewController, UIViewController) {
        UserDefaults.standard.set(variant.rawValue, forKey: WelcomeAssignment.key)
        CloudScreens.account = nil
        await context.account.agentConnections.setForeground(false)
        await context.account.restore()
        window?.rootViewController?.presentedViewController?.dismiss(animated: false)
        window?.isHidden = true
        let window = UIWindow(windowScene: try await hostedActiveScene())
        self.window = window
        let coordinator = AppCoordinator(window: window, context: context)
        coordinator.start()
        let shell = try XCTUnwrap(window.rootViewController as? ShellViewController)
        try await wait { shell.phone.topViewController?.viewIfLoaded?.window != nil && shell.phone.transitionCoordinator == nil }
        let first = try XCTUnwrap(shell.phone.topViewController)
        XCTAssertTrue(variant == .loginFirst ? (first as? CloudWelcomeViewController)?.isFirst == true : first is StartViewController, "\(first)")
        return (coordinator, shell, first)
    }

    /// The row `title` of `screen`'s own ⋯, tapped.
    private func choose(_ title: String, on screen: UIViewController, _ context: AppContext) throws {
        XCTAssertEqual(screen.navigationItem.rightBarButtonItem?.accessibilityIdentifier, "intro-more")
        func actions(_ elements: [UIMenuElement]) -> [UIAction] { elements.flatMap { ($0 as? UIMenu).map { actions($0.children) } ?? [$0 as? UIAction].compactMap { $0 } } }
        let rows = actions(StartMenu.items(context: context, from: screen, busy: false) { _ in })
        XCTAssertEqual(rows.prefix(4).map(\.title), [Strings.Onboarding.scanButton, Strings.Start.enterLink, Strings.AccountKind.restoreCLIAccount, Strings.Onboarding.getHelp])
        try XCTUnwrap(rows.first { $0.title == title }).performWithSender(nil, target: nil)
    }

    private func answer(_ title: String, over screen: UIViewController) async throws -> String {
        try await wait { (screen.presentedViewController as? UIAlertController)?.isBeingPresented == false }
        let alert = try XCTUnwrap(screen.presentedViewController as? UIAlertController)
        let action = try XCTUnwrap(alert.actions.first { $0.title == title })
        typealias Handler = @convention(block) (UIAlertAction) -> Void
        let handler = unsafeBitCast(try XCTUnwrap(action.value(forKey: "handler") as AnyObject?), to: Handler.self)
        alert.dismiss(animated: false)
        handler(action)
        return alert.title ?? ""
    }

    /// Scan QR code in ⋯ opens the camera at once and takes every code,
    /// from either first screen, with no question about switching setups:
    /// a computer's direct code pairs, Happy Desktop's shows its emoji, a
    /// retired one says so, and a Happy CLI terminal's makes the account
    /// and lands in its home.
    func testTheFirstScreensScanTakesEveryCode() async throws {
        let original = OnboardingScan.confirm
        defer { OnboardingScan.confirm = original }
        addTeardownBlock { UserDefaults.standard.removeObject(forKey: "HappyMobileOnboarding") }
        OnboardingScan.confirm = { _, _ in XCTFail("No setup to switch from"); return false }
        for variant in WelcomeVariant.allCases {
            let network = EveryNetwork()
            let context = everything(network)
            let (coordinator, shell, first) = try await firstScreen(variant, context)
            let navigation = shell.phone
            func scan(_ code: String) async throws {
                try await wait { navigation.topViewController === first && first.viewIfLoaded?.window != nil && navigation.transitionCoordinator == nil && shell.presentedViewController == nil }
                try choose(Strings.Onboarding.scanButton, on: first, context)
                try await wait { (shell.presentedViewController as? QRScannerViewController)?.isBeingPresented == false }
                deliver([ScannedQR.make(code)], to: try XCTUnwrap(shell.presentedViewController as? QRScannerViewController))
            }
            let direct = try directCodes()
            for code in [direct.raw, direct.wrapped] {
                try await scan(code)
                try await wait { navigation.topViewController is AgentPairingViewController && navigation.transitionCoordinator == nil }
                navigation.popViewController(animated: false)
            }
            try await scan(cloudCode)
            try await wait { self.pairingStep(over: shell)?.stage == .confirming(["🐶", "🍕", "🚀", "🌵"]) && self.pairingStep(over: shell)?.navigationController?.isBeingPresented == false }
            pairingStep(over: shell)?.secondary?.tapped()
            try await scan(retiredCode)
            try await wait { (shell.presentedViewController as? UIAlertController)?.title == Strings.Scan.retiredDesktopSignInTitle }
            shell.dismiss(animated: false)
            XCTAssertTrue(context.account.accounts.isEmpty, "\(variant): nothing signed in so far")

            try await scan(terminalCode)
            let asked = try await answer(Strings.Common.continueAction, over: shell)
            XCTAssertEqual(asked, Strings.Modals.authenticateTerminal, "\(variant): the question the scan always asked, and no other")
            try await wait(10) { navigation.viewControllers.count == 1 && navigation.topViewController is LegacyHomeViewController }
            XCTAssertEqual(context.account.accounts.count, 1, "\(variant)")
            XCTAssertEqual(network.asked("POST /v1/auth/response").count, 1, "\(variant): handed to the computer")
            XCTAssertTrue(network.asked("GET /v1/servers").isEmpty, "\(variant): the Happy account's rule isn't asked")
            withExtendedLifetime(coordinator) {}
        }
    }

    /// Restore Happy CLI account in ⋯, from either first screen, both ways:
    /// the code another phone scans, and the secret key typed in. Either
    /// lands in the CLI account's home.
    func testTheFirstScreensRestoreBringsTheCLIAccountBack() async throws {
        addTeardownBlock { UserDefaults.standard.removeObject(forKey: "HappyMobileOnboarding") }
        let secret = Data(repeating: 7, count: 32)
        func find<View: UIView>(_ kind: View.Type, in view: UIView, _ matches: @escaping (View) -> Bool = { _ in true }) -> View? {
            if let view = view as? View, matches(view) { return view }
            return view.subviews.lazy.compactMap { find(kind, in: $0, matches) }.first
        }
        for variant in WelcomeVariant.allCases {
            for typed in [false, true] {
                let network = EveryNetwork()
                let context = everything(network)
                let (coordinator, shell, first) = try await firstScreen(variant, context)
                let navigation = shell.phone
                if !typed { network.approves = secret }
                try choose(Strings.AccountKind.restoreCLIAccount, on: first, context)
                try await wait { navigation.viewControllers.contains { $0 is RestoreQRViewController } || navigation.topViewController is LegacyHomeViewController }
                if typed {
                    try await wait { navigation.topViewController is RestoreQRViewController && navigation.transitionCoordinator == nil }
                    let restore = try XCTUnwrap(navigation.topViewController)
                    try XCTUnwrap(find(RoundButton.self, in: restore.view) { $0.title == Strings.Onboarding.restoreUseKey }).tapped()
                    try await wait { navigation.topViewController is RestoreSecretKeyViewController && navigation.transitionCoordinator == nil }
                    let key = try XCTUnwrap(navigation.topViewController)
                    try XCTUnwrap(find(UITextView.self, in: key.view)).text = SecretKeyBackup.format(secret: secret)
                    try XCTUnwrap(find(RoundButton.self, in: key.view)).tapped()
                }
                try await wait(10) { navigation.viewControllers.count == 1 && navigation.topViewController is LegacyHomeViewController }
                XCTAssertEqual(context.account.accounts.count, 1, "\(variant), typed: \(typed)")
                XCTAssertEqual(context.account.session?.credentials.secretData, secret, "\(variant), typed: \(typed)")
                withExtendedLifetime(coordinator) {}
            }
        }
    }

    func testExternalCodeOverAddKeepsItsHostAndAccount() async throws {
        let network = EveryNetwork()
        let context = everything(network)
        try await context.account.signIn(Credentials(token: "test", secret: Data(repeating: 1, count: 32)))
        let previous = try XCTUnwrap(context.account.session)
        let window = UIWindow(windowScene: try await hostedActiveScene())
        self.window = window
        let coordinator = AppCoordinator(window: window, context: context)
        coordinator.start()
        let shell = try XCTUnwrap(window.rootViewController as? ShellViewController)
        try await wait { shell.phone.topViewController is LegacyHomeViewController }
        let home = try XCTUnwrap(shell.phone.topViewController)
        AccountAdding.connect(context: context, from: home)
        try await wait { (shell.presentedViewController as? CloudNavigationController)?.isBeingPresented == false }
        let modal = try XCTUnwrap(shell.presentedViewController as? CloudNavigationController)
        let connect = try XCTUnwrap(modal.topViewController as? ConnectViewController)
        connect.primary.tapped()
        try await wait { (modal.presentedViewController as? QRScannerViewController)?.isBeingPresented == false }
        let direct = try directCodes()
        XCTAssertTrue(coordinator.open(try XCTUnwrap(URL(string: direct.wrapped))))
        try await wait { modal.topViewController is AgentPairingViewController && modal.transitionCoordinator == nil }
        XCTAssertTrue(shell.presentedViewController === modal)
        modal.popViewController(animated: false)
        XCTAssertTrue(modal.topViewController === connect)
        connect.navigationItem.leftBarButtonItem?.primaryAction?.performWithSender(nil, target: nil)
        try await wait { shell.presentedViewController == nil }
        XCTAssertTrue(shell.phone.topViewController === home)
        XCTAssertTrue(context.account.session === previous)
        XCTAssertFalse(context.account.isAddingAccount)
    }

    /// The first screen's scanner (Add, with nothing here yet): the
    /// direct code in both spellings pairs, Happy Desktop's Cloud code
    /// asks to confirm on the computer, another device's code says there is no account to give it, and
    /// a computer's relay code makes it a Happy account.
    func testSignedOutTheCameraRoutesEveryKindOfCode() async throws {
        let network = EveryNetwork()
        let context = everything(network)
        XCTAssertNil(context.account.session)

        try await pairs(.addAccount, context, network)
        try await confirmsOnTheComputer(.addAccount, context, network)

        network.forget()
        let (device, deviceStack) = try await camera(accountCode, .addAccount, context)
        XCTAssertEqual(device, .ended)
        let said = try await alert(over: deviceStack)
        XCTAssertEqual(said, "\(Strings.Scan.deviceNeedsAccountTitle) | \(Strings.Scan.deviceNeedsAccount)")
        XCTAssertEqual(network.requests.count, 0)

        // Last: it signs this phone in.
        let (computer, _) = try await camera(terminalCode, .addAccount, context)
        XCTAssertEqual(computer, .accountAdded)
        XCTAssertEqual(context.account.accounts.count, 1)
        XCTAssertNotNil(context.account.session)
        XCTAssertEqual(network.asked("POST /v1/auth").count, 1, "a new Happy account")
        XCTAssertEqual(network.asked("POST /v1/auth/response").count, 1, "handed to the computer")
    }

    /// Settings' scans beside a Happy account (Link New Device, Pair
    /// computer): a computer's relay code, as `happy://terminal?` and as
    /// happy-cli's web link, gets the account here; another device's gets
    /// it too; the direct code pairs; the Cloud code asks to confirm on the computer.
    func testSignedInTheCameraRoutesEveryKindOfCode() async throws {
        let network = EveryNetwork()
        let context = everything(network)
        try await context.account.signIn(Credentials(token: "t", secret: Data(repeating: 1, count: 32)))

        for code in [terminalCode, webTerminalCode] {
            network.forget()
            let (result, navigation) = try await camera(code, .connect, context)
            XCTAssertEqual(result, .computerConnected, "\(code.prefix(24))")
            let approval = try XCTUnwrap(network.asked("POST /v1/auth/response").first, "\(code.prefix(24))")
            let body = try XCTUnwrap(JSONSerialization.jsonObject(with: try XCTUnwrap(approval.body)) as? [String: Any])
            XCTAssertEqual(body["publicKey"] as? String, Data(repeating: 9, count: 32).base64EncodedString())
            let said = try await alert(over: navigation)
            XCTAssertEqual(said, "\(Strings.Common.success) | \(Strings.Modals.terminalConnectedSuccessfully)")
        }

        network.forget()
        let (device, deviceStack) = try await camera(accountCode, .connect, context)
        XCTAssertEqual(device, .deviceLinked)
        XCTAssertEqual(network.asked("POST /v1/auth/account/response").count, 1)
        let said = try await alert(over: deviceStack)
        XCTAssertEqual(said, "\(Strings.Common.success) | \(Strings.Modals.deviceLinkedSuccessfully)")

        try await pairs(.connect, context, network)
        try await confirmsOnTheComputer(.connect, context, network)
        XCTAssertEqual(context.account.accounts.count, 1, "no code added an account")
    }

    private func cloudServer(_ context: AppContext) async throws -> (server: String, token: String) {
        let server = HappyCloud.server(named: "acme")
        let method = HappyCloud.method(server: server)
        func encode(_ object: [String: Any]) -> String {
            CanonicalBase64URL.encode(try! JSONSerialization.data(withJSONObject: object, options: .sortedKeys))
        }
        let token = encode(["alg": "RS256", "typ": "JWT"]) + "." + encode(["aud": server + "/", "sub": "alex"]) + ".c2ln"
        let grant = OAuthGrant(refreshToken: "refresh", refreshUrl: method.refreshUrl, clientId: method.clientId, resource: method.resource, audience: server + "/")
        _ = try await context.account.agentConnections.addServer(AgentOrigin(server), signIn: .init(method: method, grant: grant, userId: "u1"),
                                                                 access: .init(token: token, expiresAt: .distantFuture), name: "Acme")
        return (server, token)
    }

    /// Over on the computer, expired, or scanned by another phone first:
    /// the step says so and Cancel becomes Close; nothing is signed in.
    func testACodeThatIsOverSaysSoAndSignsInNothing() async throws {
        let cases: [(Int, String, PhonePairing.Failure)] = [
            (410, #"{"code":"expired","error":"x"}"#, .expired),
            (410, #"{"code":"cancelled","error":"x"}"#, .cancelled),
            (404, #"{"code":"not_found","error":"x"}"#, .notFound),
        ]
        for (status, body, failure) in cases {
            let network = EveryNetwork()
            let context = everything(network)
            network.redeem = (status, body)
            let (_, navigation) = try await camera(cloudCode, .connect, context)
            try await wait { if case .failed = self.pairingStep(over: navigation)?.stage { true } else { false } }
            let step = try XCTUnwrap(pairingStep(over: navigation))
            XCTAssertEqual(step.stage, .failed(Strings.PhonePairing.failed(failure)))
            XCTAssertEqual(step.secondary?.title, "Close")
            XCTAssertEqual(context.account.agentConnections.accounts.count, 0)
            step.secondary?.tapped()
            try await wait { self.pairingStep(over: navigation) == nil }
            XCTAssertEqual(network.asked("POST /v1/phone-pairing/cancel").count, 0, "over already: nothing to cancel")
        }
    }

    /// Opened from a screen that already has something over it (a sheet),
    /// the step comes up over that: UIKit would drop it otherwise.
    func testACloudCodeOpenedUnderASheetComesUpOverIt() async throws {
        let network = EveryNetwork()
        let context = everything(network)
        let navigation = UINavigationController(rootViewController: UIViewController())
        window = hostedKeyWindow(in: try await hostedActiveScene(), root: navigation)
        let sheet = UIViewController()
        navigation.present(sheet, animated: false)
        let host = try XCTUnwrap(navigation.topViewController)
        let result = await HappyScan.open(cloudCode, intent: .connect, context: context, on: host, start: .pasteLink)
        XCTAssertEqual(result, .signingIn)
        try await wait { ((sheet.presentedViewController as? CloudNavigationController)?.topViewController as? PhonePairingViewController)?.stage == .confirming(["🐶", "🍕", "🚀", "🌵"]) }
    }

    func testRedeemedCodeFailsBeforeTheServerIsSaved() async throws {
        let network = EveryNetwork()
        let context = everything(network)
        let original = PhonePairingViewController.makeFlow
        defer { PhonePairingViewController.makeFlow = original }
        PhonePairingViewController.makeFlow = { _ in throw URLError(.networkConnectionLost) }
        network.redeem = (200, #"{"access_token":"access","token_type":"Bearer","expires_in":3600,"refresh_token":"fresh","accountLabel":"Alex","serverId":"416287e3-c53f-4610-8172-861c7bd5f865","serverName":"acme"}"#)
        let (_, navigation) = try await camera(cloudCode, .addAccount, context)
        try await wait { self.pairingStep(over: navigation)?.stage == .failed(Strings.PhonePairing.saveFailed) }
        XCTAssertTrue(context.account.agentConnections.accounts.isEmpty)
        XCTAssertTrue(Strings.PhonePairing.saveFailed.contains("new QR code"))
        XCTAssertTrue(Strings.PhonePairing.openFailed.contains("don’t need to scan again"))
        XCTAssertEqual(network.asked("POST /v1/phone-pairing/redeem").count, 1)
    }

    func testOnboardingSwitchesOnlyAfterConfirmation() async throws {
        let network = EveryNetwork()
        let context = everything(network)
        let navigation = AgentPairingPreview.make(context: context, stage: "asking")
        let local = try XCTUnwrap(navigation.topViewController)
        let cloud = CloudCreateViewController(context: context)
        window = hostedKeyWindow(in: try await hostedActiveScene(), root: navigation)
        let original = OnboardingScan.confirm
        defer { OnboardingScan.confirm = original }
        var choices: [OnboardingScan] = []
        OnboardingScan.confirm = { destination, _ in
            choices.append(destination)
            return false
        }
        let direct = try directCodes()
        await HappyScan.open(cloudCode, intent: .addAccount, context: context, on: local, start: .scan)
        XCTAssertEqual(choices, [.phone])
        XCTAssertTrue(navigation.topViewController === local)
        navigation.pushViewController(cloud, animated: false)
        try await wait { cloud.viewIfLoaded?.window != nil }
        await HappyScan.open(direct.wrapped, intent: .addAccount, context: context, on: cloud, start: .scan)
        XCTAssertEqual(choices, [.phone, .local])
        XCTAssertTrue(navigation.topViewController === cloud)
        XCTAssertTrue(network.requests.isEmpty)
        OnboardingScan.confirm = { _, _ in XCTFail("same flow"); return false }
        await HappyScan.open(cloudCode, intent: .addAccount, context: context, on: cloud, start: .scan)
        try await wait { self.pairingStep(over: navigation)?.navigationController?.isBeingPresented == false }
        navigation.dismiss(animated: false)
        try await wait { cloud.viewIfLoaded?.window != nil && navigation.presentedViewController == nil }
        OnboardingScan.confirm = { destination, _ in destination == .local }
        await HappyScan.open(direct.raw, intent: .addAccount, context: context, on: cloud, start: .scan)
        try await wait { navigation.topViewController is AgentPairingViewController }
    }

    /// Confirmed on the computer: the phone redeems its own session for
    /// the same account and server and opens it, with no sign-in, profile
    /// or Done of its own. A session already here as another member is
    /// left as it is; the same member's takes the new one in place.
    func testConfirmedOnTheComputerTheServerOpensByItself() async throws {
        let network = EveryNetwork()
        let context = everything(network)
        let server = HappyCloud.server(named: "acme")
        PhonePairingViewController.makeFlow = { try ServerSignInFlow.cloud($0, http: network, makeTransport: { _ in ReadyDaemon() }) }
        addTeardownBlock { @MainActor in PhonePairingViewController.makeFlow = { try ServerSignInFlow.cloud($0) } }
        func encode(_ object: [String: Any]) -> String {
            CanonicalBase64URL.encode(try! JSONSerialization.data(withJSONObject: object, options: .sortedKeys))
        }
        let token = encode(["alg": "RS256", "typ": "JWT"]) + "." + encode(["aud": server + "/", "sub": "u1"]) + ".c2ln"
        // Another member's session on the same server, here already.
        let method = HappyCloud.method(server: server)
        let other = try await context.account.agentConnections.addServer(
            AgentOrigin(server), signIn: .init(method: method, grant: OAuthGrant(refreshToken: "theirs", refreshUrl: method.refreshUrl, clientId: "happy", resource: server + "/", audience: server + "/"), userId: "u2"),
            access: .init(token: token, expiresAt: .distantFuture), name: "acme", select: false)
        network.forget()
        network.redeem = (200, #"{"access_token":"\#(token)","token_type":"Bearer","expires_in":3600,"refresh_token":"fresh","accountLabel":"Alex","serverId":"416287e3-c53f-4610-8172-861c7bd5f865","serverName":"acme"}"#)
        let (result, navigation) = try await camera(cloudCode, .addAccount, context)
        XCTAssertEqual(result, .signingIn)
        let connections = context.account.agentConnections
        try await wait(8) { connections.accounts.count == 2 && connections.activeID != nil && connections.activeID != other.id }
        let opened = try XCTUnwrap(connections.accounts.first { $0.id == connections.activeID })
        XCTAssertEqual(opened.server, server)
        let credential = try XCTUnwrap(connections.credential(for: opened.id))
        XCTAssertEqual(credential.signIn?.userId, "u1")
        XCTAssertEqual(credential.signIn?.grant.refreshToken, "fresh")
        XCTAssertEqual(connections.credential(for: other.id)?.signIn?.grant.refreshToken, "theirs", "another member's session is never replaced")
        XCTAssertNil(opened.setup, "nothing held")
        XCTAssertNil(OnboardingPresenter.joins[opened.id], "no profile or join walk of the phone's own")
        let asked = network.requests.map { "\($0.method) \($0.url.path)" }
        XCTAssertEqual(asked.filter { $0 == "POST /v1/phone-pairing/cancel" }, [])
        XCTAssertEqual(asked.filter { $0 == "POST /v1/phone-pairing/claim" }.count, 1)
        _ = navigation
    }

    /// A scan started over a sheet still opens, over the sheet: UIKit would
    /// drop it from the screen under, and the scan would never end.
    func testAScanFromUnderASheetStillOpens() async throws {
        let navigation = UINavigationController(rootViewController: UIViewController())
        window = hostedKeyWindow(in: try await hostedActiveScene(), root: navigation)
        let sheet = UIViewController()
        navigation.present(sheet, animated: false)
        let host = try XCTUnwrap(navigation.topViewController)
        var read: String??
        Task { read = await HappyScan.read(from: host) }
        try await wait { sheet.presentedViewController is QRScannerViewController }
        let scanner = try XCTUnwrap(sheet.presentedViewController as? QRScannerViewController)
        try await wait { !scanner.isBeingPresented }
        deliver([ScannedQR.make(cliCode)], to: scanner)
        try await wait { read != nil }
        XCTAssertEqual(read, .some(cliCode))
    }
}

private extension HappyCode {
    var terminalKey: Data? {
        if case .terminal(let key) = self { return key }
        return nil
    }
}
#endif
