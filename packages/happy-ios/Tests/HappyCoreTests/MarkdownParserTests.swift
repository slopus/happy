import Foundation
@testable import HappyCore
import HappyWire
import XCTest

/// parseMarkdown.test.ts, parseMarkdownBlock.test.ts and linkUtils.test.ts,
/// plus the block rules those files leave untested.
final class MarkdownParserTests: XCTestCase {
    private func plain(_ text: String) -> [MarkdownSpan] {
        text.isEmpty ? [] : [MarkdownSpan(text: text)]
    }

    // MARK: parseMarkdown.test.ts

    func testUnorderedListsAcrossBulletMarkersKeepLinks() {
        let blocks = LegacyMarkdown.parse([
            "* first item",
            "+ second item with [docs](https://example.com/docs)",
            "- third item with https://example.com/raw.",
        ].joined(separator: "\n"))
        guard case .list(let items) = blocks.first, blocks.count == 1 else {
            return XCTFail("expected one list, got \(blocks)")
        }
        XCTAssertEqual(items.count, 3)
        XCTAssertEqual(items[1], MarkdownListItem(depth: 0, spans: [
            MarkdownSpan(text: "second item with "),
            MarkdownSpan(text: "docs", url: "https://example.com/docs"),
        ]))
        XCTAssertEqual(items[2], MarkdownListItem(depth: 0, spans: [
            MarkdownSpan(text: "third item with "),
            MarkdownSpan(text: "https://example.com/raw", url: "https://example.com/raw"),
            MarkdownSpan(text: "."),
        ]))
    }

    func testStandaloneImageBlocks() {
        XCTAssertEqual(
            LegacyMarkdown.parse("![Markdown renderable image](data:image/png;base64,abc123)"),
            [.image(alt: "Markdown renderable image", url: "data:image/png;base64,abc123")]
        )
    }

    func testBareURLsInTextBecomeLinks() {
        XCTAssertEqual(LegacyMarkdown.parse("Visit https://example.com/docs for more."), [.text([
            MarkdownSpan(text: "Visit "),
            MarkdownSpan(text: "https://example.com/docs", url: "https://example.com/docs"),
            MarkdownSpan(text: " for more."),
        ])])
    }

    // MARK: parseMarkdownBlock.test.ts (tables)

    func testStandardTable() {
        let md = ["| A | B |", "|---|---|", "| 1 | 2 |"].joined(separator: "\n")
        XCTAssertEqual(LegacyMarkdown.parse(md), [.table(headers: [plain("A"), plain("B")], rows: [[plain("1"), plain("2")]])])
    }

    func testTableWithBlankLinesBetweenRows() {
        let md = ["| A | B |", "", "|---|---|", "", "| 1 | 2 |", "", "| 3 | 4 |"].joined(separator: "\n")
        XCTAssertEqual(LegacyMarkdown.parse(md), [.table(
            headers: [plain("A"), plain("B")],
            rows: [[plain("1"), plain("2")], [plain("3"), plain("4")]]
        )])
    }

    func testEmptyInteriorCellsAreKept() {
        let md = ["| | Header1 | Header2 |", "|---|---|---|", "| Row1 | a | b |"].joined(separator: "\n")
        XCTAssertEqual(LegacyMarkdown.parse(md), [.table(
            headers: [plain(""), plain("Header1"), plain("Header2")],
            rows: [[plain("Row1"), plain("a"), plain("b")]]
        )])
    }

    func testBlankLinesAndAnEmptyFirstCellCombined() {
        let md = [
            "### Comparison", "",
            "| | Plan A | Plan B |", "",
            "|--|----|----|", "",
            "| Price | $10/mo | $20/mo |", "",
            "| Storage | 5 GB | 50 GB |", "",
            "| Support | Email only | 24/7 chat |",
        ].joined(separator: "\n")
        let blocks = LegacyMarkdown.parse(md)
        XCTAssertEqual(blocks.first, .header(level: 3, plain("Comparison")))
        guard blocks.count == 2, case .table(let headers, let rows) = blocks[1] else {
            return XCTFail("expected a header and one table, got \(blocks)")
        }
        XCTAssertEqual(headers.count, 3)
        XCTAssertEqual(headers[0], [])
        XCTAssertEqual(rows.count, 3)
        XCTAssertEqual(rows[0][0], plain("Price"))
    }

