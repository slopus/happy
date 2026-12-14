import XCTest
@testable import HappyLayout

final class InstallDesktopLayoutTests: XCTestCase {
    private let phone = CGSize(width: 393, height: 852)
    /// The window's: the bar is this screen's own and sits over the first screen's top row.
    private let safe = LayoutInsets(top: 59, left: 0, bottom: 34, right: 0)

    /// The first screen for the same window: four slides, two title lines and two body lines at the tallest.
    private func start(size: CGSize) -> StartLayout {
        let slides = [(1, 2), (2, 1), (1, 1), (2, 2)].map { lines in
            StartLayout.Slide(
                title: Measurable { CGSize(width: $0, height: CGFloat(lines.0) * 34) },
                body: Measurable { CGSize(width: $0, height: CGFloat(lines.1) * 24) }
            )
        }
        return StartLayout(size: size, safeArea: safe, button: CGSize(width: 120, height: 56), slides: slides, dots: CGSize(width: 120, height: 26))
    }

    /// "1." is narrower than "2.", as in most faces.
    private let numbers: [Measurable] = [.fixed(width: 14, height: 24), .fixed(width: 16, height: 24)]

    /// The link's step, 250 wide on one line, and a second step of `second` height.
    private func layout(size: CGSize? = nil, second: CGFloat = 24, barBottom: CGFloat = 103) -> (InstallDesktopLayout, StartLayout) {
        let size = size ?? phone
        let start = start(size: size)
        let layout = InstallDesktopLayout(
            size: size,
            safeArea: safe,
            barBottom: barBottom,
            start: start,
            title: .fixed(width: 300, height: 26),
            numbers: numbers,
            steps: [.fixed(width: 250, height: 24), .fixed(width: 220, height: second)],
            button: CGSize(width: 150, height: 56)
        )
        return (layout, start)
    }

    /// Scan QR code is where Start was: 48 above the bottom inset, at least 280 wide.
    func testScanIsWhereStartWas() {
        let (layout, start) = layout()
        XCTAssertEqual(layout.button, CGRect(x: 56.5, y: 852 - 34 - 48 - 56, width: 280, height: 56))
        XCTAssertEqual(layout.button.minY, start.button.minY)
        XCTAssertEqual(layout.contentHeight, 852)
    }

    /// The first screen as it is, Scan QR code under Start and "or":
    /// Scan QR code keeps its bounds exactly, from one screen to the next.
    func testScanIsTheFirstScreensScanQRCodeExactly() {
        let slides = [(1, 2), (2, 1), (1, 1), (2, 2)].map { lines in
            StartLayout.Slide(
                title: Measurable { CGSize(width: $0, height: CGFloat(lines.0) * 34) },
                body: Measurable { CGSize(width: $0, height: CGFloat(lines.1) * 24) }
            )
        }
        let start = StartLayout(size: phone, safeArea: safe, button: CGSize(width: 220, height: 56), cloud: CGSize(width: 150, height: 56),
                                separator: CGSize(width: 14, height: 20), slides: slides, dots: CGSize(width: 120, height: 26))
        let layout = InstallDesktopLayout(size: phone, safeArea: safe, barBottom: 103, start: start, title: .fixed(width: 300, height: 26),
                                          numbers: numbers, steps: [.fixed(width: 250, height: 24), .fixed(width: 220, height: 24)],
                                          button: CGSize(width: 150, height: 56))
        XCTAssertEqual(start.cloud, CGRect(x: 56.5, y: 738, width: 280, height: 56))
        XCTAssertEqual(layout.button, start.cloud)
        XCTAssertEqual(layout.secondary, .zero)
        XCTAssertEqual(layout.contentHeight, 852)
        XCTAssertEqual(layout.art.minY, start.gallery.minY + start.art.minY)
    }

    /// The art is the slides' square at the slides' place; the words follow it as a slide's do.
    func testTheArtIsWhereTheSlidesArtIs() {
        let (layout, start) = layout()
        XCTAssertEqual(layout.art, start.art.offsetBy(dx: start.gallery.minX, dy: start.gallery.minY))
        XCTAssertEqual(layout.title.minY, layout.art.maxY + 24)
        XCTAssertEqual(layout.steps.first?.text.minY, layout.title.maxY + 12)
        for frame in [layout.art, layout.title, layout.button] {
            XCTAssertEqual(frame.midX, 196.5, accuracy: 0.001)
        }
    }

