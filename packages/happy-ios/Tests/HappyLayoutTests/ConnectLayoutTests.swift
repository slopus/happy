import XCTest
@testable import HappyLayout

final class ConnectLayoutTests: XCTestCase {
    private let phone = CGSize(width: 393, height: 852)
    /// The window's: the bar is this screen's own and sits over the slides' top row.
    private let safe = LayoutInsets(top: 59, left: 0, bottom: 34, right: 0)

    /// The slides for the same window: four, two title lines and two body lines at the tallest.
    private func start(size: CGSize) -> StartLayout {
        let slides = [(1, 2), (2, 1), (1, 1), (2, 2)].map { lines in
            StartLayout.Slide(
                title: Measurable { CGSize(width: $0, height: CGFloat(lines.0) * 34) },
                body: Measurable { CGSize(width: $0, height: CGFloat(lines.1) * 24) }
            )
        }
        return StartLayout(size: size, safeArea: safe, button: CGSize(width: 150, height: 56), cloud: CGSize(width: 150, height: 56),
                           slides: slides, dots: CGSize(width: 120, height: 26))
    }

    /// "1." is narrower than "2.", as in most faces.
    private let numbers: [Measurable] = [.fixed(width: 14, height: 24), .fixed(width: 16, height: 24)]

    /// The link's step, 250 wide on one line, and a second step of `second` height.
    private func layout(size: CGSize? = nil, second: CGFloat = 24, barBottom: CGFloat = 103) -> (ConnectLayout, StartLayout) {
        let size = size ?? phone
        let start = start(size: size)
        return (ConnectLayout(size: size, safeArea: safe, barBottom: barBottom, start: start, title: .fixed(width: 300, height: 26),
                              numbers: numbers, words: [.fixed(width: 250, height: 24), .fixed(width: 220, height: second)]), start)
    }

    private func servers(size: CGSize? = nil, message: Measurable? = .fixed(width: 250, height: 24), _ cards: [CGFloat]) -> ServersLayout {
        let size = size ?? phone
        return ServersLayout(size: size, safeArea: safe, barBottom: 103, start: start(size: size), title: .fixed(width: 300, height: 26), message: message, cards: cards)
    }

    /// Both buttons are where the slides' Continue and the room under it
    /// are, whatever is over them, and Your servers' two with them.
    func testTheButtonsAreWhereTheSlidesAre() {
        for size in [phone, CGSize(width: 375, height: 667), CGSize(width: 430, height: 932), CGSize(width: 1024, height: 1366)] {
            let (steps, start) = layout(size: size)
            for other in [steps, layout(size: size, second: 450).0] {
                XCTAssertEqual(other.primary, start.button, "\(size)")
                XCTAssertEqual(other.secondary, start.cloud, "\(size)")
            }
            for list in [servers(size: size, [208]), servers(size: size, [400, 700]), servers(size: size, message: nil, [108])] {
                XCTAssertEqual([list.primary, list.secondary], [start.button, start.cloud], "\(size)")
            }
        }
        let (layout, _) = layout()
        XCTAssertEqual(layout.primary, CGRect(x: 56.5, y: 852 - 34 - 16 - 56 - 12 - 56, width: 280, height: 56))
        XCTAssertEqual(layout.secondary, CGRect(x: 56.5, y: 852 - 34 - 16 - 56, width: 280, height: 56))
        XCTAssertEqual(layout.contentHeight, 852)
        XCTAssertEqual(layout.fade, [])
    }

    /// Your servers starts 8 under the bar: its line 12 under the title,
    /// each account's card as wide as the column, the first 24 under that
    /// and one 16 under another.
    func testTheListStartsUnderTheBar() {
        let layout = servers([208, 132])
        XCTAssertEqual(layout.title, CGRect(x: 46.5, y: 111, width: 300, height: 26))
        XCTAssertEqual(layout.message, CGRect(x: 71.5, y: 149, width: 250, height: 24))
        XCTAssertEqual(layout.cards, [CGRect(x: 24, y: 197, width: 345, height: 208), CGRect(x: 24, y: 421, width: 345, height: 132)])
        XCTAssertEqual(ServersLayout.column(size: phone, safeArea: safe), 345)
        XCTAssertEqual(layout.contentHeight, 852)
        XCTAssertEqual(layout.fade, [])
        // None to open: no line, the cards 24 under the title.
        let empty = servers(message: nil, [108])
        XCTAssertEqual(empty.message, .zero)
        XCTAssertEqual(empty.cards, [CGRect(x: 24, y: 161, width: 345, height: 108)])
        XCTAssertEqual([empty.primary, empty.secondary], [layout.primary, layout.secondary])
    }

