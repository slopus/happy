import Foundation

/// Finding stickers in the picker: by an emoji they stand for, or by words
/// of their description or their pack's title.
public enum StickerSearch {
    /// One stretch of the picker: a heading over a grid.
    public struct Section: Equatable, Sendable, Identifiable {
        public enum Kind: Equatable, Hashable, Sendable {
            case recent, server
            case pack(String)
            case found
        }
        public var kind: Kind
        public var title: String
        public var stickers: [Sticker]
        public var id: Kind { kind }

        public init(kind: Kind, title: String, stickers: [Sticker]) {
            self.kind = kind
            self.title = title
            self.stickers = stickers
        }
    }

    /// The picker as it opens: what was used last, then each pack.
    public static func sections(_ shelf: StickerShelf, recent: String, server: String) -> [Section] {
        let all = [Section(kind: .recent, title: recent, stickers: shelf.recent), Section(kind: .server, title: server, stickers: shelf.serverRecent)]
            + shelf.packs.map { Section(kind: .pack($0.id), title: $0.title, stickers: $0.stickers) }
        return all.filter { !$0.stickers.isEmpty }
    }

    /// Every sticker `query` finds, each once: those used last first, then
    /// in the packs' order. An empty query finds nothing.
    public static func find(_ query: String, in shelf: StickerShelf) -> [Sticker] {
        let query = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !query.isEmpty else { return [] }
        if let emoji = singleEmoji(query) { return matching(emoji, in: shelf) }
        let wanted = words(query)
        guard !wanted.isEmpty else { return [] }
        let titles = Dictionary(shelf.packs.map { ($0.id, words($0.title)) }, uniquingKeysWith: { first, _ in first })
        return each(shelf) { sticker in
            let held = words(sticker.description) + (sticker.packId.flatMap { titles[$0] } ?? [])
            return wanted.allSatisfy { word in held.contains { $0.hasPrefix(word) } || sticker.emoji.contains { plain($0) == plain(word) } }
        }
    }

    /// The stickers standing for `emoji`, those it is the main one of first.
    public static func matching(_ emoji: String, in shelf: StickerShelf) -> [Sticker] {
        let wanted = plain(emoji)
        let found = each(shelf) { $0.emoji.contains { plain($0) == wanted } }
        return found.filter { $0.emoji.first.map(plain) == wanted } + found.filter { $0.emoji.first.map(plain) != wanted }
    }

    /// `text` when it is exactly one emoji, spaces around it aside.
    public static func singleEmoji(_ text: String) -> String? {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard text.count == 1, let character = text.first, let first = character.unicodeScalars.first, first.properties.isEmoji else { return nil }
        // A digit or a sign is an emoji only once something says so.
        return first.properties.isEmojiPresentation || character.unicodeScalars.count > 1 ? text : nil
    }

    /// `emoji` without its variation selectors and skin tone: 👍🏽 finds what 👍 does.
    static func plain(_ emoji: String) -> String {
        var scalars = String.UnicodeScalarView()
        for scalar in emoji.unicodeScalars where scalar.value != 0xFE0F && scalar.value != 0xFE0E && !(0x1F3FB...0x1F3FF).contains(scalar.value) { scalars.append(scalar) }
        return String(scalars)
    }

    private static func each(_ shelf: StickerShelf, _ matches: (Sticker) -> Bool) -> [Sticker] {
        var seen: Set<String> = []
        // The server's list may name a sticker of a pack this member hasn't:
        // it is theirs to send all the same, from that list.
        return (shelf.recent + shelf.packs.flatMap(\.stickers) + shelf.serverRecent).filter { matches($0) && seen.insert($0.id).inserted }
    }

    private static func words(_ text: String) -> [String] {
        text.folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil)
            .split { $0.isWhitespace || $0.isPunctuation }.map(String.init)
    }
}
