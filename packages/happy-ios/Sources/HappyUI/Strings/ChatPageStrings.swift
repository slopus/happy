import Foundation

// An agent chat's pages on a phone (`ChatPage`): desktop's side panel
// beside the chat, in its words where it has them.

extension Strings {
    enum ChatPages {
        static let setting = "Chat pages (preview)"
        static let settingFooter = "Swipe from a chat to its activity, changes and browser, with small tabs under the message field. Applies to chats you open next."
        static let contextRing = "Context ring"
        static let contextRingFooter = "With chat pages, how full the context is shows as a small ring after the model, or as a line under the message field."
        static let subtleSend = "Subtle send button"
        static let subtleSendFooter = "With chat pages, the send and microphone button is a shade off the message field, or white."
        static let chat = "Chat"
        static let activity = "Activity"
        static let browser = "Browser"
        static let now = "Now"
        static let subtasks = "Subtasks"
        static let steps = "Steps"
        static let nothingYet = "Nothing yet"
        static let activityHint = "What the agent does shows here as it works."
        static let noPage = "No page open"
        static let browserHint = "Pages the agent opens on its computer, like a dev server, show here."
        static let backToChat = "Back to the chat"
        static func new(_ count: Int) -> String { "\(count) new" }
    }
}