    func testATableStopsAtTheFirstLineWithoutAPipe() {
        let md = ["| A | B |", "|---|---|", "| 1 | 2 |", "", "Some text after the table"].joined(separator: "\n")
        let blocks = LegacyMarkdown.parse(md)
        XCTAssertEqual(blocks.count, 2)
        XCTAssertEqual(blocks[1], .text(plain("Some text after the table")))
    }

    func testPipesWithoutASeparatorAreText() {
        XCTAssertEqual(LegacyMarkdown.parse("a | b\nc | d"), [.text(plain("a | b")), .text(plain("c | d"))])
    }

    // MARK: linkUtils.test.ts

    func testHTTPLinks() {
        XCTAssertTrue(LegacyMarkdown.isHTTPLink("http://example.com"))
        XCTAssertTrue(LegacyMarkdown.isHTTPLink("https://example.com/docs"))
        XCTAssertTrue(LegacyMarkdown.isHTTPLink(" HTTPS://example.com/docs "))
        XCTAssertFalse(LegacyMarkdown.isHTTPLink("mailto:test@example.com"))
        XCTAssertFalse(LegacyMarkdown.isHTTPLink("data:text/plain,hello"))
        XCTAssertFalse(LegacyMarkdown.isHTTPLink("/Users/me/project/file.ts"))
        XCTAssertFalse(LegacyMarkdown.isHTTPLink("packages/happy-app/index.tsx"))
    }

    // MARK: Blocks

    func testHeadersNeedTheSpaceAndKeepNoInlineStyles() {
        XCTAssertEqual(LegacyMarkdown.parse("## A **bold** title"), [.header(level: 2, [
            MarkdownSpan(text: "A "), MarkdownSpan(text: "bold"), MarkdownSpan(text: " title"),
        ])])
        XCTAssertEqual(LegacyMarkdown.parse("#nospace"), [.text(plain("#nospace"))])
        XCTAssertEqual(LegacyMarkdown.parse("####### seven"), [.text(plain("####### seven"))])
        // An indented header is not a header: headers are read before trimming.
        XCTAssertEqual(LegacyMarkdown.parse("  # indented"), [.text(plain("# indented"))])
    }

    func testCodeBlocksKeepTheirLinesAndLanguage() {
        let md = ["```swift", "let a = 1", "", "  indented", "```", "after"].joined(separator: "\n")
        XCTAssertEqual(LegacyMarkdown.parse(md), [
            .codeBlock(language: "swift", content: "let a = 1\n\n  indented"),
            .text(plain("after")),
        ])
        XCTAssertEqual(LegacyMarkdown.parse("```\nplain"), [.codeBlock(language: nil, content: "plain")])
        XCTAssertEqual(LegacyMarkdown.parse("```mermaid\ngraph TD\n```"), [.mermaid("graph TD")])
    }

    func testHorizontalRuleAndOptions() {
        let md = ["---", "<options>", "<option>Yes</option>", "  <option>No, stop</option>", "junk", "</options>"].joined(separator: "\n")
        XCTAssertEqual(LegacyMarkdown.parse(md), [.horizontalRule, .options(["Yes", "No, stop"])])
        XCTAssertEqual(LegacyMarkdown.parse("<options>\n</options>"), [])
    }

    func testNumberedListsWithDepth() {
        let md = ["1. one", "  2. nested", "3.  three", "not a list"].joined(separator: "\n")
        XCTAssertEqual(LegacyMarkdown.parse(md), [
            .numberedList([
                MarkdownNumberedItem(number: 1, depth: 0, spans: plain("one")),
                MarkdownNumberedItem(number: 2, depth: 1, spans: plain("nested")),
                MarkdownNumberedItem(number: 3, depth: 0, spans: plain("three")),
            ]),
            .text(plain("not a list")),
        ])
    }

