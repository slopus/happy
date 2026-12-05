import Foundation
import XCTest
@testable import HappyCore
import HappyWire

/// Layout blocks in an agent's text, split exactly as the reference
/// `splitMediaLayoutBlocks` splits them (`scripts/generate-media-block-fixtures.ts`),
/// and what the phone keeps of each.
final class MediaTests: XCTestCase {
    private static let vectors: JSONValue = {
        let url = Bundle.module.url(forResource: "media-layout-blocks", withExtension: "json", subdirectory: "Fixtures")!
        return try! JSONValue.decode(Data(contentsOf: url))
    }()

    func testSplitsAsTheReference() {
        for (index, entry) in Self.vectors["cases"]!.arrayValue!.enumerated() {
            let text = entry["text"]!.stringValue!
            let expected = entry["segments"]!.arrayValue!.map { segment -> String in
                segment["type"]!.stringValue! == "markdown"
                    ? "M:" + segment["text"]!.stringValue!
                    : "L\(segment["complete"]!.boolValue! ? "" : "?"):" + segment["html"]!.stringValue!
            }
            let actual = MediaBlocks.split(text).map { segment -> String in
                switch segment {
                case .markdown(let text): "M:" + text
                case .layout(let layout): "L\(layout.complete ? "" : "?"):" + layout.raw
                }
            }
            XCTAssertEqual(actual, expected, "case \(index): \(text.debugDescription)")
        }
    }

    private func image(_ path: String, index: Int = 0) -> Media {
        let item = AgentWire.MediaItem(kind: "image", name: path, mimeType: "image/png", size: 10, width: 100, height: 50, thumbhash: nil, scale: nil, source: .init(path: path, absolutePath: "/w/" + path))
        return Media(toolCallId: "t1", index: index, item: item)
    }

    func testABlockShowsWhatItNamesOrStaysMarkdown() {
        let shown = ["a.png": image("a.png"), "/w/b.png": image("b.png", index: 1)]
        let text = "Look:\n\n<div><img src=\"a.png\"><img src=\"/w/b.png\"><img src=\"c.png\"></div>\n\nNice."
        let pieces = Conversation.pieces(text, shown: shown, streaming: false)
        XCTAssertEqual(pieces.count, 3)
        XCTAssertEqual(pieces[0], .text("Look:"))
        guard case .tree(let media, let tree) = pieces[1] else { return XCTFail("no tree") }
        XCTAssertEqual(media.map(\.item.name), ["a.png", "b.png"])
        XCTAssertEqual(tree.root, [.element(tag: "div", style: [:], children: [.item(index: 0, alt: nil, style: [:]), .item(index: 1, alt: nil, style: [:])])])
        // A block that lost content to a limit is the Markdown it is.
        let long = "<div><img src=\"a.png\">" + String(repeating: "<span>x</span>", count: 600) + "</div>"
        XCTAssertEqual(Conversation.pieces(long, shown: shown, streaming: false), [.text(long)])
        XCTAssertEqual(pieces[2], .text("Nice."))
        // Naming nothing shown: never its HTML, only the line saying so.
        let none = Conversation.pieces("<div><img src=\"x.png\"></div>", shown: shown, streaming: false)
        XCTAssertEqual(none, [.mediaUnavailable])
        // Still arriving: held back, never drawn as HTML.
        XCTAssertEqual(Conversation.pieces("Here:\n<div><img src=\"a.png\">", shown: shown, streaming: true), [.text("Here:")])
        // Final but never closed: Markdown.
        XCTAssertEqual(Conversation.pieces("<div><img src=\"a.png\">", shown: shown, streaming: false), [.text("<div><img src=\"a.png\">")])
    }

