import XCTest
@testable import HappyLayout

/// The onboarding chat's additions for setup steps: the card's row, the
/// agent's face, the field, the options and the theme picker.
final class OnboardingChatStepsLayoutTests: XCTestCase {
    private typealias L = OnboardingChatLayout
    private let column = CGRect(x: 16, y: 0, width: 370, height: 0)

    func testACardSitsUnderItsMessageAsABubbleOfTheSameSide() {
        let rows: [L.Row] = [.agent(CGSize(width: 200, height: 44)), .card(CGSize(width: 334, height: 194)), .user(CGSize(width: 60, height: 22))]
        let placed = L.transcript(rows, column: column, gutter: 36).rows
        XCTAssertEqual(placed[0].frame, CGRect(x: 52, y: 12, width: 232, height: 64))
        XCTAssertEqual(placed[0].text, CGRect(x: 68, y: 22, width: 200, height: 44))
        // The same gap as two bubbles of one side, at the agent's edge.
        XCTAssertEqual(placed[1].frame, CGRect(x: 52, y: 80, width: 334, height: 194))
        // The person's answer is a turn on, one line tall.
        XCTAssertEqual(placed[2].frame, CGRect(x: 294, y: 290, width: 92, height: 42))
        // The two corners between the message and its card join, and no other.
        XCTAssertEqual(placed.map(\.joinsAbove), [false, true, false])
        XCTAssertEqual(placed.map(\.joinsBelow), [true, false, false])
    }

    /// Everything the agent says, shows or offers starts at one edge, 12
    /// under its last row where it is offered.
    func testAllTheAgentOffersSharesItsEdge() {
        let size = CGSize(width: 100, height: 44)
        for row in [L.Row.offer(size), .complete(size), .problem(size), .card(size), .typing, .agent(size)] {
            let placed = L.transcript([.agent(CGSize(width: 200, height: 22)), row], column: column, gutter: 36).rows
            XCTAssertEqual(placed[1].frame.minX, 52, "\(row)")
        }
        XCTAssertEqual(L.transcript([.agent(size), .offer(size)], column: column, gutter: 36).rows[1].frame.minY, 12 + 64 + 12)
        XCTAssertEqual(L.transcript([.agent(size), .complete(size)], column: column, gutter: 36).rows[1].frame.minY, 12 + 64 + 12)
        // What is offered is no part of the run: no corner joins it.
        XCTAssertFalse(L.transcript([.agent(size), .offer(size)], column: column, gutter: 36).rows[0].joinsBelow)
    }

    /// The dots are a message of one line, so the words grow out of them where they are.
    func testTheDotsAreAMessageOfOneLine() {
        XCTAssertEqual(L.typing(), CGSize(width: 64, height: 42))
        XCTAssertEqual(L.dots(in: L.typing()), [CGRect(x: 14, y: 17, width: 8, height: 8), CGRect(x: 28, y: 17, width: 8, height: 8), CGRect(x: 42, y: 17, width: 8, height: 8)])
        let dots = L.transcript([.typing], column: column, gutter: 36, lead: 200).rows[0].frame
        let words = L.transcript([.agent(CGSize(width: 200, height: 22))], column: column, gutter: 36, lead: 200).rows[0].frame
        XCTAssertEqual(dots.origin, words.origin)
        XCTAssertEqual(dots.height, words.height)
    }

    /// The field is one line in 48, grows a line at a time to five, and keeps Send on its last.
    func testTheFieldGrowsToFiveLines() {
        XCTAssertEqual(L.field(text: 22), 48)
        XCTAssertEqual(L.field(text: 44), 70)
        XCTAssertEqual(L.field(text: 110), 136)
        XCTAssertEqual(L.field(text: 440), 136)
        let one = L.textBar(column: column, field: 48)
        XCTAssertEqual(one.field, CGRect(x: 16, y: 8, width: 370, height: 48))
        XCTAssertEqual(one.send, CGRect(x: 344, y: 14, width: 36, height: 36))
        XCTAssertEqual(one.height, L.restingFooter)
        let two = L.textBar(column: column, field: 70)
        XCTAssertEqual(two.send, CGRect(x: 344, y: 36, width: 36, height: 36))
        XCTAssertEqual(L.typed(in: one.field, send: one.send), CGRect(x: 34, y: 8, width: 302, height: 48))
    }

