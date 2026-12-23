#if canImport(CoreGraphics)
import CoreGraphics
#endif
import HappyLayout
import XCTest

/// An automaton's canvas: 24-point units around the card at the origin,
/// arrows' routes between border points, and the camera's fit and focus.
final class AutomatonCanvasLayoutTests: XCTestCase {
    func testTheCardAndAWidgetOnTheGrid() {
        XCTAssertEqual(AutomatonCanvasLayout.frame(AutomatonCanvasLayout.base), CGRect(x: 0, y: 0, width: 288, height: 384))
        XCTAssertEqual(AutomatonCanvasLayout.frame(CanvasGridRect(x: -14, y: 2, w: 10, h: 6)), CGRect(x: -336, y: 48, width: 240, height: 144))
        XCTAssertEqual(AutomatonCanvasLayout.bounds([CanvasGridRect(x: 14, y: -4, w: 10, h: 8)]), CGRect(x: 0, y: -96, width: 576, height: 480))
    }

    func testAnchorsSitOnBorderGridPoints() {
        let rect = CanvasGridRect(x: 2, y: 1, w: 4, h: 3)
        XCTAssertEqual(AutomatonCanvasLayout.anchor(rect, side: .top, index: 1), CGPoint(x: 72, y: 24))
        XCTAssertEqual(AutomatonCanvasLayout.anchor(rect, side: .bottom, index: 4), CGPoint(x: 144, y: 96))
        XCTAssertEqual(AutomatonCanvasLayout.anchor(rect, side: .left, index: 2), CGPoint(x: 48, y: 72))
        XCTAssertEqual(AutomatonCanvasLayout.anchor(rect, side: .right, index: 0), CGPoint(x: 144, y: 24))
    }

    func testAStraightArrow() {
        let route = AutomatonCanvasLayout.route(.straight, from: CGPoint(x: 0, y: 0), fromSide: .right, to: CGPoint(x: 100, y: 0), toSide: .left)
        XCTAssertEqual(route.segments, [.line(CGPoint(x: 100, y: 0))])
        XCTAssertEqual(route.middle, CGPoint(x: 50, y: 0))
        XCTAssertEqual(route.endDirection, CGPoint(x: 1, y: 0))
        XCTAssertEqual(route.startDirection, CGPoint(x: -1, y: 0))
    }

    /// Out of the right side 24, across at the middle, into the left side
    /// from 24 out: desktop's six points.
    func testAnElbowLeavesAndArrivesSquare() {
        let route = AutomatonCanvasLayout.route(.elbow, from: CGPoint(x: 288, y: 96), fromSide: .right, to: CGPoint(x: 432, y: 192), toSide: .left)
        XCTAssertEqual(route.segments, [.line(CGPoint(x: 312, y: 96)), .line(CGPoint(x: 360, y: 96)), .line(CGPoint(x: 360, y: 192)),
                                        .line(CGPoint(x: 408, y: 192)), .line(CGPoint(x: 432, y: 192))])
        XCTAssertEqual(route.middle, CGPoint(x: 360, y: 144))
        XCTAssertEqual(route.endDirection, CGPoint(x: 1, y: 0), "into the left side")
    }

    func testACurveReachesAlongItsSides() {
        let route = AutomatonCanvasLayout.route(.curved, from: CGPoint(x: 0, y: 0), fromSide: .bottom, to: CGPoint(x: 0, y: 300), toSide: .top)
        XCTAssertEqual(route.segments, [.curve(CGPoint(x: 0, y: 120), CGPoint(x: 0, y: 180), CGPoint(x: 0, y: 300))])
        XCTAssertEqual(route.middle, CGPoint(x: 0, y: 150))
        XCTAssertEqual(route.end, CGPoint(x: 0, y: 300))
    }

    func testHeadsDashesAndTheGrid() {
        XCTAssertEqual(AutomatonCanvasLayout.head(tip: CGPoint(x: 10, y: 0), direction: CGPoint(x: 1, y: 0), width: 2),
                       [CGPoint(x: 10, y: 0), CGPoint(x: 0, y: 5), CGPoint(x: 0, y: -5)])
        XCTAssertEqual(AutomatonCanvasLayout.dashes(.solid, width: 2), [])
        XCTAssertEqual(AutomatonCanvasLayout.dashes(.dashed, width: 2), [8, 6])
        XCTAssertEqual(AutomatonCanvasLayout.dashes(.dotted, width: 2), [0.01, 6])
        XCTAssertEqual(AutomatonCanvasLayout.gridPitch(scale: 1), 24)
        XCTAssertEqual(AutomatonCanvasLayout.gridPitch(scale: 0.25), 48, "dots never crowd under 12 points")
        XCTAssertEqual(AutomatonCanvasLayout.gridPitch(scale: 0.1), 192)
    }

    /// Fitting the card alone on a 402 × 874 phone under a 116 bar: at
    /// 100% it fits, so it is centred there.
    func testFittingCentresAndNeverZoomsIn() {
        let camera = CanvasCamera.fitting([], in: CGSize(width: 402, height: 874), insets: LayoutInsets(top: 116, bottom: 34))
        XCTAssertEqual(camera.scale, 1)
        XCTAssertEqual(camera.screen(CGPoint(x: 144, y: 192)), CGPoint(x: 201, y: 478), "the card's centre at the room's")
    }

    /// Wide content zooms out to fit, with 24 to spare at each side.
    func testFittingWideContentZoomsOut() {
        let camera = CanvasCamera.fitting([CanvasGridRect(x: 20, y: 0, w: 12, h: 16)], in: CGSize(width: 402, height: 874))
        XCTAssertEqual(camera.scale, 354.0 / 768.0, accuracy: 0.0001)
        let shown = camera.screen(AutomatonCanvasLayout.bounds([CanvasGridRect(x: 20, y: 0, w: 12, h: 16)]))
        XCTAssertEqual(shown.minX, 24, accuracy: 0.001)
        XCTAssertEqual(shown.maxX, 378, accuracy: 0.001)
    }

    func testAPinchKeepsItsPointStill() {
        let camera = CanvasCamera(scale: 1, offset: CGPoint(x: 10, y: 20))
        let zoomed = camera.zoomed(by: 2, around: CGPoint(x: 110, y: 120))
        XCTAssertEqual(zoomed.scale, 2)
        XCTAssertEqual(zoomed.screen(CGPoint(x: 100, y: 100)), CGPoint(x: 110, y: 120))
        XCTAssertEqual(camera.zoomed(by: 100, around: .zero).scale, AutomatonCanvasLayout.maxScale)
        XCTAssertEqual(camera.zoomed(by: 0.001, around: .zero).scale, AutomatonCanvasLayout.minScale)
        XCTAssertEqual(camera.panned(by: CGPoint(x: 5, y: -5)).offset, CGPoint(x: 15, y: 15))
        XCTAssertEqual(camera.visible(CGSize(width: 100, height: 50)), CGRect(x: -10, y: -20, width: 100, height: 50))
    }
}