    /// The two steps are one centred block, as wide as the wider step: the
    /// numbers start on its left edge in one column, the words start
    /// together 8 after it, 8 between the steps.
    func testTheStepsAreOneCentredBlockWithTheNumbersAndTheWordsInColumns() {
        let (layout, _) = layout()
        let top = layout.title.maxY + 12
        // 16 (the wider number) + 8 + 250 (the wider step) = 274, centred in 393.
        XCTAssertEqual(layout.steps, [
            .init(number: CGRect(x: 59.5, y: top, width: 16, height: 24), text: CGRect(x: 83.5, y: top, width: 250, height: 24)),
            .init(number: CGRect(x: 59.5, y: top + 32, width: 16, height: 24), text: CGRect(x: 83.5, y: top + 32, width: 220, height: 24)),
        ])
        let block = layout.steps.reduce(CGRect.null) { $0.union($1.number).union($1.text) }
        XCTAssertEqual(block.midX, 196.5, accuracy: 0.001)
        XCTAssertEqual(block.width, 274)
    }

    /// A step too long for the column wraps under its own words, never
    /// under its number, and the next step starts below all of its lines.
    func testAStepThatWrapsWrapsUnderItsOwnWords() {
        let size = CGSize(width: 320, height: 852)
        let start = start(size: size)
        // 272 of column, less the numbers' 16 and 8: 248 for the words.
        let column = min(StartLayout.Metrics.columnMaxWidth, 320 - StartLayout.Metrics.sidePadding * 2)
        let words = column - 16 - 8
        let long = Measurable { offered in offered < 300 ? CGSize(width: offered, height: 48) : CGSize(width: 300, height: 24) }
        let layout = InstallDesktopLayout(size: size, safeArea: safe, barBottom: 103, start: start, title: .fixed(width: 250, height: 26), numbers: numbers,
                                          steps: [long, .fixed(width: 200, height: 24)], button: CGSize(width: 150, height: 56))
        let top = layout.title.maxY + 12
        let left = (320 - column) / 2
        XCTAssertEqual(layout.steps, [
            .init(number: CGRect(x: left, y: top, width: 16, height: 24), text: CGRect(x: left + 24, y: top, width: words, height: 48)),
            .init(number: CGRect(x: left, y: top + 56, width: 16, height: 24), text: CGRect(x: left + 24, y: top + 56, width: 200, height: 24)),
        ])
        // The site's target is the wrapped step, whole.
        XCTAssertEqual(layout.link, CGRect(x: left + 18, y: top, width: words + 12, height: 48))
        XCTAssertEqual(layout.linkLabel, CGRect(x: 6, y: 0, width: words, height: 48))
    }

    func testTallerWordsPreserveTheHeroAndScrollWithBothActions() {
        let (layout, start) = layout(second: 450)
        XCTAssertEqual(layout.art.minY, start.gallery.minY)
        XCTAssertEqual(layout.button.minY, layout.steps[1].text.maxY + 16)
        XCTAssertEqual(layout.contentHeight, layout.button.maxY + 48 + 34)
    }

    /// The site is the first step's words, a 40 tall target around their
    /// middle, 6 either side of them.
    func testTheSiteIsATarget() {
        let (layout, _) = layout()
        let words = layout.steps[0].text
        XCTAssertEqual(layout.link, CGRect(x: words.minX - 6, y: words.midY - 20, width: 250 + 12, height: 40))
        XCTAssertEqual(layout.linkLabel, CGRect(x: 6, y: 8, width: 250, height: 24))
    }

    private func spread(_ degrees: CGFloat) -> CGFloat { InstallDesktopLayout.spread(degrees) }

    /// The screens after this one put their TV and title where this one has them.
    func testTheHeroIsThisScreensTVAndTitleTop() {
        for size in [phone, CGSize(width: 375, height: 667), CGSize(width: 393, height: 500)] {
            let (layout, start) = layout(size: size)
            let hero = InstallDesktopLayout.hero(start)
            XCTAssertEqual(hero.art, layout.art)
            XCTAssertEqual(hero.title, layout.title.minY)
        }
    }

