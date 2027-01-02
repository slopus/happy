import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import XCTest
@testable import HappyLayout

/// The call's bar takes the status bar's place as Telegram's does: as tall
/// as the status bar, never under 40, 12 more below a notch and 20 more
/// around the island, upright; the content's safe area ends at its foot.
final class CallBarLayoutTests: XCTestCase {
    private let title = CGSize(width: 40, height: 16)
    private let subtitle = CGSize(width: 30, height: 16)

    func testAnIPhone12UprightUnderItsNotch() {
        let layout = CallBarLayout(width: 390, safeArea: LayoutInsets(top: 47, bottom: 34), statusBar: 47,
                                   compactWidth: true, landscape: false, titleSize: title, subtitleSize: subtitle)
        XCTAssertEqual(layout.bar, CGRect(x: 0, y: 0, width: 390, height: 59))
        XCTAssertEqual(layout.waves, CGRect(x: 0, y: 0, width: 390, height: 59 + CallWaves.overhang))
        XCTAssertEqual(layout.row, CGRect(x: 0, y: 35, width: 390, height: 24))
        XCTAssertEqual(layout.muteGlyph, CGRect(x: 14, y: 38, width: 18, height: 18))
        XCTAssertEqual(layout.endGlyph, CGRect(x: 358, y: 38, width: 18, height: 18))
        XCTAssertEqual(layout.mute, CGRect(x: 1, y: 15, width: 44, height: 44))
        XCTAssertEqual(layout.end, CGRect(x: 345, y: 15, width: 44, height: 44))
        XCTAssertEqual(layout.title, CGRect(x: 157, y: 39, width: 40, height: 16))
        XCTAssertEqual(layout.subtitle, CGRect(x: 202, y: 39, width: 30, height: 16))
    }

    func testTheIslandAPlainStatusBarAndAPhoneOnItsSide() {
        XCTAssertEqual(CallBarLayout.height(safeArea: LayoutInsets(top: 62), statusBar: 62, compactWidth: true, landscape: false), 82)
        XCTAssertEqual(CallBarLayout.height(safeArea: LayoutInsets(top: 59), statusBar: 54, compactWidth: true, landscape: false), 79)
        XCTAssertEqual(CallBarLayout.height(safeArea: LayoutInsets(top: 20), statusBar: 20, compactWidth: true, landscape: false), 40)
        // Sideways the status bar is gone: Telegram's 22, and nothing added.
        XCTAssertEqual(CallBarLayout.height(safeArea: LayoutInsets(top: 0, left: 47), statusBar: 0, compactWidth: true, landscape: true), 22)
    }

    /// An iPad's row stands below its status bar, whose touches are the
    /// system's: whatever that is, either way up, wide or narrow.
    func testAnIPadsRowStandsBelowItsStatusBar() {
        for (status, height) in [(24, 48), (32, 56)] as [(CGFloat, CGFloat)] {
            for (landscape, compact) in [(false, false), (true, false), (false, true), (true, true)] {
                let layout = CallBarLayout(width: 834, safeArea: LayoutInsets(top: status, bottom: 20), statusBar: status, compactWidth: compact,
                                           landscape: landscape, pad: true, titleSize: title, subtitleSize: subtitle)
                XCTAssertEqual(layout.bar, CGRect(x: 0, y: 0, width: 834, height: height))
                XCTAssertEqual(layout.row, CGRect(x: 0, y: status, width: 834, height: 24))
                for glyph in [layout.muteGlyph, layout.endGlyph] { XCTAssertGreaterThanOrEqual(glyph.minY, status) }
                for button in [layout.mute, layout.end] {
                    XCTAssertEqual(button.size, CGSize(width: 44, height: 44))
                    XCTAssertEqual(button.maxY, height)
                }
                XCTAssertEqual(CallBarLayout.contentTopInset(barHeight: layout.bar.height, safeTop: status), 24)
            }
        }
        // No status bar over the window: the least a bar is.
        XCTAssertEqual(CallBarLayout.height(safeArea: LayoutInsets(), statusBar: 0, compactWidth: false, landscape: true, pad: true), 40)
    }

