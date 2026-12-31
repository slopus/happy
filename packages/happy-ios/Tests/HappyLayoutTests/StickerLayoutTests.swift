import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import HappyLayout
import XCTest

final class StickerLayoutTests: XCTestCase {
    typealias M = StickerMetrics

    func testALongestSideIs180() {
        XCTAssertEqual(StickerLayout.size(width: 512, height: 480), CGSize(width: 180, height: 169))
        XCTAssertEqual(StickerLayout.size(width: 256, height: 512), CGSize(width: 90, height: 180))
        XCTAssertEqual(StickerLayout.size(width: 64, height: 64), CGSize(width: 180, height: 180))
        XCTAssertEqual(StickerLayout.size(width: 512, height: 256, available: 100), CGSize(width: 100, height: 50))
        XCTAssertEqual(StickerLayout.size(width: 0, height: 0), CGSize(width: 180, height: 180))
    }

    func testItsDrawingHoldsTheLineAndTheShadow() {
        XCTAssertEqual(StickerLayout.drawing(CGRect(x: 10, y: 20, width: 180, height: 90)), CGRect(x: 4, y: 14, width: 192, height: 102))
        XCTAssertGreaterThanOrEqual(M.outset, M.border + M.shadowBlur + M.shadowDrop)
    }

    func testAStickerIsCentredInItsCell() {
        XCTAssertEqual(StickerLayout.fit(width: 512, height: 256, in: CGRect(x: 8, y: 40, width: 66, height: 66)), CGRect(x: 8, y: 57, width: 66, height: 33))
        XCTAssertEqual(StickerLayout.fit(width: 0, height: 5, in: CGRect(x: 1, y: 2, width: 3, height: 4)), CGRect(x: 1, y: 2, width: 3, height: 4))
    }

    func testThePreviewStandsInTheMiddle() {
        let wide = StickerLayout.preview(width: 512, height: 512, in: CGRect(x: 0, y: 100, width: 402, height: 400))
        XCTAssertEqual(wide.picture, CGRect(x: 91, y: 217, width: 220, height: 220))
        XCTAssertEqual(wide.emoji, CGRect(x: 0, y: 164, width: 402, height: 37))
        let short = StickerLayout.preview(width: 512, height: 512, in: CGRect(x: 0, y: 0, width: 800, height: 185))
        XCTAssertEqual(short.picture.height, 100)
        XCTAssertGreaterThanOrEqual(short.emoji.minY, 16)
    }

    // MARK: The panel

    func testThePanelOnAPhone() {
        let layout = StickerPanelLayout(size: CGSize(width: 402, height: 336), safe: LayoutInsets(bottom: 34))
        XCTAssertEqual(layout.strip, CGRect(x: 0, y: 0, width: 402, height: 44))
        XCTAssertEqual(layout.grid, CGRect(x: 0, y: 44, width: 402, height: 214))
        XCTAssertEqual(layout.bar, CGRect(x: 0, y: 258, width: 402, height: 44))
        XCTAssertEqual(layout.tabs, CGRect(x: 105, y: 264, width: 192, height: 32))
        XCTAssertEqual(layout.emojiTab, CGRect(x: 0, y: 0, width: 96, height: 32))
        XCTAssertEqual(layout.stickersTab, CGRect(x: 96, y: 0, width: 96, height: 32))
        XCTAssertEqual(layout.delete, CGRect(x: 350, y: 258, width: 44, height: 44))
    }

    func testHeldSidewaysItKeepsOffTheCamera() {
        let layout = StickerPanelLayout(size: CGSize(width: 874, height: 200), safe: LayoutInsets(left: 62, bottom: 21, right: 62))
        XCTAssertEqual(layout.strip, CGRect(x: 62, y: 0, width: 750, height: 44))
        XCTAssertEqual(layout.grid, CGRect(x: 62, y: 44, width: 750, height: 91))
        XCTAssertEqual(layout.delete.maxX, 804)
        // Too short for anything: nothing is negative.
        XCTAssertEqual(StickerPanelLayout(size: CGSize(width: 300, height: 60), safe: .zero).grid.height, 0)
    }