    /// An option is as wide as its words up to the agent's side, where they wrap inside it and the pill grows.
    func testAnOptionsWordsWrapInside() {
        XCTAssertEqual(L.optionWidth(334), 298)
        let placed = L.inlineOptions([CGSize(width: 60, height: 20), CGSize(width: 298, height: 40), CGSize(width: 50, height: 20)], width: 334)
        XCTAssertEqual(placed.frames, [CGRect(x: 0, y: 0, width: 96, height: 44), CGRect(x: 0, y: 52, width: 334, height: 64), CGRect(x: 0, y: 124, width: 86, height: 44)])
    }

    func testACardIsNoWiderThanTheAgentsSide() {
        XCTAssertEqual(L.cardWidth(column: 370, gutter: 36), 334)
        XCTAssertEqual(L.cardWidth(column: 370), 370)
        XCTAssertEqual(L.cardWidth(column: 640, gutter: 36), 560)
        XCTAssertEqual(L.cardWidth(column: 288, gutter: 36), 252)
        XCTAssertEqual(L.gutter(face: true), 36)
        XCTAssertEqual(L.gutter(face: false), 0)
    }

    /// Without a face nothing of the transcript is where main didn't have it.
    func testWithoutAGutterTheTranscriptIsAsItWas() {
        let rows: [L.Row] = [.agent(CGSize(width: 200, height: 48)), .user(CGSize(width: 60, height: 24)), .typing]
        XCTAssertEqual(L.transcript(rows, column: column).rows, L.transcript(rows, column: column, gutter: 0, turns: []).rows)
        XCTAssertEqual(L.transcript(rows, column: column).rows[0].frame.minX, 16)
        XCTAssertEqual(L.transcript(rows, column: column).rows[2].frame.minX, 16)
    }

    func testAFaceIsPlacedByItsTurnsFirstRowAlone() {
        let rows: [L.Row] = [.agent(CGSize(width: 200, height: 48)), .card(CGSize(width: 334, height: 194)), .user(CGSize(width: 60, height: 24)), .typing]
        let placed = L.transcript(rows, column: column, gutter: 36).rows
        let faces = L.faces(rows, placed: placed, column: column)
        XCTAssertEqual(faces, [CGRect(x: 16, y: 19, width: 28, height: 28), CGRect(x: 16, y: placed[3].frame.minY + 7, width: 28, height: 28)])
        // A taller card under the same message leaves the face where it was.
        let taller: [L.Row] = [rows[0], .card(CGSize(width: 334, height: 400))]
        XCTAssertEqual(L.faces(taller, placed: L.transcript(taller, column: column, gutter: 36).rows, column: column), [faces[0]])
    }

    /// The agent's words after a step's result begin a turn, though no bubble of the person's is between.
    func testTheAgentsWordsAfterAStepsResultAreATurnOn() {
        let rows: [L.Row] = [.agent(CGSize(width: 200, height: 24)), .card(CGSize(width: 334, height: 194)), .agent(CGSize(width: 200, height: 24))]
        let together = L.transcript(rows, column: column, gutter: 36).rows
        let apart = L.transcript(rows, column: column, gutter: 36, turns: [2]).rows
        XCTAssertEqual(together[2].frame.minY, together[1].frame.maxY + 4)
        XCTAssertEqual(apart[2].frame.minY, apart[1].frame.maxY + 16)
        XCTAssertEqual(L.faces(rows, placed: apart, column: column, turns: [2]).count, 2)
        XCTAssertEqual(L.faces(rows, placed: together, column: column).count, 1)
    }

