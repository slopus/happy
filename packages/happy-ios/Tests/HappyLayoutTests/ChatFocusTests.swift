import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import XCTest
@testable import HappyLayout

final class ChatFocusTests: XCTestCase {
    func testTheMessageStandsInTheMiddleOrAtTheTop() {
        XCTAssertEqual(ChatFocus.top(rowHeight: 100, visibleHeight: 700), 300)
        XCTAssertEqual(ChatFocus.top(rowHeight: 900, visibleHeight: 700), 0)
        XCTAssertEqual(ChatFocus.top(rowHeight: 101, visibleHeight: 700), 300)
    }

    func testTheBandSitsInsideTheRowAndFadesOnce() {
        XCTAssertEqual(ChatFocus.band(in: CGRect(x: 0, y: 0, width: 390, height: 80)), CGRect(x: 6, y: 1, width: 378, height: 78))
        XCTAssertEqual(ChatFocus.glowValues.count, ChatFocus.glowKeyTimes.count)
        XCTAssertEqual(ChatFocus.glowValues.first, 0)
        XCTAssertEqual(ChatFocus.glowValues.last, 0)
    }
}
