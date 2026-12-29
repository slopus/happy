import HappyCore

extension Strings {
    /// A Happy Cloud server's quests (`Quest`).
    enum Quests {
        static var untitled: String { L.native_quests_untitled }
        static var empty: String { L.native_quests_empty }
        static func owner(_ name: String) -> String { L.native_quests_owner(name: name) }
    }
}
