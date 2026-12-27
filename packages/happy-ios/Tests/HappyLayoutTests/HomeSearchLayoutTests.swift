import Foundation
import HappyLayout
import XCTest

/// An iPhone 18 Pro's home: 402 wide, the header's buttons from 62, the
/// bar's foot at 116.
final class HomeSearchLayoutTests: XCTestCase {
    private func layout(width: CGFloat = 402, scrolled: CGFloat = 0, progress: CGFloat, rightToLeft: Bool = false) -> HomeSearchLayout {
        HomeSearchLayout(column: CGRect(x: 0, y: 0, width: width, height: 874), headerTop: 62, chromeTop: 116, scrolled: scrolled,
                         progress: progress, placeholder: CGSize(width: 53.4, height: 20.2), rightToLeft: rightToLeft)
    }

    func testAtRestThePillIsTheListsFirstItemWithItsWordsCentred() {
        let rest = layout(progress: 0)
        XCTAssertEqual(rest.field, CGRect(x: 16, y: 120, width: 370, height: 44))
        // 20 + 6 + 54 in 370.
        XCTAssertEqual(rest.glyph, CGRect(x: 145, y: 12, width: 20, height: 20))
        XCTAssertEqual(rest.placeholder, CGRect(x: 171, y: 11.5, width: 54, height: 21))
        XCTAssertEqual(rest.close, CGRect(x: 386, y: 142, width: 0, height: 0), "nothing yet, at the pill's end")
        XCTAssertEqual(rest.closeScale, 0)
        XCTAssertEqual(rest.alpha, 1)
        XCTAssertEqual(rest.lift, 0)
        XCTAssertEqual(rest.homeAlpha, 1)
        XCTAssertEqual(rest.listTop, 168)
        XCTAssertEqual(rest.scopesAlpha, 0, "nothing to pick while it is closed")
    }

    func testHalfOpenEverythingIsHalfWay() {
        let half = layout(progress: 0.5)
        XCTAssertEqual(half.field, CGRect(x: 16, y: 91, width: 344, height: 44))
        XCTAssertEqual(half.glyph, CGRect(x: 79.5, y: 12, width: 20, height: 20))
        XCTAssertEqual(half.placeholder, CGRect(x: 105.5, y: 11.5, width: 54, height: 21))
        XCTAssertEqual(half.close, CGRect(x: 364, y: 102, width: 22, height: 22), "in the room the pill has left, clear of it")
        XCTAssertEqual(half.closeScale, 0.5)
        XCTAssertEqual(half.lift, -29)
        XCTAssertEqual(half.homeAlpha, 0.5)
        XCTAssertEqual(half.scopes, CGRect(x: 0, y: 137, width: 402, height: 44), "it comes up under the pill")
        XCTAssertEqual(half.scopesAlpha, 0.5)
        XCTAssertEqual(half.resultsTop, 152, "the results stand still")
        XCTAssertEqual(half.listTop, 168, "the list's own inset never moves")
    }

    func testOpenThePillAndTheCloseAreTheHeadersRow() {
        let open = layout(progress: 1)
        XCTAssertEqual(open.field, CGRect(x: 16, y: 62, width: 318, height: 44))
        XCTAssertEqual(open.close, CGRect(x: 342, y: 62, width: 44, height: 44))
        XCTAssertEqual(open.glyph, CGRect(x: 14, y: 12, width: 20, height: 20))
        XCTAssertEqual(open.placeholder, CGRect(x: 40, y: 11.5, width: 54, height: 21))
        XCTAssertEqual(open.placeholder.minX, HomeSearchLayout.Metrics.textLeading, "the words start at the caret")
        XCTAssertEqual(open.alpha, 1)
        XCTAssertEqual(open.lift, -58, "the header and the list went as far as the pill")
        XCTAssertEqual(open.homeAlpha, 0)
        XCTAssertEqual(open.scopes, CGRect(x: 0, y: 108, width: 402, height: 44), "what it looks for, under the pill from edge to edge")
        XCTAssertEqual(open.scopesAlpha, 1)
        XCTAssertEqual(open.resultsTop, 152)
    }

    /// What lets one spring drive it and turn round anywhere.
    func testEveryStepIsOnAStraightLineFromClosedToOpen() {
        for scrolled: CGFloat in [-40, 0, 26, 500] {
            let closed = layout(scrolled: scrolled, progress: 0), open = layout(scrolled: scrolled, progress: 1)
            for progress in stride(from: CGFloat(0), through: 1, by: 0.125) {
                let step = layout(scrolled: scrolled, progress: progress)
                func check(_ path: KeyPath<HomeSearchLayout, CGFloat>) {
                    XCTAssertEqual(step[keyPath: path], closed[keyPath: path] + (open[keyPath: path] - closed[keyPath: path]) * progress, accuracy: 0.001)
                }
                for path in [\HomeSearchLayout.field.origin.y, \.field.size.width, \.glyph.origin.x, \.placeholder.origin.x, \.close.origin.x,
                             \.close.origin.y, \.close.size.width, \.alpha, \.lift, \.homeAlpha] { check(path) }
                XCTAssertGreaterThanOrEqual(step.close.minX, step.field.maxX, "✕ over the pill at \(progress)")
            }
        }
    }