    /// The transcript keeps the text bar's room whether it shows or not, and ends higher only for a taller field.
    func testTheTranscriptEndsOverTheTextBar() {
        let size = CGSize(width: 402, height: 874)
        let safe = LayoutInsets(top: 62, left: 0, bottom: 34, right: 0)
        XCTAssertEqual(L.restingFooter, 68)
        XCTAssertEqual(L.screen(size: size, safeArea: safe, keyboardTop: nil, footer: 0).transcript.height, 874 - 34 - 68)
        XCTAssertEqual(L.screen(size: size, safeArea: safe, keyboardTop: 500, footer: 90).transcript.height, 500 - 90)
        XCTAssertEqual(L.screen(size: size, safeArea: safe, keyboardTop: 500, footer: 90).footer, CGRect(x: 0, y: 410, width: 402, height: 90))
    }

    func testTheThemePickerIsOneSizeWhateverIsTried() {
        let placed = L.themes(count: 3, column: column, pick: 100)
        XCTAssertEqual(placed.cells.count, 3)
        // The looks' ground: the column wide, a card's 16 over and under the looks.
        XCTAssertEqual(placed.ground, CGRect(x: 16, y: 8, width: 370, height: 110))
        XCTAssertEqual(placed.cells[0], CGRect(x: 16, y: 24, width: 123, height: 78))
        XCTAssertEqual(placed.swatches[0], CGRect(x: 52, y: 24, width: 52, height: 52))
        XCTAssertEqual(placed.names[0], CGRect(x: 16, y: 82, width: 123, height: 20))
        // The pill as wide as its words, as an option is.
        XCTAssertEqual(placed.pick, CGRect(x: 16, y: 130, width: 140, height: 44))
        XCTAssertEqual(placed.height, 186)
        XCTAssertEqual(L.themes(count: 0, column: column, pick: 100).cells, [])
    }

    /// The options and the looks lie in the transcript, under the agent's
    /// words, from its bubbles' edge: their own frames start at the block's origin.
    func testTheOptionsAndLooksAreBlocksOfTheTranscript() {
        let side = L.cardWidth(column: 370, gutter: 36)
        let options = L.inlineOptions([CGSize(width: 100, height: 20), CGSize(width: 200, height: 20)], width: side)
        XCTAssertEqual(options.frames[0].origin, .zero)
        XCTAssertEqual(options.size, CGSize(width: 334, height: 44 + 8 + 44), "the second wraps under the first")
        let rows: [L.Row] = [.agent(CGSize(width: 200, height: 22)), .offer(options.size)]
        let placed = L.transcript(rows, column: column, gutter: 36).rows
        XCTAssertEqual(placed[1].frame.minX, placed[0].frame.minX, "level with the agent's bubbles")
        XCTAssertEqual(placed[1].frame.maxX, column.maxX, "as far as the person's bubbles reach")
        let looks = L.inlineThemes(count: 3, width: side, pick: 100)
        XCTAssertEqual(looks.ground.origin, CGPoint.zero)
        XCTAssertEqual(looks.height, 110 + 12 + 44)
    }

    /// The agent's latest batch starts with its words after the person's,
    /// or after a step's result; its dots are no batch.
    func testTheBatchIsTheAgentsLatestWords() {
        let rows: [L.Row] = [.agent(CGSize(width: 10, height: 10)), .user(CGSize(width: 10, height: 10)), .agent(CGSize(width: 10, height: 10)),
                             .card(CGSize(width: 10, height: 10)), .agent(CGSize(width: 10, height: 10)), .typing]
        XCTAssertEqual(L.batch(rows), 2)
        XCTAssertEqual(L.batch(rows, turns: [4]), 4)
        XCTAssertEqual(L.batch([.typing]), nil)
        XCTAssertEqual(L.batch(Array(rows.prefix(2)) + [.typing]), 0)
    }

