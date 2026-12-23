import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import HappyLayout
import XCTest

final class SquareCropLayoutTests: XCTestCase {
    /// An iPhone 17 Pro: the window as wide as the screen less its insets,
    /// in the middle of the room above Cancel and Choose.
    func testTheWindowOnAPhone() {
        let layout = SquareCropLayout(size: CGSize(width: 402, height: 874), safe: LayoutInsets(top: 62, bottom: 34))
        XCTAssertEqual(layout.window, CGRect(x: 16, y: 240, width: 370, height: 370))
        XCTAssertEqual(layout.cancel, CGRect(x: 16, y: 784, width: 96, height: 44))
        XCTAssertEqual(layout.choose, CGRect(x: 290, y: 784, width: 96, height: 44))
    }

    /// Sideways the height decides, and the sides keep off the notch.
    func testSideways() {
        let layout = SquareCropLayout(size: CGSize(width: 874, height: 402), safe: LayoutInsets(left: 62, bottom: 21, right: 62))
        XCTAssertEqual(layout.window, CGRect(x: 289, y: 16, width: 297, height: 297))
        XCTAssertEqual(layout.cancel.minX, 78)
        XCTAssertEqual(layout.choose.maxX, 796)
    }

    func testOnlyAPictureThatIsNotSquareIsCropped() {
        XCTAssertTrue(SquareCrop.isSquare(CGSize(width: 800, height: 800)))
        XCTAssertTrue(SquareCrop.isSquare(CGSize(width: 800.2, height: 799.9)))
        XCTAssertFalse(SquareCrop.isSquare(CGSize(width: 1200, height: 800)))
    }

    /// A 1200×800 picture in a 400 window starts covering it, centred: its
    /// middle 800 square.
    func testItStartsCoveringTheWindowInTheMiddle() {
        let size = CGSize(width: 1200, height: 800)
        XCTAssertEqual(SquareCrop.coverZoom(size, side: 400), 0.5)
        let offset = SquareCrop.centred(size, side: 400)
        XCTAssertEqual(offset, CGPoint(x: 100, y: 0))
        XCTAssertEqual(SquareCrop.visible(size, side: 400, zoom: 0.5, offset: offset), CGRect(x: 200, y: 0, width: 800, height: 800))
    }

    /// Pinched in twice as far and panned: a 400 square from where the
    /// window stands; never past the picture's edges.
    func testPinchedAndPanned() {
        let size = CGSize(width: 1200, height: 800)
        XCTAssertEqual(SquareCrop.visible(size, side: 400, zoom: 1, offset: CGPoint(x: 700, y: 300)), CGRect(x: 700, y: 300, width: 400, height: 400))
        XCTAssertEqual(SquareCrop.visible(size, side: 400, zoom: 1, offset: CGPoint(x: 900, y: -20)), CGRect(x: 800, y: 0, width: 400, height: 400))
        // Zoomed out past covering, it still takes a square inside the picture.
        XCTAssertEqual(SquareCrop.visible(size, side: 400, zoom: 0.25, offset: .zero), CGRect(x: 0, y: 0, width: 800, height: 800))
    }

    func testWhatIsSentIsAtMost1024() {
        XCTAssertEqual(SquareCrop.output(800), 800)
        XCTAssertEqual(SquareCrop.output(3024), 1024)
        XCTAssertEqual(SquareCrop.output(0.4), 1)
    }
}
