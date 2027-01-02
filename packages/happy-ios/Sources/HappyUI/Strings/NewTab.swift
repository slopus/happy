import Foundation
import HappyCore

// The New Tab page (`NewTabViewController`) and its pickers, as desktop and Android say it.
extension Strings {
    enum NewTab {
        static var thread: String { L.native_newTab_thread }
        static var channel: String { L.native_newTab_channel }
        static var dm: String { L.native_newTab_dm }
        static var spaces: String { L.native_newTab_spaces }
        static var plugins: String { L.native_newTab_plugins }
        static var automations: String { L.native_newTab_automations }
        /// Go to's later rows, named as the places they open are.
        static var widgets: String { L.native_widgets_title }
        static var artifacts: String { L.native_sidebarRows_artifacts }
        static var inbox: String { L.native_sidebarRows_inbox }
        static var activity: String { L.native_sidebarRows_activity }
        /// What each row does, under its name.
        static var threadDetail: String { L.native_newTab_threadDetail }
        static var channelDetail: String { L.native_newTab_channelDetail }
        static var dmDetail: String { L.native_newTab_dmDetail }
        static var spacesDetail: String { L.native_newTab_spacesDetail }
        static var pluginsDetail: String { L.native_newTab_pluginsDetail }
        static var automationsDetail: String { L.native_newTab_automationsDetail }
        static var widgetsDetail: String { L.native_newTab_widgetsDetail }
        static var artifactsDetail: String { L.native_newTab_artifactsDetail }
        static var inboxDetail: String { L.native_newTab_inboxDetail }
        static var activityDetail: String { L.native_newTab_activityDetail }
        static var handbookDetail: String { L.native_newTab_handbookDetail }
        static var memoryDetail: String { L.native_newTab_memoryDetail }
        static var filesDetail: String { L.native_newTab_filesDetail }
        static var questsDetail: String { L.native_newTab_questsDetail }

        static var findChannel: String { L.native_newTab_findChannel }
        static var newChannel: String { L.native_newTab_newChannel }
        static func createChannel(_ name: String) -> String { L.native_newTab_createChannel(name: name) }
        static var findPerson: String { L.native_newTab_findPerson }
        static var newGroupDM: String { L.native_newTab_newGroupDM }
        static var recent: String { L.native_newTab_recent }
        static var people: String { L.native_newTab_people }

        static var notAvailable: String { L.native_newTab_notAvailable }
    }
}
