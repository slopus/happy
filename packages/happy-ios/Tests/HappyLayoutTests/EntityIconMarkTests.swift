import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import HappyLayout
import XCTest

final class EntityIconMarkTests: XCTestCase {
    /// Two thirds of the tile, in its middle: a row's 30, a pinned tile's
    /// 28 and an avatar tile's 44, a header's 88.
    func testTheIconIsTwoThirdsOfItsTile() {
        XCTAssertEqual(EntityIconMark.icon(in: CGRect(x: 16, y: 7, width: 30, height: 30)), CGRect(x: 21, y: 12, width: 20, height: 20))
        XCTAssertEqual(EntityIconMark.icon(in: CGRect(x: 0, y: 0, width: 28, height: 28)), CGRect(x: 5, y: 5, width: 19, height: 19))
        XCTAssertEqual(EntityIconMark.icon(in: CGRect(x: 0, y: 0, width: 44, height: 44)), CGRect(x: 8, y: 8, width: 29, height: 29))
        XCTAssertEqual(EntityIconMark.icon(in: CGRect(x: 0, y: 0, width: 88, height: 88)), CGRect(x: 15, y: 15, width: 59, height: 59))
    }
}
