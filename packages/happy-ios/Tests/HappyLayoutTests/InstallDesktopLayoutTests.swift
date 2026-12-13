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
    private func layout(size: CGSize? = nil, second: CGFloat = 24) -> (InstallDesktopLayout, StartLayout) {
        let size = size ?? phone
        let start = start(size: size)
        let layout = InstallDesktopLayout(
            size: size,
            safeArea: safe,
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

    /// Where the first screen offers Happy Cloud under Start, Start rises,
    /// and Scan QR code rises with it.
    func testScanRisesWithStartOverHappyCloud() {
        let slides = [(1, 2), (2, 1), (1, 1), (2, 2)].map { lines in
            StartLayout.Slide(
                title: Measurable { CGSize(width: $0, height: CGFloat(lines.0) * 34) },
                body: Measurable { CGSize(width: $0, height: CGFloat(lines.1) * 24) }
            )
        }
        let start = StartLayout(size: phone, safeArea: safe, button: CGSize(width: 120, height: 56), cloud: CGSize(width: 200, height: 44),
                                slides: slides, dots: CGSize(width: 120, height: 26))
        let layout = InstallDesktopLayout(size: phone, safeArea: safe, start: start, title: .fixed(width: 300, height: 26),
                                          numbers: numbers, steps: [.fixed(width: 250, height: 24), .fixed(width: 220, height: 24)],
                                          button: CGSize(width: 150, height: 56))
        XCTAssertEqual(start.bottomPadding, 80)
        XCTAssertEqual(layout.secondary, CGRect(x: 56.5, y: 750, width: 280, height: 44))
        XCTAssertEqual(layout.button.minY, start.button.minY)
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
        let layout = InstallDesktopLayout(size: size, safeArea: safe, start: start, title: .fixed(width: 250, height: 26), numbers: numbers,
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

    /// A short window: still the slides' place, which now scrolls with 16 around it.
    func testTooTallItScrollsAsTheFirstScreenDoes() {
        let (layout, start) = layout(size: CGSize(width: 393, height: 300))
        XCTAssertEqual(layout.art.minY, 59 + 52 + 16)
        XCTAssertEqual(layout.art.minY, start.gallery.minY)
        XCTAssertEqual(layout.button.minY, layout.art.minY + start.gallery.height + 16, accuracy: 0.001)
        XCTAssertEqual(layout.contentHeight, layout.button.maxY + 48 + 34)
    }
}
