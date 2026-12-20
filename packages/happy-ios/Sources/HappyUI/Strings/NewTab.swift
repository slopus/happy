import Foundation
import HappyCore

// The New Tab page (`NewTabView`), as desktop and Android say it.
extension Strings {
    enum NewTab {
        static var start: String { L.native_newTab_start }
        static var thread: String { L.native_newTab_thread }
        static var channel: String { L.native_newTab_channel }
        static var dm: String { L.native_newTab_dm }
        static var goTo: String { L.native_newTab_goTo }
        static var spaces: String { L.native_newTab_spaces }
        static var plugins: String { L.native_newTab_plugins }
        static var automations: String { L.native_newTab_automations }
        /// The Go to cards' second row, named as the places they open are.
        static var widgets: String { L.native_widgets_title }
        static var artifacts: String { L.native_sidebarRows_artifacts }
        static var activity: String { L.native_sidebarRows_activity }
        /// What each card does, under its name.
        static var threadDetail: String { L.native_newTab_threadDetail }
        static var channelDetail: String { L.native_newTab_channelDetail }
        static var dmDetail: String { L.native_newTab_dmDetail }
        static var spacesDetail: String { L.native_newTab_spacesDetail }
        static var pluginsDetail: String { L.native_newTab_pluginsDetail }
        static var automationsDetail: String { L.native_newTab_automationsDetail }
        static var widgetsDetail: String { L.native_newTab_widgetsDetail }
        static var artifactsDetail: String { L.native_newTab_artifactsDetail }
        static var activityDetail: String { L.native_newTab_activityDetail }
        static var handbookDetail: String { L.native_newTab_handbookDetail }
        static var memoryDetail: String { L.native_newTab_memoryDetail }
        static var filesDetail: String { L.native_newTab_filesDetail }
        /// A Go to card's name, with its arrow.
        static func goTo(_ name: String) -> String { name + " →" }

        static var findChannel: String { L.native_newTab_findChannel }
        static var newChannel: String { L.native_newTab_newChannel }
        static func createChannel(_ name: String) -> String { L.native_newTab_createChannel(name: name) }
        static var findPerson: String { L.native_newTab_findPerson }
        static var newGroupDM: String { L.native_newTab_newGroupDM }
        static var recent: String { L.native_newTab_recent }
        static var people: String { L.native_newTab_people }

        /// The composer's row, before the channel or the people.
        static var inLabel: String { L.native_newTab_inLabel }
        static var toLabel: String { L.native_newTab_toLabel }
        static var createAndSend: String { L.native_newTab_createAndSend }
        static var send: String { L.native_newTab_send }
        /// The row with nothing picked yet.
        static var pickChannel: String { L.native_newTab_pickChannel }
        static var pickPeople: String { L.native_newTab_pickPeople }
        static func channelName(_ name: String) -> String { "#" + name }

        static var notAvailable: String { L.native_newTab_notAvailable }
        static var picturesInThreads: String { L.native_newTab_picturesInThreads }
        static var sendFailed: String { L.native_newTab_sendFailed }
    }
}