    /// From the least indented item, not the first (happy-app's -1 here
    /// trapped build 47's bullets), rounding down.
    func testListDepthIsMeasuredFromTheLeastIndentedItemAndRoundsDown() {
        let md = ["   - a", " - b", "      - c"].joined(separator: "\n")
        guard case .list(let items) = LegacyMarkdown.parse(md).first else { return XCTFail() }
        XCTAssertEqual(items.map(\.depth), [1, 0, 2])
    }

    func testABlankLineEndsAList() {
        XCTAssertEqual(LegacyMarkdown.parse("- a\n\n- b"), [
            .list([MarkdownListItem(depth: 0, spans: plain("a"))]),
            .list([MarkdownListItem(depth: 0, spans: plain("b"))]),
        ])
    }

    func testCRLFLinesAreTrimmed() {
        XCTAssertEqual(LegacyMarkdown.parse("one\r\ntwo"), [.text(plain("one")), .text(plain("two"))])
    }

    // MARK: Spans

    func testInlineStyles() {
        XCTAssertEqual(LegacyMarkdown.parseSpans("a **b** *c* `d` [e](f)", header: false), [
            MarkdownSpan(text: "a "),
            MarkdownSpan(styles: [.bold], text: "b"),
            MarkdownSpan(text: " "),
            MarkdownSpan(styles: [.italic], text: "c"),
            MarkdownSpan(text: " "),
            MarkdownSpan(styles: [.code], text: "d"),
            MarkdownSpan(text: " "),
            MarkdownSpan(text: "e", url: "f"),
        ])
    }

    /// Links and code inside bold or italic keep that style (happy-app reads
    /// the run as flat words, its link's Markdown shown raw).
    func testLinksAndCodeInsideBoldOrItalicAreStyled() {
        let share = "https://link.happy.page/#1/k3x9q2m7p0a4b8c1d5e6f7g2/agents/a1?as=task"
        XCTAssertEqual(LegacyMarkdown.parseSpans("**[X](\(share))**", header: false), [MarkdownSpan(styles: [.bold], text: "X", url: share)])
        XCTAssertEqual(LegacyMarkdown.parseSpans("*see [docs](https://a.io) and `x`*", header: false), [
            MarkdownSpan(styles: [.italic], text: "see "),
            MarkdownSpan(styles: [.italic], text: "docs", url: "https://a.io"),
            MarkdownSpan(styles: [.italic], text: " and "),
            MarkdownSpan(styles: [.code, .italic], text: "x"),
        ])
        XCTAssertEqual(LegacyMarkdown.parseSpans("**a *b* c**", header: false), [
            MarkdownSpan(styles: [.bold], text: "a "), MarkdownSpan(styles: [.italic, .bold], text: "b"), MarkdownSpan(styles: [.bold], text: " c"),
        ])
        // A heading keeps no inline style, its links still links.
        XCTAssertEqual(LegacyMarkdown.parseSpans("**[X](happy://agents/a1)**", header: true), [MarkdownSpan(text: "X", url: "happy://agents/a1")])
    }

    func testALinksTitleIsApartFromItsDestination() {
        XCTAssertEqual(LegacyMarkdown.parseSpans(#"[a](https://x.dev "Docs") [b](<https://y.dev/a b>) [c](https://w.dev/Foo_(bar))"#, header: false), [
            MarkdownSpan(text: "a", url: "https://x.dev"), MarkdownSpan(text: " "),
            MarkdownSpan(text: "b", url: "https://y.dev/a b"), MarkdownSpan(text: " "),
            MarkdownSpan(text: "c", url: "https://w.dev/Foo_(bar)"),
        ])
    }

