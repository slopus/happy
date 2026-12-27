#if canImport(UIKit)
import HappyCore
import HappyLayout
@testable import HappyUI
import UIKit
import XCTest

/// A table's column is as wide as its longest word as drawn: the
/// character-count estimate alone broke bold ones ("Deskto/p").
final class TableColumnWordsTests: XCTestCase {
    private static let words = ["Part", "Server", "Desktop", "Android", "WWWWWWWW", "notifications"]

    /// Each cell of the table in `source`: its words and the layout drawn.
    private func cells(_ source: String, scale: CGFloat) -> [ChatTextLayout] {
        var key = ChatPlanner.Key(width: 394, maxContentWidth: 10_000, environment: TextEnvironment(scale: TextScale(multiplier: scale), displayScale: 3), language: "en")
        key.bubbles = true
        let item = ChatItem(id: "table", role: .agent, pieces: [.text(source)], delivery: .sent)
        let plan = ChatPlanner.plan(item, key: key, copied: nil, syntax: CodeSyntaxService())
        return plan.items.flatMap { item -> [ChatTextLayout] in
            guard case .scroller(let table, _, _, _) = item else { return [] }
            return table.items.compactMap { if case .text(let layout, _) = $0 { layout } else { nil } }
        }
    }

    func testNoWordBreaksInAColumnAtAnyTextSize() {
        let rows = Self.words.dropFirst().map { "| **\($0)** | ok |" }.joined(separator: "\n")
        for scale: CGFloat in [0.823, 1, 1.353, 1.786] {
            let cells = cells("| Part | Result |\n| --- | --- |\n\(rows)", scale: scale)
            for word in Self.words {
                guard let cell = cells.first(where: { $0.string.string == word }) else { XCTFail("no \(word)"); continue }
                XCTAssertEqual(cell.size.height, ChatTextLayout(unwrapped: cell.string).size.height, accuracy: 0.5, "\(word) breaks at \(scale)")
            }
        }
    }

    /// Only what can't break counts: a hyphen and Chinese still wrap.
    func testAWordEndsWhereALineMayBreak() {
        func widest(_ text: String) -> CGFloat { MeasuredText(NSAttributedString(string: text, attributes: [.font: UIFont.systemFont(ofSize: 16)])).widestWord }
        XCTAssertEqual(widest(""), 0)
        XCTAssertEqual(widest("a Desktop  is"), widest("Desktop"), accuracy: 0.01)
        XCTAssertLessThan(widest("server-side"), widest("serverside"))
        XCTAssertLessThan(widest("\u{4F60}\u{597D}\u{4E16}\u{754C}"), 40)
    }
}
#endif
