import Foundation
import HappyCore

// The New Tab page (`NewTabView`), as desktop and Android say it. English
// only, as the rest of V2 is.
extension Strings {
    enum NewTab {
        static let start = "Start"
        static let thread = "Thread"
        static let channel = "Channel"
        static let dm = "DM"
        static let goTo = "Go to"
        static let spaces = "Spaces"
        static let plugins = "Plugins"
        static let automations = "Automations"
        /// What each card does, under its name.
        static let threadDetail = "Talk to an agent"
        static let channelDetail = "Post to your team"
        static let dmDetail = "Message a person or bot"
        static let spacesDetail = "Build and open apps"
        static let pluginsDetail = "Add tools and skills"
        static let automationsDetail = "Run on a schedule"
        /// A Go to card's name, with its arrow.
        static func goTo(_ name: String) -> String { name + " →" }

        static let findChannel = "Find a channel or type a new name…"
        static let newChannel = "+ New channel"
        static func createChannel(_ name: String) -> String { "Create #\(name)" }
        static let findPerson = "Find a person, bot or agent…"
        static let newGroupDM = "+ New group DM"
        static let recent = "Recent"
        static let people = "People"

        /// The composer's row, before the channel or the people.
        static let inLabel = "In:"
        static let toLabel = "To:"
        static let createAndSend = "Create & send"
        static let send = "Send"
        /// The row with nothing picked yet.
        static let pickChannel = "Pick a channel"
        static let pickPeople = "Pick someone"
        static func channelName(_ name: String) -> String { "#" + name }

        static let notAvailable = "Not available on this server"
        static let picturesInThreads = "Pictures go in a thread for now. Remove them to send here, or pick Thread."
        static let sendFailed = "Couldn’t send"
    }
}
