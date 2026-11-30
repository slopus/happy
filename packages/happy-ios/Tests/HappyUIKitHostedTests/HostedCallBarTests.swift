#if canImport(UIKit)
import Foundation
import HappyCore
import HappyStore
@testable import HappyUI
import UIKit
import XCTest

private struct CallBarNoNetwork: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse { throw URLError(.notConnectedToInternet) }
}

private struct CallBarNoSockets: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection { throw URLError(.notConnectedToInternet) }
}

/// The call's bar coming and going moves only the top of the screen's safe
/// area, and gives it all back: the stack keeps the whole window, its bar
/// sits at the call bar's foot, and the screen's safe area ends under its
/// bar both ways. A bar going away once left the screen's top as low as
/// under the call's, and home's rows with it.
@MainActor
final class HostedCallBarTests: XCTestCase {
    func testTheBarMovesOnlyTheScreensTopAndGivesItBack() async throws {
        let scene = try await hostedActiveScene()
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) },
            transport: CallBarNoNetwork(), connector: CallBarNoSockets()
        )
        let context = AppContext(account: account, variant: .development, version: "test")
        let screen = UIViewController()
        let navigation = UINavigationController(rootViewController: screen)
        let shell = ShellViewController(context: context, phone: navigation)
        let window = hostedKeyWindow(in: scene, root: shell)
        defer { window.isHidden = true }
        shell.view.layoutIfNeeded()
        let bar = navigation.navigationBar.frame
        let safeArea = screen.view.safeAreaInsets
        XCTAssertEqual(safeArea.top, bar.maxY, accuracy: 0.5)

        for animated in [false, true] {
            shell.setCallBarShown(true, animated: animated)
            let foot = shell.callBar.barHeight
            XCTAssertGreaterThan(foot, shell.view.safeAreaInsets.top)
            XCTAssertEqual(navigation.view.frame, shell.view.bounds, "the stack keeps the whole window")
            XCTAssertEqual(navigation.navigationBar.frame.minY, foot, accuracy: 0.5, "its bar at the call bar's foot")
            XCTAssertEqual(screen.view.safeAreaInsets.top, navigation.navigationBar.frame.maxY, accuracy: 0.5, "animated: \(animated)")
            XCTAssertEqual(screen.view.safeAreaInsets.bottom, safeArea.bottom, "the foot stays where it was")

            shell.setCallBarShown(false, animated: animated)
            XCTAssertEqual(navigation.view.frame, shell.view.bounds)
            XCTAssertEqual(navigation.navigationBar.frame, bar, "animated: \(animated)")
            XCTAssertEqual(screen.view.safeAreaInsets, safeArea, "the screen's top comes back with its bar, animated: \(animated)")
            // The bar's slide finishes before the next.
            try await Task.sleep(for: .milliseconds(500))
        }
    }
}
#endif
