import Foundation
import HappyWire

/// The composer's chips. A chip is a run of the composer's plain text that
/// stands for exactly what is saved and sent in its place: a Happy link as
/// it was written, or a member's "@Name". It reads "@Name" or "#name"
/// between two narrow no-break spaces, which are the chip's own padding,
/// and ends in word joiners, which draw nothing: one for the first of a
/// name, two for the next thing of the same name, so each keeps its own
/// link. Being text, a chip survives whatever moves the composer's text
/// about (the full-screen editor, dictation, undo).
extension Mentions {
    /// The server a draft is written on: a link that names another one is
    /// left as it is written.
    public struct Home: Equatable, Sendable {
        /// The installation's `instanceId`, which a share link names.
        public var instanceId: String?
        /// The Happy Cloud server's name, which its web links name.
        public var server: String?

        public init(instanceId: String? = nil, server: String? = nil) {
            self.instanceId = instanceId
            self.server = server
        }

        /// Whether `link` names something here: it names no server, or this one.
        public func holds(_ link: HappyLink) -> Bool {
            (link.instanceId == nil || link.instanceId == instanceId) && (link.server == nil || link.server == server)
        }
    }

    private static let edge = "\u{202F}", end = "\u{2060}"
    private static let edgeUnit: unichar = 0x202F

    static func isChip(_ key: String) -> Bool { key.unicodeScalars.first == "\u{202F}" }

    /// The chip reading `words` that is written as `source`: the one
    /// `links` has for it already, or a new one.
    static func chip(_ words: String, source: String, links: inout [String: String]) -> String {
        var key = edge + words + edge + end
        while let held = links[key], held != source { key += end }
        links[key] = source
        return key
    }

    /// A draft's Markdown as a composer shows it: each labelled Happy link
    /// to something on `home` as its chip, and `named` words ("@Ada", a
    /// member picked) as theirs. `links` holds what each chip is written
    /// as, those of the text shown before among them, so a chip put back by
    /// undo still knows its link.
    public static func compose(_ markdown: String, links: [String: String] = [:], home: Home, named: [String] = []) -> (text: String, links: [String: String]) {
        var links = links
        var text = HappyMarkdownLinks.replace(markdown) { match in
            words(match, home: home).map { chip($0, source: match.source, links: &links) }
        }
        if !named.isEmpty {
            var kept = Dictionary(uniqueKeysWithValues: links.keys.map { ($0, $0) })
            for words in named { kept[words] = chip(words, source: words, links: &links) }
            text = Self.markdown(text, links: kept)
        }
        return (text, links)
    }

    /// `pasted` into `range` of the composer's `text`, its links as chips;
    /// nil where it holds none, code around the caret included.
    public static func compose(pasting pasted: String, into text: String, at range: NSRange, links: [String: String], home: Home) -> (text: String, links: [String: String])? {
        let whole = (text as NSString).replacingCharacters(in: range, with: pasted) as NSString
        let end = range.location + (pasted as NSString).length
        var links = links
        var out = ""
        var position = range.location
        for match in HappyMarkdownLinks.matches(whole as String) where match.start >= range.location && match.end <= end {
            guard let words = words(match, home: home) else { continue }
            out += whole.substring(with: NSRange(location: position, length: match.start - position)) + chip(words, source: match.source, links: &links)
            position = match.end
        }
        guard position > range.location else { return nil }
        return (out + whole.substring(with: NSRange(location: position, length: end - position)), links)
    }

    /// The composer once `suggestion` is picked for the `@` or `#` word at
    /// the caret: the word becomes its chip and a space, the caret after it.
    /// `asWords`: a member, sent as "@Name" with their ID beside the text.
    public static func pick(_ suggestion: ComposerSuggestion, asWords: Bool = false, in text: String, selection: NSRange,
                            links: [String: String]) -> (text: String, cursor: Int, links: [String: String]) {
        var links = links
        let named = shown(suggestion)
        let key = chip(named.text, source: asWords ? named.text : named.link, links: &links)
        let applied = ComposerAutocomplete.applySuggestion(text, selection: selection, suggestion: key, prefixes: prefixes, addSpace: true)
        return (applied.text, applied.cursor, links)
    }

    /// Where each chip of `links` stands in the composer's text, in order.
    public static func chips(in text: NSString, links: [String: String]) -> [(range: NSRange, key: String)] {
        guard !links.isEmpty else { return [] }
        var keys: [String]?
        var found: [(range: NSRange, key: String)] = []
        var position = 0
        while position < text.length {
            let edge = text.range(of: Self.edge, options: .literal, range: NSRange(location: position, length: text.length - position))
            guard edge.location != NSNotFound else { break }
            // The longest first: a second one of a name is the first's text and a mark more.
            let sorted = keys ?? links.keys.filter(isChip).sorted { $0.utf16.count > $1.utf16.count }
            keys = sorted
            let match = sorted.first { key in
                let length = (key as NSString).length
                return edge.location + length <= text.length && text.compare(key, options: .literal, range: NSRange(location: edge.location, length: length)) == .orderedSame
            }
            guard let match else { position = NSMaxRange(edge); continue }
            let range = NSRange(location: edge.location, length: (match as NSString).length)
            found.append((range, match))
            position = NSMaxRange(range)
        }
        return found
    }

    // MARK: One piece

    /// What an edit of `range` to `replacement` may do to `chips`.
    public enum Edit: Equatable, Sendable {
        /// It touches none, or takes whole ones.
        case allowed
        /// A deletion of part of one takes this instead: all of it.
        case deletes(NSRange)
        /// It would change a chip's words, as a keyboard's correction does.
        case refused
    }

    public static func edit(_ range: NSRange, deleting: Bool, chips: [NSRange]) -> Edit {
        var whole = range
        var cuts = false
        for chip in chips {
            if range.length == 0 {
                if range.location > chip.location, range.location < NSMaxRange(chip) { return .refused }
                continue
            }
            guard NSIntersectionRange(range, chip).length > 0, NSUnionRange(range, chip) != range else { continue }
            cuts = true
            whole = NSUnionRange(whole, chip)
        }
        guard cuts else { return .allowed }
        return deleting ? .deletes(whole) : .refused
    }

    /// `selection` with no end inside a chip: a caret that steps in from one
    /// side comes out the other, one set down inside goes to the nearer
    /// side, and a selection takes a chip whole or lets it go. `previous`:
    /// the selection before.
    public static func selection(_ selection: NSRange, previous: NSRange, chips: [NSRange]) -> NSRange {
        func inside(_ location: Int) -> NSRange? { chips.first { location > $0.location && location < NSMaxRange($0) } }
        if selection.length == 0 {
            guard let chip = inside(selection.location) else { return selection }
            let (start, end) = (chip.location, NSMaxRange(chip))
            let came = previous.length == 0 ? previous.location : -1
            let to = came == start ? end : came == end ? start : selection.location - start < end - selection.location ? start : end
            return NSRange(location: to, length: 0)
        }
        var start = selection.location, end = NSMaxRange(selection)
        // An end that comes in from the chip's far side lets the chip go.
        if let chip = inside(start) { start = previous.location == chip.location && NSMaxRange(previous) == end ? NSMaxRange(chip) : chip.location }
        if let chip = inside(end) { end = NSMaxRange(previous) == NSMaxRange(chip) && previous.location == selection.location ? chip.location : NSMaxRange(chip) }
        return NSRange(location: min(start, end), length: max(0, end - start))
    }
}
