#if canImport(UIKit)
import AVFoundation
@testable import HappyCore
@testable import HappyUI
import UIKit
import XCTest

/// A QR code as the camera's metadata output hands it over (the simulator
/// has no camera): one from the runtime with its text overridden.
private final class ScannedCode: AVMetadataMachineReadableCodeObject {
    nonisolated(unsafe) static var text: String?
    override var stringValue: String? { Self.text }
    override var type: AVMetadataObject.ObjectType { .qr }

    static func make(_ text: String) -> AVMetadataObject {
        Self.text = text
        // swiftlint:disable:next force_cast
        return (ScannedCode.self as NSObject.Type).init() as! AVMetadataObject
    }
}

/// Happy Cloud's API: each answer by `METHOD path`, given as it is asked,
/// and any path held until released.
private actor ScanCloud: HTTPTransport {
    private(set) var requests: [HTTPRequest] = []
    private var answers: [String: (Int, String)] = [:]
    private var held: Set<String> = []
    private var waiting: [String: [CheckedContinuation<Void, Never>]] = [:]

    func answer(_ request: String, _ status: Int, _ body: String) { answers[request] = (status, body) }
    func hold(_ request: String) { held.insert(request) }
    func release(_ request: String) {
        held.remove(request)
        waiting.removeValue(forKey: request)?.forEach { $0.resume() }
    }
    func count(_ request: String) -> Int { requests.filter { "\($0.method) \($0.url.path)" == request }.count }

    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        requests.append(request)
        let path = "\(request.method) \(request.url.path)"
        let (status, body) = answers[path] ?? (404, #"{"code":"not_found","error":"Not found."}"#)
        if held.contains(path) { await withCheckedContinuation { waiting[path, default: []].append($0) } }
        return HTTPResponse(status: status, body: Data(body.utf8))
    }
}

/// The app's scanner over Your servers, in an app where presentations
/// run: it covers the list from the moment it is asked for until what it
/// read has gone where it goes (`CloudScreens.cover`), and no longer
/// once it is closed.
@MainActor
final class HostedCloudScanCoverTests: XCTestCase {
    private static let invite = "https://happybases.com/join#q7Xk2_bN-9vLmR4tY8wE1zA6sD3fG5hJ0kP2oI9uYtR"
    private var cloud = ScanCloud()
    private var context: AppContext!
    private var driver: CloudFlowDriver!
    private var navigation: UINavigationController!

