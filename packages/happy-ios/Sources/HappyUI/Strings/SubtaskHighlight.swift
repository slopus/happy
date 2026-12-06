import Foundation
import HappyCore

// Settings › Appearance › Highlight unread subtasks. happy-app has no such
// switch, so en.ts has none; it stays English in every language, as the
// agent screens' others do.
extension Strings {
    enum SubtaskHighlight {
        static let title = "Highlight unread subtasks"
        static let description = "On home, a subtask’s row stands out while it is unread, as a task’s does. Off, only tasks and bots do."
    }
}
