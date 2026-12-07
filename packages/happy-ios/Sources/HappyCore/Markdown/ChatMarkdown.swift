import Foundation

public struct MarkdownMath: Equatable, Hashable, Sendable {
    public let latex: String
    public let display: Bool
}

/// Math is chat-only. Protect its source before either the Markdown block
/// grammar or the cluster client's soft-break pass can consume TeX syntax.
public enum ChatMarkdown {
    public static func parse(_ markdown: String, joiningSoftBreaks: Bool = false) -> [MarkdownBlock] {
        let masked = MaskedMath(markdown)
        let input = joiningSoftBreaks ? Markdown.joiningSoftBreaks(masked.text, chatFences: true) : masked.text
        return LegacyMarkdown.parseBlocks(input, chatFences: true).flatMap(masked.restore)
    }

    /// Finds a displayed command by its order among chat code blocks. The
    /// chat's fence grammar keeps inner fences literal, and the source parse
    /// keeps mixed line endings without depending on the surrounding text.
    public static func originalCommand(in markdown: String, at index: Int, displayed: String) -> String? {
        let masked = MaskedMath(markdown)
        let blocks = LegacyMarkdown.parseBlocks(masked.text, chatFences: true, preservingCodeBreaks: true)
        let commands = blocks.compactMap { block -> String? in
            guard case .codeBlock(_, let content) = block else { return nil }
            return content
        }
        guard commands.indices.contains(index) else { return nil }
        let command = commands[index]
        let normalized = command.replacingOccurrences(of: "\r\n", with: "\n")
        return normalized == displayed ? command : nil
    }

    struct Fence {
        let marker: Character
        let count: Int
        let info: String

        init?(_ trimmed: String) {
            guard let first = trimmed.first, first == "`" || first == "~" else { return nil }
            let count = trimmed.prefix { $0 == first }.count
            guard count >= 3 else { return nil }
            let info = LegacyMarkdown.trim(String(trimmed.dropFirst(count)))
            guard first != "`" || !info.contains("`") else { return nil }
            self.marker = first
            self.count = count
            self.info = info
        }

        func closes(_ trimmed: String) -> Bool {
            guard let close = Fence(trimmed) else { return false }
            return close.marker == marker && close.count >= count && close.info.isEmpty
        }
    }
}

private struct MaskedMath {
    private struct Entry {
        let source: String
        let math: MarkdownMath?
    }

    let text: String
    private let prefix: String
    private let entries: [Entry]
    private static let end = "\u{E001}"

    init(_ source: String) {
        // A marker must survive the old inline parser, even inside a table or
        // emphasis. Pick a namespace that cannot be confused with user text.
        var prefix = "\u{E000}"
        while source.contains(prefix) { prefix = "\u{E000}" + UUID().uuidString + ":" }
        self.prefix = prefix
        guard source.contains("$") || source.contains("\\") else {
            text = source
            entries = []
            return
        }
        let input = Array(source.utf8)
        var output: [UInt8] = []
        var entries: [Entry] = []
        var index = 0
        var plain = 0

        func slice(_ range: Range<Int>) -> String { String(decoding: input[range], as: UTF8.self) }
        func mask(_ end: Int, math: MarkdownMath?, literal: String? = nil) {
            output += input[plain..<index]
            output += (prefix + String(entries.count) + Self.end).utf8
            entries.append(Entry(source: literal ?? slice(index..<end), math: math))
            index = end
            plain = end
        }

        while index < input.count {
            if index == 0 || input[index - 1] == 10 {
                var mark = index
                while mark < input.count, input[mark] == 32 || input[mark] == 9 { mark += 1 }
                if mark < input.count, input[mark] == 96 || input[mark] == 126 {
                    var end = Self.lineEnd(input, at: mark)
                    if let fence = ChatMarkdown.Fence(LegacyMarkdown.trim(slice(mark..<end))) {
                        while end < input.count {
                            let start = end + 1
                            end = Self.lineEnd(input, at: start)
                            if fence.closes(LegacyMarkdown.trim(slice(start..<end))) { break }
                        }
                        index = end
                        continue
                    }
                }
            }
            let byte = input[index]
            if byte == 96 {
                let open = Self.run(input, at: index, byte: byte)
                var cursor = open
                while cursor < input.count, input[cursor] != 10 {
                    if input[cursor] == byte {
                        let end = Self.run(input, at: cursor, byte: byte)
                        if end - cursor == open - index { cursor = end; break }
                        cursor = end
                    } else {
                        cursor += 1
                    }
                }
                // LegacyMarkdown also treats a backtick through end of line as
                // code while an answer is still streaming.
                index = cursor
                continue
            }
            if byte == 92, index + 1 < input.count {
                let next = input[index + 1]
                if next == 36 {
                    mask(index + 2, math: nil, literal: "$")
                    continue
                }
                if next == 92 || next == 96 { index += 2; continue }
            }
            let open: Int
            let closing: UInt8
            let display: Bool
            switch byte {
            case 36:
                open = Self.run(input, at: index, byte: byte)
                let count = open - index
                guard count <= 2, open < input.count, count == 2 || !Self.space(input[open]) else {
                    index = open
                    continue
                }
                closing = byte
                display = count == 2
            case 92 where index + 1 < input.count && (input[index + 1] == 40 || input[index + 1] == 91):
                open = index + 2
                display = input[index + 1] == 91
                closing = display ? 93 : 41
            default:
                index += 1
                continue
            }
            if let close = Self.close(in: input, open: open, length: open - index, closing: closing) {
                let latex = LegacyMarkdown.trim(slice(open..<close))
                if !latex.isEmpty {
                    mask(close + open - index, math: MarkdownMath(latex: latex, display: display))
                    continue
                }
            }
            index = open
        }
        output += input[plain...]
        text = String(decoding: output, as: UTF8.self)
        self.entries = entries
    }