    func testTheEdgeIsReadFromTheSafeArea() {
        XCTAssertEqual(CallBarLayout.TopEdge.from(safeTop: 20), .plain)
        XCTAssertEqual(CallBarLayout.TopEdge.from(safeTop: 47), .notch)
        XCTAssertEqual(CallBarLayout.TopEdge.from(safeTop: 50), .notch)
        XCTAssertEqual(CallBarLayout.TopEdge.from(safeTop: 59), .island)
        XCTAssertEqual(CallBarLayout.TopEdge.from(safeTop: 62), .island)
    }

    /// The content keeps the whole window; only its safe area's top moves,
    /// to the bar's foot: past a notch's 47 by the bar's 12 more, on a
    /// phone on its side by the whole bar, and never upward.
    func testTheContentsSafeAreaEndsAtTheBarsFoot() {
        XCTAssertEqual(CallBarLayout.contentTopInset(barHeight: 59, safeTop: 47), 12)
        XCTAssertEqual(CallBarLayout.contentTopInset(barHeight: 79, safeTop: 59), 20)
        XCTAssertEqual(CallBarLayout.contentTopInset(barHeight: 22, safeTop: 0), 22)
        XCTAssertEqual(CallBarLayout.contentTopInset(barHeight: 40, safeTop: 24), 16)
        XCTAssertEqual(CallBarLayout.contentTopInset(barHeight: 40, safeTop: 50), 0)
    }

    func testButtonsKeepInsideTheSafeSidesAndLongWordsGiveWay() {
        let wide = CGSize(width: 900, height: 16)
        let layout = CallBarLayout(width: 874, safeArea: LayoutInsets(top: 0, left: 62, right: 62), statusBar: 0,
                                   compactWidth: true, landscape: true, titleSize: wide, subtitleSize: subtitle)
        XCTAssertEqual(layout.bar.height, 22)
        XCTAssertEqual(layout.muteGlyph.minX, 76)
        XCTAssertEqual(layout.endGlyph.maxX, 874 - 76)
        XCTAssertGreaterThanOrEqual(layout.title.minX, layout.mute.maxX)
        XCTAssertLessThanOrEqual(layout.subtitle.maxX, layout.end.minX)
        XCTAssertEqual(layout.subtitle.width, 30)
        XCTAssertEqual(layout.title.width + 5 + 30, layout.end.minX - layout.mute.maxX, accuracy: 0.001)
    }

    func testItSlidesFromBeyondItsOwnWaves() {
        XCTAssertEqual(CallBarMotion.duration, 0.3)
        XCTAssertEqual(CallBarMotion.hiddenOffset(barHeight: 59), -(59 + CallWaves.overhang))
    }

    func testTheVoiceGlyphIsThreeRoundBarsCentred() {
        let icon = VoiceIconLayout(size: 24)
        XCTAssertEqual(icon.bars.count, 3)
        XCTAssertEqual(icon.bars[0].minX, 5.55, accuracy: 0.001)
        XCTAssertEqual(icon.bars[1].minX, 10.8, accuracy: 0.001)
        XCTAssertEqual(icon.bars[2].minX, 16.05, accuracy: 0.001)
        for bar in icon.bars { XCTAssertEqual(bar.width, 2.4, accuracy: 0.001) }
        XCTAssertEqual(icon.bars[1].height, 17, accuracy: 0.001)
        for bar in icon.bars { XCTAssertEqual(bar.midY, 12, accuracy: 0.001) }
        // The tall bar is in the middle, the first the shortest.
        XCTAssertGreaterThan(icon.bars[1].height, icon.bars[2].height)
        XCTAssertGreaterThan(icon.bars[2].height, icon.bars[0].height)
        let toolbar = VoiceIconLayout(size: 22)
        XCTAssertEqual(toolbar.bars[1].midX, 11, accuracy: 0.001)
    }
}
