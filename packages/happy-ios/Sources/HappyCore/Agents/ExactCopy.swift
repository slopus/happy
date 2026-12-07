import Foundation

/// Copying part of a message as the original says it (the agent chat's
/// Copy Selection). The chat draws a message as texts, one after another
/// (a paragraph, a list item, a table cell, a code block: the pieces
/// `SelectionText` runs together), which leave out what the original has
/// around and inside them: list markers, fences, pipes, blank lines, the
/// marks around bold or code words and links, and the line breaks a
/// paragraph draws as spaces. Each drawn character is found in the
/// original, in order, so a selection copies the original from its first
/// selected character to its last, as written: no line break, space or
/// marker between them is made up.
///
/// At its edges a copy never carries half of a pair: a mark the selection
/// opens and that closes right after it (`**`, `` ` ``, `~~`, a link's
/// `](…)`), or closes and that opens right before it, comes whole, and one
/// whose other half stays outside is left out; a code block's fences come
/// as a pair the same way. A selection begun at the start of a line's
/// words takes the line's own indentation and list marker, as the drawn
/// copy took its marker.
///
/// Where the drawing can't be lined up with the original (words drawn
/// that it doesn't have, such as a Happy reference shown by name), or the
/// original is past `limit`, there is no exact copy and the selection
/// copies as drawn.
///
/// Cost: lining up is linear in the original for what chats hold (each
/// drawn character is found from where the last one was; a word's first
/// character is tried at up to 64 places, any other at up to 256 within
/// its line), and a copy is linear in what it copies.
public struct ExactCopy: Equatable, Sendable {
    /// A drawn text, in reading order.
    public struct Piece: Equatable, Sendable {
        public var text: String
        /// A code block's code between its fences, with displayed line endings.
        public var code: Bool

        public init(_ text: String, code: Bool = false) {
            self.text = text
            self.code = code
        }
    }

    /// The longest original lined up, in UTF-16 units: past it a selection
    /// copies as drawn.
    public static let limit = 1_000_000

    /// A code block's fence lines: the opening one with its line break,
    /// and the closing one with the line break before it (nil while the
    /// block is still open).
    private struct Fence: Equatable, Sendable {
        var piece: Int
        var open: Range<Int>
        var close: Range<Int>?
    }

    private let source: [UInt16]
    /// Where each piece's characters are in `source`, in UTF-16 units.
    private let places: [[Int]]
    /// The units of `source` some piece draws; the rest are what the
    /// drawing leaves out.
    private let drawn: [Bool]
    private let fences: [Fence]
    /// The units of `source` on a fence line.
    private let fenced: [Bool]
    /// Where each piece starts in the drawn run.
    private let starts: [Int]
    /// The drawn run's length, as `SelectionText` counts it.
    public let length: Int

    /// `pieces` lined up with `original`; nil where a piece can't be found
    /// in it as drawn.
    public init?(_ pieces: [Piece], source original: String) {
        let units = Array(original.utf16)
        guard units.count <= Self.limit else { return nil }
        var places: [[Int]] = []
        var drawn = [Bool](repeating: false, count: units.count)
        var fences: [Fence] = []
        var fenced = [Bool](repeating: false, count: units.count)
        var starts: [Int] = []
        var cursor = 0
        var length = 0
        for (index, piece) in pieces.enumerated() {
            let text = Array(piece.text.utf16)
            starts.append(length)
            length += text.count
            guard !text.isEmpty else {
                places.append([])
                continue
            }
            guard let placed = piece.code ? Self.code(text, in: units, from: cursor) : Self.words(text, in: units, from: cursor) else { return nil }
            for at in placed { drawn[at] = true }
            if piece.code, let open = Self.line(before: placed[0], in: units) {
                let close = Self.line(after: placed[placed.count - 1] + 1, in: units).flatMap { Self.isFence(units[$0]) ? $0 : nil }
                fences.append(Fence(piece: index, open: open, close: close))
                for at in open { fenced[at] = true }
                for at in close ?? 0..<0 { fenced[at] = true }
            }
            places.append(placed)
            cursor = placed[placed.count - 1] + 1
        }
        source = units
        self.places = places
        self.drawn = drawn
        self.fences = fences
        self.fenced = fenced
        self.starts = starts
        self.length = length
    }

    /// The held code block without its fences or the closing fence's line break.
    public func command(at piece: Int) -> String? {
        guard let fence = fences.first(where: { $0.piece == piece }), let last = places[piece].last else { return nil }
        return String(decoding: source[fence.open.upperBound...last], as: UTF16.self)
    }

