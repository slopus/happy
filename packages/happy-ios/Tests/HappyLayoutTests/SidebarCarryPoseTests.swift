import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
@testable import HappyLayout
import XCTest

/// The carried picture's forms, and the way from one to the next.
final class SidebarCarryPoseTests: XCTestCase {
    private let row = SidebarCarryPose.Lifted(box: CGRect(x: 16, y: 300, width: 358, height: 48), grab: CGPoint(x: 179, y: 12), radius: 24, mark: CGPoint(x: 31, y: 24), chip: 180)

    private func held(_ shape: SidebarLandingLayout.Shape, _ x: CGFloat, _ y: CGFloat, _ offered: SidebarLandingLayout.Offered? = nil) -> SidebarCarryPose {
        SidebarCarryPose.held(row, shape: shape, finger: CGPoint(x: x, y: y), offered: offered, width: 390)
    }

    func testARowInTheHandIsWhereItWasLifted() {
        let pose = held(.whole, 195, 312)
        XCTAssertEqual(pose.frame, row.box)
        XCTAssertEqual(pose.whole, 1)
        XCTAssertEqual(pose.title, 0)
        XCTAssertEqual(SidebarCarryPose.middle(row, finger: 312), 324)
    }

    func testAShortRowKeepsUnderTheFingerAndClearOfTheForms() {
        XCTAssertEqual(held(.chip, 195, 312).frame, CGRect(x: 105, y: 300, width: 180, height: 48), "taken at its middle: held at its middle")
        XCTAssertEqual(held(.chip, 20, 312).frame.minX, 8)
        let offered = SidebarLandingLayout.Offered(frame: CGRect(x: 186, y: 100, width: 188, height: 64), forms: [
            .init(shape: .icon, apart: false, frame: CGRect(x: 192, y: 106, width: 52, height: 52)), .init(shape: .avatar, apart: false, frame: CGRect(x: 248, y: 106, width: 64, height: 52)),
        ], over: nil)
        XCTAssertEqual(held(.chip, 195, 120, offered).frame, CGRect(x: 8, y: 108, width: 170, height: 48), "8 before them, as wide as there is room")
        var over = offered
        over.over = 1
        let large = held(.avatar, 260, 120, over)
        XCTAssertEqual(large.frame, CGRect(x: 248, y: 106, width: 64, height: 52), "on a form, in its place")
        XCTAssertEqual(large.mark, CGPoint(x: 32, y: 26))
        XCTAssertEqual(large.markSide, 44)
        XCTAssertEqual(large.name, 0, "no room for its name")
    }

    func testTilesStandAsTheirGridsDo() {
        let icon = held(.icon, 195, 312)
        XCTAssertEqual(icon.frame, CGRect(x: 169, y: 298, width: 52, height: 52))
        XCTAssertEqual(icon.mark, CGPoint(x: 26, y: 26))
        let avatar = held(.avatar, 195, 312)
        XCTAssertEqual(avatar.size, CGSize(width: 84, height: 84))
        XCTAssertEqual(avatar.mark, CGPoint(x: 42, y: 32), "as a large tile's")
        XCTAssertEqual(avatar.nameFrame, CGRect(x: 6, y: 60, width: 72, height: 16))
        let tile = CGRect(x: 0, y: 0, width: 114, height: 84)
        XCTAssertEqual(SidebarCarryPose.tile(center: .zero, size: tile.size, avatar: true).nameFrame, SidebarTilesLayout.name(in: tile))
    }

    func testNothingPalesBetweenTwoFormsAndTwoNamesNeverMeet() {
        let whole = held(.whole, 195, 312), chip = held(.chip, 195, 312), avatar = held(.avatar, 195, 312)
        func between(_ one: SidebarCarryPose, _ two: SidebarCarryPose, _ part: CGFloat) -> SidebarCarryPose { one + (two - one) * part }
        for step in 1..<20 {
            let part = CGFloat(step) / 20
            let shrinking = between(whole, chip, part)
            XCTAssertEqual(shrinking.markShown, 1)
            XCTAssertGreaterThan(1 - (1 - shrinking.whole) * (1 - shrinking.titleShown), 0.95, "the words pale at \(part)")
            let turning = between(avatar, chip, part)
            XCTAssertEqual(min(turning.nameShown, turning.titleShown), 0, "both names at \(part)")
        }
        XCTAssertEqual([whole.markShown, whole.titleShown, chip.titleShown, avatar.nameShown, avatar.titleShown], [0, 0, 1, 1, 0])
    }

    /// From one form to the next with the finger still moving: no step of
    /// it is longer than the last, and it ends exactly under the finger.
    func testItGlidesBetweenFormsAndNeverJumps() {
        var motion = SidebarCarryMotion(held(.whole, 195, 312))
        motion.go(held(.whole, 195, 280), gliding: false)
        XCTAssertEqual(motion.shown.center.y, 292, "it follows exactly")
        motion.go(held(.chip, 195, 278), gliding: true)
        XCTAssertEqual(motion.shown.size.width, 358, accuracy: 0.001, "it starts where it stood")
        XCTAssertEqual(motion.shown.center.y, 292, accuracy: 0.001)
        var last = motion.shown, steps: [CGFloat] = []
        for frame in 1...40 {
            motion.step(1 / 60)
            motion.go(held(.chip, 195, 278 - CGFloat(frame)), gliding: false)
            steps.append(last.size.width - motion.shown.size.width)
            last = motion.shown
        }
        // It starts softly, speeds up once and slows down once.
        XCTAssertLessThan(steps[0], 0.12 * 358)
        let fastest = steps.firstIndex(of: steps.max() ?? 0) ?? 0
        XCTAssertLessThanOrEqual(fastest, 3)
        for (one, next) in zip(steps[fastest...], steps[fastest...].dropFirst()) { XCTAssertLessThanOrEqual(next, one + 0.1) }
        XCTAssertGreaterThanOrEqual(steps.min() ?? -1, 0, "never back")
        XCTAssertFalse(motion.gliding)
        XCTAssertEqual(motion.shown, held(.chip, 195, 238))
    }
}
