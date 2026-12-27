import Foundation
import HappyCore

// What agents do in this app (`ClientTools`): the prompt that asks and
// Settings' list of what no longer asks.
extension Strings {
    enum ClientTools {
        /// Before the conversation whose agent asks.
        static var askedIn: String { L.native_clientTools_askedIn }
        static var conversation: String { L.native_clientTools_conversation }
        static var address: String { L.native_clientTools_address }
        static var link: String { L.native_clientTools_link }
        static var tab: String { L.native_clientTools_tab }
        static var text: String { L.native_clientTools_text }
        static var newTask: String { L.native_clientTools_newTask }
        static var untitledConversation: String { L.native_clientTools_untitledConversation }
        /// Under a request from a run the person did not start.
        static var unattended: String { L.native_clientTools_unattended }
        static var allowOnce: String { L.native_clientTools_allowOnce }
        static var alwaysAllow: String { L.native_clientTools_alwaysAllow }
        static var dontAllow: String { L.native_clientTools_dontAllow }

        static var settingsTitle: String { L.native_clientTools_settings_title }
        static var settingsAllowed: String { L.native_clientTools_settings_allowed }
        static var settingsFooter: String { L.native_clientTools_settings_footer }
        static var settingsEmpty: String { L.native_clientTools_settings_empty }
    }
}