    func testHappyLinksTitledButtonAreLiftedUnderTheirBlock() {
        let md = #"Add your keys. [Add your team's tokens](happy://settings/providers "button") then [Usage](happy://settings/usage 'button') and go."#
        XCTAssertEqual(LegacyMarkdown.parse(md), [
            // The words either side meet with one space between them.
            .text([MarkdownSpan(text: "Add your keys. "), MarkdownSpan(text: "then "), MarkdownSpan(text: "and go.")]),
            .buttons([
                MarkdownSpan(text: "Add your team's tokens", url: "happy://settings/providers", button: true),
                MarkdownSpan(text: "Usage", url: "happy://settings/usage", button: true),
            ]),
        ])
        // A paragraph of nothing but buttons leaves only them.
        XCTAssertEqual(LegacyMarkdown.parse("[Keys](happy://settings/providers (button))"), [
            .buttons([MarkdownSpan(text: "Keys", url: "happy://settings/providers", button: true)]),
        ])
        // A list item keeps its place, its button under the list.
        XCTAssertEqual(LegacyMarkdown.parse(#"- one [Go](happy://settings/general "button")"#), [
            .list([MarkdownListItem(depth: 0, spans: [MarkdownSpan(text: "one")])]),
            .buttons([MarkdownSpan(text: "Go", url: "happy://settings/general", button: true)]),
        ])
    }

    func testOnlyAWellFormedHappyLinkIsAButton() {
        // Another title, or a web link titled button: an ordinary link.
        XCTAssertEqual(LegacyMarkdown.parse(#"[Keys](happy://settings/providers "Button") [Web](https://x.dev "button")"#), [
            .text([MarkdownSpan(text: "Keys", url: "happy://settings/providers"), MarkdownSpan(text: " "), MarkdownSpan(text: "Web", url: "https://x.dev")]),
        ])
        // A malformed Happy button, a malformed settings link, and a settings link with a blank label are their words.
        XCTAssertEqual(LegacyMarkdown.parseSpans(#"[Bad](happy://agents/ "button") [Bill](happy://settings/billing) [ ](happy://settings/general)"#, header: false), [
            MarkdownSpan(text: "Bad"), MarkdownSpan(text: " "), MarkdownSpan(text: "Bill"), MarkdownSpan(text: " "), MarkdownSpan(text: " "),
        ])
    }

    func testSettingsLinksOpenWhereThePhoneHasThePage() {
        let cloud = "https://acme.happy-clusters.com"
        XCTAssertEqual(SettingsLinkPlace.place(.general, server: nil), .general)
        XCTAssertEqual(SettingsLinkPlace.place(.account, server: cloud), .profile)
        XCTAssertEqual(SettingsLinkPlace.place(.voice, server: nil), .voice)
        XCTAssertEqual(SettingsLinkPlace.place(.servers, server: cloud), .servers)
        XCTAssertEqual(SettingsLinkPlace.place(.servers, server: "https://team.example"), .general)
        // The phone has its own providers screens; importing falls back to adding.
        XCTAssertEqual(SettingsLinkPlace.place(.providers, server: cloud), .providers(.providers))
        XCTAssertEqual(SettingsLinkPlace.place(.providersAddOpenAI, server: cloud), .providers(.providersAddOpenAI))
        XCTAssertEqual(SettingsLinkPlace.place(.providersImport, server: cloud), .providers(.providersAdd))
        XCTAssertEqual(SettingsLinkPlace.place(.members, server: cloud), .members)
        XCTAssertEqual(SettingsLinkPlace.place(.roles, server: cloud), .teams)
        XCTAssertEqual(SettingsLinkPlace.place(.permissions, server: cloud), .web(URL(string: "https://acme.happybases.com/settings/permissions")!))
        XCTAssertEqual(SettingsLinkPlace.place(.secrets, server: cloud), .secrets)
        XCTAssertEqual(SettingsLinkPlace.place(.policy, server: cloud), .policies)
        for page in [HappyLink.SettingsPage.permissions, .secrets, .policy] {
            XCTAssertNil(SettingsLinkPlace.place(page, server: "https://team.example"))
        }
        // The desktop's IDs open the pages their older names do.
        XCTAssertEqual(SettingsLinkPlace.place(.teams, server: cloud), .teams)
        XCTAssertEqual(SettingsLinkPlace.place(.policies, server: cloud), .policies)
        XCTAssertEqual(SettingsLinkPlace.place(.compute, server: cloud), .computes)
        XCTAssertEqual(SettingsLinkPlace.place(.devices, server: cloud), .devices)
        for page in [HappyLink.SettingsPage.teams, .policies, .compute, .devices] {
            XCTAssertNil(SettingsLinkPlace.place(page, server: "https://team.example"), page.rawValue)
        }
        // Pages any server may have: opening one asks this one.
        for server in [cloud, "https://team.example", nil] {
            XCTAssertEqual(SettingsLinkPlace.place(.usage, server: server), .usage)
            XCTAssertEqual(SettingsLinkPlace.place(.plugins, server: server), .plugins)
            XCTAssertEqual(SettingsLinkPlace.place(.mcp, server: server), .plugins)
            XCTAssertEqual(SettingsLinkPlace.place(.systemMonitor, server: server), .systemMonitor)
            XCTAssertEqual(SettingsLinkPlace.place(.administration, server: server), .administration)
            XCTAssertEqual(SettingsLinkPlace.place(.payments, server: server), .billing)
        }
        // No page of the app's: the web app's on Happy Cloud, on the setting named, and nothing elsewhere.
        for page in [HappyLink.SettingsPage.browser, .tunnels, .repositories, .skills, .danger, .sharing, .instructions] {
            XCTAssertEqual(SettingsLinkPlace.place(page, server: cloud, setting: "a-setting"),
                           .web(URL(string: "https://acme.happybases.com/settings/\(page.rawValue)?setting=a-setting")!))
            XCTAssertNil(SettingsLinkPlace.place(page, server: "https://team.example"), page.rawValue)
        }
        XCTAssertNil(SettingsLinkPlace.place(.providers, server: nil))
        XCTAssertNil(SettingsLinkPlace.place(.providers, server: "https://team.example"))
        XCTAssertTrue(SettingsLinkPlace.opens("happy://settings/providers", server: cloud))
        XCTAssertTrue(SettingsLinkPlace.opens("happy://settings/general?setting=hide-subtasks", server: nil))
        XCTAssertFalse(SettingsLinkPlace.opens("happy://settings/providers", server: nil))
        XCTAssertFalse(SettingsLinkPlace.opens("happy://k3x9q2m7p0a4b8c1d5e6f7g2/settings/general", server: cloud))
        XCTAssertFalse(SettingsLinkPlace.opens("happy://agents/a1", server: cloud))
    }

