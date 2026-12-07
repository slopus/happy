import Foundation
import XCTest
@testable import HappyCore

/// Copy Selection in the agent chat: the original exactly, from the first
/// selected character to the last (`ExactCopy`), never a line break, space
/// or marker made up between the texts the chat draws.
final class ExactCopyTests: XCTestCase {
    /// The texts the agent chat draws for `source`, in order, as its
    /// planner and `MarkdownPiece` make them: references named, soft breaks
    /// joined, each paragraph, heading, list item, table cell and code
    /// block one text.
    private func drawn(_ source: String, view: (HappyReferences.Reference) -> References.View = { _ in .text("") }) -> [ExactCopy.Piece] {
        let text = source.trimmingCharacters(in: .whitespacesAndNewlines)
        return LegacyMarkdown.parse(Markdown.joiningSoftBreaks(HappyReferences.markdown(text, view: view))).flatMap { block -> [ExactCopy.Piece] in
            switch block {
            case .text(let spans), .header(_, let spans): [ExactCopy.Piece(LegacyMarkdown.plainText(spans))]
            case .list(let items): items.map { ExactCopy.Piece(LegacyMarkdown.plainText($0.spans)) }
            case .numberedList(let items): items.map { ExactCopy.Piece(LegacyMarkdown.plainText($0.spans)) }
            case .codeBlock(_, let content): [ExactCopy.Piece(content, code: true)]
            case .table(let headers, let rows): ([headers] + rows).flatMap { $0.map { ExactCopy.Piece(LegacyMarkdown.plainText($0)) } }
            default: []
            }
        }
    }

    private func lined(_ source: String) throws -> (ExactCopy, NSString) {
        let pieces = drawn(source)
        let exact = try XCTUnwrap(ExactCopy(pieces, source: source), "the drawing didn't line up with \(source.debugDescription)")
        let run = pieces.map(\.text).joined() as NSString
        XCTAssertEqual(exact.length, run.length, "counted as `SelectionText` counts the drawn run")
        return (exact, run)
    }

    /// The drawn run's range from the start of `from`'s `nth` showing to
    /// the end of the first `to` after it; the whole run with neither.
    private func range(_ run: NSString, from: String? = nil, nth: Int = 0, to: String? = nil) -> Range<Int> {
        var start = 0
        if let from {
            var found = NSRange(location: -1, length: 0)
            for _ in 0...nth {
                found = run.range(of: from, options: .literal, range: NSRange(location: found.location + 1, length: run.length - found.location - 1))
                XCTAssertNotEqual(found.location, NSNotFound, "\(from) isn't drawn")
            }
            start = found.location
        }
        guard let to else { return start..<run.length }
        let found = run.range(of: to, options: .literal, range: NSRange(location: start, length: run.length - start))
        XCTAssertNotEqual(found.location, NSNotFound, "\(to) isn't drawn after \(from ?? "the start")")
        return start..<(found.location + found.length)
    }

    private func copied(_ source: String, from: String? = nil, nth: Int = 0, to: String? = nil) throws -> String {
        let (exact, run) = try lined(source)
        return exact.copy(range(run, from: from, nth: nth, to: to))
    }

    func testALineBreakTheParagraphDrawsAsASpaceCopiesAsTheLineBreak() throws {
        let source = "Primeira linha do texto\n  segunda linha\n"
        XCTAssertEqual(drawn(source).map(\.text), ["Primeira linha do texto segunda linha"], "one paragraph, as desktop draws it")
        XCTAssertEqual(try copied(source, from: "texto", to: "segunda"), "texto\n  segunda")
        XCTAssertEqual(try copied(source), "Primeira linha do texto\n  segunda linha", "no line added after the last character")
    }

    func testEitherEdgeOfASoftBreakKeepsTheWholeCRLF() throws {
        let source = "alpha\r\nbeta"
        let (exact, _) = try lined(source)
        XCTAssertEqual(Array(exact.copy(0..<6).utf16), Array("alpha\r\n".utf16))
        XCTAssertEqual(Array(exact.copy(5..<10).utf16), Array("\r\nbeta".utf16))
        XCTAssertEqual(Array(exact.copy(5..<6).utf16), [0x0D, 0x0A])
        XCTAssertEqual(exact.copy(0..<5), "alpha")
        XCTAssertEqual(exact.copy(6..<10), "beta")
    }