    /// What copying `range` of the drawn run gives: the original from its
    /// first character to its last.
    public func copy(_ range: Range<Int>) -> String {
        let lower = min(max(0, range.lowerBound), length)
        let upper = min(max(lower, range.upperBound), length)
        guard lower < upper, let first = locate(lower), let last = locate(upper - 1) else { return "" }
        var start = places[first.piece][first.offset]
        var end = places[last.piece][last.offset] + 1
        if start > 0, source[start] == Self.newline, source[start - 1] == Self.ret { start -= 1 }
        if end < source.count, source[end - 1] == Self.ret, source[end] == Self.newline { end += 1 }
        (start, end) = closed(start, end)
        if first.offset == 0 { start = lead(start) }
        // A code block's fences, as a pair: where the copy holds the whole
        // code and runs on past one end of it.
        for fence in fences {
            guard let close = fence.close else { continue }
            if start == fence.open.upperBound, end > close.lowerBound { start = fence.open.lowerBound }
            if end == close.lowerBound, start < fence.open.lowerBound { end = close.upperBound }
        }
        return String(decoding: kept(start, end), as: UTF16.self)
    }

    // MARK: Lining up

    private static let newline: UInt16 = 0x0A
    private static let ret: UInt16 = 0x0D

    private static func isSpace(_ unit: UInt16) -> Bool {
        unit == 0x20 || unit == 0x09 || unit == 0x0A || unit == 0x0D || unit == 0x0B || unit == 0x0C || unit == 0xA0
    }

    private static func isLetter(_ unit: UInt16) -> Bool {
        Unicode.Scalar(unit).map { CharacterSet.alphanumerics.contains($0) } ?? false
    }

    /// The marks around words that a drawing leaves out.
    private static let marks: Set<UInt16> = Set("*_`~[]<>\\".utf16)
    /// Of those, the ones that come in pairs around words: emphasis, code
    /// and strikethrough.
    private static let pairs: Set<UInt16> = Set("*_`~".utf16)

    /// A code block's text on the lines after its opening fence. A displayed
    /// LF maps to the last unit of an original CRLF, so a range keeps both.
    private static func code(_ text: [UInt16], in units: [UInt16], from cursor: Int) -> [Int]? {
        var at = cursor
        while at + text.count <= units.count {
            if let fence = line(before: at, in: units), isFence(units[fence]), let placed = code(text, in: units, at: at) {
                return placed
            }
            guard let next = units[at...].firstIndex(of: newline) else { return nil }
            at = next + 1
        }
        return nil
    }

    private static func code(_ text: [UInt16], in units: [UInt16], at start: Int) -> [Int]? {
        var placed: [Int] = []
        var at = start
        for unit in text {
            if unit == newline, at + 1 < units.count, units[at] == ret, units[at + 1] == newline { at += 1 }
            guard at < units.count, units[at] == unit else { return nil }
            placed.append(at)
            at += 1
        }
        return placed
    }

    /// A paragraph's, an item's or a cell's words: each character found in
    /// order, with only spaces and marks left out between two of them. Its
    /// first may also be in what precedes it (a marker, a table's rule),
    /// so a few places are tried for that one.
    private static func words(_ text: [UInt16], in units: [UInt16], from cursor: Int) -> [Int]? {
        var from = cursor
        for _ in 0..<64 {
            guard let start = find(text[0], in: units, from: from) else { return nil }
            if let placed = words(text, in: units, at: start) { return placed }
            from = start + 1
        }
        return nil
    }

    private static func words(_ text: [UInt16], in units: [UInt16], at start: Int) -> [Int]? {
        // Drawn words begin and end where the original's do, never inside one.
        guard start == 0 || !isLetter(units[start - 1]) || !isLetter(units[start]) else { return nil }
        var placed = [start]
        placed.reserveCapacity(text.count)
        var cursor = start + 1
        for unit in text.dropFirst() {
            guard let at = next(unit, in: units, after: cursor) else { return nil }
            placed.append(at)
            cursor = at + 1
        }
        guard cursor == units.count || !isLetter(units[cursor]) || !isLetter(units[cursor - 1]) else { return nil }
        return placed
    }

