import Foundation

/// Where a recording's words go in the composer: at the caret as it was at
/// the press, with everything already there kept on both sides. Selected
/// text is kept too, and the words go after it.
///
/// Each reading replaces the last (`say`), so a recording thrown away is
/// `say("")` and leaves exactly the text it found. The composer can change
/// under it, while a service transcribes above all: `rebase` takes each
/// edit in as it is made and keeps the words' place.
///
/// Offsets are UTF-16, as the text view's.
public struct DictationInsertion: Equatable, Sendable {
    /// The text before the words and after them, as the person left it. The
    /// space `render` puts between is in neither.
    private var head: String
    private var tail: String
    private var words = ""
    /// What the person typed right at the words' end, ahead of the space
    /// before `tail`: "," after "fresh" in "Buy fresh milk".
    private var suffix = ""
    /// The space `closeUp` put between the text before and what was typed
    /// at the words, which are gone.
    private var joined = 0
    /// The person edited at the words' start: the space there, or none, is
    /// theirs, and in `head`.
    private var leadEdited = false
    /// The same at the words' end, in `tail`: "voice" pulled up to "mail".
    private var trailEdited = false
    /// The composer's text with the words in it.
    public private(set) var text: String
    /// Where the words end, the caret's place after them; before any, where
    /// they will go.
    public private(set) var end: Int
    /// There was something in the composer at the press, if only a space or a
    /// line break: the recording goes on with a draft.
    public let continuesDraft: Bool
    /// The text was changed by something other than the words since.
    private var edited = false
    /// An edit reached into the words: the text is the person's as it
    /// stands, and nothing more is written into it.
    public private(set) var isAbandoned = false
    /// However the recording ends, the text waits for the person to send it.
    public var staysDraft: Bool { continuesDraft || edited }
    /// The selection at the press, for a recording thrown away; nil once an
    /// edit has moved the text under it.
    public private(set) var selection: NSRange?

    public init(text: String, selection: NSRange) {
        (head, tail) = Self.split(text, at: selection)
        self.text = text
        end = head.utf16.count
        continuesDraft = !text.isEmpty
        self.selection = selection
    }

    /// How much of `text` comes after the words.
    public var trailingLength: Int { text.utf16.count - end }

    /// Where `offset`, past the words in `previous.text`, is after the one
    /// `say` since: in what was typed right at the words it stays in that,
    /// wherever it stands now; beyond, it moves with the text after them.
    public func offset(_ offset: Int, from previous: Self) -> Int {
        let typed = offset - previous.end
        if typed <= previous.suffix.utf16.count { return end + joined + typed }
        return offset + text.utf16.count - previous.text.utf16.count
    }

    /// The words so far, in place of those before.
    public mutating func say(_ words: String) {
        self.words = words
        joined = 0
        if words.isEmpty { closeUp() }
        render()
    }

