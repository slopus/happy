#if canImport(UIKit)
import AVFoundation
@testable import HappyCore
import HappyLayout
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
    /// What the claim answers: an older Happy Desktop's (no `confirmation`) unless set.
    var claim: String {
        get { lock.withLock { _claim } }
        set { lock.withLock { _claim = newValue } }
    }
    private var _claim = #"{"emoji":["🐶","🍕","🚀","🌵"],"expiresAt":4102444800000}"#
    func asked(_ request: String) -> [HTTPRequest] { requests.filter { "\($0.method) \($0.url.path)" == request } }
    func forget() { lock.withLock { _requests = [] } }

    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        lock.withLock { _requests.append(request) }
        func ok(_ body: String) -> HTTPResponse { HTTPResponse(status: 200, body: Data(body.utf8)) }
        switch "\(request.method) \(request.url.path)" {
        case "POST /v1/auth": return ok(#"{"success":true,"token":"token-\#(UUID().uuidString)"}"#)
        case "GET /v1/auth/request/status": return ok(#"{"status":"pending","supportsV2":true}"#)
        case "POST /v1/auth/response", "POST /v1/auth/account/response": return ok(#"{"success":true}"#)
        case "POST /v1/phone-pairing/claim": return ok(claim)
        case "POST /v1/phone-pairing/confirm": return ok(#"{"approved":true}"#)
        case "POST /v1/phone-pairing/redeem":
            let (status, body) = redeem
            return HTTPResponse(status: status, body: Data(body.utf8))
        case "POST /v1/phone-pairing/cancel": return HTTPResponse(status: 204, body: Data())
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

    /// A control of `view`'s by its identifier.
    private func button(_ identifier: String, in view: UIView) -> RoundButton? {
        if let button = view as? RoundButton, button.accessibilityIdentifier == identifier { return button }
        return view.subviews.lazy.compactMap { self.button(identifier, in: $0) }.first
    }

    /// Scan QR code stays put from the first screen to Pair self hosted
    /// agent, measured in the window: the same bounds, now filled. Setup
    /// desktop app's Skip for now sits under it, inside the safe area.
    func testScanQRCodeStaysPutIntoTheGuide() async throws {
        let context = try await signedIn(PairingServer())
        let navigation = UINavigationController(rootViewController: StartViewController(context: context))
        window = hostedKeyWindow(in: try await hostedActiveScene(), root: navigation)
        navigation.view.layoutIfNeeded()
        let welcome = try XCTUnwrap(button("start-scan", in: navigation.view))
        let before = welcome.convert(welcome.bounds, to: nil)
        navigation.pushViewController(InstallDesktopViewController(context: context, kind: .local), animated: false)
        navigation.view.layoutIfNeeded()
        let guide = try XCTUnwrap(button("install-desktop-scan", in: try XCTUnwrap(navigation.topViewController).view))
        let after = guide.convert(guide.bounds, to: nil)
        print("SCAN welcome \(before) guide \(after) window \(navigation.view.bounds.size)")
        XCTAssertEqual(after, before)
        XCTAssertEqual(welcome.glass, .regular)
        XCTAssertNil(guide.glass, "the filled one")
        XCTAssertEqual(guide.display, .filled)
        // The picture of Desktop: the steps' column wide, clear of Scan QR code.
        let guideScreen = try XCTUnwrap(navigation.topViewController as? InstallDesktopViewController)
        let column = min(StartLayout.Metrics.columnMaxWidth, navigation.view.bounds.width - 2 * StartLayout.Metrics.sidePadding)
        let picture = guideScreen.preview.convert(guideScreen.preview.bounds, to: nil)
        print("PREVIEW guide \(picture)")
        XCTAssertEqual(picture.width, column.rounded(.down))
        XCTAssertLessThanOrEqual(picture.maxY, after.minY)

        let setup = InstallDesktopViewController(context: context, kind: .cloud)
        setup.onSkip = {}
        navigation.setViewControllers([setup], animated: false)
        navigation.view.layoutIfNeeded()
        let scan = try XCTUnwrap(button("install-desktop-scan", in: setup.view)).convert(guide.bounds, to: nil)
        let skip = try XCTUnwrap(button("install-desktop-skip", in: setup.view))
        let skipFrame = skip.convert(skip.bounds, to: nil)
        print("SETUP scan \(scan) skip \(skipFrame)")
        XCTAssertEqual(skip.display, .inverted, "a text action: no fill, no outline")
        XCTAssertGreaterThanOrEqual(skipFrame.height, 44, "a whole target")
        XCTAssertGreaterThanOrEqual(skipFrame.minY, scan.maxY)
        XCTAssertLessThanOrEqual(skipFrame.maxY, setup.view.bounds.height - setup.view.safeAreaInsets.bottom)
        let setupPicture = setup.preview.convert(setup.preview.bounds, to: nil)
        print("PREVIEW setup \(setupPicture)")
        XCTAssertLessThanOrEqual(setupPicture.maxY, scan.minY)
    }

    /// Onboarding's Scan QR code, on the first screen and on both guides,
    /// says where its code is: Happy Desktop's setup. Every other scan
    /// keeps its own line.
    func testOnboardingsScansSayWhereTheCodeIs() async throws {
        let context = try await signedIn(PairingServer())
        let routes: [(String, () -> UIViewController)] = [
            ("start-scan", { StartViewController(context: context) }),
            ("install-desktop-scan", { InstallDesktopViewController(context: context, kind: .local) }),
            ("install-desktop-scan", { InstallDesktopViewController(context: context, kind: .cloud) }),
        ]
        for (identifier, make) in routes {
            let navigation = UINavigationController(rootViewController: make())
            window?.isHidden = true
            window = hostedKeyWindow(in: try await hostedActiveScene(), root: navigation)
            navigation.view.layoutIfNeeded()
            try XCTUnwrap(button(identifier, in: navigation.view), identifier).tapped()
            try await wait { (navigation.presentedViewController as? QRScannerViewController).map { !$0.isBeingPresented } ?? false }
            let scanner = try XCTUnwrap(navigation.presentedViewController as? QRScannerViewController)
            XCTAssertEqual(scanner.explanation, "Scan the QR code shown in the Happy desktop app during setup.", identifier)
            // Not a Happy code: the scanner closes and says so.
            scanner.camera.onCodes?(["done"])
            try await wait { !(navigation.presentedViewController is QRScannerViewController) }
            navigation.dismiss(animated: false)
        }

        let (_, adding) = try await openScanner { host in AccountAdding.begin(context: context, from: host) }
        XCTAssertEqual(adding.explanation, Strings.Scanner.explanation, "adding from the app keeps its line")
        adding.camera.onCodes?(["done"])
        let (_, connecting) = try await openScanner { host in Task { await HappyScan.scan(intent: .connect, context: context, on: host) } }
        XCTAssertNil(connecting.explanation, "connecting says nothing at the top")
        connecting.camera.onCodes?(["done"])
    }

    // MARK: Every kind of code, from the camera on

    private let keyText = CanonicalBase64URL.encode(Data(repeating: 9, count: 32))
    private var terminalCode: String { "happy://terminal?" + keyText }
    /// happy-cli's web sign-in, as pasted or read.
    private var webTerminalCode: String { "https://app.happy.engineering/terminal/connect#key=" + keyText }
    private var accountCode: String { "happy:///account?" + keyText }
    /// Happy Desktop's code for this phone, signed in to Happy Cloud there.
    private var cloudCode: String { PhonePairingLink.prefix + CanonicalBase64URL.encode(Data(repeating: 4, count: 32)) }
    /// Happy Desktop's request to approve its sign-in here.
    private var signInCode: String {
        DesktopSignInLink.prefix + CanonicalBase64URL.encode(Data(repeating: 4, count: 32)) + "." + CanonicalBase64URL.encode(Data(repeating: 5, count: 32))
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
            agentTransport: { _ in ReadyDaemon() },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) },
            transport: network, connector: NoSockets())
        controller.agentConnections.tokens = OAuthTokenClient(http: network)
        let context = AppContext(account: controller, variant: .development, version: "test")
        addTeardownBlock { @MainActor in
            CloudScreens.account = nil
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
    /// claims it at Happy Cloud's API alone and, from an older Happy
    /// Desktop (no `confirmation`), shows its four emoji with Cancel the
    /// only way out, which tells the API and closes. Its sign-in approval
    /// code opens its own step, which asks nothing without a Happy Cloud
    /// server here to approve with.
    private func confirmsOnTheComputer(_ intent: ScanIntent, _ context: AppContext, _ network: EveryNetwork) async throws {
        network.forget()
        let (result, navigation) = try await camera(cloudCode, intent, context)
        XCTAssertEqual(result, .signingIn)
        try await wait { self.pairingStep(over: navigation)?.stage == .confirming(["🐶", "🍕", "🚀", "🌵"]) }
        let step = try XCTUnwrap(pairingStep(over: navigation))
        XCTAssertEqual(step.screen.titleLabel.string, Strings.PhonePairing.title)
        XCTAssertTrue(step.screen.accept.isHidden, "the computer answers, not this phone")
        XCTAssertEqual(step.screen.decline.title, "Cancel")
        XCTAssertNil(step.navigationItem.rightBarButtonItem)
        XCTAssertNil(step.navigationItem.leftBarButtonItem)
        // A relay account here polls its own server meanwhile; the code goes to the Cloud API alone.
        let pairingRequests = network.requests.filter { $0.url.path.hasPrefix("/v1/phone-pairing/") }
        XCTAssertEqual(pairingRequests.first.map { "\($0.method) \($0.url.absoluteString)" }, "POST \(HappyCloud.api)/v1/phone-pairing/claim")
        XCTAssertTrue(pairingRequests.allSatisfy { $0.url.absoluteString.hasPrefix(HappyCloud.api + "/v1/phone-pairing/") }, "nothing but the Cloud API")
        XCTAssertFalse(network.requests.contains { $0.url.host == "link.happy.page" }, "nothing to the link's host")
        step.screen.decline.tapped()
        try await wait { self.pairingStep(over: navigation) == nil && network.asked("POST /v1/phone-pairing/cancel").count == 1 }
        XCTAssertEqual(context.account.agentConnections.accounts.count, 0, "nothing signed in")

        network.forget()
        let (signIn, stack) = try await camera(signInCode, intent, context)
        XCTAssertEqual(signIn, .signingIn)
        var top: UIViewController = stack
        try await wait {
            top = stack
            while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
            return ((top as? CloudNavigationController)?.topViewController as? DesktopSignInViewController)?.stage == .failed(Strings.DesktopSignIn.noAccount)
        }
        XCTAssertFalse(network.requests.contains { $0.url.path.hasPrefix("/v0/desktop-signin") }, "no Happy Cloud server here: nothing asked")
        top.dismiss(animated: false)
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
            XCTAssertEqual(step.screen.decline.title, "Close")
            XCTAssertEqual(context.account.agentConnections.accounts.count, 0)
            step.screen.decline.tapped()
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

    /// Happy Desktop opted in: this phone compares the emoji. Nothing is
    /// confirmed until They match; Don't match cancels the code and
    /// confirms nothing.
    func testThePhoneAnswersWhenHappyDesktopAsksIt() async throws {
        let network = EveryNetwork()
        let context = everything(network)
        network.claim = #"{"emoji":["🦊","🌵","🚲","🍋"],"expiresAt":4102444800000,"confirmation":"phone"}"#
        let (_, navigation) = try await camera(cloudCode, .connect, context)
        try await wait { self.pairingStep(over: navigation)?.stage == .asking(["🦊", "🌵", "🚲", "🍋"]) }
        let step = try XCTUnwrap(pairingStep(over: navigation))
        XCTAssertFalse(step.screen.accept.isHidden)
        XCTAssertEqual(step.screen.accept.title, "They match")
        XCTAssertEqual(step.screen.decline.title, "Don’t match")
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertEqual(network.asked("POST /v1/phone-pairing/confirm").count, 0, "nothing confirmed before the person answers")
        XCTAssertEqual(network.asked("POST /v1/phone-pairing/redeem").count, 0)
        step.screen.decline.tapped()
        try await wait { self.pairingStep(over: navigation) == nil && network.asked("POST /v1/phone-pairing/cancel").count == 1 }
        XCTAssertEqual(network.asked("POST /v1/phone-pairing/confirm").count, 0)

        network.forget()
        let (_, again) = try await camera(cloudCode, .connect, context)
        try await wait { self.pairingStep(over: again)?.stage == .asking(["🦊", "🌵", "🚲", "🍋"]) }
        try XCTUnwrap(pairingStep(over: again)).screen.accept.tapped()
        try await wait { network.asked("POST /v1/phone-pairing/redeem").count > 0 }
        let order = network.requests.map(\.url.path).filter { $0.hasPrefix("/v1/phone-pairing/") }
        XCTAssertEqual(Array(order.prefix(3)), ["/v1/phone-pairing/claim", "/v1/phone-pairing/confirm", "/v1/phone-pairing/redeem"])
        pairingStep(over: again)?.navigationController?.dismiss(animated: false)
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
