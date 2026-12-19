import Foundation
import HappyCore
import HappyWire

// Happy Messaging, in desktop's words. happy-app has no messaging, so
// en.ts has none of these; they stay English in every language, as the
// agent screens' others do.
extension Strings {
    enum Messaging {
        static let channels = "Channels"
        static let directMessages = "Direct messages"
        static let addChannels = "Add channels"
        static let newMessage = "New message"
        static let createChannel = "Create a channel"
        static let browseChannels = "Browse channels"
        static let markedUnread = "Marked unread"
        static let markAsUnread = "Mark as unread"
        static let markAsRead = "Mark as read"
        static let markUnreadFromHere = "Mark unread from here"
        static let leave = "Leave"
        static let hideFromSidebar = "Hide from sidebar"
        static let leaveChannel = "Leave channel"
        static let notifications = "Notifications"
        static let notifyAll = "All new messages"
        static let notifyMentions = "Mentions only"
        static let notifyNone = "Nothing"
        static let unreadMessages = "Unread messages"
        static let edit = "Edit"
        static let delete = "Delete"
        static let copy = "Copy"
        static let retry = "Send again"
        static let discard = "Discard"
        static let editMessage = "Edit message"
        static let deleteMessage = "Delete message?"
        static let deleteMessageBody = "It is deleted for everyone in the conversation."
        static let save = "Save"
        static let edited = "(edited)"
        static let deleted = "This message was deleted."
        static let sending = "Sending…"
        static let notSent = "Not sent. Hold it to send again."
        static let loading = "Loading messages…"
        static let empty = "No messages yet. Say hello."
        static let loadingPeople = "Loading people…"
        static let loadingChannels = "Loading channels…"
        static let loadFailed = "Messages couldn’t be loaded."
        static let loadingOlder = "Loading earlier messages…"
        static let you = "You"
        static let someone = "Someone"
        static let members = "Members"
        static let addPeople = "Add people"
        static let remove = "Remove"
        static let settings = "Channel settings"
        static let name = "Name"
        static let topic = "Topic"
        static let topicPlaceholder = "What it’s about (optional)"
        static let namePlaceholder = "e.g. design-review"
        static let nameHelp = "Lowercase letters, numbers, - and _, up to 80 characters."
        static let privateChannel = "Private"
        static let privateHelp = "Only the people in it can find and read a private channel."
        static let people = "People"
        static let create = "Create"
        static let start = "Start"
        static let done = "Done"
        static let join = "Join"
        /// A public channel read as a preview: its composer's place.
        static func joinChannel(_ name: String) -> String { name.isEmpty ? "Join channel" : "Join #\(name)" }
        static let archive = "Archive channel"
        static let archiveConfirm = "Archive this channel?"
        static let archiveBody = "It leaves everyone’s list. Its messages are kept."
        static let rename = "Rename"
        static let visibility = "Visibility"
        static let publicChannel = "Public"
        static let browseEmpty = "There are no public channels you aren’t in."
        static let browseFailed = "Channels couldn’t be loaded."
        static let peopleEmpty = "Nobody else is on this server yet."
        static let pickPeople = "Who to message"
        static let failed = "That didn’t work"
        static let admin = "Admin"
        static let searchPeople = "Search people"
        static let attach = "Attach files"
        static let files = "Files"
        static let attachmentFailed = "One or more files couldn’t be added. Photos can be up to 50 MB. Videos and documents can be up to 500 MB."
        static let attachmentOpenFailed = "This attachment couldn’t be opened."
        static let share = "Share"

        static func pageCount(_ count: Int) -> String { count == 1 ? "1 page" : "\(count) pages" }

        static func placeholder(_ channel: MessagingWire.Channel, title: String) -> String {
            channel.kind == .channel ? "Message #\(channel.name ?? "")" : "Message \(title)"
        }

        static let channelDefault = "Channel default"
        static let defaultNotifications = "Default notifications"
        static let personalNotifications = "My notifications"