    /// Where `unit` is drawn from, from `cursor` on: the first place with
    /// only spaces and marks, or a link's destination, left out on the way
    /// (a `.` in a link's address isn't the one after it).
    private static func next(_ unit: UInt16, in units: [UInt16], after cursor: Int) -> Int? {
        var from = cursor
        for _ in 0..<256 {
            guard let at = find(unit, in: units, from: from) else { return nil }
            let gap = units[cursor..<at]
            if leftOut(gap) { return at }
            // Words left out across a line break: nothing further is it.
            if gap.contains(newline) { return nil }
            from = at + 1
        }
        return nil
    }

    /// Where `unit` is drawn from, at or after `from`: itself, or for a
    /// space any space or line break (a paragraph draws a soft break as a
    /// space).
    private static func find(_ unit: UInt16, in units: [UInt16], from: Int) -> Int? {
        guard from < units.count else { return nil }
        if isSpace(unit) { return units[from...].firstIndex(where: isSpace) }
        return units[from...].firstIndex(of: unit)
    }

    /// Whether what a paragraph leaves out between two drawn characters is
    /// only spaces and marks, a link's destination among them.
    private static func leftOut(_ gap: ArraySlice<UInt16>) -> Bool {
        if gap.allSatisfy({ isSpace($0) || marks.contains($0) }) { return true }
        guard !gap.contains(newline) else { return false }
        let inner = gap.drop { isSpace($0) || (marks.contains($0) && $0 != 0x5D) }
        let tail = inner.reversed().drop { isSpace($0) || (marks.contains($0) && $0 != 0x29) }
        return inner.starts(with: Array("](".utf16)) && tail.first == 0x29
    }

    // MARK: Lines

    /// The line before the one `at` starts, with its line break; nil when
    /// `at` starts no line, or the first.
    private static func line(before at: Int, in units: [UInt16]) -> Range<Int>? {
        guard at > 0, units[at - 1] == newline else { return nil }
        let start = units[..<(at - 1)].lastIndex(of: newline).map { $0 + 1 } ?? 0
        return start..<at
    }

    /// The line after the one ending at `at`, with the line break before
    /// it (`\r\n` too); nil when none follows.
    private static func line(after at: Int, in units: [UInt16]) -> Range<Int>? {
        guard at < units.count else { return nil }
        let breakEnd = units[at] == ret ? at + 1 : at
        guard breakEnd < units.count, units[breakEnd] == newline else { return nil }
        let end = units[(breakEnd + 1)...].firstIndex(of: newline) ?? units.count
        let contentEnd = end < units.count && units[end - 1] == ret ? end - 1 : end
        return at..<contentEnd
    }

    /// A fence line, as the parser reads one: three backticks, after any
    /// indentation (and the line break before it).
    private static func isFence(_ line: ArraySlice<UInt16>) -> Bool {
        line.drop(while: isSpace).starts(with: Array("```".utf16))
    }

    /// `at`, or its line's start where only indentation and a list marker
    /// come before it there.
    private func lead(_ at: Int) -> Int {
        let start = source[..<at].lastIndex(of: Self.newline).map { $0 + 1 } ?? 0
        var prefix = source[start..<at].drop { $0 == 0x20 || $0 == 0x09 }
        guard let mark = prefix.first else { return start }
        if mark == 0x2D || mark == 0x2A || mark == 0x2B {
            prefix = prefix.dropFirst()
        } else {
            let digits = prefix.prefix { (0x30...0x39).contains($0) }
            guard (1...9).contains(digits.count), let after = prefix.dropFirst(digits.count).first, after == 0x2E || after == 0x29 else { return at }
            prefix = prefix.dropFirst(digits.count + 1)
        }
        guard let space = prefix.first, space == 0x20 || space == 0x09, prefix.allSatisfy({ $0 == 0x20 || $0 == 0x09 }) else { return at }
        return start
    }

    // MARK: Pairs

    /// A list item's marker (`* `), which is no emphasis.
    private func isMarker(_ at: Int) -> Bool {
        guard source[at] == 0x2A || source[at] == 0x2D || source[at] == 0x2B, at + 1 < source.count,
              source[at + 1] == 0x20 || source[at + 1] == 0x09 else { return false }
        let start = source[..<at].lastIndex(of: Self.newline).map { $0 + 1 } ?? 0
        return source[start..<at].allSatisfy { $0 == 0x20 || $0 == 0x09 }
    }

    /// The runs of one pairing mark left out in `range`: `**`, `` ` ``.
    private func runs(in range: Range<Int>) -> [Range<Int>] {
        var runs: [Range<Int>] = []
        var at = range.lowerBound
        while at < range.upperBound {
            guard !drawn[at], !fenced[at], Self.pairs.contains(source[at]), !isMarker(at) else {
                at += 1
                continue
            }
            var end = at + 1
            while end < range.upperBound, !drawn[end], source[end] == source[at] { end += 1 }
            runs.append(at..<end)
            at = end
        }
        return runs
    }

