import Foundation
import HappyCore

// Settings › Appearance › Highlight unread subtasks. happy-app has no such
// switch, so en.ts has none; it stays English in every language, as the
// agent screens' others do.
extension Strings {
    enum SubtaskHighlight {
        static var title: String { L.native_subtaskHighlight_title }
        static var description: String { L.native_subtaskHighlight_description }
    }

    enum SubtasksHidden {
        static var title: String { L.native_subtasksHidden_title }
        static var description: String { L.native_subtasksHidden_description }
    }
}
