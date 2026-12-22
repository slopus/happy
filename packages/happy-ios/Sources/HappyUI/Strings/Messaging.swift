import Foundation
import HappyCore
import HappyWire

// Happy Messaging, in desktop's words. happy-app has no messaging, so
// en.ts has none of these; they stay English in every language, as the
// agent screens' others do.
extension Strings {
    enum Messaging {
        static var channels: String { L.native_messaging_channels }
        static var directMessages: String { L.native_messaging_directMessages }
        static var addChannels: String { L.native_messaging_addChannels }
        static var newMessage: String { L.native_messaging_newMessage }
        static var createChannel: String { L.native_messaging_createChannel }
        static var browseChannels: String { L.native_messaging_browseChannels }
        static var markedUnread: String { L.native_messaging_markedUnread }
        static var markAsUnread: String { L.native_messaging_markAsUnread }
        static var markAsRead: String { L.native_messaging_markAsRead }
        static var markUnreadFromHere: String { L.native_messaging_markUnreadFromHere }
        static var leave: String { L.native_messaging_leave }
        static var hideFromSidebar: String { L.native_messaging_hideFromSidebar }
        static var leaveChannel: String { L.native_messaging_leaveChannel }
        static var notifications: String { L.native_messaging_notifications }
        static var notifyAll: String { L.native_messaging_notifyAll }
        static var notifyMentions: String { L.native_messaging_notifyMentions }
        static var notifyNone: String { L.native_messaging_notifyNone }
        static var unreadMessages: String { L.native_messaging_unreadMessages }
        static var edit: String { L.native_messaging_edit }
        static var delete: String { L.native_messaging_delete }
        static var copy: String { L.native_messaging_copy }
        static var retry: String { L.native_messaging_retry }
        static var discard: String { L.native_messaging_discard }
        static var editMessage: String { L.native_messaging_editMessage }
        static var deleteMessage: String { L.native_messaging_deleteMessage }
        static var deleteMessageBody: String { L.native_messaging_deleteMessageBody }
        static var save: String { L.native_messaging_save }
        static var edited: String { L.native_messaging_edited }
        static var deleted: String { L.native_messaging_deleted }
        static var sending: String { L.native_messaging_sending }
        static var notSent: String { L.native_messaging_notSent }
        static var loading: String { L.native_messaging_loading }
        static var empty: String { L.native_messaging_empty }
        static var loadingPeople: String { L.native_messaging_loadingPeople }
        static var loadingChannels: String { L.native_messaging_loadingChannels }
        static var loadFailed: String { L.native_messaging_loadFailed }
        static var loadingOlder: String { L.native_messaging_loadingOlder }
        static var you: String { L.native_messaging_you }
        static var someone: String { L.native_messaging_someone }
        static var members: String { L.native_messaging_members }
        static var addPeople: String { L.native_messaging_addPeople }
        static var remove: String { L.native_messaging_remove }
        static var settings: String { L.native_messaging_settings }
        static var name: String { L.native_messaging_name }
        static var topic: String { L.native_messaging_topic }
        static var topicPlaceholder: String { L.native_messaging_topicPlaceholder }
        static var namePlaceholder: String { L.native_messaging_namePlaceholder }
        static var nameHelp: String { L.native_messaging_nameHelp }
        static var privateChannel: String { L.native_messaging_privateChannel }
        static var privateHelp: String { L.native_messaging_privateHelp }
        static var people: String { L.native_messaging_people }
        static var create: String { L.native_messaging_create }
        static var start: String { L.native_messaging_start }
        static var done: String { L.native_messaging_done }
        static var join: String { L.native_messaging_join }
        /// A public channel read as a preview: its composer's place.
        static func joinChannel(_ name: String) -> String { name.isEmpty ? L.native_messaging_joinChannel : L.native_messaging_joinChannel_2(name: name) }
        static var archive: String { L.native_messaging_archive }
        static var archiveConfirm: String { L.native_messaging_archiveConfirm }
        static var archiveBody: String { L.native_messaging_archiveBody }
        static var rename: String { L.native_messaging_rename }
        static var visibility: String { L.native_messaging_visibility }
        static var publicChannel: String { L.native_messaging_publicChannel }
        static var browseEmpty: String { L.native_messaging_browseEmpty }
        static var browseFailed: String { L.native_messaging_browseFailed }
        static var peopleEmpty: String { L.native_messaging_peopleEmpty }
        static var pickPeople: String { L.native_messaging_pickPeople }
        static var failed: String { L.native_messaging_failed }
        static var admin: String { L.native_messaging_admin }
        static var searchPeople: String { L.native_messaging_searchPeople }
        static var attach: String { L.native_messaging_attach }
        static var files: String { L.native_messaging_files }
        static var attachmentFailed: String { L.native_messaging_attachmentFailed }
        static var attachmentOpenFailed: String { L.native_messaging_attachmentOpenFailed }
        static var share: String { L.native_messaging_share }

        static func pageCount(_ count: Int) -> String { L.native_messaging_pageCount(count: count) }

        static func placeholder(_ channel: MessagingWire.Channel, title: String) -> String {
            channel.kind == .channel ? L.native_messaging_placeholder(channel: "\(channel.name ?? "")") : L.native_messaging_placeholder_2(title: title)
        }

