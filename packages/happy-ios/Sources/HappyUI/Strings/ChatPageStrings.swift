import Foundation

// An agent chat's pages on a phone (`ChatPage`): desktop's side panel
// beside the chat, in its words where it has them.

extension Strings {
    enum ChatPages {
        static var setting: String { L.native_chatPages_setting }
        static var settingFooter: String { L.native_chatPages_settingFooter }
        static var contextRing: String { L.native_chatPages_contextRing }
        static var contextRingFooter: String { L.native_chatPages_contextRingFooter }
        static var subtleSend: String { L.native_chatPages_subtleSend }
        static var subtleSendFooter: String { L.native_chatPages_subtleSendFooter }
        static var chat: String { L.native_chatPages_chat }
        static var activity: String { L.native_chatPages_activity }
        static var browser: String { L.native_chatPages_browser }
        static var now: String { L.native_chatPages_now }
        static var subtasks: String { L.native_chatPages_subtasks }
        static var steps: String { L.native_chatPages_steps }
        static var nothingYet: String { L.native_chatPages_nothingYet }
        static var activityHint: String { L.native_chatPages_activityHint }
        static var noPage: String { L.native_chatPages_noPage }
        static var browserHint: String { L.native_chatPages_browserHint }
        static var backToChat: String { L.native_chatPages_backToChat }
        static func new(_ count: Int) -> String { L.native_chatPages_new(count: count) }
    }
}