    func testItScrollsWithTheListAndFadesUnderTheBar() {
        // Read down 26: half of the pill is still below the bar's foot.
        let half = layout(scrolled: 26, progress: 0)
        XCTAssertEqual(half.field, CGRect(x: 16, y: 94, width: 370, height: 44))
        XCTAssertEqual(half.alpha, 0.5)
        XCTAssertEqual(half.listTop, 168)
        // Opened from there, only that far.
        XCTAssertEqual(layout(scrolled: 26, progress: 1).lift, -32)
        XCTAssertEqual(layout(scrolled: 26, progress: 1).field, layout(progress: 1).field)
        let gone = layout(scrolled: 900, progress: 0)
        XCTAssertEqual(gone.field.minY, 72, "just out of sight, not off the screen")
        XCTAssertEqual(gone.alpha, 0)
        XCTAssertEqual(layout(scrolled: 900, progress: 1).lift, -10)
        // Pulled down, it comes down with the rows.
        let pulled = layout(scrolled: -40, progress: 0)
        XCTAssertEqual(pulled.field.minY, 160)
        XCTAssertEqual(pulled.alpha, 1)
    }

    func testRightToLeftIsItsMirror() {
        let open = layout(progress: 1, rightToLeft: true)
        XCTAssertEqual(open.close, CGRect(x: 16, y: 62, width: 44, height: 44))
        XCTAssertEqual(open.field, CGRect(x: 68, y: 62, width: 318, height: 44))
        XCTAssertEqual(open.glyph, CGRect(x: 284, y: 12, width: 20, height: 20))
        XCTAssertEqual(open.placeholder, CGRect(x: 224, y: 11.5, width: 54, height: 21))
        XCTAssertEqual(layout(progress: 0, rightToLeft: true).field, layout(progress: 0).field)
        XCTAssertEqual(layout(progress: 0, rightToLeft: true).close.minX, 16)
    }

    /// Held sideways the cards keep off the camera, and so does the pill;
    /// a bar shorter than the row leaves the results clear of it.
    func testItKeepsToTheListsColumnAndTheResultsClearIt() {
        let open = HomeSearchLayout(column: CGRect(x: 62, y: 0, width: 750, height: 402), headerTop: 6, chromeTop: 50, scrolled: 0, progress: 1, placeholder: CGSize(width: 53, height: 20))
        XCTAssertEqual(open.field, CGRect(x: 78, y: 6, width: 666, height: 44))
        XCTAssertEqual(open.close, CGRect(x: 752, y: 6, width: 44, height: 44))
        XCTAssertEqual(open.scopes, CGRect(x: 62, y: 52, width: 750, height: 44))
        XCTAssertEqual(open.resultsTop, 96)
    }

    /// An iPhone Duo open, its vertical bar in the right 86: the pill has
    /// the cards' even sides, not the whole room beside the bar.
    func testOnAnOpenDuoThePillIsAsWideAsTheCards() {
        let size = CGSize(width: 951, height: 669)
        let sides = ChatScreenLayout.sides(size: size, safeArea: LayoutInsets(top: 80, right: 86))
        let home = HomeLayout(size: size, contentTop: 0, chromeTop: 0, listBottom: 0, sides: sides)
        let rest = HomeSearchLayout(column: home.column, headerTop: 24, chromeTop: 80, scrolled: 0, progress: 0, placeholder: CGSize(width: 53, height: 20))
        XCTAssertEqual(rest.field, CGRect(x: 102, y: 84, width: 747, height: 44))
        XCTAssertEqual(rest.field.midX, 475.5, "on the screen's middle, as the title is")
    }

    /// The Duo open and upright: its clock stands in the header's right
    /// corner. Open, the row ends before it; closed, the pill is whole.
    func testTheOpenRowKeepsClearOfTheClock() {
        func layout(_ progress: CGFloat, sides: LayoutInsets = LayoutInsets(right: 125), rightToLeft: Bool = false) -> HomeSearchLayout {
            HomeSearchLayout(column: CGRect(x: 0, y: 0, width: 669, height: 951), headerTop: 24, chromeTop: 80, scrolled: 0, progress: progress,
                             openSides: sides, screenWidth: 669, placeholder: CGSize(width: 53, height: 20), rightToLeft: rightToLeft)
        }
        XCTAssertEqual(layout(0).field, CGRect(x: 16, y: 84, width: 637, height: 44))
        XCTAssertEqual(layout(1).close, CGRect(x: 492, y: 24, width: 44, height: 44), "8 clear of the clock")
        XCTAssertEqual(layout(1).field, CGRect(x: 16, y: 24, width: 468, height: 44))
        for progress in stride(from: CGFloat(0), through: 1, by: 0.125) {
            XCTAssertGreaterThanOrEqual(layout(progress).close.minX, layout(progress).field.maxX)
        }
        // Mirrored, the clock is where the field starts, or ✕ is.
        XCTAssertEqual(layout(1, rightToLeft: true).close, CGRect(x: 16, y: 24, width: 44, height: 44))
        XCTAssertEqual(layout(1, rightToLeft: true).field, CGRect(x: 68, y: 24, width: 468, height: 44))
        XCTAssertEqual(layout(1, sides: LayoutInsets(left: 125), rightToLeft: true).close.minX, 133)
        XCTAssertEqual(layout(1, sides: LayoutInsets(left: 125)).field.minX, 133)
    }

