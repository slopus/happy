import Foundation
import HappyCore

// A server's push settings, in Android's words (`cloud_push_*`). happy-app
// has no such page, so en.ts has none; they stay English in every
// language, as Settings' other push words do (`Strings.Push`).
extension Strings {
    enum CloudPush {
        static let title = "Notifications"
        static let server = "Notifications from this server"
        static let footer = "Applies to your account on this server. Agents choose notification titles and messages."
        static let permission = "Device permission"
        static let device = "Enable on this device"
        static let loading = "Loading"
        static let loadFailed = "Failed to load push notification settings."
        static let tryAgain = "Try again"
        static let saveFailed = "Failed to save push notification settings."
        static let messageSound = "Message sound"
        static let messageSoundFooter = "Plays when someone messages you in a channel or DM that notifies you. Follows the silent switch."
    }
}