    func testCommandSourceSurvivesARenamedReferenceAndRepeatedBlocks() throws {
        let first = "echo café\necho β\nmake test\n"
        let second = "echo café\r\necho β\nmake test\r\n"
        let source = "Veja <happy-agent id=\"agentabc1\"/>.\n\n```sh\n\(first)\n```\r\n\r\n```sh\r\n\(second)\r\n```"
        let shown = drawn(source) { _ in .link("Quarterly report") }
        XCTAssertNil(ExactCopy(shown, source: source))
        XCTAssertEqual(shown.filter(\.code).map(\.text), [first, first])
        XCTAssertEqual(Array(try XCTUnwrap(ChatMarkdown.originalCommand(in: source, at: 0, displayed: first)).utf8), Array(first.utf8))
        XCTAssertEqual(Array(try XCTUnwrap(ChatMarkdown.originalCommand(in: source, at: 1, displayed: first)).utf8), Array(second.utf8))
    }

    func testChatCommandsKeepMixedLineEndingsWithTildesAndLongBacktickFences() throws {
        let innerFence = "```"
        let outerFence = "````"
        let displayed = "alpha\n\(innerFence)\nbeta"
        let first = "alpha\r\n\(innerFence)\nbeta"
        let second = "alpha\n\(innerFence)\r\nbeta"
        let source = "$x^2$\r\n\r\n~~~~sh\r\n\(first)\r\n~~~~\r\n\r\n\(outerFence)sh\r\n\(second)\r\n\(outerFence)"
        let rendered = ChatMarkdown.parse(source, joiningSoftBreaks: true).compactMap { block -> String? in
            guard case .codeBlock(_, let content) = block else { return nil }
            return content
        }
        XCTAssertEqual(rendered, [displayed, displayed])
        XCTAssertEqual(Array(try XCTUnwrap(ChatMarkdown.originalCommand(in: source, at: 0, displayed: displayed)).utf8), Array(first.utf8))
        XCTAssertEqual(Array(try XCTUnwrap(ChatMarkdown.originalCommand(in: source, at: 1, displayed: displayed)).utf8), Array(second.utf8))
    }

    func testBlocksKeepTheBreaksBetweenThemAsWritten() throws {
        // The drawn copy put a blank line before the list and one between
        // the paragraphs; the original has one line break, and four.
        let source = "Passos:\n- instale\n- rode os testes\n\n\n\nFim."
        XCTAssertEqual(try copied(source), source)
        XCTAssertEqual(try copied(source, from: "Passos", to: "instale"), "Passos:\n- instale")
        XCTAssertEqual(try copied(source, from: "testes", to: "Fim"), "testes\n\n\n\nFim")
    }

    func testAListItemBegunAtItsStartTakesItsOwnIndentationAndMarker() throws {
        let source = "* um\n    * dois\n\t3. três"
        XCTAssertEqual(try copied(source), source)
        XCTAssertEqual(try copied(source, from: "dois", to: "dois"), "    * dois")
        XCTAssertEqual(try copied(source, from: "ois", to: "três"), "ois\n\t3. três")
    }

    func testACodeBlocksFencesComeAsAPairOrNotAtAll() throws {
        let source = "Execute o teste:\n\n```sh\npython3 -m unittest discover\n```\n\nFim.\n"
        let (exact, run) = try lined(source)
        // Several selections over the same lined-up original.
        let cases: [(from: String, to: String, copied: String)] = [
            ("o teste", "o teste", "o teste"),
            ("python3", "discover", "python3 -m unittest discover"),
            ("Execute", "discover", "Execute o teste:\n\n```sh\npython3 -m unittest discover\n```"),
            ("teste", "python3", "teste:\n\npython3"),
            ("unittest", "Fim", "unittest discover\n\nFim"),
            ("python3", "Fim", "```sh\npython3 -m unittest discover\n```\n\nFim"),
        ]
        for one in cases {
            XCTAssertEqual(exact.copy(range(run, from: one.from, to: one.to)), one.copied, "\(one.from)…\(one.to)")
        }
        XCTAssertEqual(exact.copy(0..<exact.length), "Execute o teste:\n\n```sh\npython3 -m unittest discover\n```\n\nFim.")
    }

    func testACodeBlocksLastEmptyLineIsItsOwnAndTheFencesLineBreakIsnt() throws {
        // Written with an empty last line: the code is "make test\n".
        let empty = "```sh\nmake test\n\n```\nFim."
        XCTAssertEqual(drawn(empty).first, ExactCopy.Piece("make test\n", code: true))
        XCTAssertEqual(try copied(empty, from: "make", to: "test\n"), "make test\n")
        XCTAssertEqual(try copied(empty, from: "make", to: "Fim"), "```sh\nmake test\n\n```\nFim")
        // Without it, no line break: the one before the fence only closes it.
        XCTAssertEqual(try copied("```sh\nmake test\n```\nFim.", from: "make", to: "test"), "make test")
    }

