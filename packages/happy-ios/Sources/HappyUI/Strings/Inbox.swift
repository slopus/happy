import Foundation
import HappyCore

// The inbox (sidebar-folders-mentions-presence 12); not in en.ts.
extension Strings {
    public enum Inbox {
        public static var title: String { L.native_inbox_title }
        public static var new: String { L.native_inbox_new }
        public static var earlier: String { L.native_inbox_earlier }
        public static var loading: String { L.native_inbox_loading }
        public static var failed: String { L.native_inbox_failed }
        public static var empty: String { L.native_inbox_empty }
        public static var more: String { L.native_inbox_more }
        public static var markAllRead: String { L.native_inbox_markAllRead }
        public static var unread: String { L.native_inbox_unread }
        public static var anAgent: String { L.native_inbox_anAgent }

        private static func at(_ place: String?) -> String { place.map { L.native_inbox_at(value: "\($0)") } ?? "" }
        public static func mentioned(_ who: String, in place: String?) -> String { L.native_inbox_mentioned(who: who, place: "\(at(place))") }
        public static func reacted(_ who: String, _ emoji: String, in place: String?) -> String { L.native_inbox_reacted(who: who, emoji: emoji, place: "\(at(place))") }
        public static func pinned(_ who: String, in place: String?) -> String { L.native_inbox_pinned(who: who, place: "\(at(place))") }
    }
}
