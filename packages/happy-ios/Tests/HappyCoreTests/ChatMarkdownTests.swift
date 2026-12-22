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

    func testAQuoteHoldsItsBlocksAndCopiesWithoutItsMarkers() {
        let source = "Here is a draft:\n\n> Hi Logan,\n>\n> Thanks for the call. Here is\n> the **summary**.\n>> Earlier: hello\n\nSend it?"
        let blocks = ChatMarkdown.parse(source, joiningSoftBreaks: true)
        XCTAssertEqual(blocks.count, 3)
        XCTAssertEqual(text(blocks[0]), "Here is a draft:")
        guard case .quote(let inner, let copied) = blocks[1] else { return XCTFail("Expected a quote") }
        XCTAssertEqual(copied, "Hi Logan,\n\nThanks for the call. Here is\nthe **summary**.\n> Earlier: hello")
        // Soft breaks inside join as they do outside it; a nested quote is its own.
        XCTAssertEqual(inner.prefix(2).map(text), ["Hi Logan,", "Thanks for the call. Here is the summary."])
        guard case .quote(let nested, let nestedText) = inner.last else { return XCTFail("Expected a nested quote") }
        XCTAssertEqual(nestedText, "Earlier: hello")
        XCTAssertEqual(nested.map(text), ["Earlier: hello"])
        XCTAssertEqual(text(blocks[2]), "Send it?")
    }

    func testAQuoteInsideCodeOrInTheRelayParserIsNotOne() {
        XCTAssertEqual(ChatMarkdown.parse("```\n> not a quote\n```"), [.codeBlock(language: nil, content: "> not a quote")])
        XCTAssertEqual(LegacyMarkdown.parse("> as written").map(text), ["> as written"])
        guard case .quote(_, let copied) = ChatMarkdown.parse(#"> costs $x^2$ \(y\)"#).first else { return XCTFail("Expected a quote") }
        XCTAssertEqual(copied, #"costs $x^2$ \(y\)"#, "math comes back as written")
    }

    private func text(_ block: MarkdownBlock) -> String { LegacyMarkdown.plainText(spans(block)) }

    private func spans(_ block: MarkdownBlock) -> [MarkdownSpan] {
        guard case .text(let spans) = block else { return [] }
        return spans
    }
}