    func testACodeBlocksSpacesAndBlankLinesAreItsOwn() throws {
        let source = "```python\ndef f():\n\n    return  1\t\n```"
        XCTAssertEqual(try copied(source), "def f():\n\n    return  1\t")
    }

    func testCodeCopiesMixedLineEndingsAndAnIntentionalBlankLastLine() throws {
        let command = "echo café\r\necho 🧑‍💻\nmake test\r\n"
        let source = "Antes\r\n\r\n```sh\r\n\(command)\r\n```\r\n\r\nDepois"
        XCTAssertEqual(drawn(source).first(where: \.code), ExactCopy.Piece("echo café\necho 🧑‍💻\nmake test\n", code: true))
        let (exact, run) = try lined(source)
        let copiedCommand = try XCTUnwrap(exact.command(at: 1))
        XCTAssertEqual(Array(copiedCommand.utf8), Array(command.utf8))
        let selection = exact.copy(range(run, from: "café", to: "🧑‍💻"))
        XCTAssertEqual(Array(selection.utf16), Array("café\r\necho 🧑‍💻".utf16))
        let newline = exact.copy(range(run, from: "\n", to: "\n"))
        XCTAssertEqual(Array(newline.utf16), [0x0D, 0x0A])
        let throughFence = exact.copy(range(run, from: "Antes", to: "test\n"))
        XCTAssertEqual(Array(throughFence.utf8), Array("Antes\r\n\r\n```sh\r\n\(command)\r\n```".utf8))
        XCTAssertEqual(Array(exact.copy(0..<exact.length).utf8), Array(source.utf8))
    }

    func testSelectionThroughSingleLineCodeKeepsBothFencesAndNoDanglingCR() throws {
        let throughFence = "Antes\r\n\r\n```sh\r\nprintf a\r\n```"
        let selection = try copied(throughFence + "\r\nDepois", from: "Antes", to: "printf a")
        XCTAssertEqual(Array(selection.utf8), Array(throughFence.utf8))
    }

    func testRepeatedCommandsKeepTheirOwnBreaksWithoutAddingATerminator() throws {
        let first = "echo α\necho β"
        let second = "echo α\r\necho β"
        let source = "```sh\n\(first)\n```\r\n\r\n```sh\r\n\(second)\r\n```"
        XCTAssertEqual(drawn(source), Array(repeating: ExactCopy.Piece(first, code: true), count: 2))
        let (exact, run) = try lined(source)
        XCTAssertEqual(Array(try XCTUnwrap(exact.command(at: 0)).utf8), Array(first.utf8))
        XCTAssertEqual(Array(try XCTUnwrap(exact.command(at: 1)).utf8), Array(second.utf8))
        let selection = exact.copy(range(run, from: "echo α", nth: 1, to: "echo β"))
        XCTAssertEqual(Array(selection.utf16), Array(second.utf16))

        let (streaming, _) = try lined("```sh\r\n\(second)")
        XCTAssertEqual(Array(try XCTUnwrap(streaming.command(at: 0)).utf8), Array(second.utf8))
    }

    func testTheSameWordsInSeveralBlocksEachCopyFromTheirOwn() throws {
        let source = "Rode os testes\n\nRode os testes\n\n```\nRode os testes\n```\n\n- Rode os testes"
        XCTAssertEqual(drawn(source).map(\.text), Array(repeating: "Rode os testes", count: 4))
        XCTAssertEqual(try copied(source, from: "testes", nth: 1, to: "Rode"), "testes\n\nRode", "from the second paragraph into the code: no fence by halves")
        XCTAssertEqual(try copied(source, from: "os", nth: 2, to: "Rode"), "os testes\n\n- Rode", "from the code into the list")
        XCTAssertEqual(try copied(source, from: "Rode", nth: 2, to: "Rode"), "Rode", "the code's own first word")
        XCTAssertEqual(try copied(source, from: "Rode", nth: 3, to: "testes"), "- Rode os testes", "the item from its start, its marker with it")
        XCTAssertEqual(try copied(source), source)
    }