    private static func close(in text: [UInt8], open: Int, length: Int, closing: UInt8) -> Int? {
        var i = open
        // Bound failed lookahead on streaming or unusually large messages.
        let limit = min(open + 8_192, text.count)
        while i < limit {
            switch text[i] {
            case 92 where i + 1 < text.count:
                if closing != 36, text[i + 1] == closing { return i }
                if (closing == 41 && text[i + 1] == 40) || (closing == 93 && text[i + 1] == 91) { return nil }
                i += 2
            case 36 where closing == 36:
                let end = run(text, at: i, byte: 36)
                let next = end < text.count ? text[end] : 0
                if end - i == length {
                    let digitAfter = (48...57).contains(next)
                    if length == 2 || (i > open && !space(text[i - 1]) && !digitAfter) { return i }
                    // A dollar that cannot close and starts another token must
                    // not steal that token's closing dollar (prices followed
                    // by math are common in the same paragraph).
                    if next != 0 && !space(next) { return nil }
                } else if length == 1 && end - i == 2 {
                    return nil
                }
                i = end
            case 96:
                // Code is opaque, including to an unfinished equation before it.
                return nil
            case 10 where length == 1 || closing == 41:
                return nil
            case 10:
                var mark = i + 1
                while mark < limit, text[mark] == 32 || text[mark] == 9 { mark += 1 }
                if mark < limit, text[mark] == 126, run(text, at: mark, byte: 126) - mark >= 3 { return nil }
                i = mark
            default:
                i += 1
            }
        }
        return nil
    }

    private static func run(_ text: [UInt8], at start: Int, byte: UInt8) -> Int {
        var end = start
        while end < text.count, text[end] == byte { end += 1 }
        return end
    }

    private static func lineEnd(_ text: [UInt8], at start: Int) -> Int {
        text[start...].firstIndex(of: 10) ?? text.count
    }

    private static func space(_ byte: UInt8) -> Bool { byte == 32 || byte == 9 || byte == 10 || byte == 13 }

    private func expand(_ text: String, emit: (String, MarkdownMath?) -> Void) {
        var tail = text[...]
        while let marker = tail.range(of: prefix), let end = tail[marker.upperBound...].range(of: Self.end),
              let index = Int(tail[marker.upperBound..<end.lowerBound]), entries.indices.contains(index) {
            if marker.lowerBound > tail.startIndex { emit(String(tail[..<marker.lowerBound]), nil) }
            let entry = entries[index]
            emit(entry.source, entry.math)
            tail = tail[end.upperBound...]
        }
        if !tail.isEmpty { emit(String(tail), nil) }
    }

    private func raw(_ text: String) -> String {
        guard !entries.isEmpty else { return text }
        var result = ""
        expand(text) { part, _ in result += part }
        return result
    }

    private func spans(_ spans: [MarkdownSpan]) -> [MarkdownSpan] {
        spans.flatMap { span in
            guard span.text.contains(prefix) || span.url?.contains(prefix) == true else { return [span] }
            var restored: [MarkdownSpan] = []
            let url = span.url.map(raw)
            if span.button || span.styles.contains(.code) || span.url == span.text {
                return [MarkdownSpan(styles: span.styles, text: raw(span.text), url: url, button: span.button)]
            }
            expand(span.text) { text, math in
                var piece = MarkdownSpan(styles: span.styles, text: text, url: url)
                piece.math = math
                restored.append(piece)
            }
            return restored
        }
    }

    func restore(_ block: MarkdownBlock) -> [MarkdownBlock] {
        guard !entries.isEmpty else { return [block] }
        switch block {
        case .text(let input):
            var blocks: [MarkdownBlock] = []
            var paragraph: [MarkdownSpan] = []
            let restored = spans(input)
            var afterDisplay = false
            func flush(beforeDisplay: Bool) {
                if afterDisplay {
                    while let first = paragraph.first, first.math == nil, first.url == nil {
                        let remaining = first.text.drop(while: \.isWhitespace)
                        if remaining.isEmpty { paragraph.removeFirst() } else {
                            paragraph[0].text = String(remaining)
                            break
                        }
                    }
                }
                if beforeDisplay {
                    while let index = paragraph.indices.last, paragraph[index].math == nil, paragraph[index].url == nil {
                        let remaining = paragraph[index].text.reversed().drop(while: \.isWhitespace)
                        if remaining.isEmpty { paragraph.removeLast() } else {
                            paragraph[index].text = String(remaining.reversed())
                            break
                        }
                    }
                }
                if !paragraph.isEmpty { blocks.append(.text(paragraph)) }
                paragraph = []
            }
            for span in restored {
                if span.math?.display == true, span.styles.isEmpty, span.url == nil {
                    flush(beforeDisplay: true)
                    blocks.append(.text([span]))
                    afterDisplay = true
                } else {
                    paragraph.append(span)
                }
            }
            flush(beforeDisplay: false)
            return blocks
        case .header(let level, let input): return [.header(level: level, spans(input))]
        case .list(let items): return [.list(items.map { .init(depth: $0.depth, spans: spans($0.spans)) })]
        case .numberedList(let items): return [.numberedList(items.map { .init(number: $0.number, depth: $0.depth, spans: spans($0.spans)) })]
        case .table(let headers, let rows): return [.table(headers: headers.map(spans), rows: rows.map { $0.map(spans) })]
        case .image(let alt, let url): return [.image(alt: raw(alt), url: raw(url))]
        case .buttons(let input): return [.buttons(spans(input))]
        case .options(let options): return [.options(options.map(raw))]
        case .codeBlock, .mermaid, .horizontalRule: return [block]
        }
    }
}
