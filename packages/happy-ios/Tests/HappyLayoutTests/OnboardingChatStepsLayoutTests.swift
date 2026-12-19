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

    /// An answer too long for one line wraps in its pill, and the pill is
    /// as tall as its lines: the next option starts 8 under it, never on it.
    func testAWrappedOptionIsAsTallAsItsLines() {
        let column = CGRect(x: 16, y: 0, width: 343, height: 0)
        // 20 a line at the width the button gives its label; 297 is one line's natural width.
        let lines = { (count: CGFloat) in Measurable { width in CGSize(width: min(width, 297 * count), height: 20 * (297 * count / max(1, width)).rounded(.up)) } }
        let short = Measurable.fixed(CGSize(width: 120, height: 20))
        let placed = L.options([short, lines(3), short, short], column: column)
        // Three lines and the inverted button's 8 over and under: 76.
        XCTAssertEqual(placed.frames[1], CGRect(x: 16, y: 8 + 44 + 8, width: 343, height: 76))
        XCTAssertEqual(placed.frames[2].minY, placed.frames[1].maxY + 8)
        XCTAssertEqual(placed.frames[3].minY, placed.frames[2].minY, "short ones still share a row")
        XCTAssertEqual(placed.height, placed.frames[3].maxY + 12)
        for (i, a) in placed.frames.enumerated() {
            for b in placed.frames[(i + 1)...] { XCTAssertTrue(a.intersection(b).isNull || a.intersection(b).isEmpty, "\(a) on \(b)") }
        }
        // One-line options are as before: 44 tall.
        XCTAssertEqual(L.options([short, short], column: column).frames.map(\.height), [44, 44])
    }

    /// Options taller than the screen leaves them scroll under the agent's
    /// last words, which stay in sight over them, keyboard down or up.
    func testTallOptionsLeaveTheQuestionInSight() {
        let question: [L.Row] = [.agent(CGSize(width: 232, height: 96))]
        // An SE's room under its bar (64) down to the safe area's bottom (667): the question's
        // 12 + 116 + 16 is under half of it, so all of it stays; the footer takes the rest.
        XCTAssertEqual(L.footerLimit(floor: 667, top: 64, rows: question), 603 - 144)
        // The keyboard up (its top at 409): the question still fits in half the room.
        XCTAssertEqual(L.footerLimit(floor: 409, top: 64, rows: question), 345 - 144)
        // A question longer than half the room keeps half.
        XCTAssertEqual(L.footerLimit(floor: 409, top: 64, rows: [.agent(CGSize(width: 232, height: 200))]), 345 - 172.5)
        // A one-line question keeps the least room, 120.
        XCTAssertEqual(L.footerLimit(floor: 667, top: 64, rows: [.agent(CGSize(width: 100, height: 24))]), 603 - 120)
        // Never less than the bar's own room.
        XCTAssertEqual(L.footerLimit(floor: 200, top: 64, rows: question), L.restingFooter)
        // Over the bar, the options have what the bar's room leaves; they show in the same.
        let limit = L.footerLimit(floor: 667, top: 64, rows: question)
        XCTAssertEqual(L.optionsRoom(limit: limit, bar: true), limit - 70 + 12)
        XCTAssertEqual(L.optionsShown(footer: limit, bar: true), L.optionsRoom(limit: limit, bar: true))
        XCTAssertEqual(L.optionsRoom(limit: limit, bar: false), limit)
        XCTAssertEqual(L.optionsShown(footer: limit, bar: false), limit)
        // Options that fit show whole: their footer is the lane, and they show in all of their own height.
        let fits = L.options([Measurable.fixed(CGSize(width: 120, height: 20))], column: column).height
        XCTAssertEqual(L.optionsShown(footer: L.openFooter(over: fits), bar: true), fits)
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
}
