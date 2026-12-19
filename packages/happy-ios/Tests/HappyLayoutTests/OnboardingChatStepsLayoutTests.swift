import XCTest
@testable import HappyLayout

/// The onboarding chat's additions for setup steps: the card's row, the
/// agent's face, open text's footer and the theme picker.
final class OnboardingChatStepsLayoutTests: XCTestCase {
    private typealias L = OnboardingChatLayout
    private let column = CGRect(x: 16, y: 0, width: 370, height: 0)

    func testACardSitsUnderItsMessageAsABubbleOfTheSameSide() {
        let rows: [L.Row] = [.agent(CGSize(width: 200, height: 48)), .card(CGSize(width: 334, height: 194)), .user(CGSize(width: 60, height: 24))]
        let placed = L.transcript(rows, column: column, gutter: 36).rows
        XCTAssertEqual(placed[0].frame, CGRect(x: 52, y: 12, width: 228, height: 68))
        // The same gap as two bubbles of one side, at the agent's edge.
        XCTAssertEqual(placed[1].frame, CGRect(x: 52, y: 86, width: 334, height: 194))
        // The person's answer is a turn on.
        XCTAssertEqual(placed[2].frame.minY, 294)
        XCTAssertEqual(placed[2].frame.maxX, 386)
    }

    func testACardIsNoWiderThanTheAgentsSide() {
        XCTAssertEqual(L.cardWidth(column: 370, gutter: 36), 334)
        XCTAssertEqual(L.cardWidth(column: 370), 360)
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
        XCTAssertEqual(faces, [CGRect(x: 16, y: 20, width: 28, height: 28), CGRect(x: 16, y: placed[3].frame.minY + 8, width: 28, height: 28)])
        // A taller card under the same message leaves the face where it was.
        let taller: [L.Row] = [rows[0], .card(CGSize(width: 334, height: 400))]
        XCTAssertEqual(L.faces(taller, placed: L.transcript(taller, column: column, gutter: 36).rows, column: column), [faces[0]])
    }

    /// The agent's words after a step's result begin a turn, though no bubble of the person's is between.
    func testTheAgentsWordsAfterAStepsResultAreATurnOn() {
        let rows: [L.Row] = [.agent(CGSize(width: 200, height: 24)), .card(CGSize(width: 334, height: 194)), .agent(CGSize(width: 200, height: 24))]
        let together = L.transcript(rows, column: column, gutter: 36).rows
        let apart = L.transcript(rows, column: column, gutter: 36, turns: [2]).rows
        XCTAssertEqual(together[2].frame.minY, together[1].frame.maxY + 6)
        XCTAssertEqual(apart[2].frame.minY, apart[1].frame.maxY + 14)
        XCTAssertEqual(L.faces(rows, placed: apart, column: column, turns: [2]).count, 2)
        XCTAssertEqual(L.faces(rows, placed: together, column: column).count, 1)
    }

    /// The lane under the transcript: the options at its top, the bar on
    /// its floor, never one over the other, and never less than what
    /// follows the answer.
    func testTheLaneKeepsTheOptionsOverTheBarAndTheAnswersRoom() {
        let label = CGSize(width: 100, height: 20)
        let one = L.options([label, label], column: column)
        XCTAssertEqual(one.height, 8 + 44 + 12)
        let four = L.options(Array(repeating: CGSize(width: 250, height: 20), count: 4), column: column)
        XCTAssertEqual(four.height, 8 + 4 * 44 + 3 * 8 + 12)
        // Nothing offered and nothing waited for: the footer's own 12.
        XCTAssertEqual(L.lane(over: 0, bar: false, answer: 0, waits: false), 12)
        // Four rows of options: theirs alone (the answer's room is less).
        XCTAssertEqual(L.lane(over: four.height, bar: false, answer: 44, waits: true), four.height)
        // With the bar: it starts 8 under the last option's row, 50 tall, 12 over the floor.
        let both = L.lane(over: four.height, bar: true, answer: 44, waits: true)
        XCTAssertEqual(both, four.height - 12 + 8 + 50 + 12)
        let bar = L.textBar(column: column, field: 50)
        let field = bar.field.offsetBy(dx: 0, dy: both - bar.height)
        XCTAssertEqual(field.minY - four.frames[3].maxY, 8, "the bar under the options, never on them")
        // One row: less than what follows a tap, so the lane keeps that: a turn's gap and the
        // answer's bubble (14 + 44), a turn's gap and the dots (14 + 40), and its own 12.
        XCTAssertEqual(L.lane(over: one.height, bar: false, answer: 44, waits: true), 14 + 44 + 14 + 40 + 12)
        XCTAssertEqual(L.lane(over: one.height, bar: true, answer: 44, waits: true), 14 + 44 + 14 + 40 + 12)
        // The bar alone: a line of words and the dots have their room over it.
        XCTAssertEqual(L.lane(over: 0, bar: true, answer: 44, waits: true), 124)
        XCTAssertEqual(L.lane(over: 0, bar: true, answer: 0, waits: false), L.restingFooter)
        // A card is the answer: the dots' room under it.
        XCTAssertEqual(L.lane(over: 0, bar: false, answer: 0, waits: true), 14 + 40 + 12)
        // An answer on its way: the dots' room is there before them, whatever the answer took.
        XCTAssertEqual(L.lane(over: 0, bar: false, answer: 0, waits: false, sent: true), 14 + 40 + 12)
        XCTAssertEqual(L.lane(over: 0, bar: false, answer: 0, waits: false, sent: false), 12)
    }

