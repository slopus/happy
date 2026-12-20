import Foundation
import HappyCore

// Settings › Appearance › Show thinking, and the line over the agent's
// reasoning in its chat. happy-app has no such switch, so en.ts has none;
// it stays English in every language, as the agent screens' others do.
extension Strings {
    enum ThinkingShown {
        static var title: String { L.native_thinkingShown_title }
        static var description: String { L.native_thinkingShown_description }
        static var label: String { L.native_thinkingShown_label }
    }
}
