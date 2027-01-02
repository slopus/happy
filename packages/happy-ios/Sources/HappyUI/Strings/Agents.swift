import Foundation
import HappyCore

// V2, spelled as happy-desktop spells them: HappyAgentSpacesSidebar.tsx
// (rows and menus), AppHappyAgentView.tsx (Search, Create) and
// MakeStuffView.tsx (the intro). English only, as desktop is.
extension Strings {

    // Rows (HappyAgentSpacesSidebar.tsx, AppHappyAgentView.tsx).
    public static var search: String { L.native_agents_search }
    public static var create: String { L.native_agents_create }

    // Search in home's header: what it finds below the sidebar's rows,
    // and the quick actions, as desktop's ⌘K palette names its own
    // (commandPaletteResults.ts `actionRows`).
    public static var quickActions: String { L.native_agents_quickActions }
    public static var settingsResults: String { L.native_agents_settingsResults }
    public static var newWork: String { L.native_agents_newWork }
    public static var newWorkWithPicture: String { L.native_agents_newWorkWithPicture }
    public static var openSettingsAction: String { L.native_agents_openSettingsAction }
    /// `happyAgentSpaceLabel`: work is "New" until it has a name.
    public static var untitled: String { L.native_agents_untitled }
    public static var untitledSession: String { L.native_agents_untitledSession }
    public static var prioritizing: String { L.native_agents_prioritizing }
    /// A row someone looped the person into, not yet opened, for VoiceOver.
    public static var newRow: String { L.native_agents_newRow }
    /// A row whose title shimmers while its work runs, for VoiceOver.
    public static var workingRow: String { L.native_agents_workingRow }

    // Menus.
    public static var renameTask: String { L.native_agents_renameTask }
    public static var renameBot: String { L.native_agents_renameBot }
    public static var renameSection: String { L.native_agents_renameSection }
    /// The conversation's name in its bar, for VoiceOver.
    public static var renameHint: String { L.native_agents_renameHint }
    public static var back: String { L.native_agents_back }
    /// A file picked for a message, which carries text and pictures alone.
    public static func filesNotSent(_ names: [String]) -> String {
        L.native_agents_filesNotSent(count: names.count, name: names[0])
    }
    public static var closeNewWork: String { L.native_agents_closeNewWork }
    public static var leaveTask: String { L.native_agents_leaveTask }
    /// A Surface's, as desktop's menu says it.
    public static var leaveSurface: String { L.native_agents_leaveSurface }
    public static var archiveTask: String { L.native_agents_archiveTask }
    public static var archiveBot: String { L.native_agents_archiveBot }
    /// A bot's swipe action, as iOS names it.
    public static var archive: String { L.native_agents_archive }
    /// A task's or shortcut's swipe action: off the person's list, archiving nothing.
    public static var remove: String { L.native_agents_remove }
    /// What a Happy Cloud server refused because of the person's role
    /// (`403 forbidden`), or a bot it won't let go (`botRefusal`), in our
    /// words, never the server's; nil for any other error. `chief`: the
    /// name the Chief of Staff goes by (`Session.chiefName`), where known.
    public static func refusal(_ error: Error, chief: String? = nil) -> String? {
        if (error as? AgentClientError)?.isForbidden == true { return forbidden }
        return botRefusal(error, chief: chief)
    }
    public static var forbidden: String { L.native_agents_forbidden }
    /// In the composer's place where the person's role can't write.
    public static var readOnlyConversation: String { L.native_agents_readOnlyConversation }
    /// In the composer's place in an archived task the person may not
    /// restore (`TaskAccess.locked`).
    public static var taskArchivedLocked: String { L.native_agents_taskArchivedLocked }
    /// In the composer's place while a task's agent cleans up before its
    /// archive (`TaskAccess.archiving`); it is brought back once that ends.
    public static var taskBeingArchived: String { L.native_agents_taskBeingArchived }
    /// A Happy Cloud server's refusals to take a bot away
    /// (`409 system_bot_protected`, `409 last_admin_bot`), plainly; nil
    /// for any other error.
    public static func botRefusal(_ error: Error, chief: String? = nil) -> String? {
        guard case .status(409, let code?, _) = error as? AgentClientError else { return nil }
        switch code {
        case "system_bot_protected": return L.native_agents_botRefusal(name: chief ?? CloudOnboarding.chiefOfStaff)
        case "last_admin_bot": return L.native_agents_botRefusal_2
        default: return nil
        }
    }
    public static var archiveSubtask: String { L.native_agents_archiveSubtask }
    public static var deleteSection: String { L.native_agents_deleteSection }

