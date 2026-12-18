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

    func testOpenTextKeepsTheBarOnTheFloorUnderTheOptions() {
        // Nothing offered: the bar's room alone.
        XCTAssertEqual(L.openFooter(options: [], column: column).height, L.restingFooter)
        // One row of options: 8 over them, 44, then the bar's own 8 + 50 + 12.
        let label = CGSize(width: 60, height: 20)
        let one = L.openFooter(options: [label, label], column: column)
        XCTAssertEqual(one.height, 8 + 44 + 70)
        XCTAssertEqual(one.frames[0].minY, 8)
        // Room for the answer's bubble (a turn's gap and 44) where one row is less.
        XCTAssertEqual(L.openFooter(options: [label, label], column: column, answer: 44).height, 14 + 44 + 70)
        // Rows enough already: nothing added.
        let many = Array(repeating: CGSize(width: 150, height: 20), count: 5)
        XCTAssertEqual(L.openFooter(options: many, column: column, answer: 44).height, L.openFooter(options: many, column: column).height)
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
        XCTAssertEqual(L.openFooter(over: placed.height), 180 - 12 + L.restingFooter)
        XCTAssertEqual(L.themes(count: 0, column: column).cells, [])
    }
}
