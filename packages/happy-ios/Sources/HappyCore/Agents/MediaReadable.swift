import Foundation

/// A layout block whose pictures this device can't show, as the words in
/// it: the captions and any other text, in order, as Markdown. Bold and
/// italic stay so; every other tag is unwrapped, and what runs or loads
/// something (`MediaTree.droppedTags`) and the pictures themselves are
/// left out. Never HTML: the block's markup is never drawn as text.
///
/// API.md would show such a block as the Markdown it is, and the phone's
/// Markdown draws HTML as text, so an agent's grid came out as a page of
/// tags and host paths. Desktop's Markdown skips HTML, so it shows nothing
/// of the block; this keeps what the agent wrote to be read.
public enum MediaReadable {
    /// The block's words, one paragraph per block-level element; empty
    /// when it has none.
    public static func markdown(html: String) -> String {
        var reader = Reader()
        reader.walk(MediaHTML.body(html).children, depth: 0)
        reader.endParagraph()
        return reader.paragraphs.joined(separator: "\n\n")
    }

    static let blockTags: Set<String> = [
        "address", "article", "aside", "blockquote", "dd", "details", "div", "dl", "dt", "figcaption", "figure", "footer",
        "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "li", "main", "nav", "ol", "p", "pre", "section", "summary",
        "table", "tbody", "td", "tfoot", "th", "thead", "tr", "ul",
    ]
    static let strongTags: Set<String> = ["b", "strong"]
    static let emphasisTags: Set<String> = ["em", "i"]
    /// Deeper than any layout HTML goes; a guard, not a limit.
    static let maxDepth = 64

    struct Reader {
        var paragraphs: [String] = []
        var line = ""

        mutating func endParagraph() {
            let text = line.trimmingCharacters(in: .whitespaces)
            if !text.isEmpty { paragraphs.append(text) }
            line = ""
        }

        mutating func walk(_ children: [MediaHTML.Child], depth: Int) {
            guard depth < MediaReadable.maxDepth else { return }
            for child in children {
                switch child {
                case .text(let text):
                    append(MediaReadable.escaped(MediaReadable.collapsed(text.value)))
                case .element(let element):
                    let name = element.name
                    if name == "img" || MediaTree.droppedTags.contains(name) { continue }
                    if name == "br" {
                        if !line.trimmingCharacters(in: .whitespaces).isEmpty { line = line.trimmingCharacters(in: .whitespaces) + "\\\n" }
                    } else if MediaReadable.blockTags.contains(name) {
                        endParagraph()
                        walk(element.children, depth: depth + 1)
                        endParagraph()
                    } else if let marker = MediaReadable.strongTags.contains(name) ? "**" : MediaReadable.emphasisTags.contains(name) ? "*" : nil {
                        wrap(element, marker: marker, depth: depth)
                    } else {
                        walk(element.children, depth: depth + 1)
                    }
                }
            }
        }

        /// Bold or italic around the element's words, the spaces at their
        /// ends kept outside the markers so Markdown reads them as such.
        mutating func wrap(_ element: MediaHTML.Element, marker: String, depth: Int) {
            var inner = Reader()
            inner.walk(element.children, depth: depth + 1)
            inner.endParagraph()
            let words = inner.paragraphs.joined(separator: " ")
            guard !words.isEmpty else { return }
            let before = Self.startsWithSpace(element) ? " " : ""
            append(before + marker + words + marker + (Self.endsWithSpace(element) ? " " : ""))
        }

        mutating func append(_ text: String) {
            // One space between words, none at a paragraph's or a line's start.
            let fresh = line.isEmpty || line.last == " " || line.last == "\n"
            line += fresh ? text.drop { $0 == " " } : Substring(text)
        }

        static func startsWithSpace(_ element: MediaHTML.Element) -> Bool {
            guard case .text(let text)? = element.children.first else { return false }
            return text.value.first.map(\.isWhitespace) ?? false
        }

        static func endsWithSpace(_ element: MediaHTML.Element) -> Bool {
            guard case .text(let text)? = element.children.last else { return false }
            return text.value.last.map(\.isWhitespace) ?? false
        }
    }

    /// Runs of white space as one space, as HTML lays text out.
    static func collapsed(_ text: String) -> String {
        var result = ""
        var space = false
        for character in text {
            if character.isWhitespace {
                if !space { result.append(" ") }
                space = true
            } else {
                result.append(character)
                space = false
            }
        }
        return result
    }

    /// The characters Markdown would read as syntax, escaped, so the words
    /// come out as written.
    static func escaped(_ text: String) -> String {
        var result = ""
        for character in text {
            if "\\`*_[]<>#~|".contains(character) { result.append("\\") }
            result.append(character)
        }
        return result
    }
}
