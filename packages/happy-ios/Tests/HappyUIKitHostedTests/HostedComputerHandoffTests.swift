#if canImport(UIKit)
@testable import HappyCore
@testable import HappyUI
import UIKit
import XCTest

/// The chat's computer handoff as the chat shows it: presented over it with
/// no navigation bar around it, so everything it offers is on the screen
/// itself. Continue here is its only way back to the phone.
@MainActor
final class HostedComputerHandoffTests: XCTestCase {
    override func setUp() async throws {
        try await super.setUp()
        LegacyFonts.registerBundledFonts()
    }

    private func presented(_ copy: StepCopy? = nil) async throws -> (screen: ComputerHandoffViewController, window: UIWindow) {
        let context = AppContext(account: AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil), variant: .development, version: "test")
        let scene = try await hostedActiveScene()
        let hostWindow = scene.keyWindow
        let window = UIWindow(windowScene: scene)
        let chat = UIViewController()
        window.rootViewController = chat
        window.makeKeyAndVisible()
        addTeardownBlock { @MainActor in
            chat.dismiss(animated: false)
            window.isHidden = true
            hostWindow?.makeKey()
        }
        let screen = ComputerHandoffViewController(context: context, copy: copy)
        await withCheckedContinuation { done in chat.present(screen, animated: false) { done.resume() } }
        return (screen, window)
    }

    /// Seen where a finger can press it: whole, on screen, over nothing else.
    private func press(_ button: RoundButton, in window: UIWindow, _ message: String, line: UInt = #line) {
        window.layoutIfNeeded()
        let frame = button.convert(button.bounds, to: window)
        XCTAssertTrue(button.window === window, message, line: line)
        XCTAssertFalse(button.isHidden, message, line: line)
        XCTAssertEqual(button.alpha, 1, message, line: line)
        XCTAssertTrue(window.bounds.inset(by: window.safeAreaInsets).insetBy(dx: 0, dy: -0.5).contains(frame), "\(message): \(frame)", line: line)
        XCTAssertGreaterThanOrEqual(frame.height, 44, message, line: line)
        let hit = window.hitTest(CGPoint(x: frame.midX, y: frame.midY), with: nil)
        XCTAssertTrue(hit === button, "\(message): \(String(describing: hit))", line: line)
        (hit as? UIControl)?.sendActions(for: .touchUpInside)
    }

    func testContinueHereIsOnScreenAndWorksOnTheStepsAndWhileItWaits() async throws {
        for (phase, copy, title) in [
            (SetupStepCard.Phase.pending, nil, "Continue here"), (.waiting, nil, "Continue here"), (.done(""), nil, "Continue here"),
            (.pending, StepCopy(skipLabel: "Stay here"), "Stay here"), (.waiting, StepCopy(skipLabel: "Stay here"), "Stay here"),
        ] as [(SetupStepCard.Phase, StepCopy?, String)] {
            let (screen, window) = try await presented(copy)
            XCTAssertNil(screen.navigationController, "as the chat presents it")
            var skips = 0
            screen.onSkip = { skips += 1 }
            var card = SetupStepCard(item: "0", step: "computer")
            card.custom = copy
            screen.show(card)
            window.layoutIfNeeded()
            let button = try XCTUnwrap(screen.secondary)
            let resting = button.frame
            card.phase = phase
            screen.show(card)
            XCTAssertEqual(button.title, title)
            press(button, in: window, "\(phase)")
            // Its action runs in a task of its own.
            let deadline = ContinuousClock.now + .seconds(5)
            while skips == 0, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(10)) }
            XCTAssertEqual(skips, 1, "\(phase)")
            XCTAssertEqual(button.frame, resting, "it stays put once the computer is approved")
            // Under Scan QR code, whose room the wait keeps.
            XCTAssertGreaterThanOrEqual(button.frame.minY, screen.primary.frame.maxY)
            XCTAssertEqual(screen.primary.isHidden, phase != .pending)
        }
    }
}
#endif