    func testUnclosedMarkersRunToTheEnd() {
        XCTAssertEqual(LegacyMarkdown.parseSpans("x **bold", header: false), [
            MarkdownSpan(text: "x "), MarkdownSpan(styles: [.bold], text: "bold"),
        ])
        XCTAssertEqual(LegacyMarkdown.parseSpans("`code", header: false), [MarkdownSpan(styles: [.code], text: "code")])
    }

    func testEmptyCodeSpanIsKeptAndEmptyBoldIsNot() {
        XCTAssertEqual(LegacyMarkdown.parseSpans("``", header: false), [MarkdownSpan(styles: [.code], text: "")])
        XCTAssertEqual(LegacyMarkdown.parseSpans("****", header: false), [])
    }

    func testALinkWithoutAURLKeepsItsBrackets() {
        XCTAssertEqual(LegacyMarkdown.parseSpans("see [note] here", header: false), [
            MarkdownSpan(text: "see "), MarkdownSpan(text: "[note]"), MarkdownSpan(text: " here"),
        ])
    }

    func testStyledURLsStayStyledAndTrailingPunctuationStaysOut() {
        XCTAssertEqual(LegacyMarkdown.parseSpans("**see https://a.io/x),**", header: false), [
            MarkdownSpan(styles: [.bold], text: "see "),
            MarkdownSpan(styles: [.bold], text: "https://a.io/x", url: "https://a.io/x"),
            MarkdownSpan(styles: [.bold], text: "),"),
        ])
    }

    func testUTF16OffsetsSurviveEmoji() {
        XCTAssertEqual(LegacyMarkdown.parseSpans("🎉 **ok** 👍🏽 `x`", header: false), [
            MarkdownSpan(text: "🎉 "),
            MarkdownSpan(styles: [.bold], text: "ok"),
            MarkdownSpan(text: " 👍🏽 "),
            MarkdownSpan(styles: [.code], text: "x"),
        ])
    }

    // MARK: Frontmatter