    func testItIsAsTallAsTheKeyboardItReplaces() {
        XCTAssertEqual(StickerPanelLayout.estimate(size: CGSize(width: 402, height: 874), safeBottom: 34), 328)
        XCTAssertEqual(StickerPanelLayout.estimate(size: CGSize(width: 874, height: 402), safeBottom: 20), 224)
        // Measured: iPhone Duo, 17 Pro Max, SE, iPad Pro 13.
        XCTAssertEqual(StickerPanelLayout.estimate(size: CGSize(width: 466, height: 678), safeBottom: 34), 304)
        XCTAssertEqual(StickerPanelLayout.estimate(size: CGSize(width: 678, height: 466), safeBottom: 34), 230)
        XCTAssertEqual(StickerPanelLayout.estimate(size: CGSize(width: 951, height: 669), safeBottom: 34), 264)
        XCTAssertEqual(StickerPanelLayout.estimate(size: CGSize(width: 440, height: 956), safeBottom: 34), 347)
        XCTAssertEqual(StickerPanelLayout.estimate(size: CGSize(width: 956, height: 440), safeBottom: 20), 224)
        XCTAssertEqual(StickerPanelLayout.estimate(size: CGSize(width: 375, height: 667), safeBottom: 0), 260)
        XCTAssertEqual(StickerPanelLayout.estimate(size: CGSize(width: 667, height: 375), safeBottom: 0), 206)
        XCTAssertEqual(StickerPanelLayout.estimate(size: CGSize(width: 1032, height: 1376), safeBottom: 20), 403)
    }

    func testTheStripKeepsItsLitIconInView() {
        let strip = StickerStripLayout(count: 12)
        XCTAssertEqual(strip.buttons[0], CGRect(x: 8, y: 4, width: 36, height: 36))
        XCTAssertEqual(strip.buttons[1].minX, 48)
        XCTAssertEqual(strip.contentWidth, 492)
        XCTAssertEqual(strip.offset(showing: 0, width: 402), 0)
        XCTAssertEqual(strip.offset(showing: 5, width: 402), 25)
        XCTAssertEqual(strip.offset(showing: 11, width: 402), 90)
        XCTAssertEqual(strip.offset(showing: 40, width: 402), 0)
        XCTAssertEqual(StickerStripLayout(count: 2).offset(showing: 1, width: 402), 0)
        XCTAssertEqual(StickerStripLayout(count: 0).contentWidth, 0)
        XCTAssertEqual(StickerStripLayout.icon, CGRect(x: 4, y: 4, width: 28, height: 28))
    }

    func testTheGridsFramesOnAPhone() {
        let grid = StickerGridLayout(width: 402, counts: [3, 7], style: .stickers, searches: true, footer: M.footer)
        XCTAssertEqual(grid.columns, 5)
        XCTAssertEqual(grid.side, 74)
        XCTAssertEqual(grid.search, CGRect(x: 8, y: 8, width: 386, height: 36))
        XCTAssertEqual(grid.sections[0].header, CGRect(x: 8, y: 44, width: 386, height: 32))
        XCTAssertEqual(grid.cell(0, in: 0), CGRect(x: 8, y: 76, width: 74, height: 74))
        XCTAssertEqual(grid.cell(2, in: 0), CGRect(x: 164, y: 76, width: 74, height: 74))
        XCTAssertEqual(grid.sections[1].header, CGRect(x: 8, y: 150, width: 386, height: 32))
        XCTAssertEqual(grid.cell(5, in: 1), CGRect(x: 8, y: 260, width: 74, height: 74))
        XCTAssertEqual(grid.cell(4, in: 1).maxX, 394)
        XCTAssertEqual(grid.footer, CGRect(x: 8, y: 334, width: 386, height: 48))
        XCTAssertEqual(grid.contentHeight, 390)
    }

    func testOnlyTheCellsInViewAreMade() {
        let grid = StickerGridLayout(width: 402, counts: [23, 5], style: .stickers)
        XCTAssertEqual(grid.cells(in: CGRect(x: 0, y: 0, width: 402, height: 32), section: 0), 0..<0)
        XCTAssertEqual(grid.cells(in: CGRect(x: 0, y: 0, width: 402, height: 100), section: 0), 0..<5)
        XCTAssertEqual(grid.cells(in: CGRect(x: 0, y: 120, width: 402, height: 60), section: 0), 5..<10)
        XCTAssertEqual(grid.cells(in: CGRect(x: 0, y: 340, width: 402, height: 600), section: 0), 15..<23)
        XCTAssertEqual(grid.cells(in: CGRect(x: 0, y: 340, width: 402, height: 600), section: 1), 0..<5)
        XCTAssertEqual(StickerGridLayout(width: 402, counts: [0], style: .stickers).cells(in: CGRect(x: 0, y: 0, width: 402, height: 600), section: 0), 0..<0)
    }