    /// The composer says `live` now, not `text`, after one edit: before the
    /// words or, with none yet, right at their place, it stays ahead of
    /// them; at their end or after it, behind. False, and nothing changed,
    /// when it reaches into them. `replaced` is what the edit took the
    /// place of in `text`, where that is known: "car" replaced by "cargo"
    /// is no "go" typed after it. Else the texts are compared, and `caret`,
    /// where the edit left it, tells on which side of the place a repeated
    /// letter was typed.
    public mutating func rebase(onto live: String, caret: Int? = nil, replaced: NSRange? = nil) -> Bool {
        let now = Array(live.utf16)
        let shown = Array(text.utf16)
        guard now != shown else { return true }
        // The edit: `shown[from..<to]`, between what both start and end with.
        let limit = min(now.count, shown.count)
        let before = zip(now, shown).prefix(while: { $0 == $1 }).count
        let after = zip(now.reversed(), shown.reversed()).prefix(while: { $0 == $1 }).count
        var kept = after
        if before + after > limit, let caret { kept = min(after, max(limit - before, now.count - caret)) }
        var from = min(before, limit - kept)
        var to = shown.count - kept
        let moved = now.count - shown.count
        // Only one that explains the whole change.
        if let replaced, (0...before).contains(replaced.location), NSMaxRange(replaced) <= shown.count,
           shown.count - NSMaxRange(replaced) <= after, NSMaxRange(replaced) + moved >= replaced.location {
            from = replaced.location
            to = NSMaxRange(replaced)
        }
        func part(_ range: Range<Int>) -> String { String(decoding: now[range], as: UTF16.self) }

        let start = end - words.utf16.count
        let suffixEnd = end + suffix.utf16.count
        let tailStart = shown.count - tail.utf16.count
        if to <= head.utf16.count {
            if !words.isEmpty, to == start { leadEdited = true }
            head = part(0..<head.utf16.count + moved)
            end += moved
        } else if to <= start {
            head = part(0..<start + moved)
            leadEdited = true
            end += moved
        } else if from >= end, to <= suffixEnd {
            // Deleted with no space after it: none comes in its place.
            if !words.isEmpty, to > from, tailStart == suffixEnd { trailEdited = true }
            suffix = part(end..<suffixEnd + moved)
        } else if from >= tailStart {
            if !words.isEmpty, from == suffixEnd { trailEdited = true }
            tail = part(tailStart..<now.count)
        } else if from >= end {
            // The space between went with it, and stays gone.
            trailEdited = true
            suffix = ""
            tail = part(end..<now.count)
        } else {
            return false
        }
        text = live
        edited = true
        selection = nil
        return true
    }

    /// `rebase` failed with words already in the text: they can't be told
    /// from the edit any more, so the recording lets go of it.
    public mutating func abandon() {
        edited = true
        isAbandoned = true
        selection = nil
    }

    /// The composer holds another text altogether: the words, none of which
    /// are in it, go at its caret.
    public mutating func restart(text: String, selection: NSRange) {
        (head, tail) = Self.split(text, at: selection)
        edited = true
        self.selection = nil
        words = ""
        suffix = ""
        leadEdited = false
        trailEdited = false
        render()
    }

    private mutating func render() {
        let before = head + (leadEdited ? "" : Self.separator(head, words)) + words
        end = before.utf16.count
        text = before + suffix + (trailEdited ? "" : Self.separator(words + suffix, tail)) + tail
    }

    /// The words are gone: what the person typed against them joins their
    /// text, without the space that stood on the words' other side ("Buy
    /// fresh, milk" is "Buy, milk"). Untouched there, the text stays to the
    /// letter.
    private mutating func closeUp() {
        defer { trailEdited = false }
        guard leadEdited || !suffix.isEmpty else { return }
        let rest = suffix + (trailEdited ? "" : Self.separator(suffix, tail)) + tail
        if head.hasSuffix(" "), let next = rest.unicodeScalars.first, next.properties.isWhitespace || Self.closing.contains(next) {
            head.removeLast()
        }
        let space = suffix.isEmpty ? "" : Self.separator(head, rest)
        joined = space.utf16.count
        tail = space + rest
        suffix = ""
        leadEdited = false
    }

    /// `text` at the selection's end, never inside a character.
    private static func split(_ text: String, at selection: NSRange) -> (String, String) {
        let units = text.utf16
        var index = units.index(text.startIndex, offsetBy: min(max(0, NSMaxRange(selection)), units.count))
        while index < text.endIndex, String.Index(index, within: text) == nil { index = units.index(after: index) }
        return (String(text[..<index]), String(text[index...]))
    }

    /// Written right after a word, with no space.
    private static let closing = ".,!?;:…)]}".unicodeScalars

    /// The space between the words and the text beside them: none where
    /// there is one or a line break already, inside brackets, before
    /// punctuation, or in Chinese and Japanese, which write none.
    private static func separator(_ left: String, _ right: String) -> String {
        guard let last = left.unicodeScalars.last, let first = right.unicodeScalars.first else { return "" }
        if last.properties.isWhitespace || first.properties.isWhitespace { return "" }
        if DictationTranscript.unspaced(last) || DictationTranscript.unspaced(first) { return "" }
        if "([{".unicodeScalars.contains(last) || closing.contains(first) { return "" }
        return " "
    }
}
