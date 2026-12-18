import Foundation
import HappyLayout
import XCTest

final class PersonalBrowserLayoutTests: XCTestCase {
    /// iPhone 17 Pro in portrait: header to 116, toolbar from 790 (84 from the bottom).
    private let phone = CGSize(width: 402, height: 874)
    private let insets = LayoutInsets(top: 116, bottom: 84)

    func testThePhoneDrivingFillsTheAreaExactly() {
        // The phone's own viewport comes back as the page's size.
        let result = PersonalBrowserLayout(size: phone, insets: insets, pageSize: CGSize(width: 402, height: 674), banner: nil)
        XCTAssertEqual(result.area, CGRect(x: 0, y: 116, width: 402, height: 674))
        XCTAssertEqual(result.page, CGRect(x: 0, y: 116, width: 402, height: 674))
        XCTAssertEqual(result.state, result.area)
        XCTAssertEqual(result.banner, CGRect(x: 201, y: 116, width: 0, height: 0))
    }

    func testBeforeAFrameThePageIsTheArea() {
        let result = PersonalBrowserLayout(size: phone, insets: insets, pageSize: nil, banner: nil)
        XCTAssertEqual(result.page, CGRect(x: 0, y: 116, width: 402, height: 674))
        let zero = PersonalBrowserLayout(size: phone, insets: insets, pageSize: CGSize(width: 0, height: 800), banner: nil)
        XCTAssertEqual(zero.page, zero.area)
    }

    func testAWideComputerIsLetterboxedAndCentred() {
        // The Mac drives at 1200 × 800: scaled by 402 / 1200 = 0.335 to 402 × 268.
        let result = PersonalBrowserLayout(size: phone, insets: insets, pageSize: CGSize(width: 1200, height: 800), banner: CGSize(width: 300, height: 44))
        XCTAssertEqual(result.page, CGRect(x: 0, y: 319, width: 402, height: 268))
        XCTAssertEqual(result.keyInput, CGRect(x: 0, y: 319, width: 1, height: 1))
        // The note floats 8 below the header, centred, over the letterbox.
        XCTAssertEqual(result.banner, CGRect(x: 51, y: 124, width: 300, height: 44))
        // It is measured at the area less 8 a side.
        XCTAssertEqual(result.bannerRoom, 386)
        // The address takes the bar but for the back button's room at both ends.
        XCTAssertEqual(PersonalBrowserLayout.addressWidth(bar: 402), 266)
        XCTAssertEqual(PersonalBrowserLayout.addressWidth(bar: 100), 0)
    }

    func testATallerPageIsPillarboxed() {
        let result = PersonalBrowserLayout(size: phone, insets: insets, pageSize: CGSize(width: 337, height: 1348), banner: nil)
        // Scaled by 674 / 1348 = 0.5 to 168.5 × 674.
        XCTAssertEqual(result.page, CGRect(x: 116.75, y: 116, width: 168.5, height: 674))
    }

    func testTheKeyboardAndTheSidesShrinkTheArea() {
        // Landscape with the island's side insets, the keyboard 220 high.
        let landscape = PersonalBrowserLayout(size: CGSize(width: 874, height: 402), insets: LayoutInsets(top: 68, left: 62, bottom: 220, right: 62),
                                              pageSize: CGSize(width: 750, height: 114), banner: CGSize(width: 900, height: 44))
        XCTAssertEqual(landscape.area, CGRect(x: 62, y: 68, width: 750, height: 114))
        XCTAssertEqual(landscape.page, landscape.area)
        // A note wider than the area keeps 8 from each side.
        XCTAssertEqual(landscape.banner, CGRect(x: 70, y: 76, width: 734, height: 44))
    }

    func testDegenerateSizesNeverGoNegative() {
        let result = PersonalBrowserLayout(size: CGSize(width: 100, height: 50), insets: LayoutInsets(top: 80, bottom: 30), pageSize: CGSize(width: 10, height: 10), banner: CGSize(width: 40, height: 44))
        XCTAssertEqual(result.area, CGRect(x: 0, y: 50, width: 100, height: 0))
        XCTAssertEqual(result.page, result.area)
        XCTAssertEqual(result.banner, CGRect(x: 30, y: 58, width: 40, height: 44))
    }

    func testViewportIsTheAreaInWholePointsWithinTheDaemonsRange() {
        XCTAssertEqual(PersonalBrowserLayout.viewport(area: CGSize(width: 402, height: 674), scale: 3).map { [$0.width, $0.height] }, [402, 674])
        XCTAssertEqual(PersonalBrowserLayout.viewport(area: CGSize(width: 402, height: 674), scale: 3)?.scale, 3)
        XCTAssertEqual(PersonalBrowserLayout.viewport(area: CGSize(width: 375.5, height: 553.9), scale: 2).map { [$0.width, $0.height] }, [375, 553])
        // The keyboard can leave less than the daemon takes.
        XCTAssertEqual(PersonalBrowserLayout.viewport(area: CGSize(width: 874, height: 60), scale: 3).map { [$0.width, $0.height] }, [874, 100])
        XCTAssertEqual(PersonalBrowserLayout.viewport(area: CGSize(width: 9000, height: 5000), scale: 6).map { [Double($0.width), Double($0.height), $0.scale] }, [7680, 4320, 4])
        XCTAssertNil(PersonalBrowserLayout.viewport(area: CGSize(width: 0, height: 674), scale: 3))
        XCTAssertNil(PersonalBrowserLayout.viewport(area: CGSize(width: 402, height: 674), scale: 0))
    }

