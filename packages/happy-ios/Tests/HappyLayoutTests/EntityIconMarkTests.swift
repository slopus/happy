import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import HappyLayout
import XCTest

final class EntityIconMarkTests: XCTestCase {
    /// The whole tile: the server bakes the icon's margin into its picture.
    /// A row's 30, a pinned tile's 28, an avatar tile's 44 and a header's 88.
    func testTheIconFillsItsTile() {
        XCTAssertEqual(EntityIconMark.icon(in: CGRect(x: 16, y: 7, width: 30, height: 30)), CGRect(x: 16, y: 7, width: 30, height: 30))
        XCTAssertEqual(EntityIconMark.icon(in: CGRect(x: 0, y: 0, width: 28, height: 28)), CGRect(x: 0, y: 0, width: 28, height: 28))
        XCTAssertEqual(EntityIconMark.icon(in: CGRect(x: 0, y: 0, width: 44, height: 44)), CGRect(x: 0, y: 0, width: 44, height: 44))
        XCTAssertEqual(EntityIconMark.icon(in: CGRect(x: 2, y: 3, width: 88, height: 88)), CGRect(x: 2, y: 3, width: 88, height: 88))
    }
}