    // A message from another agent (happy-desktop's AgentMessageActivity).
    public static var agentMessage: String { L.native_agents_agentMessage }
    public static func agentMessageFrom(_ name: String) -> String { L.native_agents_agentMessageFrom(name: name) }
    /// After "Message", on the agent's message to itself.
    public static var agentMessageToItself: String { L.native_agents_agentMessageToItself }
    /// An agent this one spawned that has no title yet (`projectSubagents`).
    public static var subagent: String { L.native_agents_subagent }
    public static var untitledAgent: String { L.native_agents_untitledAgent }
    public static var agentMessageOpenHint: String { L.native_agents_agentMessageOpenHint }
    public static var agentMessageCloseHint: String { L.native_agents_agentMessageCloseHint }
    /// A section's "+", for VoiceOver.
    /// The blurred screen behind a held row's menu, for VoiceOver.
    public static var closeMenu: String { L.native_agents_closeMenu }
    public static var cancel: String { L.native_agents_cancel }
    public static var save: String { L.native_agents_save }

    // A sidebar Prioritizing proposed (SidebarProposal.tsx, HappyAgentSidebarProposal.tsx).
    public static var proposedSidebar: String { L.native_agents_proposedSidebar }
    public static func proposalVersion(_ version: Int) -> String { L.native_agents_proposalVersion(version: version) }
    public static func proposalLabel(_ version: Int) -> String { L.native_agents_proposalLabel(version: version) }
    public static var keepMine: String { L.native_agents_keepMine }
    public static var useThisSidebar: String { L.native_agents_useThisSidebar }
    public static var proposalAccepted: String { L.native_agents_proposalAccepted }
    public static var proposalDeclined: String { L.native_agents_proposalDeclined }
    public static var proposalLoading: String { L.native_agents_proposalLoading }
    public static var proposalMissing: String { L.native_agents_proposalMissing }
    public static var proposalFailed: String { L.native_agents_proposalFailed }

    // States.
    public static var noAgentConnection: String { L.native_agents_noAgentConnection }
    public static var connectAgent: String { L.native_agents_connectAgent }
    public static var unsupported: String { L.native_agents_unsupported }
    public static var connecting: String { L.native_agents_connecting }
    /// An action the computer refused, undone here.
    public static var refused: String { L.native_agents_refused }

    // New work (MakeStuffView.tsx).
    public static var introLine: String { L.native_agents_introLine }

    // What new work will be (`NewWorkPanel`); desktop's create-bot page
    // asks the name as "Name, generated if left blank".
    public static var newWorkTask: String { L.native_agents_newWorkTask }
    public static var newWorkBot: String { L.native_agents_newWorkBot }
    public static var newWorkName: String { L.native_agents_newWorkName }
    public static var newWorkTaskNote: String { L.native_agents_newWorkTaskNote }
    public static var newWorkBotNote: String { L.native_agents_newWorkBotNote }