    func testTouchesMapByThePicturesRectangle() {
        let page = CGRect(x: 0, y: 319, width: 402, height: 268)
        let center = PersonalBrowserLayout.framePoint(CGPoint(x: 201, y: 453), page: page)
        XCTAssertEqual(center?.x, 0.5)
        XCTAssertEqual(center?.y, 0.5)
        let corner = PersonalBrowserLayout.framePoint(CGPoint(x: 0, y: 319), page: page)
        XCTAssertEqual(corner?.x, 0)
        XCTAssertEqual(corner?.y, 0)
        // In the letterbox: nothing, unless a drag is held to the edge.
        XCTAssertNil(PersonalBrowserLayout.framePoint(CGPoint(x: 201, y: 200), page: page))
        let held = PersonalBrowserLayout.framePoint(CGPoint(x: 500, y: 200), page: page, clamped: true)
        XCTAssertEqual(held?.x, 1)
        XCTAssertEqual(held?.y, 0)
        XCTAssertNil(PersonalBrowserLayout.framePoint(.zero, page: .zero))
    }

    func testAFingersTravelScrollsTheOtherWayInCSSPixels() {
        // Driving: a point is a CSS pixel.
        let own = PersonalBrowserLayout.scrollDelta(CGPoint(x: 0, y: -120), page: CGRect(x: 0, y: 116, width: 402, height: 674), pageSize: CGSize(width: 402, height: 674))
        XCTAssertEqual(own.x, 0)
        XCTAssertEqual(own.y, 120)
        // The Mac's 1200-wide page shown 402 wide: a point is 1200 / 402 of them.
        let mac = PersonalBrowserLayout.scrollDelta(CGPoint(x: 67, y: 134), page: CGRect(x: 0, y: 319, width: 402, height: 268), pageSize: CGSize(width: 1200, height: 800))
        XCTAssertEqual(mac.x, -200, accuracy: 1e-9)
        XCTAssertEqual(mac.y, -400, accuracy: 1e-9)
        let none = PersonalBrowserLayout.scrollDelta(CGPoint(x: 5, y: 5), page: .zero, pageSize: CGSize(width: 1, height: 1))
        XCTAssertEqual(none.x, 0)
        XCTAssertEqual(none.y, 0)
    }

    func testAFlingSlowsAsAScrollViewsDoesAndStops() {
        var momentum = PersonalBrowserMomentum(velocity: CGPoint(x: 0, y: -1000))
        // 16 ms at 0.998 a millisecond: 0.998¹⁶ of the speed is left, and
        // the step covers (1 − 0.998¹⁶) / (−ln 0.998) ms of the start speed.
        let first = momentum.step(0.016)
        XCTAssertEqual(first?.x, 0)
        XCTAssertEqual(Double(first?.y ?? 0), -1000 * (1 - pow(0.998, 16)) / -log(0.998) / 1000, accuracy: 1e-9)
        XCTAssertEqual(Double(first?.y ?? 0), -15.746, accuracy: 0.001)
        XCTAssertEqual(Double(momentum.velocity.y), -1000 * pow(0.998, 16), accuracy: 1e-9)
        // Steps add up to less than the whole glide, 1000 / (−1000 ln 0.998) ≈ 499.5 points.
        var total = Double(first?.y ?? 0)
        var steps = 1
        while let step = momentum.step(1.0 / 120) { total += Double(step.y); steps += 1 }
        XCTAssertFalse(momentum.moving)
        XCTAssertEqual(total, -(1000 - 30) / (-1000 * log(0.998)), accuracy: 0.5)
        XCTAssertLessThan(steps, 300)
        XCTAssertNil(momentum.step(0.016), "stopped stays stopped")
        var slow = PersonalBrowserMomentum(velocity: CGPoint(x: 20, y: 20))
        XCTAssertNil(slow.step(0.016), "a lift slower than 30 points a second doesn't glide")
    }

    func testBannerWithAButton() {
        let text = Measurable { _ in CGSize(width: 160, height: 20) }
        let result = PersonalBrowserBannerLayout(maxWidth: 386, text: text, button: CGSize(width: 110, height: 32))
        XCTAssertEqual(result.size, CGSize(width: 314, height: 44))
        XCTAssertEqual(result.text, CGRect(x: 16, y: 12, width: 160, height: 20))
        XCTAssertEqual(result.button, CGRect(x: 188, y: 6, width: 110, height: 32))
    }

    func testBannerWithoutAButtonWrapsInItsWidth() {
        // Words wider than the room wrap to two lines.
        let text = Measurable { width in width < 400 ? CGSize(width: width, height: 40) : CGSize(width: 400, height: 20) }
        let result = PersonalBrowserBannerLayout(maxWidth: 386, text: text, button: nil)
        XCTAssertEqual(result.size, CGSize(width: 386, height: 60))
        XCTAssertEqual(result.text, CGRect(x: 16, y: 10, width: 354, height: 40))
        XCTAssertEqual(result.button, CGRect(x: 370, y: 30, width: 0, height: 0))
    }
}