        static func notify(_ choice: MessagingWire.NotifyChoice, in joined: MessagingWire.JoinedChannel) -> String {
            switch choice {
            case .level(let level): notify(level)
            case .inherited: "\(channelDefault) (\(notify(joined.channel.defaultNotify ?? joined.membership.notify)))"
            }
        }

        static func notify(_ notify: MessagingWire.Notify) -> String {
            switch notify {
            case .all: notifyAll
            case .mentions: notifyMentions
            case .none: notifyNone
            }
        }

        nonisolated static func unreadCount(_ count: Int, mentions: Bool) -> String {
            let words = count == 1 ? "1 unread message" : "\(MessagingRules.countText(count)) unread messages"
            return mentions ? words + ", mentioning you" : words
        }

        nonisolated static func mentionCount(_ count: Int) -> String {
            count == 1 ? "1 mention of you" : "\(MessagingRules.countText(count)) mentions of you"
        }

        static func memberCount(_ count: Int) -> String { count == 1 ? "1 member" : "\(count) members" }

        static let directMessage = "direct message"

        /// A day's pill in a channel: "Today", "Yesterday", "Tuesday",
        /// "December 3", "December 3, 2025".
        nonisolated static func day(_ day: MessagingRules.Day, calendar: Calendar = .current) -> String {
            switch day {
            case .today: return "Today"
            case .yesterday: return "Yesterday"
            case .weekday(let weekday):
                let names = calendar.standaloneWeekdaySymbols
                return names.indices.contains(weekday - 1) ? names[weekday - 1] : ""
            case .date(let month, let dayOfMonth, let year):
                let months = calendar.standaloneMonthSymbols
                let name = months.indices.contains(month - 1) ? months[month - 1] : ""
                return year.map { "\(name) \(dayOfMonth), \($0)" } ?? "\(name) \(dayOfMonth)"
            }
        }

        /// The grey line under a channel's or DM's name in its header: how
        /// many are in it, in the lower case the header's statuses are in.
        static func headerStatus(_ channel: MessagingWire.Channel) -> String {
            channel.kind == .dm && (channel.dmUserIds ?? []).count <= 2 ? directMessage : memberCount(max(channel.memberCount, (channel.dmUserIds ?? []).count))
        }

        static func leaveConfirm(_ name: String) -> String { "Leave #\(name)?" }

        static let leaveBody = "You can join again from Browse channels if it is public."

        // A member's @happy agent in a channel.

        /// The agent's name, on its messages and in the `@` picker.
        static let happy = "Happy"
        /// Under Happy's name in the `@` picker.
        static let yourAgent = "Your agent"
        static let openMyHappy = "Open my Happy conversation"
        static let noHappyYet = "No Happy conversation yet"
        static let noHappyYetBody = "Mention @happy here to ask your Happy. Its conversation opens from here once it has started."
        /// A reply's quote when the message it answers isn't here.
        static let originalMessage = "Original message"
        /// Whom the reader's own agent's message is for.
        static let forYou = "you"
        /// A Space's card on Happy's message.
        static let space = "Space"

        /// Beside Happy's name on its message: the member it acts for.
        nonisolated static func happyFor(_ name: String) -> String { "for \(name)" }

        /// The header's line while members' agents work: "Happy (for Olga)
        /// is thinking…", the reader's own "for you".
        nonisolated static func thinking(_ owners: [String]) -> String {
            let names = owners.count <= 2 ? owners.joined(separator: " and ") : owners.dropLast().joined(separator: ", ") + " and " + (owners.last ?? "")
            return "Happy (for \(names)) is thinking…"
        }

        /// A reply's quote: who wrote what it answers, Happy's as Happy's.
        nonisolated static func quoted(_ name: String, byAgent: Bool) -> String { byAgent ? "\(happy) (\(happyFor(name)))" : name }

        /// What VoiceOver says before a message of Happy's.
        nonisolated static func happyMessage(for name: String) -> String { "\(happy), \(happyFor(name))" }
    }
}