    override func setUp() async throws {
        try await super.setUp()
        cloud = ScanCloud()
        let accounts = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) })
        context = AppContext(account: accounts, variant: .preview, version: "test")
        driver = CloudScreens.driver(for: context)
        CloudScreens.inviteHTTP = cloud
        await cloud.answer("POST /v1/invites/preview", 200, #"{"server":{"name":"acme","displayName":null,"image":null},"inviter":{"name":null,"image":null},"roleName":"Member","expiresAt":null}"#)
        let scene = try await hostedActiveScene()
        let hostWindow = scene.keyWindow
        navigation = UINavigationController(rootViewController: UIViewController())
        let window = hostedKeyWindow(in: scene, root: navigation)
        addTeardownBlock { @MainActor in
            window.rootViewController?.presentedViewController?.dismiss(animated: false)
            window.isHidden = true
            hostWindow?.makeKey()
        }
    }

    override func tearDown() async throws {
        driver.offScreen()
        CloudScreens.account = nil
        CloudScreens.inviteHTTP = NoRedirectURLSessionTransport()
        CloudScreens.pendingJoin = nil
        try await super.tearDown()
    }

    private func until(_ what: String, seconds: Double = 5, _ done: () async -> Bool) async {
        let deadline = ContinuousClock.now + .milliseconds(Int(seconds * 1000))
        while ContinuousClock.now < deadline {
            if await done() { return }
            try? await Task.sleep(for: .milliseconds(20))
        }
        XCTFail("never: \(what); the flow is on \(driver.screen), the stack \(navigation.viewControllers.map { type(of: $0) })")
    }

    private static func find(_ id: String, in view: UIView) -> UIView? {
        if view.accessibilityIdentifier == id { return view }
        for child in view.subviews { if let found = find(id, in: child) { return found } }
        return nil
    }

    /// Your servers, signed in, at rest, then read again with that read
    /// held: what it will answer is an empty list on the waitlist, which
    /// takes the list's place with Reserve server handle.
    private func listReadAgain() async throws -> CloudServersViewController {
        await cloud.answer("GET /v1/servers", 200, #"{"servers":[{"id":"acme","name":"acme","url":"\#(HappyCloud.server(named: "acme"))/","role":"owner"}],"account":{"id":"a1","name":"Alex","email":"alex@example.com"}}"#)
        CloudScreens.account = CloudAccount.preview(token: "account", http: cloud)
        navigation.pushViewController(CloudScreens.first(context: context), animated: false)
        await until("the list at rest") {
            guard let list = navigation.topViewController as? CloudServersViewController, navigation.transitionCoordinator == nil else { return false }
            return Self.find("cloud-server-acme", in: list.view) != nil && list.viewIfLoaded?.window != nil
        }
        let list = try XCTUnwrap(navigation.topViewController as? CloudServersViewController)
        await cloud.answer("GET /v1/servers", 200, #"{"servers":[],"server_waitlist":true,"account":{"id":"a1","name":"Alex","email":"alex@example.com"}}"#)
        await cloud.hold("GET /v1/servers")
        let read = await cloud.count("GET /v1/servers")
        driver.send(.tick)
        await until("read again") { await cloud.count("GET /v1/servers") == read + 1 }
        return list
    }

    private func scanner() async throws -> QRScannerViewController {
        await until("the scanner up") {
            (navigation.presentedViewController as? QRScannerViewController).map { !$0.isBeingPresented } ?? false
        }
        return try XCTUnwrap(navigation.presentedViewController as? QRScannerViewController)
    }

    /// Finding 3. The list's read answers under the scanner (an empty
    /// list, whose name form would take the list's place), then the
    /// scanner reads an invite. The scanner is gone before what it read
    /// comes back, and the list comes back in front meanwhile; it stays
    /// covered until the invite is over it, so the held answer isn't let
    /// go, the list is still there for the invite, and the invite opens.
    func testAnInviteScannedOverTheListOpensThoughTheListAnsweredUnderTheScanner() async throws {
        let list = try await listReadAgain()
        list.scan.tapped()
        let scanner = try await scanner()
        await cloud.release("GET /v1/servers")
        await until("the answer held under the scanner") { driver.runner.holding }

        let output = AVCaptureMetadataOutput()
        (scanner.camera as! DeviceCamera).core.metadataOutput(output, didOutput: [ScannedCode.make(Self.invite)], from: AVCaptureConnection(inputPorts: [], output: output))
        await until("the invite over the list") {
            navigation.topViewController is CloudInviteViewController && navigation.transitionCoordinator == nil && navigation.presentedViewController == nil
        }
        XCTAssertTrue(navigation.viewControllers.dropLast().last === list, "the list wasn't under the invite: \(navigation.viewControllers.map { type(of: $0) })")
        XCTAssertEqual(CloudScreens.covers, 0, "the scanner's cover outlived it")
        guard case .list(_, _?) = driver.screen else { return XCTFail("the answer was let go between the scanner and the invite: \(driver.screen)") }
        XCTAssertTrue(driver.runner.holding)
    }

    /// Closed without a code, the scanner's cover goes at once, and what
    /// was held under it is taken.
    func testAScannerClosedLetsGoOfTheListAtOnce() async throws {
        let list = try await listReadAgain()
        list.scan.tapped()
        let scanner = try await scanner()
        XCTAssertEqual(CloudScreens.covers, 1)
        await cloud.release("GET /v1/servers")
        await until("the answer held under the scanner") { driver.runner.holding }

        let close = try XCTUnwrap(Self.buttons(in: scanner.view).first { $0.accessibilityLabel == Strings.Scanner.close })
        close.sendActions(for: .touchUpInside)
        await until("the scanner gone, its cover with it") { navigation.presentedViewController == nil && CloudScreens.covers == 0 }
        await until("the held answer taken: the name form in the list's place") {
            navigation.topViewController is CloudWaitlistViewController && navigation.transitionCoordinator == nil
        }
        guard case .naming = driver.screen else { return XCTFail("\(driver.screen)") }
    }

    private static func buttons(in view: UIView) -> [UIButton] {
        let own = (view as? UIButton).map { [$0] } ?? []
        return own + view.subviews.flatMap { buttons(in: $0) }
    }
}
#endif
