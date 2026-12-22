import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
@testable import HappyLayout
import XCTest

final class ArrivalMotionTests: XCTestCase {
    func testSomeoneElsesNewMessagesGrowInStaggered() {
        let rows = [(id: "a", grows: true, known: true), (id: "b", grows: false, known: true), (id: "c", grows: true, known: false),
                    (id: "d", grows: false, known: false), (id: "e", grows: true, known: false)]
        XCTAssertEqual(ArrivalMotion.arrivals(rows), ["c": 0, "e": 0.05])
    }

    func testNothingGrowsOnAFirstPassACatchUpOrAboveTheNewest() {
        func rows(known: Set<Int>) -> [(id: String, grows: Bool, known: Bool)] { (0..<6).map { (id: "\($0)", grows: true, known: known.contains($0)) } }
        XCTAssertEqual(ArrivalMotion.arrivals(rows(known: [])), [:])
        XCTAssertEqual(ArrivalMotion.arrivals(rows(known: [0])), [:], "five at once is a catch-up")
        XCTAssertEqual(ArrivalMotion.arrivals(rows(known: [1, 5])), [:], "older rows paged in above")
    }

    func testItGrowsFromTheFootsLeadingCorner() {
        let size = CGSize(width: 300, height: 80)
        let corner = CGPoint(x: -150, y: 40).applying(ArrivalMotion.startTransform(size: size))
        XCTAssertEqual(corner.x, -150, accuracy: 0.001)
        XCTAssertEqual(corner.y, 40, accuracy: 0.001)
        let top = CGPoint(x: 150, y: -40).applying(ArrivalMotion.startTransform(size: size))
        XCTAssertEqual(top.x, -150 + 300 * 0.86, accuracy: 0.001)
        XCTAssertEqual(top.y, 40 - 80 * 0.86, accuracy: 0.001)
    }

    /// A streaming reply shows its first 30 of 200: it grows from the
    /// foot of what shows, not from the foot of all it will be.
    func testAStreamingReplyGrowsFromTheFootOfWhatShows() {
        let size = CGSize(width: 300, height: 200)
        let shown = CGPoint(x: -150, y: 30 - 100).applying(ArrivalMotion.startTransform(size: size, foot: 30))
        XCTAssertEqual(shown.x, -150, accuracy: 0.001)
        XCTAssertEqual(shown.y, -70, accuracy: 0.001)
    }
}