    // The working line (AgentWorkingStatus.tsx, happyAgentConnection's `activityOf`).
    public static var phaseWaitingForModel: String { L.native_agents_phaseWaitingForModel }
    public static var phaseThinking: String { L.native_agents_phaseThinking }
    public static var phasePreparingTools: String { L.native_agents_phasePreparingTools }
    public static var phaseRunningTools: String { L.native_agents_phaseRunningTools }
    public static var phaseWorking: String { L.native_agents_phaseWorking }
    public static var phaseDelegating: String { L.native_agents_phaseDelegating }
    public static var phaseAwaitingAnswer: String { L.native_agents_phaseAwaitingAnswer }
    public static var phaseWaitEnding: String { L.native_agents_phaseWaitEnding }
    public static func phaseWaitFor(_ remaining: String) -> String { L.native_agents_phaseWaitFor(remaining: remaining) }
    public static let workingSeparator = "·"
    /// conversationFailureText.ts `conversationRetryingLabel`.
    public static func phaseRetrying(kind: String, vendor: String, attempt: Int, of max: Int) -> String {
        return switch kind {
        case "context_too_long": L.native_agents_count
        case "provider_unavailable": L.native_agents_count_2(vendor: vendor, attempt: attempt, max: max)
        case "rate_limited": L.native_agents_count_3(vendor: vendor, attempt: attempt, max: max)
        case "network": L.native_agents_count_4(vendor: vendor, attempt: attempt, max: max)
        default: L.native_agents_count_5(vendor: vendor, attempt: attempt, max: max)
        }
    }
    public static var sending: String { L.native_agents_sending }
    public static var queuedMessage: String { L.native_agents_queuedMessage }
    public static var sendFailed: String { L.native_agents_sendFailed }
    /// A failed turn's card (happyAgentConversationProject.ts, conversationFailureText.ts).
    public static var failure: String { L.native_agents_failure }
    public static var retry: String { L.native_agents_retry }
    public static var retried: String { L.native_agents_retried }
    public static var handled: String { L.native_agents_handled }
    public static func switchAndContinue(_ target: String) -> String { L.native_agents_switchAndContinue(target: target) }
    public static func switched(_ target: String) -> String { L.native_agents_switched(target: target) }
    /// Its Details: what a team's own endpoint was sent, with Copy.
    public static var failureDetails: String { L.native_agents_failureDetails }
    public static var endpointURL: String { L.native_agents_endpointURL }
    public static var modelSent: String { L.native_agents_modelSent }
    public static var httpStatus: String { L.native_agents_httpStatus }
    public static var errorCode: String { L.native_agents_errorCode }
    public static var copyDetails: String { L.native_agents_copyDetails }
    public static var copiedDetails: String { L.native_agents_copiedDetails }
    /// A message that doesn't match the protocol schema, in its place.
    public static var messageFailedToDisplay: String { L.native_agents_messageFailedToDisplay }
    public static var reportBug: String { L.native_agents_reportBug }
    /// Its bug report on GitHub, filled in: which agent and message, when
    /// their IDs are plain, and where and how it failed, never what it said.
    public static func messageFailedReport(agentId: String?, messageId: String?, problem: String) -> (title: String, body: String) {
        let body = L.native_agents_body(agentId: "\(agentId ?? "unknown")", messageId: "\(messageId ?? "unknown")", problem: "\(problem)")
        return (L.native_agents_messageFailedReport, body)
    }
    /// Under a long message cut to its first lines, and opened (desktop's).
    public static var showFull: String { L.native_agents_showFull }
    public static var showLess: String { L.native_agents_showLess }

    // Pictures and recordings in a conversation.
    public static var picture: String { L.native_agents_picture }
    public static var video: String { L.native_agents_video }
    public static var playVideo: String { L.native_agents_playVideo }
    public static func media(isVideo: Bool, name: String) -> String { "\(isVideo ? video : picture): \(name)" }
    /// How many of a message's pictures it doesn't show, for VoiceOver.
    public static func morePictures(_ count: Int) -> String { L.native_agents_morePictures(count: count) }
    public static var addPicture: String { L.native_agents_addPicture }
    public static var close: String { L.native_agents_close }
    /// Where the viewer is among the conversation's pictures.
    public static func pictureNumber(_ number: Int, of count: Int) -> String { L.native_agents_pictureNumber(number: number, count: count) }
    /// Desktop's way back to the newest message, and whether the agent
    /// is working as it shows, which UI tests read.
    public static var jumpToLatest: String { L.native_agents_jumpToLatest }
    public static var jumpWorking: String { L.native_agents_jumpWorking }
    public static var jumpIdle: String { L.native_agents_jumpIdle }
    /// A tile's accessibility value, which UI tests wait on.
    public static var mediaLoading: String { L.native_agents_mediaLoading }
    public static var mediaLoaded: String { L.native_agents_mediaLoaded }
    public static var mediaFailed: String { L.native_agents_mediaFailed }

