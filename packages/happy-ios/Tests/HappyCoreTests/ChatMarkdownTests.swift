import HappyCore
import XCTest

final class ChatMarkdownTests: XCTestCase {
    func testAllFourDelimitersKeepTheirOriginalSource() {
        let blocks = ChatMarkdown.parse(#"For $x_i$ and \(\alpha\), show $$\frac{1}{2}$$ then \[\sqrt{x}\]."#, joiningSoftBreaks: true)
        XCTAssertEqual(blocks.map(text), [#"For $x_i$ and \(\alpha\), show"#, #"$$\frac{1}{2}$$"#, "then", #"\[\sqrt{x}\]"#, "."])
        let formulas = blocks.flatMap(spans).compactMap(\.math)
        XCTAssertEqual(formulas.map(\.latex), [#"x_i"#, #"\alpha"#, #"\frac{1}{2}"#, #"\sqrt{x}"#])
        XCTAssertEqual(formulas.map(\.display), [false, false, true, true])
    }

    func testCodeCurrencyAndEscapesAreOpaqueWhenMathIsNearby() {
        let input = #"""
        $5 and $10. Then $x^2$. A literal \$3 and `$n$`.
        ```bash
        echo '$q$ \[y\]'
        ```
        ~~~md
        \(z\)
        ~~~
        A limit $x$5 and \(\sqrt{n}\).
        """#
        let blocks = ChatMarkdown.parse(input, joiningSoftBreaks: true)
        XCTAssertEqual(text(blocks[0]), #"$5 and $10. Then $x^2$. A literal $3 and $n$."#)
        XCTAssertEqual(blocks[1], .codeBlock(language: "bash", content: #"echo '$q$ \[y\]'"#))
        XCTAssertEqual(blocks[2], .codeBlock(language: "md", content: #"\(z\)"#))
        XCTAssertEqual(blocks.flatMap(spans).compactMap { $0.math?.latex }, ["x^2", #"\sqrt{n}"#])
    }

    func testMultilineTeXIsOpaqueToTheClusterSoftBreakPass() {
        let equation = #"""
        \[
        \begin{aligned}
        f(x) &= |x| \\
        y &= \frac{a}{b}
        \end{aligned}
        \]
        """#
        let blocks = ChatMarkdown.parse("Intro\ncontinued\n\(equation)\nOutro", joiningSoftBreaks: true)
        XCTAssertEqual(blocks.map(text), ["Intro continued", equation, "Outro"])
        XCTAssertEqual(spans(blocks[1]).first?.math?.latex, String(equation.dropFirst(3).dropLast(3)))
    }

    func testTableSeparatorsInsideMathAndIncompleteStreamingSource() {
        let table = ChatMarkdown.parse("| expression | note |\n| --- | --- |\n| $|x|$ | length |")
        guard case .table(_, let rows) = table.first else { return XCTFail("Expected a table") }
        XCTAssertEqual(rows[0].count, 2)
        XCTAssertEqual(rows[0][0].first?.math?.latex, "|x|")
        let incomplete = #"Pending $x_1 and \(\frac{1}{2}"#
        XCTAssertEqual(ChatMarkdown.parse(incomplete).map(text), [incomplete])
        XCTAssertTrue(ChatMarkdown.parse(incomplete).flatMap(spans).allSatisfy { $0.math == nil })
        XCTAssertTrue(LegacyMarkdown.parse(#"$x$ and \(y\)"#).flatMap(spans).allSatisfy { $0.math == nil })
    }

    private func text(_ block: MarkdownBlock) -> String { LegacyMarkdown.plainText(spans(block)) }

    private func spans(_ block: MarkdownBlock) -> [MarkdownSpan] {
        guard case .text(let spans) = block else { return [] }
        return spans
    }
}
