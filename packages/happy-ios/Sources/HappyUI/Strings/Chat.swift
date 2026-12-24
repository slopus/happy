import Foundation
import HappyCore

// The chat's copy. What happy-app reads with `t('key')` is read from the
// screens' catalog under that key (`localized`, main thread only), its
// English copied from _default.ts; what it writes as a literal stays
// English, with the file it comes from. The rows' words are planned off
// the main thread in the language the chat was built in: `ChatWords`.

extension Strings {
    /// textSelection (app/(app)/_layout.tsx's title, text-selection.tsx)
    public enum TextSelection {
        public static var title: String { L.textSelection_title }
        public static var noTextProvided: String { L.textSelection_noTextProvided }
        public static var textCopied: String { L.textSelection_textCopied }
    }

    public enum Chat {
        /// common.retry (ChatList.tsx OlderEnd, EmptyMessages.tsx)
        public static var retry: String { L.common_retry }
        /// A conversation that could not be read at all, over the server's
        /// own words for why (Android's `conversation_load_failed`). Not in
        /// happy-app's catalogs: every language's are in
        /// `TranslationCatalog.nativeSources` (`chatSources`).
        public static var loadFailed: String { L.native_chat_loadFailed }
        /// common.loadMore (ChatList.tsx OlderEnd, EmptyMessages.tsx)
        public static var loadMore: String { L.common_loadMore }
        /// pendingChatHandover.ts' fallback when the first message's error
        /// has no words of its own (not in en.ts).
        public static var firstMessageFailed: String { L.native_chat_firstMessageFailed }
        /// sessionsFilter.worktreeTabs: the header's subtitle over the strip
        /// (SessionView.tsx).
        public static func worktreeTabs(_ count: Int) -> String {
            L.sessionsFilter_worktreeTabs(count: count)
        }
        /// common.copy (LongPressCopyable.tsx; the selection screen's icon
        /// button, which has no label in happy-app, is read as it)
        public static var copy: String { L.common_copy }
        /// common.copied (MessageView.tsx, not drawn yet: the rows show the tick)
        public static var copied: String { L.common_copied }
        /// session.inputPlaceholder (SessionView.tsx)
        public static var inputPlaceholder: String { L.session_inputPlaceholder }
        /// The placeholder for a record this build can't show (not in
        /// happy-app, which drops such records).
        public static func unsupported(_ kind: String) -> String { L.native_chat_unsupported(kind: kind) }
        /// ChatFooter.tsx (not in en.ts)
        public static var controlledByTerminal: String { L.native_chat_controlledByTerminal }
        /// session.inactiveArchived (SessionView.tsx)
        public static var inactiveArchived: String { L.session_inactiveArchived }
        /// session.resumeFromTerminal (SessionView.tsx)
        public static var resumeFromTerminal: String { L.session_resumeFromTerminal }
        /// session.startingChat (PendingChatPlaceholder.tsx)
        public static var startingChat: String { L.session_startingChat }
        /// EmptyMessages.tsx (not in en.ts)
        public static var noMessages: String { L.native_chat_noMessages }
        /// A link to a message that is deleted, or isn't this person's to
        /// read: desktop's banner (not in en.ts).
        public static var messageUnavailable: String { L.native_chat_messageUnavailable }
        /// A link to a conversation that is there but private to the
        /// reader, tapped (not in en.ts).
        public static var conversationNoAccess: String { L.native_chat_conversationNoAccess }
        /// A message's reactions, as VoiceOver reads them after it (not in en.ts).
        public static func reactions(_ list: String) -> String { L.native_chat_reactions(list: list) }
        /// The lift menu's quick reactions, and a chip's action (not in en.ts).
        public static func react(_ emoji: String) -> String { L.native_chat_react(emoji: emoji) }
        public static var reactionFailed: String { L.native_chat_reactionFailed }
        /// Who else is typing, in the header (not in en.ts): nil for nobody.
        public static func typing(_ names: [String]) -> String? {
            switch names.count {
            case 0: nil
            case 1: L.native_chat_typing_1(names: "\(names[0])")
            case 2: L.native_chat_typing_2(names: "\(names[0])", names2: "\(names[1])")
            default: L.native_chat_typing(names: "\(names[0])", names2: "\(names.count - 1)")
            }
        }
        /// The pinned-message bar and its list (not in en.ts).
        public static var pinnedMessage: String { L.native_chat_pinnedMessage }
        public static func pinnedOf(_ index: Int, _ count: Int) -> String { L.native_chat_pinnedOf(index: index, count: count) }
        public static func pinnedMessages(_ count: Int) -> String { L.native_chat_pinnedMessages(count: count) }
        public static var allPinnedMessages: String { L.native_chat_allPinnedMessages }
        public static var pinnedAttachment: String { L.native_chat_pinnedAttachment }
        public static var pinFailed: String { L.native_chat_pinFailed }
        public static var unpinFailed: String { L.native_chat_unpinFailed }
        public static var tooManyPins: String { L.native_chat_tooManyPins }
        public static var tooManyReactions: String { L.native_chat_tooManyReactions }
        /// EmptyMessages.tsx (not in en.ts)
        public static func created(_ time: String) -> String { L.native_chat_created(time: time) }
        /// RigActivityBar.tsx (not in en.ts): "2 agents", "1 +3 queued tasks".
        public static func rigActivity(_ indicator: RigActivityIndicator) -> String {
            let label = switch indicator.kind {
            case .subagents: L.native_chat_label_subagents
            case .workflows: L.native_chat_label_workflows
            case .processes: L.native_chat_label_processes
            case .tasks: L.native_chat_label_tasks
            }
            return "\(indicator.count)\(indicator.queued > 0 ? " " + L.native_chat_queued(count: indicator.queued) : "") \(label)"
        }
        /// EmptyMessages.tsx `formatRelativeTime`: time.justNow,
        /// time.minutesAgo, time.hoursAgo, sessionHistory.daysAgo.
        public static func age(_ age: DuplicateSheetModel.Age) -> String {
            switch age {
            case .justNow: SessionDetail.justNow
            case .minutes(let count): SessionDetail.minutesAgo(count)
            case .hours(let count): SessionDetail.hoursAgo(count)
            case .days(let count): SessionDetail.daysAgo(count)
            }
        }
    }

    /// `components.agentGoalBar` (AgentGoalBar.tsx, SessionView.tsx)
    public enum AgentGoal {
        public static var currentGoal: String { L.components_agentGoalBar_currentGoal }
        public static func accessibilityLabel(_ goal: String) -> String {
            L.components_agentGoalBar_accessibilityLabel(goal: goal)
        }
        public static var clearGoal: String { L.components_agentGoalBar_clearGoal }
        public static var stopGoal: String { L.components_agentGoalBar_stopGoal }
        public static var editGoal: String { L.components_agentGoalBar_editGoal }

        public static func action(_ action: SessionGoalAction) -> String {
            switch action {
            case .edit: editGoal
            case .stop: stopGoal
            case .clear: clearGoal
            }
        }
    }
}
