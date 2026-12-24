import Foundation
import HappyCore

// Settings › Appearance › Always use bubbles. happy-app has no such switch,
// so en.ts has none; it stays English in every language, as the agent
// screens' others do.
extension Strings {
    enum AlwaysBubbles {
        static let title = "Always use bubbles"
        static let description = "In an agent's chat, its replies and tool calls are bubbles too, on the wallpaper channels and DMs have. On by default."
    }
}
