import Foundation
import HappyCore

// A server's push settings, in Android's words (`cloud_push_*`). happy-app
// has no such page, so en.ts has none; they stay English in every
// language, as Settings' other push words do (`Strings.Push`).
extension Strings {
    enum CloudPush {
        static var title: String { L.native_cloudPush_title }
        static var server: String { L.native_cloudPush_server }
        static var footer: String { L.native_cloudPush_footer }
        static var permission: String { L.native_cloudPush_permission }
        static var device: String { L.native_cloudPush_device }
        static var loading: String { L.native_cloudPush_loading }
        static var loadFailed: String { L.native_cloudPush_loadFailed }
        static var tryAgain: String { L.native_cloudPush_tryAgain }
        static var saveFailed: String { L.native_cloudPush_saveFailed }
        static var messageSound: String { L.native_cloudPush_messageSound }
        static var messageSoundFooter: String { L.native_cloudPush_messageSoundFooter }
    }
}
