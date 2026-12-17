import Foundation
import HappyCore

// The inbox (sidebar-folders-mentions-presence 12); not in en.ts.
extension Strings {
    public enum Inbox {
        public static let title = "Inbox"
        public static let new = "New"
        public static let earlier = "Earlier"
        public static let loading = "Loading…"
        public static let failed = "Couldn’t load your inbox"
        public static let empty = "Mentions of you, reactions to and pins of your messages, and folders shared with you show here."
        public static let more = "Show older"
        public static let markAllRead = "Mark all as read"
        public static let unread = "Unread"
        public static let anAgent = "An agent"

        private static func at(_ place: String?) -> String { place.map { " in \($0)" } ?? "" }
        public static func mentioned(_ who: String, in place: String?) -> String { "\(who) mentioned you\(at(place))" }
        public static func reacted(_ who: String, _ emoji: String, in place: String?) -> String { "\(who) reacted \(emoji) to your message\(at(place))" }
        public static func pinned(_ who: String, in place: String?) -> String { "\(who) pinned your message\(at(place))" }
        public static func sharedFolder(_ who: String, _ folder: String?) -> String {
            folder.map { "\(who) shared the folder \($0) with you" } ?? "\(who) shared a folder with you"
        }
    }
}
