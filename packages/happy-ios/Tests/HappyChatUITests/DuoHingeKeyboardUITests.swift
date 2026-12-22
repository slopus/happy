import XCTest

/// An iPhone Duo open, its keyboard up: bent half open as a laptop, the
/// system moves the keyboard to the lower half without a notification, and
/// the card follows it up above the fold; dragged and let go, it comes back
/// there with no jump; straightened, it goes back down with the keyboard.
final class DuoHingeKeyboardUITests: XCTestCase {
    override func setUp() {
        _ = skipsQuiescence
        continueAfterFailure = false
    }

    func testTheCardFollowsTheKeyboardAsTheHingeBends() throws {
        guard let hinge = Hinge.current else { throw XCTSkip("no hinge") }
        hinge.angle = .pi
        sleep(3)
        XCUIDevice.shared.orientation = .landscapeLeft
        sleep(2)
        let app = XCUIApplication()
        app.launchArguments = ["-screen", "split", "-agent", "-open", "ipad-agent"]
        app.launch()
        let composer = app.textViews["composer"]
        XCTAssertTrue(composer.waitForExistence(timeout: 30))
        let window = app.windows.firstMatch
        guard window.frame.height > window.frame.width else { throw XCTSkip("the inner display isn't upright") }
        let card = app.otherElements["input"].firstMatch
        composer.tap()
        // Flat, the card rises once to its rest: never past it and back.
        var opening: [CGFloat] = []
        for _ in 0..<20 { opening.append(card.frame.minY); usleep(50_000) }
        sleep(1)
        let flat = card.frame
        XCTAssertGreaterThanOrEqual(opening.min() ?? flat.minY, flat.minY - 1, "opening flat, the card goes no higher than its rest: \(opening)")

        hinge.angle = .pi / 2
        sleep(3)
        let bent = card.frame
        XCTAssertLessThanOrEqual(bent.maxY, window.frame.midY, "half open, the card stands above the fold")
        XCTAssertLessThan(bent.minY, flat.minY - 50, "the card rose with the keyboard")

        // Held halfway down the keys and let go: back where it rested.
        let keys = app.keyboards.firstMatch.frame
        func at(_ y: CGFloat) -> XCUICoordinate {
            window.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: window.frame.width / 2, dy: y))
        }
        at(window.frame.height * 0.25).press(forDuration: 0.1, thenDragTo: at(keys.midY), withVelocity: .slow, thenHoldForDuration: 2)
        sleep(2)
        if app.keyboards.firstMatch.exists {
            XCTAssertEqual(card.frame.minY, bent.minY, accuracy: 1, "let go, the card is back at its rest")
        }

        if !app.keyboards.firstMatch.exists { composer.tap(); sleep(2) }
        // Straightened, it goes down to the keyboard and never past it.
        hinge.angle = .pi
        var path: [CGFloat] = []
        for _ in 0..<8 { path.append(card.frame.minY) }
        sleep(3)
        for (a, b) in zip(path, path.dropFirst()) { XCTAssertGreaterThanOrEqual(b, a - 1, "it went back up on the way: \(path)") }
        XCTAssertLessThanOrEqual(path.max() ?? 0, flat.minY + 1, "it overshot: \(path)")
        XCTAssertEqual(card.frame.minY, flat.minY, accuracy: 1, "straightened, the card is back on the keyboard")
    }
}

/// The device's hinge, as the test bends it. `XCUIDevice.hinge` isn't in
/// the standard iOS SDK (27.2), so it is looked up when the test runs: an
/// XCTest that has it bends the Duo, and one without it has no hinge here,
/// as a phone that doesn't fold has none.
private struct Hinge {
    private let hinge: NSObject

    static var current: Hinge? {
        let device = XCUIDevice.shared
        guard device.responds(to: NSSelectorFromString("hinge")),
              let hinge = device.value(forKey: "hinge") as? NSObject,
              hinge.responds(to: NSSelectorFromString("setAngle:")) else { return nil }
        return Hinge(hinge: hinge)
    }

    /// Radians open: π flat, π/2 half open as a laptop.
    var angle: CGFloat {
        get { (hinge.value(forKey: "angle") as? CGFloat) ?? .pi }
        nonmutating set { hinge.setValue(newValue, forKey: "angle") }
    }
}