        static var channelDefault: String { L.native_messaging_channelDefault }
        static var defaultNotifications: String { L.native_messaging_defaultNotifications }
        static var personalNotifications: String { L.native_messaging_personalNotifications }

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
            // Every 99+ badge uses the same plural, even when the server reports 101 or 102.
            let words = L.native_messaging_words(count: min(count, 100), shown: MessagingRules.countText(count))
            return mentions ? words + L.native_messaging_unreadCount : words
        }

        nonisolated static func mentionCount(_ count: Int) -> String {
            L.native_messaging_mentionCount(count: min(count, 100), shown: MessagingRules.countText(count))
        }

        static func memberCount(_ count: Int) -> String { L.native_messaging_memberCount(count: count) }

        static var directMessage: String { L.native_messaging_directMessage }

        /// A day's pill in a channel: "Today", "Yesterday", "Tuesday",
        /// "December 3", "December 3, 2025".
        nonisolated static func day(_ day: MessagingRules.Day, calendar: Calendar = .current) -> String {
            switch day {
            case .today: return L.native_messaging_day_today
            case .yesterday: return L.native_messaging_day_yesterday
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

        static func leaveConfirm(_ name: String) -> String { L.native_messaging_leaveConfirm(name: name) }

        static var leaveBody: String { L.native_messaging_leaveBody }

        // A member's @happy agent in a channel.

        /// The agent's name, on its messages and in the `@` picker.
        static let happy = "Happy" // localization: ignore (the agent's name)
        /// Under Happy's name in the `@` picker.
        static var yourAgent: String { L.native_messaging_yourAgent }
        /// Under `@channel` in the `@` picker.
        static var notifyChannel: String { L.native_messaging_notifyChannel }
        static var openMyHappy: String { L.native_messaging_openMyHappy }
        static var noHappyYet: String { L.native_messaging_noHappyYet }
        static var noHappyYetBody: String { L.native_messaging_noHappyYetBody }
        /// A reply's quote when the message it answers isn't here.
        nonisolated static var earlierMessage: String { L.native_messaging_earlierMessage }
        /// Whom the reader's own agent's message is for.
        static var forYou: String { L.native_messaging_forYou }
        /// A Space's card on Happy's message.
        static var space: String { L.native_messaging_space }

        /// Beside Happy's name on its message: the member it acts for.
        nonisolated static func happyFor(_ name: String) -> String { L.native_messaging_happyFor(name: name) }

        /// The header's line while members' agents work: "Happy (for Olga)
        /// is thinking…", the reader's own "for you".
        nonisolated static func thinking(_ owners: [String]) -> String {
            return L.native_messaging_thinking(names: listed(owners))
        }

        /// A reply's quote: who wrote what it answers, Happy's as Happy's.
        nonisolated static func quoted(_ name: String, byAgent: Bool) -> String { byAgent ? "\(happy) (\(happyFor(name)))" : name }

        // Replies and forwards.

        static var reply: String { L.native_messaging_reply }
        static var forward: String { L.native_messaging_forward }
        static func replyingTo(_ name: String) -> String { L.native_messaging_replyingTo(name: name) }
        static var cancelReply: String { L.native_messaging_cancelReply }
        nonisolated static var deletedMessage: String { L.native_messaging_deletedMessage }
        static var replyDeleted: String { L.native_messaging_replyDeleted }
        /// What VoiceOver says before a reply's own words.
        nonisolated static func inReplyTo(_ name: String, words: String) -> String { L.native_messaging_inReplyTo(name: name, words: words) }

        /// A message on one line: its words, or what it is without any.
        nonisolated static func excerpt(_ excerpt: MessageExcerpt) -> String {
            switch excerpt {
            case .text(let words): words
            case .photo: L.native_messaging_photo
            case .video: L.native_messaging_video
            case .file(let name): name
            case .card: L.native_messaging_card
            case .deleted: deletedMessage
            }
        }

        /// Over a forwarded message; `channel`, the public channel it was in, where it is known.
        nonisolated static func forwardedFrom(_ name: String, channel: String?) -> String {
            guard let channel, !channel.isEmpty else { return L.native_messaging_forwardedFrom(name: name) }
            return L.native_messaging_forwardedFromIn(name: name, channel: channel)
        }

        static var forwardTo: String { L.native_messaging_forwardTo }
        static var addMessage: String { L.native_messaging_addMessage }
        static var searchChats: String { L.native_messaging_searchChats }
        static var noChatsMatch: String { L.native_messaging_noChatsMatch }
        static var noChats: String { L.native_messaging_noChats }
        static var forwarded: String { L.native_messaging_forwarded }
        static func forwardFailed(_ chats: [String]) -> String { L.native_messaging_forwardFailed(chats: listed(chats)) }
        static var forwardFailedBody: String { L.native_messaging_forwardFailedBody }
        static var forwardSourceDeleted: String { L.native_messaging_forwardSourceDeleted }

        /// Names in one line, as the language joins them.
        nonisolated static func listed(_ names: [String]) -> String {
            #if canImport(Darwin)
            let list = ListFormatter()
            list.locale = AppLocalization.locale
            return list.string(from: names) ?? names.joined(separator: ", ")
            #else
            return names.joined(separator: ", ")
            #endif
        }

        /// What VoiceOver says before a message of Happy's.
        nonisolated static func happyMessage(for name: String) -> String { "\(happy), \(happyFor(name))" }
    }
}