    private static let frontmatter = [
        "---",
        "name: alexa_smart_home_get_device",
        "input:",
        "  endpointId:",
        "    type: string",
        "    pattern: ^amzn1.alexa.endpoint.[A-Za-z0-9-]+$",
        "---",
        "",
        "Read the live state of one device.",
    ].joined(separator: "\n")

    private static let yaml = "name: alexa_smart_home_get_device\ninput:\n  endpointId:\n    type: string\n    pattern: ^amzn1.alexa.endpoint.[A-Za-z0-9-]+$"

    func testDocumentFrontmatterIsAYamlCodeBlock() {
        XCTAssertEqual(LegacyMarkdown.parse(Self.frontmatter, frontmatter: true), [
            .codeBlock(language: "yaml", content: Self.yaml),
            .text(plain("Read the live state of one device.")),
        ])
    }

    func testFrontmatterClosedByDots() {
        XCTAssertEqual(LegacyMarkdown.parse("---\na: 1\n...\n# Title", frontmatter: true), [
            .codeBlock(language: "yaml", content: "a: 1"),
            .header(level: 1, plain("Title")),
        ])
    }

    func testDocumentWithoutFrontmatterIsUnchanged() {
        let markdown = "# Title\n\nWords.\n\n- one\n- two"
        XCTAssertEqual(LegacyMarkdown.parse(markdown, frontmatter: true), LegacyMarkdown.parse(markdown))
        XCTAssertNil(MarkdownFrontmatter.split(markdown))
    }

    func testUnclosedFrontmatterIsNotFrontmatter() {
        let markdown = "---\nname: x\n\nWords."
        XCTAssertEqual(LegacyMarkdown.parse(markdown, frontmatter: true), [
            .horizontalRule, .text(plain("name: x")), .text(plain("Words.")),
        ])
        XCTAssertEqual(LegacyMarkdown.parse("---", frontmatter: true), [.horizontalRule])
    }

    func testRulesMidDocumentStayRules() {
        let markdown = "Intro\n---\nname: x\n---\nOutro"
        let expected: [MarkdownBlock] = [.text(plain("Intro")), .horizontalRule, .text(plain("name: x")), .horizontalRule, .text(plain("Outro"))]
        XCTAssertEqual(LegacyMarkdown.parse(markdown, frontmatter: true), expected)
        // Nor does a blank first line, or an indented or longer rule, open one.
        XCTAssertEqual(LegacyMarkdown.parse("\n---\na: 1\n---", frontmatter: true), [.horizontalRule, .text(plain("a: 1")), .horizontalRule])
        XCTAssertEqual(LegacyMarkdown.parse(" ---\na: 1\n---", frontmatter: true), [.horizontalRule, .text(plain("a: 1")), .horizontalRule])
        XCTAssertNil(MarkdownFrontmatter.split("----\na: 1\n---"))
        // Only the first closing line closes; the rest of the document is as before.
        XCTAssertEqual(LegacyMarkdown.parse("---\na: 1\n---\nBody\n---\nMore", frontmatter: true), [
            .codeBlock(language: "yaml", content: "a: 1"), .text(plain("Body")), .horizontalRule, .text(plain("More")),
        ])
    }

    func testEmptyFrontmatterDrawsNothing() {
        XCTAssertEqual(LegacyMarkdown.parse("---\n---\nBody", frontmatter: true), [.text(plain("Body"))])
        XCTAssertEqual(LegacyMarkdown.parse("---\n\n  \n---\nBody", frontmatter: true), [.text(plain("Body"))])
    }

    func testFrontmatterWithCRLFLineEndings() {
        XCTAssertEqual(LegacyMarkdown.parse("---\r\nname: x\r\nkind: y\r\n---\r\n\r\nBody\r\n", frontmatter: true), [
            .codeBlock(language: "yaml", content: "name: x\nkind: y"),
            .text(plain("Body")),
        ])
    }

    func testFrontmatterAfterAByteOrderMark() {
        XCTAssertEqual(LegacyMarkdown.parse("\u{FEFF}---\na: 1\n---\nBody", frontmatter: true), [
            .codeBlock(language: "yaml", content: "a: 1"), .text(plain("Body")),
        ])
    }