    // Files and artifacts a tool showed, as desktop's result cards.
    /// What kind of file a presented item is, in a word, from its media type.
    public static func fileKind(kind: String, mimeType: String) -> String {
        if mimeType == "application/pdf" { return "PDF" }
        if kind == "document" { return L.native_agents_fileKind }
        let parts = mimeType.split(separator: "/", maxSplits: 1).map(String.init)
        switch parts.first {
        case "image": return L.native_agents_parts
        case "video": return L.native_agents_parts_2
        case "audio": return L.native_agents_parts_3
        case "text" where parts.count > 1: return parts[1] == "plain" ? L.native_agents_parts_4 : parts[1].uppercased()
        default: return L.native_agents_parts_5
        }
    }

    /// A byte count in the unit a person reads it in (`artifactSizeText`).
    public static func size(_ bytes: Double) -> String {
        func tenth(_ value: Double) -> String {
            let rounded = (value * 10).rounded() / 10
            return rounded == rounded.rounded() ? String(Int(rounded)) : String(rounded)
        }
        if bytes < 1024 { return "\(Int(bytes)) B" }
        if bytes < 1024 * 1024 { return "\(tenth(bytes / 1024)) KB" }
        if bytes < 1024 * 1024 * 1024 { return "\(tenth(bytes / (1024 * 1024))) MB" }
        return "\(tenth(bytes / (1024 * 1024 * 1024))) GB"
    }

    public static func fileDetail(kind: String, mimeType: String, size: Double?) -> String {
        [fileKind(kind: kind, mimeType: mimeType), size.map { self.size($0) }].compactMap { $0 }.joined(separator: " · ")
    }

    public static func artifactKind(_ type: String) -> String {
        switch type {
        case "markdown": "Markdown"
        case "html": L.native_agents_artifactKind
        case "image": L.native_agents_artifactKind_2
        case "image_series": L.native_agents_artifactKind_3
        case "video": L.native_agents_artifactKind_4
        case "document": L.native_agents_artifactKind_5
        case "rich_document": L.native_agents_artifactKind_6
        case "todo": L.native_agents_artifactKind_7
        case "calendar": L.native_agents_artifactKind_8
        case "gen_ui": L.native_agents_artifactKind_9
        case "model": L.native_artifacts_kindModel
        default: L.native_agents_artifactKind_10
        }
    }

    /// A creation's card names its kind; a change's, the version it made.
    public static func artifactDetail(type: String, version: Int) -> String {
        version == 1 ? artifactKind(type) : L.native_agents_artifactDetail(type: "\(artifactKind(type))", version: version)
    }

    public static var untitledArtifact: String { L.native_agents_untitledArtifact }
    public static func open(_ title: String) -> String { L.native_agents_open(title: title) }
    public static var artifactDeleted: String { L.native_agents_artifactDeleted }
    public static var artifactUnavailable: String { L.native_agents_artifactUnavailable }
    public static var artifactLive: String { L.native_agents_artifactLive }
    public static var fileUnavailable: String { L.native_agents_fileUnavailable }

