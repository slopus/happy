import Foundation
import HappyCore

// Settings › Appearance › Show thinking, and the line over the agent's
// reasoning in its chat. happy-app has no such switch, so en.ts has none;
// it stays English in every language, as the agent screens' others do.
extension Strings {
    enum ThinkingShown {
        static let title = "Show thinking"
        static let description = "In an agent's chat, its reasoning shows under a Thinking line, always open. Off, it is never shown."
        static let label = "Thinking"
    }
}