    /// A clock deeper than the header reaches the row under it: that ends
    /// before it, in the column, and larger words push the results down.
    func testTheRowUnderItKeepsClearOfTheClockAndGrows() {
        let open = HomeSearchLayout(column: CGRect(x: 0, y: 0, width: 669, height: 951), headerTop: 24, chromeTop: 80, scrolled: 0, progress: 1,
                                    openSides: LayoutInsets(right: 125), scopeSides: LayoutInsets(right: 125), scopesHeight: 60, screenWidth: 669,
                                    placeholder: CGSize(width: 53, height: 20))
        XCTAssertEqual(open.scopes, CGRect(x: 0, y: 70, width: 544, height: 60))
        XCTAssertEqual(open.resultsTop, 130)
        let folded = HomeSearchLayout(column: CGRect(x: 0, y: 0, width: 380, height: 678), headerTop: 24, chromeTop: 80, scrolled: 0, progress: 1,
                                      placeholder: CGSize(width: 53, height: 20), restsInList: false)
        XCTAssertEqual(folded.scopes, CGRect(x: 0, y: 70, width: 380, height: 44), "clear of the folded Duo's side bar")
        XCTAssertEqual(folded.resultsTop, 114)
    }

    /// Only an open Duo evens its sides out; folded, either way up, the
    /// cards have all the room beside the bar (Steve).
    func testAFoldedDuoHasNoGapOppositeItsBar() {
        let beside = LayoutInsets(right: 86)
        XCTAssertEqual(ChatScreenLayout.sides(size: CGSize(width: 466, height: 678), safeArea: beside).left, 0)
        XCTAssertEqual(ChatScreenLayout.sides(size: CGSize(width: 678, height: 466), safeArea: beside).left, 0)
        XCTAssertEqual(ChatScreenLayout.sides(size: CGSize(width: 951, height: 669), safeArea: beside).left, 86)
    }

    /// Folded, search is a button up the bar: no pill and no room for one,
    /// and the open row fades in where it stands.
    func testWithoutAPillTheListStartsAtTheHeadersFoot() {
        func layout(_ progress: CGFloat, scrolled: CGFloat = 0) -> HomeSearchLayout {
            HomeSearchLayout(column: CGRect(x: 0, y: 0, width: 380, height: 678), headerTop: 24, chromeTop: 80, scrolled: scrolled, progress: progress,
                             placeholder: CGSize(width: 53, height: 20), restsInList: false)
        }
        XCTAssertEqual(layout(0).listTop, 80)
        XCTAssertEqual(layout(0).alpha, 0)
        XCTAssertEqual(layout(0, scrolled: -40).alpha, 0, "a pull brings none out")
        XCTAssertEqual(layout(0.5).alpha, 0.5)
        XCTAssertEqual(layout(1, scrolled: 300).lift, 0)
        XCTAssertEqual(layout(1).field, CGRect(x: 16, y: 24, width: 296, height: 44))
        XCTAssertEqual(layout(1).close, CGRect(x: 320, y: 24, width: 44, height: 44))
        XCTAssertEqual(layout(1).alpha, 1)
    }

    func testOnlyAFoldedDuoIsCompactEitherWayUp() {
        XCTAssertTrue(HomeRail.isCompact(size: CGSize(width: 466, height: 678)))
        XCTAssertTrue(HomeRail.isCompact(size: CGSize(width: 678, height: 466)))
        XCTAssertFalse(HomeRail.isCompact(size: CGSize(width: 951, height: 669)))
        XCTAssertFalse(HomeRail.isCompact(size: CGSize(width: 669, height: 951)))
    }

    /// Large text on the narrowest phone: the word gives way before the ends do.
    func testWordsTooWideAreCutInsideThePill() {
        let tight = HomeSearchLayout(column: CGRect(x: 0, y: 0, width: 200, height: 568), headerTop: 20, chromeTop: 74, scrolled: 0, progress: 0, placeholder: CGSize(width: 400, height: 30))
        XCTAssertEqual(tight.glyph.minX, 14)
        XCTAssertEqual(tight.placeholder, CGRect(x: 40, y: 7, width: 114, height: 30))
    }
}