    // Settings, from the computer's picture.
    public static var accounts: String { L.native_agents_accounts }
    public static var happySettings: String { L.native_agents_happySettings }
    public static var openSettings: String { L.native_agents_openSettings }
    public static var edit: String { L.native_agents_edit }
    public static var done: String { L.native_agents_done }
    public static var searchSettings: String { L.native_agents_searchSettings }
    public static var connectAgentTile: String { L.native_agents_connectAgentTile }
    public static var more: String { L.native_agents_more }
    public static var account: String { L.native_agents_account }
    public static var appearance: String { L.native_agents_appearance }
    public static var language: String { L.native_agents_language }
    public static var disconnect: String { L.native_agents_disconnect }
    public static var signOut: String { L.native_agents_signOut }
    public static var addHappyAccount: String { AccountKind.addCLIAccount }
    /// What an agent connection is, said where its kind is named.
    public static let agentConnection = AccountKind.agent
    /// What a Happy account on the relay is, and what one with no name of
    /// its own yet is called (one made for a computer goes by the computer
    /// once it has paired).
    public static let legacyAccount = AccountKind.cli
    public static var disconnectTitle: String { AccountKind.disconnectAgentTitle }
    public static var signOutTitle: String { AccountKind.signOutCLITitle }
    public static var removeDetail: String { L.native_agents_removeDetail }
    public static var couldNotRename: String { L.native_agents_couldNotRename }
    public static var couldNotSwitch: String { L.native_agents_couldNotSwitch }
    public static var couldNotRemove: String { L.native_agents_couldNotRemove }
    public static var nothingFound: String { L.native_agents_nothingFound }
    // The QR sheet: nothing is shared, so Scan comes first.
    public static var qrCode: String { L.native_agents_qrCode }
    public static var qrText: String { L.native_agents_qrText }
    public static var scanQRCode: String { Onboarding.scanButton }
    public static var enterLink: String { L.native_agents_enterLink }

    // The composer's pickers (desktop's ComposerModelControl, flattened).
    public static var model: String { L.native_agents_model }
    /// The permission modes a message runs with (API.md's `permissionMode`).
    public static var permission: String { L.native_agents_permission }
    public static func permissionName(_ mode: String) -> String {
        switch mode {
        case "auto": L.native_agents_permissionName
        case "full_access": L.native_agents_permissionName_2
        default: mode
        }
    }
    public static func permissionDetail(_ mode: String) -> String? {
        switch mode {
        case "auto": L.native_agents_permissionDetail
        case "full_access": L.native_agents_permissionDetail_2
        default: nil
        }
    }