    /// With room for both, the fillers are 64 squares: the upper one a
    /// sixth of the way across and 55% of the way down from the bar to the
    /// art, tilted 12° left; the lower one 87% across and 44% of the way
    /// down from the steps to Scan QR code, tilted 11° right.
    func testTheFillersSitInTheRoomAboveTheArtAndBelowTheSteps() throws {
        let (layout, _) = layout()
        let upper = try XCTUnwrap(layout.upper)
        let lower = try XCTUnwrap(layout.lower)
        XCTAssertEqual(upper.side, 64)
        XCTAssertEqual(upper.degrees, -12)
        XCTAssertEqual(upper.center.x, 393 * 0.167, accuracy: 0.001)
        XCTAssertEqual(upper.center.y, 103 + (layout.art.minY - 103) * 0.55, accuracy: 0.001)
        XCTAssertEqual(lower.side, 64)
        XCTAssertEqual(lower.degrees, 11)
        XCTAssertEqual(lower.center.x, 393 * 0.872, accuracy: 0.001)
        // The site's target reaches below the last step only when the steps are one line each: here it doesn't.
        let wordsBottom = layout.steps[1].text.maxY
        XCTAssertGreaterThan(wordsBottom, layout.link.maxY)
        XCTAssertEqual(lower.center.y, wordsBottom + (layout.button.minY - wordsBottom) * 0.44, accuracy: 0.001)
        // Turned, each keeps 12 clear of a control at either end of its room (6 of the art), and 8 of the window's sides.
        let up = 32 * spread(12), low = 32 * spread(11)
        XCTAssertEqual(spread(12), 1.1861, accuracy: 0.0001)
        XCTAssertGreaterThanOrEqual(upper.center.y - up, 103 + 12)
        XCTAssertLessThanOrEqual(upper.center.y + up, layout.art.minY - 6)
        XCTAssertGreaterThanOrEqual(lower.center.y - low, wordsBottom + 12)
        XCTAssertLessThanOrEqual(lower.center.y + low, layout.button.minY - 12)
        XCTAssertGreaterThanOrEqual(upper.center.x - up, 8)
        XCTAssertLessThanOrEqual(lower.center.x + low, 393 - 8)
    }

    /// A short phone: the pair shrinks together to what the tighter room
    /// holds, turned, with 12 between it and a control (the bar, the link,
    /// Scan QR code) and 6 between it and the art, which takes no tap;
    /// under 44 that one is left out and the other is its own size. Nothing
    /// else is anywhere different for them.
    func testThePairShrinksToTheTighterRoomAndOneWithoutRoomIsLeftOut() throws {
        let (roomy, _) = layout()
        // Room above the art for a 50.5 square turned 12°, and its margins: 12 under the bar, 6 over the art.
        let top = roomy.art.minY - (18 + 50.5 * spread(12))
        let (small, _) = layout(barBottom: top)
        XCTAssertEqual(small.upper?.side, 50)
        XCTAssertEqual(small.lower?.side, 50, "one size for the pair")
        // Its room is all but full: it rests 6 above the art, and no nearer than 12 to the bar.
        XCTAssertEqual(try XCTUnwrap(small.upper).center.y, roomy.art.minY - 6 - 25 * spread(12), accuracy: 0.001)
        XCTAssertGreaterThanOrEqual(try XCTUnwrap(small.upper).center.y - 25 * spread(12), top + 12 - 0.001)
        XCTAssertEqual(small.lower?.center.x, roomy.lower?.center.x)
        XCTAssertEqual(small.lower?.center.y, roomy.lower?.center.y)

        let (smallest, _) = layout(barBottom: roomy.art.minY - (18 + 44.5 * spread(12)))
        XCTAssertEqual(smallest.upper?.side, 44)
        XCTAssertEqual(smallest.lower?.side, 44)
        let (cramped, _) = layout(barBottom: roomy.art.minY - (18 + 43.5 * spread(12)))
        XCTAssertNil(cramped.upper)
        XCTAssertEqual(cramped.lower, roomy.lower, "the lower one has its own room, and is its own size again")
        for other in [small, smallest, cramped] {
            XCTAssertEqual(other.art, roomy.art)
            XCTAssertEqual(other.title, roomy.title)
            XCTAssertEqual(other.steps, roomy.steps)
            XCTAssertEqual(other.link, roomy.link)
            XCTAssertEqual(other.button, roomy.button)
            XCTAssertEqual(other.contentHeight, roomy.contentHeight)
        }

        // Longer words (large text) take the lower one's room.
        let free = roomy.button.minY - roomy.steps[1].text.maxY
        let (wordy, _) = layout(second: 24 + free - (24 + 50.5 * spread(11)))
        XCTAssertEqual(wordy.button, roomy.button, "still Start's place")
        XCTAssertEqual(wordy.lower?.side, 50)
        XCTAssertEqual(wordy.upper?.side, 50)
        XCTAssertEqual(wordy.upper?.center, roomy.upper?.center)
        let (wordier, _) = layout(second: 24 + free - (24 + 43.5 * spread(11)))
        XCTAssertNil(wordier.lower)
        XCTAssertEqual(wordier.upper, roomy.upper)
        // Words so long the screen scrolls: neither the steps nor the button make room.
        let (scrolling, _) = layout(second: 450)
        XCTAssertNil(scrolling.lower)
    }

