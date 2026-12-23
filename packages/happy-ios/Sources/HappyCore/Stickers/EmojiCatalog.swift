import Foundation

/// The emoji the picker's Emoji tab offers, in the system keyboard's order.
public enum EmojiCatalog {
    public struct Group: Equatable, Sendable, Identifiable {
        public enum Kind: String, CaseIterable, Sendable { case recent, people, nature, food, travel, activities, objects, symbols, flags }
        public var kind: Kind
        public var emoji: [String]
        public var id: Kind { kind }

        public init(kind: Kind, emoji: [String]) {
            self.kind = kind
            self.emoji = emoji
        }
    }

    /// Read once, on first use: ask for it off the main thread.
    public static let groups: [Group] = EmojiList.groups.map { kind, list in
        Group(kind: kind, emoji: list.split(separator: " ").map(String.init))
    }

    static let recentLimit = 40

    /// `emoji` at the front of what was used last.
    public static func used(_ emoji: String, in recent: [String]) -> [String] {
        Array(([emoji] + recent.filter { $0 != emoji }).prefix(recentLimit))
    }

    /// The tab's groups: what was used last leads, when anything was.
    public static func shown(recent: [String]) -> [Group] {
        (recent.isEmpty ? [] : [Group(kind: .recent, emoji: recent)]) + groups
    }
}