    /// A list taller than its room scrolls until its end is 24 over the
    /// first button, fading out under the bar and over it.
    func testALongListScrollsClearOfTheButtonsAndFades() {
        let layout = servers([300, 300])
        XCTAssertEqual(layout.cards[1].maxY, 813)
        XCTAssertEqual(layout.primary.minY, 678)
        // Scrolled to its end, 813 is 24 over 678.
        XCTAssertEqual(layout.contentHeight, 813 + 24 + (852 - 678))
        let expected: [(CGFloat, Double)] = [(0, 0), (103, 0), (111, 1), (646, 1), (674, 0), (852, 0)]
        XCTAssertEqual(layout.fade.map(\.alpha), expected.map(\.1))
        for (stop, (y, _)) in zip(layout.fade, expected) { XCTAssertEqual(stop.location, Double(y / 852), accuracy: 0.0001) }
        // One more point than fits is what it takes.
        let room = 678 - 24 - layout.cards[0].minY
        XCTAssertEqual(servers([room]).contentHeight, 852)
        XCTAssertEqual(servers([room + 1]).contentHeight, 853)
    }

    /// The art is the slides' square at the slides' place; the words follow it as a slide's do.
    func testTheArtIsWhereTheSlidesArtIs() {
        let (layout, start) = layout()
        XCTAssertEqual(layout.art, start.art.offsetBy(dx: start.gallery.minX, dy: start.gallery.minY))
        XCTAssertEqual(layout.title.minY, layout.art.maxY + 24)
        XCTAssertEqual(layout.steps.first?.text.minY, layout.title.maxY + 12)
        for frame in [layout.art, layout.title, layout.primary, layout.secondary] {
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
        let layout = ConnectLayout(size: size, safeArea: safe, barBottom: 103, start: start, title: .fixed(width: 250, height: 26),
                                   numbers: numbers, words: [long, .fixed(width: 200, height: 24)])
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

    /// Onboarding's Set up your computer draws its three steps as the same
    /// block, centred in its column from the content's top: numbers in one
    /// column as wide as the widest, words after it, wrapping under their
    /// own words, 8 between the steps.
    func testOnboardingsThreeStepsAreTheSameBlockCentredInTheColumn() {
        let column: CGFloat = 327
        let numbers = self.numbers + [.fixed(width: 15, height: 24)]
        let long = Measurable { offered in offered < 320 ? CGSize(width: offered, height: 72) : CGSize(width: 320, height: 24) }
        let block = NumberedStepsLayout(width: column, numbers: numbers, words: [.fixed(width: 280, height: 48), long, .fixed(width: 260, height: 48)])
        // 327 less the widest number's 16 and 8: 303 for the words, all of it taken by the wrapped step;
        // every number's frame is the numbers' column, 16 wide.
        XCTAssertEqual(block.size, CGSize(width: 327, height: 48 + 8 + 72 + 8 + 48))
        XCTAssertEqual(block.centred(in: column), [
            .init(number: CGRect(x: 0, y: 0, width: 16, height: 24), text: CGRect(x: 24, y: 0, width: 280, height: 48)),
            .init(number: CGRect(x: 0, y: 56, width: 16, height: 24), text: CGRect(x: 24, y: 56, width: 303, height: 72)),
            .init(number: CGRect(x: 0, y: 136, width: 16, height: 24), text: CGRect(x: 24, y: 136, width: 260, height: 48)),
        ])
        // Narrower words: the block is as wide as the widest step, centred: (327 - 264) / 2.
        let narrow = NumberedStepsLayout(width: column, numbers: numbers, words: [.fixed(width: 200, height: 24), .fixed(width: 240, height: 24), .fixed(width: 180, height: 24)])
        XCTAssertEqual(narrow.size.width, 16 + 8 + 240)
        XCTAssertEqual(narrow.centred(in: column, y: 10).first?.number.origin, CGPoint(x: 31.5, y: 10))
    }

    /// Words that don't fit over the buttons rise with the art just far
    /// enough to end 16 over them, and nothing scrolls.
    func testWordsThatDontFitRiseOnlyAsFarAsTheyMust() {
        let (at, start) = layout()
        let free = at.primary.minY - 16 - at.steps[1].text.maxY
        XCTAssertGreaterThan(free, 0)
        // As much as fits stays on the hero line.
        let (full, _) = layout(second: 24 + free)
        XCTAssertEqual(full.art, start.hero.art)
        XCTAssertEqual(full.title.minY, start.hero.title)
        let (risen, _) = layout(second: 24 + free + 40)
        XCTAssertEqual(risen.art.minY, start.hero.art.minY - 40)
        XCTAssertEqual(risen.title.minY, start.hero.title - 40)
        XCTAssertEqual(risen.steps[1].text.maxY, risen.primary.minY - 16)
        XCTAssertEqual(risen.link.midY, risen.steps[0].text.midY)
        XCTAssertEqual(risen.contentHeight, 852)
    }

    /// Past the bar it rises no further, and the rest scrolls.
    func testTallerWordsRiseToTheBarAndScrollUnderTheButtons() {
        let (layout, start) = layout(second: 450)
        XCTAssertEqual(layout.art.minY, 103)
        XCTAssertEqual(layout.primary, start.button)
        XCTAssertEqual(layout.contentHeight, layout.steps[1].text.maxY + 16 + 852 - layout.primary.minY)
        XCTAssertEqual(layout.fade.count, 6)
    }

    /// The site is the first step's words, a 40 tall target around their
    /// middle, 6 either side of them.
    func testTheSiteIsATarget() {
        let (layout, _) = layout()
        let words = layout.steps[0].text
        XCTAssertEqual(layout.link, CGRect(x: words.minX - 6, y: words.midY - 20, width: 250 + 12, height: 40))
        XCTAssertEqual(layout.linkLabel, CGRect(x: 6, y: 8, width: 250, height: 24))
    }

    private func spread(_ degrees: CGFloat) -> CGFloat { ConnectLayout.spread(degrees) }

    /// The screens after this one put their TV and title where this one has them.
    func testTheHeroIsThisScreensTVAndTitleTop() {
        for size in [phone, CGSize(width: 375, height: 667), CGSize(width: 393, height: 500)] {
            let (layout, start) = layout(size: size)
            let hero = start.hero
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
        XCTAssertEqual(lower.center.y, wordsBottom + (layout.primary.minY - wordsBottom) * 0.44, accuracy: 0.001)
        // Turned, each keeps 12 clear of a control at either end of its room (6 of the art), and 8 of the window's sides.
        let up = 32 * spread(12), low = 32 * spread(11)
        XCTAssertEqual(spread(12), 1.1861, accuracy: 0.0001)
        XCTAssertGreaterThanOrEqual(upper.center.y - up, 103 + 12)
        XCTAssertLessThanOrEqual(upper.center.y + up, layout.art.minY - 6)
        XCTAssertGreaterThanOrEqual(lower.center.y - low, wordsBottom + 12)
        XCTAssertLessThanOrEqual(lower.center.y + low, layout.primary.minY - 12)
        XCTAssertGreaterThanOrEqual(upper.center.x - up, 8)
        XCTAssertLessThanOrEqual(lower.center.x + low, 393 - 8)
    }

    /// A short phone: the pair shrinks together to what the tighter room
    /// holds, turned, with 12 between it and a control (the bar, the link,
    /// Scan QR code) and 6 between it and the art, which takes no tap;
    /// under 44 the upper one moves beside the art, and where that has no
    /// room either it is left out and the other is its own size. Nothing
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
        // Under that it is beside the art, as high as the bar lets it, and the pair is its own size again.
        let beside = try XCTUnwrap(cramped.upper)
        XCTAssertEqual(beside.side, 64)
        XCTAssertEqual(beside.center.y - 32 * spread(12), roomy.art.minY - (18 + 43.5 * spread(12)) + 12, accuracy: 0.001)
        XCTAssertLessThanOrEqual(beside.center.x + 32 * spread(12), cramped.art.minX - 6)
        XCTAssertLessThanOrEqual(beside.center.y + 32 * spread(12), cramped.title.minY - 12)
        XCTAssertEqual(cramped.lower, roomy.lower)
        // No room beside the art either, over the title.
        let (none, _) = layout(barBottom: roomy.title.minY - (24 + 43.5 * spread(12)))
        XCTAssertNil(none.upper)
        XCTAssertEqual(none.lower, roomy.lower, "the lower one has its own room")
        for other in [small, smallest, cramped, none] {
            XCTAssertEqual(other.art, roomy.art)
            XCTAssertEqual(other.title, roomy.title)
            XCTAssertEqual(other.steps, roomy.steps)
            XCTAssertEqual(other.link, roomy.link)
            XCTAssertEqual(other.primary, roomy.primary)
            XCTAssertEqual(other.contentHeight, roomy.contentHeight)
        }

        // Longer words (large text) take the lower one's room.
        let free = roomy.primary.minY - roomy.steps[1].text.maxY
        let (wordy, _) = layout(second: 24 + free - (24 + 50.5 * spread(11)))
        XCTAssertEqual(wordy.primary, roomy.primary)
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

    /// A window too short for the slides: the art rises to the bar,
    /// and the buttons stay at the window's foot, what is over them scrolling.
    func testAShortWindowKeepsTheButtonsAtItsFoot() {
        let (layout, start) = layout(size: CGSize(width: 393, height: 400))
        XCTAssertEqual(start.gallery.minY, 59 + 52 + 16)
        XCTAssertEqual(layout.art.minY, 103)
        XCTAssertEqual(layout.art.width, 56, "a short window's one art size")
        XCTAssertGreaterThan(start.cloud.maxY, 400)
        XCTAssertEqual(layout.secondary, CGRect(x: 56.5, y: 400 - 34 - 16 - 56, width: 280, height: 56))
        XCTAssertEqual(layout.primary, CGRect(x: 56.5, y: 400 - 34 - 16 - 56 - 12 - 56, width: 280, height: 56))
        XCTAssertEqual(layout.contentHeight, layout.steps[1].text.maxY + 16 + 400 - layout.primary.minY)
        XCTAssertEqual(layout.fade.map(\.location), layout.fade.map(\.location).sorted())
    }
}