    /// A lane says its own room: the transcript ends at it, with no bar's room kept under.
    func testTheTranscriptEndsAtTheLane() {
        let size = CGSize(width: 402, height: 874)
        let safe = LayoutInsets(top: 62, left: 0, bottom: 34, right: 0)
        XCTAssertEqual(L.screen(size: size, safeArea: safe, keyboardTop: nil, footer: 12, resting: 0).transcript.height, 874 - 34 - 12)
        XCTAssertEqual(L.screen(size: size, safeArea: safe, keyboardTop: nil, footer: 12).transcript.height, 874 - 34 - L.restingFooter)
        XCTAssertEqual(L.screen(size: size, safeArea: safe, keyboardTop: 500, footer: 124, resting: 0).footer, CGRect(x: 0, y: 376, width: 402, height: 124))
    }

    func testTheThemePickerIsOneSizeWhateverIsTried() {
        let placed = L.themes(count: 3, column: column)
        XCTAssertEqual(placed.cells.count, 3)
        // The looks' glass: the column wide, 14 over and under the looks.
        XCTAssertEqual(placed.ground, CGRect(x: 16, y: 8, width: 370, height: 104))
        XCTAssertEqual(placed.cells[0], CGRect(x: 16, y: 22, width: 123, height: 76))
        XCTAssertEqual(placed.swatches[0], CGRect(x: 52, y: 22, width: 52, height: 52))
        XCTAssertEqual(placed.names[0], CGRect(x: 16, y: 80, width: 123, height: 18))
        XCTAssertEqual(placed.pick, CGRect(x: 16, y: 124, width: 370, height: 44))
        XCTAssertEqual(placed.height, 180)
        XCTAssertEqual(L.lane(over: placed.height, bar: true, answer: 44, waits: true), 180 - 12 + L.restingFooter)
        XCTAssertEqual(L.themes(count: 0, column: column).cells, [])
    }

    /// The options and the looks lie in the transcript, under the agent's
    /// words, from its bubbles' edge: their own frames start at the block's origin.
    func testTheOptionsAndLooksAreBlocksOfTheTranscript() {
        let side = L.cardWidth(column: 370, gutter: 36)
        let options = L.inlineOptions([CGSize(width: 100, height: 20), CGSize(width: 200, height: 20)], width: side)
        XCTAssertEqual(options.frames[0].origin, .zero)
        XCTAssertEqual(options.size, CGSize(width: 334, height: 44 + 8 + 44), "the second wraps under the first")
        let rows: [L.Row] = [.agent(CGSize(width: 200, height: 24)), .card(options.size)]
        let placed = L.transcript(rows, column: column, gutter: 36).rows
        XCTAssertEqual(placed[1].frame.minX, placed[0].frame.minX, "level with the agent's bubbles")
        XCTAssertEqual(placed[1].frame.maxX, column.maxX, "as far as the person's bubbles reach")
        let looks = L.inlineThemes(count: 3, width: side)
        XCTAssertEqual(looks.ground.origin, .zero)
        XCTAssertEqual(looks.height, 104 + 12 + 44)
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
        let first = L.follow(content: 400, kept: 0, batch: 300, batchTop: 300, last: 380, offset: -62, frame: 874, top: 62, bottom: 104)
        XCTAssertEqual(first.offset, 300 - 62 - 0.3 * 708, accuracy: 0.001)
        XCTAssertEqual(first.height, 300 + 0.7 * 708, accuracy: 0.001)
        // The options go and the answer and dots come: nothing moves, the room stays.
        let answered = L.follow(content: 360, kept: first.height, batch: 300, batchTop: nil, last: 430, offset: first.offset, frame: 874, top: 62, bottom: 104)
        XCTAssertEqual(answered.offset, first.offset)
        XCTAssertEqual(answered.height, first.height)
        // A batch taller than what's in sight shows its start, not its end.
        let tall = L.follow(content: 2000, kept: 0, batch: 300, batchTop: 300, last: 1990, offset: -62, frame: 874, top: 62, bottom: 104)
        XCTAssertEqual(tall.offset, 300 - 62 - 12)
        // Never back up: a scroll already past where a batch would go stays.
        XCTAssertEqual(L.follow(content: 1400, kept: 0, batch: 100, batchTop: nil, last: nil, offset: 50, frame: 874, top: 62, bottom: 104).offset, 50)
        XCTAssertEqual(L.lead(visible: 708), (708 * 0.3).rounded() - 12)
    }
}