    func testTheStripJumpsToASectionAndFollowsTheScroll() {
        let grid = StickerGridLayout(width: 402, counts: [5, 40, 5], style: .stickers, searches: true)
        XCTAssertEqual(grid.offset(of: 0, viewport: 214), 0)
        XCTAssertEqual(grid.offset(of: 1, viewport: 214), grid.sections[1].header.minY)
        XCTAssertEqual(grid.section(at: grid.offset(of: 1, viewport: 214)), 1)
        // The last is too short to reach the top.
        XCTAssertEqual(grid.offset(of: 2, viewport: 214), grid.contentHeight - 214)
        XCTAssertEqual(grid.section(at: 0), 0)
        XCTAssertEqual(grid.section(at: -50), 0)
        XCTAssertEqual(grid.section(at: 9_999), 2)
        XCTAssertEqual(StickerGridLayout(width: 402, counts: [], style: .stickers).section(at: 10), 0)
    }

    func testEmojiAndPacksHaveGridsOfTheirOwn() {
        let emoji = StickerGridLayout(width: 402, counts: [9], style: .emoji)
        XCTAssertEqual(emoji.columns, 8)
        XCTAssertEqual(emoji.cell(0, in: 0), CGRect(x: 9, y: 32, width: 48, height: 48))
        XCTAssertEqual(emoji.cell(8, in: 0), CGRect(x: 9, y: 80, width: 48, height: 48))
        let pack = StickerGridLayout(width: 402, counts: [5], style: .pack, top: M.packAuthor)
        XCTAssertEqual(pack.columns, 4)
        XCTAssertEqual(pack.cell(0, in: 0), CGRect(x: 17, y: 36, width: 80, height: 80))
        XCTAssertEqual(pack.cell(4, in: 0), CGRect(x: 17, y: 132, width: 80, height: 80))
        // Narrower than its columns ask: smaller cells, never fewer.
        XCTAssertEqual(StickerGridLayout(width: 200, counts: [5], style: .stickers).columns, 4)
    }

    // MARK: Offered for an emoji

    func testTheOfferStandsOverTheComposer() {
        let card = CGRect(x: 8, y: 700, width: 386, height: 60)
        let two = StickerOfferLayout(card: card, count: 2, top: 100)
        XCTAssertEqual(two.cells, [CGRect(x: 8, y: 8, width: 64, height: 64), CGRect(x: 80, y: 8, width: 64, height: 64)])
        XCTAssertEqual(two.frame, CGRect(x: 8, y: 700 - SlashPaletteLayout.gap - 80, width: 152, height: 80))
        let many = StickerOfferLayout(card: card, count: 12, top: 100)
        XCTAssertEqual(many.frame.width, 386)
        XCTAssertEqual(many.contentWidth, 872)
        XCTAssertEqual(StickerOfferLayout(card: card, count: 3, top: 660).frame.height, 0)
        XCTAssertEqual(StickerOfferLayout(card: card, count: 0, top: 100).frame.height, 0)
    }

    // MARK: The composer's button

    private func composer(compact: Bool, emoji: Bool, lines: CGFloat = 1) -> AgentInputCardLayout {
        AgentInputCardLayout(.init(width: 386, textContentHeight: lines * 22 + 8, hasText: true, showsAdd: true, offersExpand: true, compact: compact, showsEmoji: emoji))
    }