    func testAMessageThatOpensWithARuleIsNotFrontmatter() {
        // A conversation's parse: the same text is rules and paragraphs, at every length it streams through.
        XCTAssertEqual(LegacyMarkdown.parse("---\nname: x\n---\nBody"), [
            .horizontalRule, .text(plain("name: x")), .horizontalRule, .text(plain("Body")),
        ])
        for end in Self.frontmatter.indices {
            let blocks = LegacyMarkdown.parse(String(Self.frontmatter[..<end]))
            XCTAssertFalse(blocks.contains { if case .codeBlock = $0 { true } else { false } })
        }
    }

    func testFrontmatterKeepsYamlThatReadsAsMarkdown() {
        let markdown = "---\n# comment\nlist:\n  - a\n```\n| x | y |\n---\nBody"
        XCTAssertEqual(LegacyMarkdown.parse(markdown, frontmatter: true), [
            .codeBlock(language: "yaml", content: "# comment\nlist:\n  - a\n```\n| x | y |"), .text(plain("Body")),
        ])
    }
}

/// SimpleSyntaxHighlighter.tsx's tokenizer.
final class SyntaxHighlighterTests: XCTestCase {
    func testNoLanguageIsOnePlainToken() {
        XCTAssertEqual(SyntaxHighlighter.tokenize("let x = 1", language: nil), [SyntaxToken("let x = 1", .plain)])
    }

    func testKeywordsNumbersAndOperators() {
        XCTAssertEqual(SyntaxHighlighter.tokenize("let x = 1;", language: "js"), [
            SyntaxToken("let", .keyword),
            SyntaxToken(" x ", .plain),
            SyntaxToken("=", .assignment),
            SyntaxToken(" ", .plain),
            SyntaxToken("1", .number),
            SyntaxToken(";", .punctuation),
        ])
    }

    func testCallsBracketsAndNesting() {
        XCTAssertEqual(SyntaxHighlighter.tokenize("f(g(1))", language: "ts"), [
            SyntaxToken("f", .function),
            SyntaxToken("(", .bracket, nestLevel: 1),
            SyntaxToken("g", .function),
            SyntaxToken("(", .bracket, nestLevel: 2),
            SyntaxToken("1", .number),
            SyntaxToken(")", .bracket, nestLevel: 2),
            SyntaxToken(")", .bracket, nestLevel: 1),
        ])
    }

    func testStringsWinOverWhatTheyContainAndCommentsRunToTheEnd() {
        XCTAssertEqual(SyntaxHighlighter.tokenize("x = \"if\" // done", language: "py"), [
            SyntaxToken("x ", .plain),
            SyntaxToken("=", .assignment),
            SyntaxToken(" ", .plain),
            SyntaxToken("\"if\"", .string),
            SyntaxToken(" ", .plain),
            SyntaxToken("// done", .comment),
        ])
    }

    func testFunctionDefinitionsTakeTheNameAndMethodsTheirMember() {
        XCTAssertEqual(SyntaxHighlighter.tokenize("def run():", language: "python"), [
            SyntaxToken("def", .keyword),
            SyntaxToken(" ", .plain),
            SyntaxToken("run", .function),
            SyntaxToken("(", .bracket, nestLevel: 1),
            SyntaxToken(")", .bracket, nestLevel: 1),
            SyntaxToken(":", .operator),
        ])
        XCTAssertEqual(SyntaxHighlighter.tokenize("a.b()", language: "js").map(\.kind), [.plain, .punctuation, .function, .bracket, .bracket])
    }

    func testLinesKeepTheirBreaksAndNestingSpansLines() {
        let tokens = SyntaxHighlighter.tokenize("{\n}", language: "js")
        XCTAssertEqual(tokens, [
            SyntaxToken("{", .bracket, nestLevel: 1),
            SyntaxToken("\n", .plain),
            SyntaxToken("}", .bracket, nestLevel: 1),
        ])
    }

    func testBoldKinds() {
        XCTAssertTrue(SyntaxToken("if", .controlFlow).isBold)
        XCTAssertFalse(SyntaxToken("1", .number).isBold)
    }
}