    /// An iPhone SE's room above the art, 80.5 from the bar: the pair is
    /// 52, the upper one from 12 under the bar to 6 over the art.
    func testOnAShortPhoneThePairIsAboutFifty() throws {
        let (roomy, _) = layout()
        let (short, _) = layout(barBottom: roomy.art.minY - 80.5)
        let upper = try XCTUnwrap(short.upper)
        XCTAssertEqual(upper.side, 52)
        XCTAssertEqual(short.lower?.side, 52)
        XCTAssertGreaterThanOrEqual(upper.center.y - 26 * spread(12), roomy.art.minY - 80.5 + 12)
        XCTAssertEqual(upper.center.y + 26 * spread(12), roomy.art.minY - 6, accuracy: 0.001)
    }

    /// In a narrow window a turned filler stays 8 inside the edge.
    func testAFillerStaysInsideANarrowWindow() throws {
        let (layout, _) = layout(size: CGSize(width: 320, height: 852))
        XCTAssertEqual(try XCTUnwrap(layout.lower).center.x, 320 - 8 - 32 * spread(11), accuracy: 0.001)
        XCTAssertEqual(try XCTUnwrap(layout.upper).center.x, 320 * 0.167, accuracy: 0.001)
        let (sliver, _) = self.layout(size: CGSize(width: 80, height: 852))
        XCTAssertNil(sliver.upper)
        XCTAssertNil(sliver.lower)
    }

    /// A short window: still the slides' place, which now scrolls with 16 around it.
    func testTooTallItScrollsAsTheFirstScreenDoes() {
        let (layout, start) = layout(size: CGSize(width: 393, height: 300))
        XCTAssertEqual(layout.art.minY, 59 + 52 + 16)
        XCTAssertEqual(layout.art.minY, start.gallery.minY)
        XCTAssertEqual(layout.button.minY, layout.art.minY + start.gallery.height + 16, accuracy: 0.001)
        XCTAssertEqual(layout.contentHeight, layout.button.maxY + 48 + 34)
    }

    /// Pair self hosted agent: the Desktop preview 16 under the steps and its
    /// line 12 under that, both centred; Scan QR code stays where Start was.
    func testThePreviewAndItsLineFollowTheSteps() {
        let size = phone
        let start = start(size: size)
        let layout = InstallDesktopLayout(size: size, safeArea: safe, barBottom: 103, start: start, title: .fixed(width: 300, height: 26),
                                          numbers: numbers, steps: [.fixed(width: 250, height: 24), .fixed(width: 220, height: 48)],
                                          button: CGSize(width: 150, height: 56), preview: .fixed(width: 280, height: 98), hint: .fixed(width: 240, height: 20))
        let lastStep = try! XCTUnwrap(layout.steps.last)
        XCTAssertEqual(layout.preview, CGRect(x: 56.5, y: lastStep.text.maxY + 16, width: 280, height: 98))
        XCTAssertEqual(layout.hint, CGRect(x: 76.5, y: layout.preview.maxY + 12, width: 240, height: 20))
        XCTAssertEqual(layout.button.minY, start.button.minY)
        XCTAssertLessThanOrEqual(layout.hint.maxY, layout.button.minY - InstallDesktopLayout.Metrics.margin)
        if let lower = layout.lower {
            XCTAssertGreaterThan(lower.center.y - lower.side, layout.hint.maxY, "a filler never covers the preview or its line")
        }
    }

