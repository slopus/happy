#if canImport(UIKit)
import Foundation
import HappyCore
@testable import HappyUI
import UIKit
import XCTest

/// Ten taps on the first screen of the App Store app turn Happy Cloud on:
/// the toggle appears in the place Start kept for it, on My computer, and
/// nothing else moves.
@MainActor
final class StartCloudTapsTests: XCTestCase {
    private var kept: Any?

    override func setUp() {
        super.setUp()
        kept = UserDefaults.standard.object(forKey: "happy-cloud")
        UserDefaults.standard.removeObject(forKey: "happy-cloud")
    }

    override func tearDown() {
        UserDefaults.standard.set(kept, forKey: "happy-cloud")
        super.tearDown()
    }

    private static func find(_ id: String, in view: UIView) -> UIView? {
        if view.accessibilityIdentifier == id { return view }
        for subview in view.subviews {
            if let found = find(id, in: subview) { return found }
        }
        return nil
    }

    func testTenTapsTurnHappyCloudOnAndNothingMoves() throws {
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
                                        credentialStore: InMemoryCredentialStore(), storeDirectory: nil)
        let start = StartViewController(context: AppContext(account: account, variant: .production, version: "test"))
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 393, height: 852))
        window.rootViewController = UINavigationController(rootViewController: start)
        window.isHidden = false
        defer { window.isHidden = true }
        start.view.layoutIfNeeded()

        let button = try XCTUnwrap(Self.find("start-button", in: start.view))
        let cloud = try XCTUnwrap(Self.find("start-toggle-cloud", in: start.view))
        var ancestor = cloud.superview
        while let view = ancestor, !(view is ConnectToggle) { ancestor = view.superview }
        let toggle = try XCTUnwrap(ancestor)
        let buttonFrame = button.frame, toggleFrame = toggle.frame
        XCTAssertTrue(toggle.isHidden)
        XCTAssertGreaterThan(toggleFrame.height, 0, "its place is kept")
        XCTAssertEqual(start.way, .computer)

        for _ in 0..<9 { start.tapped() }
        XCTAssertFalse(HappyCloud.isOffered(in: .production), "nine taps do nothing")
        start.tapped()
        XCTAssertTrue(HappyCloud.isOffered(in: .production))
        XCTAssertEqual(UserDefaults.standard.object(forKey: "happy-cloud") as? Bool, true, "kept on the phone")
        XCTAssertFalse(toggle.isHidden)
        XCTAssertEqual(start.way, .computer, "the slides stay")
        start.view.layoutIfNeeded()
        XCTAssertEqual(button.frame, buttonFrame)
        XCTAssertEqual(toggle.frame, toggleFrame)
    }
}
#endif