    /// In the buttons' row, before send, the same place in both shapes:
    /// from the card's right and from its foot, however many lines, with
    /// the shapes' button, pictures and the full-screen button, dictating.
    func testTheSmileyStaysInItsPlace() throws {
        for metrics in [MobileComposerMetrics.mobile, .glass] {
            for width: CGFloat in [304, 359, 386, 414, 858, 1000] {
                for toggles in [false, true] {
                    for dictating in [false, true] {
                        func card(compact: Bool, emoji: Bool = true, lines: CGFloat = 1, pictures: Int = 0) -> AgentInputCardLayout {
                            AgentInputCardLayout(.init(width: width, metrics: metrics, attachmentCount: pictures, textContentHeight: lines * 22 + 8, hasText: true, showsAdd: true,
                                                       model: .init(labelSize: CGSize(width: 90, height: 17)), offersExpand: true, compact: compact, offersRowToggle: toggles, recording: dictating, showsEmoji: emoji))
                        }
                        let cards = [card(compact: true), card(compact: true, lines: 2), card(compact: true, lines: 9), card(compact: false), card(compact: false, lines: 2),
                                     card(compact: false, lines: 12), card(compact: false, lines: 2, pictures: 3)]
                        let first = try XCTUnwrap(cards[0].emoji)
                        for card in cards {
                            let emoji = try XCTUnwrap(card.emoji)
                            XCTAssertEqual(emoji.minX, first.minX, "the same x")
                            XCTAssertEqual(emoji.midY, card.primary.midY, "in send's row")
                            XCTAssertEqual(emoji.size, CGSize(width: metrics.actionSize, height: metrics.actionSize))
                            XCTAssertEqual((card.options ?? card.collapse)?.minX ?? card.primary.minX - metrics.primaryActionMarginLeft, emoji.maxX, "as far from send")
                            XCTAssertLessThanOrEqual(card.middle.maxX, emoji.minX, "the chips stop before it")
                            if let expand = card.expand { XCTAssertFalse(emoji.intersects(expand)) }
                        }
                        // The full card's text has the width it has without it, and the card its height.
                        let (full, without) = (card(compact: false), card(compact: false, emoji: false))
                        XCTAssertNil(without.emoji)
                        XCTAssertEqual(full.text, without.text)
                        XCTAssertEqual(full.size, without.size)
                        XCTAssertEqual(full.primary, without.primary)
                        let row = card(compact: true)
                        XCTAssertLessThanOrEqual(row.text.maxX, first.minX)
                        XCTAssertEqual(row.size, card(compact: true, emoji: false).size)
                    }
                }
            }
        }
        // The chat's: as far from the foot too, so the fold moves nothing.
        func chat(_ compact: Bool, _ lines: CGFloat) throws -> CGFloat {
            let card = AgentInputCardLayout(.init(width: 386, metrics: .glass, textContentHeight: lines * 22 + 8, hasText: true, showsAdd: true, compact: compact, showsEmoji: true))
            return card.size.height - (try XCTUnwrap(card.emoji)).midY
        }
        for (compact, lines) in [(true, 2), (false, 1), (false, 2), (false, 12)] as [(Bool, CGFloat)] { XCTAssertEqual(try chat(compact, lines), try chat(true, 1)) }
    }

    // MARK: The keyboard's height

    func testEachShapeOfScreenKeepsItsLastKeyboard() {
        var heights = KeyboardHeights()
        let upright = KeyboardHeights.Shape(CGSize(width: 402, height: 874)), sideways = KeyboardHeights.Shape(CGSize(width: 874, height: 402))
        let bent = KeyboardHeights.Shape(CGSize(width: 402, height: 874), bent: true)
        XCTAssertNil(heights[upright])
        XCTAssertTrue(heights.learn(336, for: upright))
        XCTAssertFalse(heights.learn(336, for: upright), "nothing new")
        XCTAssertTrue(heights.learn(183, for: sideways))
        XCTAssertTrue(heights.learn(420, for: bent))
        XCTAssertTrue(heights.learn(291, for: upright), "the last one, shorter too")
        XCTAssertFalse(heights.learn(69, for: upright), "a hardware keyboard's strip")
        XCTAssertFalse(heights.learn(874, for: upright))
        let again = KeyboardHeights(kept: heights.kept)
        XCTAssertEqual(again, heights)
        XCTAssertEqual([again[upright], again[sideways], again[bent]], [291, 183, 420])
    }

    func testOnlyADockedKeyboardCounts() {
        let screen = CGRect(x: 0, y: 0, width: 834, height: 1194)
        XCTAssertEqual(KeyboardHeights.docked(CGRect(x: 0, y: 781, width: 834, height: 413), screen: screen), 413)
        XCTAssertNil(KeyboardHeights.docked(CGRect(x: 0, y: 600, width: 834, height: 413), screen: screen), "undocked")
        XCTAssertNil(KeyboardHeights.docked(CGRect(x: 500, y: 934, width: 320, height: 260), screen: screen), "floating")
        XCTAssertNil(KeyboardHeights.docked(CGRect(x: 0, y: 1194, width: 834, height: 413), screen: screen), "away")
        XCTAssertNil(KeyboardHeights.docked(.zero, screen: screen))
    }
}