    public static var provider: String { L.native_agents_provider }
    public static var effort: String { L.native_agents_effort }
    /// Desktop's Speed menu; its choices are named by the computer.
    public static var speed: String { L.native_agents_speed }
    /// The effort chip's name when it opens the speeds too.
    public static var effortAndSpeedKind: String { L.native_agents_effortAndSpeedKind }
    /// The effort chip with a speed other than the default: "High · Fast".
    public static func effortAndSpeed(_ effort: String, _ speed: String) -> String { "\(effort) · \(speed)" }
    public static var modelsNotConfigured: String { L.native_agents_modelsNotConfigured }
    public static var hiddenAccount: String { L.native_agents_hiddenAccount }
    public static func accountRemoved(_ name: String) -> String { L.native_agents_accountRemoved(name: name) }
    public static func accountOff(_ name: String) -> String { L.native_agents_accountOff(name: name) }
    public static func window(_ kind: AccountUsage.Window.Kind) -> String {
        switch kind {
        case .week: L.native_agents_window_week
        case .session: L.native_agents_window_session
        }
    }
    public static var usageUnknown: String { L.native_agents_usageUnknown }
    public static var limitReached: String { L.native_agents_limitReached }
    public static func usageWindow(_ label: String, left: Int, resets: String?) -> String {
        resets.map { L.native_agents_usageWindow(label: label, left: left, value: "\($0)") } ?? L.native_agents_usageWindow_2(label: label, left: left)
    }
    public static func limitResets(_ when: String) -> String { L.native_agents_limitResets(when: when) }
    public static func serviceAccount(_ service: String, _ account: String) -> String { "\(service) · \(account)" }
    /// Desktop's service header: "Claude (Current CLI)".
    public static func serviceHeader(_ service: String, _ account: String) -> String { "\(service) (\(account))" }
    public static func chipLabel(_ kind: String, _ value: String) -> String { "\(kind): \(value)" }
    /// The lists' names, as desktop labels its panels.
    public static var selectModel: String { L.native_agents_selectModel }
    /// Under a team endpoint's model: the exact name it is sent as.
    public static func sentAs(_ wire: String) -> String { L.native_agents_sentAs(wire: wire) }
    public static var selectEffort: String { L.native_agents_selectEffort }
    public static var selectSpeed: String { L.native_agents_selectSpeed }
    public static var selectEffortAndSpeed: String { L.native_agents_selectEffortAndSpeed }
    public static func accountsOf(_ service: String) -> String { L.native_agents_accountsOf(service: service) }
    /// A Happy Cloud connection as a choice: the provider picks which of its accounts.
    public static var anyAccount: String { L.native_agents_anyAccount }
    /// Under a connection's accounts: a pick is where a chat starts, not a promise.
    public static var fallsBack: String { L.native_agents_fallsBack }
    /// A provider's heading, read aloud: its name, the account it names, and each window it shows.
    public static func headingLabel(_ service: String, _ account: String?, _ windows: [String]) -> String {
        ([account.map { L.native_agents_headingLabel(service: service, value: "\($0)") } ?? service] + windows).joined(separator: ", ")
    }
    /// A gauge: the share left, alone at a row's end or with "left" in the windows.
    public static func usageLeft(_ percent: Int) -> String { "\(percent)%" }
    public static func percentLeft(_ percent: Int) -> String { L.native_agents_percentLeft(percent: percent) }
    public static func windowLeft(_ label: String, _ percent: Int) -> String { L.native_agents_windowLeft(label: label, percent: percent) }
    public static func resets(_ when: String) -> String { L.native_agents_resets(when: when) }
    public static var updating: String { L.native_agents_updating }
    public static var couldntRefresh: String { L.native_agents_couldntRefresh }
    public static func updated(_ age: String) -> String { L.native_agents_updated(age: age) }
    public static func updatedFailed(_ when: String) -> String { L.native_agents_updatedFailed(when: when) }
    public static func windowAsOf(_ label: String, _ when: String) -> String { L.native_agents_windowAsOf(label: label, when: when) }
    /// `usageAge`: how long ago, in a word.
    public static func age(_ date: Date, now: Date) -> String {
        let minutes = Int(now.timeIntervalSince(date) / 60)
        if minutes < 1 { return L.native_agents_minutes }
        if minutes < 60 { return L.native_agents_age(minutes: minutes) }
        let hours = minutes / 60
        if hours < 20 { return L.native_agents_hours(hours: hours) }
        return L.native_agents_age_2(clock: "\(clock(date, now: now))")
    }

    /// `clockTime`: the time, with its weekday when it isn't within the day.
    public static func clock(_ date: Date, now: Date) -> String {
        let time = date.formatted(Date.FormatStyle(date: .omitted, time: .shortened).locale(AppLocalization.locale))
        return abs(now.timeIntervalSince(date)) < 20 * 3600 ? time : "\(date.formatted(.dateTime.weekday(.abbreviated).locale(AppLocalization.locale))) \(time)"
    }

    /// `localDayTime`: today's time alone; any other day leads with its weekday.
    public static func dayTime(_ date: Date, now: Date) -> String {
        let time = date.formatted(Date.FormatStyle(date: .omitted, time: .shortened).locale(AppLocalization.locale))
        return Calendar.current.isDate(date, inSameDayAs: now) ? time : "\(date.formatted(.dateTime.weekday(.abbreviated).locale(AppLocalization.locale))) \(time)"
    }
}

// Home cards over new work's composer, as desktop's home shows them.
extension Strings {
    public enum HomeCards {
        public static var greeting: String { L.native_homeCards_greeting }
        public static var ask: String { L.native_homeCards_ask }
        public static var showAll: String { L.native_homeCards_showAll }
        public static var close: String { L.native_homeCards_close }
        public static var startFailed: String { L.native_homeCards_startFailed }
        /// No model to start on yet: the composer's picker has none.
        public static var noModel: String { L.native_homeCards_noModel }
        public static let ok = "OK"
    }
}