    /// Setup desktop app: Scan QR code, then Skip for now 4 under it, the
    /// pair as low as a step's actions (16 over the bottom inset); in a
    /// short window the content scrolls to Skip.
    func testSkipSitsUnderScanAsLowAsAStepsActions() {
        let slides = [StartLayout.Slide(title: .fixed(width: 300, height: 34), body: .fixed(width: 300, height: 24))]
        func layout(_ size: CGSize) -> (InstallDesktopLayout, StartLayout) {
            let start = StartLayout(size: size, safeArea: safe, button: CGSize(width: 120, height: 56), cloud: CGSize(width: 120, height: 56),
                                    separator: CGSize(width: 14, height: 20), slides: slides, dots: CGSize(width: 120, height: 26))
            return (InstallDesktopLayout(size: size, safeArea: safe, barBottom: 103, start: start, title: .fixed(width: 300, height: 26),
                                         numbers: numbers, steps: [.fixed(width: 250, height: 24), .fixed(width: 220, height: 24)],
                                         button: CGSize(width: 150, height: 56), skip: CGSize(width: 120, height: 44)), start)
        }
        let (tall, _) = layout(phone)
        XCTAssertEqual(tall.secondary, CGRect(x: 56.5, y: 852 - 34 - 16 - 44, width: 280, height: 44))
        XCTAssertEqual(tall.button, CGRect(x: 56.5, y: tall.secondary.minY - 4 - 56, width: 280, height: 56))
        XCTAssertEqual(tall.contentHeight, 852)

        let (short, _) = layout(CGSize(width: 393, height: 300))
        XCTAssertGreaterThanOrEqual(short.button.minY, short.steps[1].text.maxY + 16, "never over the words")
        XCTAssertEqual(short.secondary.minY, short.button.maxY + 4)
        XCTAssertEqual(short.contentHeight, short.secondary.maxY + 16 + 34)
        XCTAssertGreaterThan(short.contentHeight, 300, "it scrolls")
    }

    /// Where the picture and its line would push Scan QR code down, the
    /// compact picture comes first, then without the line.
    func testOnAShortPhoneThePictureGetsCompactThenLosesItsLine() {
        let size = CGSize(width: 375, height: 667)
        let start = start(size: size)
        func layout(_ full: CGFloat) -> InstallDesktopLayout {
            InstallDesktopLayout(size: size, safeArea: safe, barBottom: 103, start: start, title: .fixed(width: 300, height: 26),
                                 numbers: numbers, steps: [.fixed(width: 250, height: 24), .fixed(width: 220, height: 48)],
                                 button: CGSize(width: 150, height: 56), preview: .fixed(width: 327, height: full),
                                 compactPreview: .fixed(width: 327, height: full - 24), hint: .fixed(width: 240, height: 20))
        }
        let roomy = layout(60)
        XCTAssertFalse(roomy.compactPreview)
        XCTAssertNotEqual(roomy.hint, .zero)
        var y: CGFloat = 60
        while !layout(y).compactPreview { y += 1 }
        let compact = layout(y)
        XCTAssertEqual(compact.preview.height, y - 24)
        XCTAssertNotEqual(compact.hint, .zero, "the line stays while the compact picture fits with it")
        XCTAssertEqual(compact.button.minY, start.button.minY)
        while layout(y).hint != .zero { y += 1 }
        XCTAssertEqual(layout(y).button.minY, start.button.minY, "without its line, Scan QR code still stays put")
    }
}
