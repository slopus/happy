#if canImport(UIKit)
import HappyCore
import HappyLayout
@testable import HappyUI
import UIKit
import XCTest

/// Open Happy on your computer, the pairing's Link your computer, and
/// Continue setup on your computer (a pairing's and a server's) read as
/// one: the same still TV in the same square, and the title starting at
/// the same place in the same type.
@MainActor
final class TVAlignmentTests: XCTestCase {
    private var windows: [UIWindow] = []

    override func tearDown() {
        for window in windows { window.isHidden = true }
        windows = []
        super.tearDown()
    }

    private func show(_ root: UIViewController, size: CGSize) -> UIWindow {
        let window = UIWindow(frame: CGRect(origin: .zero, size: size))
        window.rootViewController = root
        window.makeKeyAndVisible()
        windows.append(window)
        root.view.layoutIfNeeded()
        return window
    }

    private func settle(_ view: UIView) {
        for _ in 0..<3 {
            view.setNeedsLayout()
            view.layoutIfNeeded()
            RunLoop.main.run(until: Date().addingTimeInterval(0.05))
        }
    }

    /// The same square, to within the screen's pixels each is snapped to.
    private func same(_ frame: CGRect, _ reference: CGRect, _ message: String, line: UInt = #line) {
        for (a, b) in [(frame.minX, reference.minX), (frame.minY, reference.minY), (frame.width, reference.width), (frame.height, reference.height)] {
            XCTAssertEqual(a, b, accuracy: 0.5, message, line: line)
        }
    }

    func testTheTVAndTitleStayPutFromTheScanStepToTheWaits() throws {
        LegacyFonts.registerBundledFonts()
        let context = AppContext(account: AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil), variant: .development, version: "test")
        for size in [CGSize(width: 402, height: 874), CGSize(width: 375, height: 667)] {
            let install = InstallDesktopViewController(context: context, kind: .local)
            let installStack = UINavigationController(rootViewController: UIViewController())
            installStack.pushViewController(install, animated: false)
            _ = show(installStack, size: size)
            settle(install.view)
            let reference = try XCTUnwrap(install.layout)

            let pairingStack = AgentPairingPreview.make(context: context, stage: "asking")
            _ = show(pairingStack, size: size)
            let pairing = try XCTUnwrap(pairingStack.topViewController?.view as? AgentPairingView)
            settle(pairing)
            same(pairing.art.frame, reference.art, "\(size)")
            XCTAssertEqual(pairing.titleLabel.frame.minY, reference.title.minY, accuracy: 0.5)
            XCTAssertEqual(pairing.titleLabel.string, "Link your computer")
            XCTAssertEqual(pairing.titleLabel.style, TextStyles.startSlideTitle, "the reference title's type")
            XCTAssertNil(pairingStack.topViewController?.title, "no Connect Happy Agent over it")
            XCTAssertEqual(pairing.heading.frame.minY, pairing.titleLabel.frame.maxY + 4, accuracy: 0.5, "the computer's name right under")
            XCTAssertFalse(pairing.art.isAccessibilityElement)
            XCTAssertFalse(pairing.art.isUserInteractionEnabled)
            XCTAssertEqual(pairing.art.progress, 1, accuracy: 0.001)

            for server in [nil, "@acme"] as [String?] {
                let wait = OnboardingNoticeViewController.setupWait(context: context, server: server)
                let waitStack = UINavigationController(rootViewController: wait)
                _ = show(waitStack, size: size)
                settle(wait.view)
                let art = try XCTUnwrap(wait.art)
                same(art.frame, reference.art, "\(size) server: \(server ?? "none")")
                XCTAssertEqual(wait.titleLabel.frame.minY, reference.title.minY, accuracy: 0.5)
                XCTAssertEqual(wait.titleLabel.style, TextStyles.startSlideTitle)
                XCTAssertEqual(art.progress, 1, accuracy: 0.001, "still")
                XCTAssertFalse(wait.secondary?.isHidden ?? true)
            }
        }
    }
}
#endif
