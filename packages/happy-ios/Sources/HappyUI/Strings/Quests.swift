import HappyCore

extension Strings {
    /// A Happy Cloud server's quests (`Quest`).
    enum Quests {
        /// The page.
        static var title: String { L.native_quests_title }
        static var loading: String { L.native_quests_loading }
        static var none: String { L.native_quests_none }
        static var noneDetail: String { L.native_quests_noneDetail }
        static var failed: String { L.native_quests_failed }
        static var tryAgain: String { L.native_quests_tryAgain }
        static var unavailable: String { L.native_quests_unavailable }
        static func owner(_ name: String) -> String { L.native_quests_owner(name: name) }
        /// One quest's own page.
        static var untitled: String { L.native_quests_untitled }
        static var empty: String { L.native_quests_empty }
    }
}