    func testAccentsAndEmojiCopyWhole() throws {
        let source = "Café com açúcar 👍🏽\n- nai\u{308}ve e\u{301}tude 🧑‍💻\n\n| 名前 | 値 |\n|---|---|\n| ü | 🇧🇷 |"
        XCTAssertEqual(try copied(source, from: "açúcar", to: "👍🏽"), "açúcar 👍🏽")
        XCTAssertEqual(try copied(source, from: "👍🏽", to: "e\u{301}tude"), "👍🏽\n- nai\u{308}ve e\u{301}tude")
        XCTAssertEqual(try copied(source, from: "🧑‍💻", to: "🇧🇷"), "🧑‍💻\n\n| 名前 | 値 |\n|---|---|\n| ü | 🇧🇷")
        XCTAssertEqual(try copied(source), String(source.dropLast(2)), "up to the last character drawn, the row's closing pipe not drawn")
    }

    func testMarksComeWholeWhenTheCopyHoldsTheirWordsAndNeverByHalves() throws {
        let source = "Rode **o teste** e `make check` agora, veja [o guia](https://x.dev/guia)."
        XCTAssertEqual(try copied(source, from: "o teste", to: "o teste"), "o teste")
        XCTAssertEqual(try copied(source, from: "Rode", to: "teste"), "Rode **o teste**")
        XCTAssertEqual(try copied(source, from: "teste", to: " e"), "teste e")
        XCTAssertEqual(try copied(source, from: "make", to: "check"), "make check")
        XCTAssertEqual(try copied(source, from: "e make", to: "check"), "e `make check`")
        XCTAssertEqual(try copied(source, from: "veja", to: "guia"), "veja [o guia](https://x.dev/guia)")
        XCTAssertEqual(try copied(source, from: "guia", to: "."), "guia.")
        XCTAssertEqual(try copied(source), source)
    }

    func testWordsWithMarksInThemCopyAsWritten() throws {
        // An underscore inside a name is drawn, not a mark; `*3*` is italic.
        let source = "Use snake_case_names e 2*3*4."
        XCTAssertEqual(try copied(source, from: "snake", to: "case"), "snake_case")
        XCTAssertEqual(try copied(source), source)
    }

    func testATableCopiesAsWritten() throws {
        let source = "| Nome | Valor |\n|---|---|\n| a | 1 |"
        XCTAssertEqual(try copied(source, from: "Valor", to: "1"), "Valor |\n|---|---|\n| a | 1")
    }

    func testAReferenceDrawnByNameLeavesTheDrawnCopy() {
        let source = "Veja <happy-agent id=\"agentabc1\"/> agora."
        let pieces = drawn(source) { _ in .link("Quarterly report") }
        XCTAssertEqual(pieces.map(\.text), ["Veja Quarterly report agora."])
        XCTAssertNil(ExactCopy(pieces, source: source), "words the original doesn't have: the selection copies as drawn")
        XCTAssertNil(ExactCopy([ExactCopy.Piece("ls -la", code: true)], source: "```\nls  -la\n```"))
    }

    func testAPersonsWordsCopyAsTheyAreIndentationAndAll() throws {
        let source = "    indented first line\n  and more\n"
        let pieces = [ExactCopy.Piece(source.trimmingCharacters(in: .whitespacesAndNewlines))]
        let exact = try XCTUnwrap(ExactCopy(pieces, source: source))
        XCTAssertEqual(exact.copy(0..<exact.length), "    indented first line\n  and more")
        XCTAssertEqual(exact.copy(9..<14), "first")
    }

    /// What lining up costs on a long answer (paragraphs, lists, code and
    /// marks, some 400 K characters), measured, with a ceiling far over it.
    func testALongAnswerLinesUpAndCopiesInLinearTime() throws {
        var parts: [String] = []
        for index in 0..<2_000 {
            parts.append("Parágrafo \(index) com **negrito**, `código` e [um link](https://x.dev/\(index)).\nE uma quebra suave.")
            parts.append("- item \(index)\n    * aninhado \(index)")
            if index % 10 == 0 { parts.append("```swift\nlet valor\(index) = \(index)\n\nprint(valor\(index))\n```") }
        }
        let source = parts.joined(separator: "\n\n")
        let pieces = drawn(source)
        let start = Date()
        let exact = try XCTUnwrap(ExactCopy(pieces, source: source))
        let lined = Date().timeIntervalSince(start)
        let all = exact.copy(0..<exact.length)
        let copied = Date().timeIntervalSince(start) - lined
        print("ExactCopy: \(source.utf16.count) units, \(pieces.count) pieces: lined up in \(Int(lined * 1000)) ms, copied whole in \(Int(copied * 1000)) ms")
        XCTAssertEqual(all, source)
        XCTAssertLessThan(lined + copied, 10, "far past linear")
        XCTAssertNil(ExactCopy([ExactCopy.Piece("a")], source: String(repeating: "a", count: ExactCopy.limit + 1)), "past the limit, copies as drawn")
    }
}