    /// An agent's grid of two figures whose
    /// `src`s are host paths nothing in the chat showed. Its captions, bold
    /// kept, in order; one quiet line; never a tag or a path.
    func testAGridNamingNothingShownIsItsCaptionsAndOneLine() {
        let path = "/var/folders/xf/T/claude-resume-1/tool-results/mcp-rig-blob-1796483938428-bg7fww.webp"
        let text = """
        **Scene 4: the tour.** One visual beside the links.

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
        <figure><img src="\(path)"><figcaption><b>A · The church's app icon</b> (the agent's pick)</figcaption></figure>
        <figure><img src="\(path)-2"><figcaption><b>B · One phone in dark mode</b></figcaption></figure>
        </div>

        **Scene 5: every day.**
        """
        let pieces = Conversation.pieces(text, shown: ["a.png": image("a.png")], streaming: false)
        XCTAssertEqual(pieces, [
            .text("**Scene 4: the tour.** One visual beside the links.\n\n**A · The church's app icon** (the agent's pick)\n\n**B · One phone in dark mode**"),
            .mediaUnavailable,
            .text("**Scene 5: every day.**"),
        ])
        for case .text(let words) in pieces {
            XCTAssertFalse(words.contains("<"), words)
            XCTAssertFalse(words.contains("/var/folders"), words)
        }
    }

    /// A block that places one picture of two still goes the grid's way:
    /// the one it can't is left out of it, its caption kept, and no line.
    func testABlockPlacingSomeIsStillItsTree() {
        let shown = ["a.png": image("a.png")]
        let pieces = Conversation.pieces("<div><figure><img src=\"a.png\"></figure><figure><img src=\"/gone.webp\"><figcaption>Gone</figcaption></figure></div>", shown: shown, streaming: false)
        XCTAssertEqual(pieces.count, 1)
        guard case .tree(let media, let tree) = pieces.first else { return XCTFail("no tree") }
        XCTAssertEqual(media.map(\.item.name), ["a.png"])
        XCTAssertEqual(tree.root, [.element(tag: "div", style: [:], children: [
            .element(tag: "figure", style: [:], children: [.item(index: 0, alt: nil, style: [:])]),
            .element(tag: "figure", style: [:], children: [.element(tag: "figcaption", style: [:], children: [.text("Gone")])]),
        ])])
    }

    func testReadableTextKeepsWordsBoldAndItalicAndDropsTheRest() {
        XCTAssertEqual(MediaReadable.markdown(html: "<div><img src=\"x\"></div>"), "")
        XCTAssertEqual(MediaReadable.markdown(html: "<p>One <b>bold</b>, <i>it</i> and <em> spaced </em>end</p>"), "One **bold**, *it* and *spaced* end")
        XCTAssertEqual(MediaReadable.markdown(html: "<figure><figcaption>A</figcaption></figure><figure><figcaption>B</figcaption></figure>"), "A\n\nB")
        // Unknown tags unwrapped; what runs or loads is left out with its content.
        XCTAssertEqual(MediaReadable.markdown(html: "<section><span style=\"color:red\">kept</span><script>alert(1)</script><style>p{}</style><video src=\"v\">no</video></section>"), "kept")
        // Entities decoded; Markdown syntax in the words escaped, not read.
        XCTAssertEqual(MediaReadable.markdown(html: "<p>a &amp; b &lt;i&gt; *x* [y]</p>"), "a & b \\<i\\> \\*x\\* \\[y\\]")
        XCTAssertEqual(MediaReadable.markdown(html: "<p>one<br>two</p>"), "one\\\ntwo")
        XCTAssertEqual(MediaReadable.markdown(html: "<div>  lots   of\n space  </div>"), "lots of space")
    }

    func testColumnsFollowThePresentation() {
        XCTAssertEqual(Conversation.columns(nil, count: 1), 0)
        XCTAssertEqual(Conversation.columns(nil, count: 3), 0)
        XCTAssertEqual(Conversation.columns(.object(["type": .string("columns"), "columns": .number(1)]), count: 3), 1)
        XCTAssertEqual(Conversation.columns(.object(["type": .string("columns"), "columns": .number(2)]), count: 1), 2)
        XCTAssertEqual(Conversation.columns(.object(["type": .string("tree"), "root": .array([])]), count: 4), 0)
    }
}
