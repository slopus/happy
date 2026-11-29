#if canImport(UIKit)
import Foundation
import HappyCore
import HappyStore
@testable import HappyUI
import HappyWire
import UIKit
import XCTest

private struct NoNetwork: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        throw URLError(.notConnectedToInternet)
    }
}

/// The invite the coordinator was asked to open.
private final class Opened: @unchecked Sendable {
    var invite: CloudInviteLink?
}

private struct NoSockets: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection {
        throw URLError(.notConnectedToInternet)
    }
}

/// Both scans Steve used, Link New Device (`.connect`) and Add Account
/// (`.addAccount`), with every kind of code: each one does something the
/// person can see. Link New Device used to drop a computer's code and Pair
/// computer another device's, without a word.
@MainActor
final class HappyScanTests: XCTestCase {
    private let key = Data(repeating: 9, count: 32)

    private func signedIn() async throws -> AccountController {
        let controller = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()),
            clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(),
            storeDirectory: nil,
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) },
            transport: NoNetwork(),
            connector: NoSockets()
        )
        try await controller.signIn(Credentials(token: "t", secret: Data(repeating: 1, count: 32)))
        return controller
    }

    private func screens() -> (UIWindow, UINavigationController) {
        let navigation = UINavigationController(rootViewController: UIViewController())
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 393, height: 852))
        window.rootViewController = navigation
        window.isHidden = false
        navigation.view.layoutIfNeeded()
        return (window, navigation)
    }

    private func until(_ condition: () -> Bool) async throws -> Bool {
        for _ in 0..<500 where !condition() {
            try await Task.sleep(for: .milliseconds(10))
        }
        return condition()
    }

    private func direct() throws -> String {
        let bundle: [String: Any] = ["v": 1, "a": "tcAddress", "p": 24781, "t": CanonicalBase64URL.encode(Data(repeating: 3, count: 32)), "n": "Mac", "e": 2_000_000_000_000.0]
        return PairingLink.prefix + CanonicalBase64URL.encode(try JSONSerialization.data(withJSONObject: bundle))
    }

    /// What the screen shows after `text` was opened: an alert's title and
    /// message, or the screen pushed.
    private func shown(_ text: String, _ intent: ScanIntent, context: AppContext) async throws -> String {
        let (window, navigation) = screens()
        defer { window.isHidden = true }
        let host = try XCTUnwrap(navigation.topViewController)
        let task = Task { await HappyScan.open(text, intent: intent, context: context, on: host, start: .scan) }
        let visible = try await until { navigation.presentedViewController is UIAlertController || navigation.viewControllers.count > 1 }
        task.cancel()
        guard visible else { return "nothing" }
        if let alert = navigation.presentedViewController as? UIAlertController {
            return "\(alert.title ?? "") | \(alert.message ?? "")"
        }
        return String(describing: type(of: navigation.topViewController!))
    }

    func testEveryCodeFromEitherScanShowsSomething() async throws {
        let controller = try await signedIn()
        let context = AppContext(account: controller, variant: .development, version: "test")
        let keyText = CanonicalBase64URL.encode(key)
        let terminal = "happy://terminal?" + keyText
        let account = "happy:///account?" + keyText
        let agentPairingCode = try direct()

        for intent in [ScanIntent.connect, .addAccount] {
            for text in [terminal, account, agentPairingCode, "happy://terminal?xx", "happy:///account?xx", "happy://direct?bad", "garbage", "https://example.com"] {
                let result = try await shown(text, intent, context: context)
                XCTAssertNotEqual(result, "nothing", "\(intent) \(text.prefix(20)) showed nothing")
            }
        }

        // What each one says.
        let connectTerminal = try await shown(terminal, .connect, context: context)
        XCTAssertEqual(connectTerminal, "\(Strings.Common.error) | \(Strings.Modals.failedToConnectTerminal)")
        let linkDevice = try await shown(account, .connect, context: context)
        XCTAssertEqual(linkDevice, "\(Strings.Common.error) | \(Strings.Modals.failedToLinkDevice)")
        // Add makes a new account for the computer without asking; with no
        // network, making it fails, and says so.
        let addAccount = try await shown(terminal, .addAccount, context: context)
        XCTAssertEqual(addAccount, "\(Strings.Common.error) | \(Strings.Modals.failedToConnectTerminal)")
        let garbage = try await shown("garbage", .connect, context: context)
        XCTAssertEqual(garbage, "\(Strings.Scan.notHappyTitle) | \(Strings.Scan.notHappy)")
        let broken = try await shown("happy://terminal?xx", .addAccount, context: context)
        XCTAssertEqual(broken, "\(Strings.Common.error) | \(Strings.Modals.invalidAuthUrl)")
        await controller.signOut()
    }

    /// A Happy Cloud invite read by the camera goes to its invite screen,
    /// as the link opened from anywhere else does; none says "Not a Happy code".
    func testACloudInviteGoesToItsInvite() async throws {
        let controller = try await signedIn()
        let context = AppContext(account: controller, variant: .development, version: "test")
        let token = String(repeating: "a", count: 43)
        for text in ["https://\(HappyCloud.web)/join#\(token)", "happy://cloud/join#\(token)"] {
            let (window, navigation) = screens()
            let opened = Opened()
            let watch = NotificationCenter.default.addObserver(forName: AppCoordinator.openLinkRequested, object: window, queue: nil) { note in
                opened.invite = note.userInfo?["invite"] as? CloudInviteLink
            }
            let host = try XCTUnwrap(navigation.topViewController)
            let result = await HappyScan.open(text, intent: .connect, context: context, on: host, start: .scan)
            NotificationCenter.default.removeObserver(watch)
            XCTAssertEqual(result, .cloudInvite, text)
            XCTAssertEqual(opened.invite, CloudInviteLink(text), text)
            XCTAssertNil(navigation.presentedViewController, "\(text) said something")
            window.isHidden = true
        }
        await controller.signOut()
    }

    /// Authenticate Terminal names the Happy account the computer gets;
    /// a new account has no name yet, so nothing is said.
    func testAskingBeforeAComputersLinkNamesTheAccount() async throws {
        let controller = try await signedIn()
        let context = AppContext(account: controller, variant: .development, version: "test")
        let name = try XCTUnwrap(controller.accountForComputer?.shownName)
        XCTAssertEqual(name, Strings.AccountKind.cli)
        XCTAssertEqual(HappyScan.confirmation(for: .connectComputer(publicKey: key), context: context), "Connect this terminal to Happy CLI?")
        XCTAssertNil(HappyScan.confirmation(for: .newAccountForComputer(publicKey: key), context: context))
        XCTAssertNil(HappyScan.confirmation(for: .linkDevice(publicKey: key), context: context))
        await controller.signOut()
    }
}
#endif