    /// A new batch comes to 30% down what's in sight, with the room under
    /// it added; room is never taken away, and the scroll never goes back up.
    func testANewBatchComesToNearTheMiddleAndRoomIsKept() {
        // 874 tall: 62 over (the bar), 104 under (the text bar's room): 708 in sight.
        func follow(content: CGFloat, kept: CGFloat = 0, batch: CGFloat, arrives: Bool, last: CGFloat?, answered: Bool = false, offset: CGFloat = -62) -> (height: CGFloat, offset: CGFloat) {
            L.follow(content: content, kept: kept, batch: batch, arrives: arrives, last: last, answered: answered, offset: offset, frame: 874, top: 62, bottom: 104)
        }
        let first = follow(content: 400, batch: 300, arrives: true, last: 380)
        XCTAssertEqual(first.offset, 300 - 62 - 0.3 * 708, accuracy: 0.001)
        XCTAssertEqual(first.height, 300 + 0.7 * 708, accuracy: 0.001)
        // The options go and the answer and dots come: nothing moves, the room stays.
        let answered = follow(content: 360, kept: first.height, batch: 300, arrives: false, last: 430, answered: true, offset: first.offset)
        XCTAssertEqual(answered.offset, first.offset)
        XCTAssertEqual(answered.height, first.height)
        // A foot out of sight: on just far enough to show it with 16 under it.
        let long = follow(content: 900, batch: 300, arrives: true, last: 850)
        XCTAssertEqual(long.offset, 850 + 16 - (874 - 104))
        // A batch taller than what's in sight shows its start, 12 down, not its end.
        let tall = follow(content: 2000, batch: 300, arrives: true, last: 1990)
        XCTAssertEqual(tall.offset, 300 - 62 - 12)
        // Answered, it may go past the top so the answer and the dots show.
        XCTAssertEqual(follow(content: 2060, kept: tall.height, batch: 300, arrives: false, last: 2048, answered: true, offset: tall.offset).offset, 2048 + 16 - (874 - 104))
        // Never back up: a scroll already past where a batch would go stays.
        XCTAssertEqual(follow(content: 1400, batch: 100, arrives: false, last: nil, offset: 50).offset, 50)
        XCTAssertEqual(L.lead(visible: 708), (708 * 0.3).rounded() - 12)
    }

    /// The person's answer brings the room for the dots under it with it,
    /// so where the chat has to go on it does once, and the dots move nothing.
    func testAnAnswerMakesRoomForTheDotsAfterIt() {
        let column = CGRect(x: 16, y: 0, width: 361, height: 0)
        let asked: [L.Row] = [.agent(CGSize(width: 200, height: 1200))], mine = asked + [.user(CGSize(width: 60, height: 22))]
        func foot(_ rows: [L.Row]) -> CGFloat { L.foot(rows, placed: L.transcript(rows, column: column).rows) }
        XCTAssertEqual(foot(asked), 12 + 1220, "nothing kept while the agent waits")
        XCTAssertEqual(foot(mine), foot(asked) + 16 + 42 + 16 + 42)
        XCTAssertEqual(foot(mine + [.typing]), foot(mine))
        XCTAssertEqual(foot(mine + [.note(CGSize(width: 100, height: 18))]), foot(mine), "a quiet line under it is in that room")
        // Once the agent has spoken, its own last row.
        XCTAssertEqual(foot(mine + [.agent(CGSize(width: 60, height: 44))]), foot(asked) + 16 + 42 + 16 + 64)
        XCTAssertEqual(L.foot([], placed: []), 0)
    }

    /// One curve and no overshoot, the same numbers as Desktop's and Android's.
    func testTheMotionIsTheContracts() {
        typealias M = L.Motion
        XCTAssertEqual([M.move, M.scroll, M.reveal, M.leave, M.change], [0.28, 0.42, 0.2, 0.14, 0.2])
        XCTAssertEqual(M.curve.0, CGPoint(x: 0.2, y: 0))
        XCTAssertEqual(M.curve.1, CGPoint(x: 0, y: 1))
        XCTAssertEqual(M.arrivingScale, 0.92)
        XCTAssertEqual([L.hopCycle, L.hopStagger], [1.2, 0.16])
        XCTAssertEqual(L.hop.min(), -4)
    }
}
