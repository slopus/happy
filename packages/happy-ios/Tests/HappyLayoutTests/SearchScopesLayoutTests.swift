import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
@testable import HappyLayout
import XCTest

/// Exact frames for search's scope bar: pinned under the bar's foot, 16 in
/// from each side, the list cut under it, and a control too wide for its
/// room scrolling sideways rather than squeezed.
final class SearchScopesLayoutTests: XCTestCase {
    func testTheControlFillsThePhonesWidthUnderTheBar() {
        let layout = SearchScopesLayout(width: 402, top: 126, control: CGSize(width: 300, height: 32))
        XCTAssertEqual(layout.bar, rect(0, 134, 402, 32))
        XCTAssertEqual(layout.control, rect(16, 0, 370, 32))
        XCTAssertEqual(layout.contentWidth, 402)
        XCTAssertEqual(layout.listTop, 174)
    }

    func testAControlWiderThanItsRoomScrollsSideways() {
        // A 320 sidebar: 288 of room for a control that wants 341.4.
        let layout = SearchScopesLayout(width: 320, top: 86, control: CGSize(width: 341.4, height: 32))
        XCTAssertEqual(layout.bar, rect(0, 94, 320, 32))
        XCTAssertEqual(layout.control, rect(16, 0, 342, 32))
        XCTAssertEqual(layout.contentWidth, 374)
        XCTAssertEqual(layout.listTop, 134)
    }

    func testTheListStartsUnderTheScopes() {
        let nothing = text("Nothing found", lineHeight: 22)
        let layout = SearchLayout(size: CGSize(width: 402, height: 874), contentTop: 126, safeBottom: 34, keyboardTop: 538, nothingFound: nothing,
                                  scopes: CGSize(width: 300, height: 32))
        XCTAssertEqual(layout.scopes?.bar, rect(0, 134, 402, 32))
        XCTAssertEqual(layout.list, rect(0, 174, 402, 700))
        XCTAssertEqual(layout.listTop, 0)
        // The keyboard's room is still from the screen's foot, which is the list's.
        XCTAssertEqual(layout.listBottom, 336)
        // The capsule 32 under where the list starts.
        XCTAssertEqual(layout.nothingFound, rect(149, 206, 104, 22))
        XCTAssertEqual(layout.nothingFoundPill, rect(135, 198, 132, 38))
    }

    func testWithoutScopesTheListIsTheWholeResults() {
        let nothing = text("Nothing found", lineHeight: 22)
        let layout = SearchLayout(size: CGSize(width: 402, height: 874), contentTop: 126, safeBottom: 34, keyboardTop: 874, nothingFound: nothing)
        XCTAssertNil(layout.scopes)
        XCTAssertEqual(layout.list, rect(0, 0, 402, 874))
        XCTAssertEqual(layout.listTop, 126)
        XCTAssertEqual(layout.nothingFound, rect(149, 158, 104, 22))
    }
}