    private func same(_ a: Range<Int>, _ b: Range<Int>) -> Bool {
        a.count == b.count && source[a.lowerBound] == source[b.lowerBound]
    }

    /// The pairing marks in `range` without their other half there: each
    /// run closes the last open one like it.
    private func unpaired(in range: Range<Int>) -> [Range<Int>] {
        var open: [Int: [Range<Int>]] = [:]
        for run in runs(in: range) {
            let key = Int(source[run.lowerBound]) << 20 | run.count
            if open[key]?.isEmpty == false { open[key]?.removeLast() } else { open[key, default: []].append(run) }
        }
        return open.values.flatMap { $0 }
    }

    /// `start..<end` grown over the marks right outside it that pair with
    /// one inside it: a bold word's closing `**` after a selection that
    /// opened it, a link's `](…)` after its label.
    private func closed(_ start: Int, _ end: Int) -> (Int, Int) {
        var start = start
        var end = end
        var grew = true
        while grew {
            grew = false
            let alone = unpaired(in: start..<end)
            if let after = runs(in: end..<min(source.count, end + 3)).first, after.lowerBound == end, alone.contains(where: { same($0, after) }) {
                end = after.upperBound
                grew = true
            }
            if let before = runs(in: max(0, start - 3)..<start).last, before.upperBound == start, alone.contains(where: { same($0, before) }) {
                start = before.lowerBound
                grew = true
            }
        }
        if let destination = destination(at: end), labels(in: start..<end).open > 0 { end = destination }
        if start > 0, !drawn[start - 1], source[start - 1] == 0x5B, labels(in: start..<end).closed > 0 { start -= 1 }
        return (start, end)
    }

    /// The end of a link's `](…)` at `at`, all of it left out.
    private func destination(at: Int) -> Int? {
        guard at + 1 < source.count, !drawn[at], source[at] == 0x5D, !drawn[at + 1], source[at + 1] == 0x28 else { return nil }
        var depth = 0
        for index in (at + 1)..<source.count {
            guard !drawn[index], source[index] != Self.newline else { return nil }
            if source[index] == 0x28 { depth += 1 }
            if source[index] == 0x29 {
                depth -= 1
                if depth == 0 { return index + 1 }
            }
        }
        return nil
    }

    /// The link labels `range` opens without closing them, and closes
    /// without opening them.
    private func labels(in range: Range<Int>) -> (open: Int, closed: Int) {
        var open = 0
        var closed = 0
        for index in range where !drawn[index] && !fenced[index] {
            if source[index] == 0x5B { open += 1 }
            if source[index] == 0x5D { if open > 0 { open -= 1 } else { closed += 1 } }
        }
        return (open, closed)
    }

    /// `start..<end` of the original without the halves of pairs it holds
    /// alone: a mark whose other half is outside it, a link's `[` or
    /// `](…)` without the other, a code block's fence line without the
    /// other.
    private func kept(_ start: Int, _ end: Int) -> [UInt16] {
        var out = Set<Int>()
        for run in unpaired(in: start..<end) { out.formUnion(run) }
        var labels: [Int] = []
        var index = start
        while index < end {
            guard !drawn[index], !fenced[index] else {
                index += 1
                continue
            }
            if source[index] == 0x5B {
                labels.append(index)
            } else if source[index] == 0x5D {
                let through = min(destination(at: index) ?? index + 1, end)
                if labels.popLast() == nil { out.formUnion(index..<through) }
                index = through
                continue
            }
            index += 1
        }
        out.formUnion(labels)
        for fence in fences {
            let open = fence.open.lowerBound >= start && fence.open.upperBound <= end
            let close = fence.close.map { $0.lowerBound >= start && $0.upperBound <= end } ?? false
            if open, !close { out.formUnion(fence.open) }
            if close, !open, let line = fence.close { out.formUnion(line) }
        }
        guard !out.isEmpty else { return Array(source[start..<end]) }
        return (start..<end).compactMap { out.contains($0) ? nil : source[$0] }
    }

    /// The piece run index `index` falls in, and its index there.
    private func locate(_ index: Int) -> (piece: Int, offset: Int)? {
        for piece in places.indices where !places[piece].isEmpty && starts[piece] <= index && index < starts[piece] + places[piece].count {
            return (piece, index - starts[piece])
        }
        return nil
    }
}
