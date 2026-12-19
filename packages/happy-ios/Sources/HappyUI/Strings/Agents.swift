import Foundation
import HappyCore

// V2, spelled as happy-desktop spells them: HappyAgentSpacesSidebar.tsx
// (rows and menus), AppHappyAgentView.tsx (Search, Create) and
// MakeStuffView.tsx (the intro). English only, as desktop is.
extension Strings {

    // Rows (HappyAgentSpacesSidebar.tsx, AppHappyAgentView.tsx).
    public static let search = "Search"
    public static let create = "Create"

    // Search in home's header: what it finds below the sidebar's rows,
    // and the quick actions, as desktop's ⌘K palette names its own
    // (commandPaletteResults.ts `actionRows`).
    public static let quickActions = "Quick actions"
    public static let settingsResults = "Settings"
    public static let newWork = "New thread"
    public static let newWorkWithPicture = "New thread with a picture"
    public static let openSettingsAction = "Open settings"
    /// `happyAgentSpaceLabel`: work is "New" until it has a name.
    public static let untitled = "New"
    public static let untitledSession = "Untitled"
    public static let prioritizing = "Prioritizing"
    /// A row someone looped the person into, not yet opened, for VoiceOver.
    public static let newRow = "new"
    /// A row whose title shimmers while its work runs, for VoiceOver.
    public static let workingRow = "working"

    // Menus.
    public static let renameTask = "Rename task"
    public static let renameBot = "Rename bot"
    public static let renameSection = "Rename section"
    /// The conversation's name in its bar, for VoiceOver.
    public static let renameHint = "Renames it"
    public static let back = "Back"
    /// A file picked for a message, which carries text and pictures alone.
    public static func filesNotSent(_ names: [String]) -> String {
        names.count == 1 ? "\(names[0]) wasn't attached" : "\(names.count) files weren't attached"
    }
    public static let closeNewWork = "Close new thread"
    public static let leaveTask = "Leave task"
    /// A Surface's, as desktop's menu says it.
    public static let leaveSurface = "Leave"
    public static let archiveTask = "Archive task"
    public static let archiveBot = "Archive bot"
    /// A bot's swipe action, as iOS names it.
    public static let archive = "Archive"
    /// A task's or shortcut's swipe action: off the person's list, archiving nothing.
    public static let remove = "Remove"
    /// What a Happy Cloud server refused because of the person's role
    /// (`403 forbidden`), or a bot it won't let go (`botRefusal`), in our
    /// words, never the server's; nil for any other error.
    public static func refusal(_ error: Error) -> String? {
        if (error as? AgentClientError)?.isForbidden == true { return forbidden }
        return botRefusal(error)
    }
    public static let forbidden = "You don’t have permission to do that."
    /// In the composer's place where the person's role can't write.
    public static let readOnlyConversation = "You can read this conversation, but you don’t have permission to send messages."
    /// In the composer's place in an archived task the person may not
    /// restore (`TaskAccess.locked`).
    public static let taskArchivedLocked = "This task is archived. Only its owner or a team owner can bring it back."
    /// In the composer's place while a task's agent cleans up before its
    /// archive (`TaskAccess.archiving`); it is brought back once that ends.
    public static let taskBeingArchived = "Being archived…"
    /// A Happy Cloud server's refusals to take a bot away
    /// (`409 system_bot_protected`, `409 last_admin_bot`), plainly; nil
    /// for any other error.
    public static func botRefusal(_ error: Error) -> String? {
        guard case .status(409, let code?, _) = error as? AgentClientError else { return nil }
        switch code {
        case "system_bot_protected": return "The Chief of Staff can’t be archived, deleted or made a non-admin. You can still rename it or change its picture."
        case "last_admin_bot": return "This is the last admin bot, so it has to stay an admin. Make another bot an admin first."
        default: return nil
        }
    }
    public static let archiveSubtask = "Archive subtask"
    public static let deleteSection = "Delete section"

    // A message from another agent (happy-desktop's AgentMessageActivity).
    public static let agentMessage = "Message"
    public static func agentMessageFrom(_ name: String) -> String { "from \(name)" }
    /// After "Message", on the agent's message to itself.
    public static let agentMessageToItself = "to itself"
    /// An agent this one spawned that has no title yet (`projectSubagents`).
    public static let subagent = "Subagent"
    public static let untitledAgent = "Untitled agent"
    public static let agentMessageOpenHint = "Shows the message"
    public static let agentMessageCloseHint = "Hides the message"
    /// A section's "+", for VoiceOver.
    /// The blurred screen behind a held row's menu, for VoiceOver.
    public static let closeMenu = "Close menu"
    public static let cancel = "Cancel"
    public static let save = "Save"

    // A sidebar Prioritizing proposed (SidebarProposal.tsx, HappyAgentSidebarProposal.tsx).
    public static let proposedSidebar = "Proposed sidebar"
    public static func proposalVersion(_ version: Int) -> String { "v\(version)" }
    public static func proposalLabel(_ version: Int) -> String { "Proposed sidebar, version \(version)" }
    public static let keepMine = "Keep mine"
    public static let useThisSidebar = "Use this sidebar"
    public static let proposalAccepted = "You use this sidebar now."
    public static let proposalDeclined = "You kept your own sidebar."
    public static let proposalLoading = "Loading the proposed sidebar…"
    public static let proposalMissing = "This proposal is no longer available."
    public static let proposalFailed = "That didn't reach your computer. Try again."


    // States.
    public static let noAgentConnection = "Connect an agent to see its work."
    public static let connectAgent = "Connect Agent"
    public static let unsupported = "This computer's Happy Agent is too old for this app. Update it, then come back."
    public static let connecting = "Connecting…"
    /// An action the computer refused, undone here.
    public static let refused = "The computer refused that, so it was undone."

    // New work (MakeStuffView.tsx).
    public static let introLine = "Say what it is — it’ll find its place."

    // What new work will be (`NewWorkPanel`); desktop's create-bot page
    // asks the name as "Name, generated if left blank".
    public static let newWorkTask = "Task"
    public static let newWorkBot = "Bot"
    public static let newWorkName = "Name (optional)"
    public static let newWorkTaskNote = "A task is one piece of work, big or small. It can reach across several projects and hand parts off to subtasks."
    public static let newWorkBotNote = "A bot is like a colleague: one lasting conversation with a folder of its own. Tell it what to do in your first message."

    // The working line (AgentWorkingStatus.tsx, happyAgentConnection's `activityOf`).
    public static let phaseWaitingForModel = "Waiting for model"
    public static let phaseThinking = "Thinking"
    public static let phasePreparingTools = "Preparing tools"
    public static let phaseRunningTools = "Running tools"
    public static let phaseWorking = "Working"
    public static let phaseDelegating = "Working in subagents"
    public static let phaseAwaitingAnswer = "Waiting for answer"
    public static let phaseWaitEnding = "Wait ending"
    public static func phaseWaitFor(_ remaining: String) -> String { "Wait for \(remaining)" }
    public static let workingSeparator = "·"
    /// conversationFailureText.ts `conversationRetryingLabel`.
    public static func phaseRetrying(kind: String, vendor: String, attempt: Int, of max: Int) -> String {
        let count = "(\(attempt)/\(max))"
        return switch kind {
        case "context_too_long": "Context full — resetting, then retrying…"
        case "provider_unavailable": "\(vendor) is overloaded — retrying \(count)…"
        case "rate_limited": "\(vendor) is rate-limited — retrying \(count)…"
        case "network": "Couldn’t reach \(vendor) — retrying \(count)…"
        default: "\(vendor) — retrying \(count)…"
        }
    }
    public static let sending = "Sending…"
    public static let queuedMessage = "Message queued. Retrying automatically…"
    public static let sendFailed = "Not sent. Tap to retry."
    /// A failed turn's card (happyAgentConversationProject.ts, conversationFailureText.ts).
    public static let failure = "Failure"
    public static let retry = "Retry"
    public static let retried = "Retried"
    public static let handled = "Handled"
    public static func switchAndContinue(_ target: String) -> String { "Switch to \(target) and continue" }
    public static func switched(_ target: String) -> String { "Switched to \(target)" }
    /// Its Details: what a team's own endpoint was sent, with Copy.
    public static let failureDetails = "Details"
    public static let endpointURL = "Endpoint URL"
    public static let modelSent = "Model sent"
    public static let httpStatus = "HTTP status"
    public static let errorCode = "Error code"
    public static let copyDetails = "Copy details"
    public static let copiedDetails = "Copied"
    /// A message that doesn't match the protocol schema, in its place.
    public static let messageFailedToDisplay = "Hey, this message failed to display."
    public static let reportBug = "Report bug"
    /// Its bug report on GitHub, filled in: which agent and message, when
    /// their IDs are plain, and where and how it failed, never what it said.
    public static func messageFailedReport(agentId: String?, messageId: String?, problem: String) -> (title: String, body: String) {
        let body = """
        A message in a conversation failed to display on iOS.

        - Agent: \(agentId ?? "unknown")
        - Message: \(messageId ?? "unknown")
        - Problem: \(problem)
        """
        return ("iOS: a message failed to display", body)
    }
    /// Under a long message cut to its first lines, and opened (desktop's).
    public static let showFull = "Show full"
    public static let showLess = "Show less"


    // Pictures and recordings in a conversation.
    public static let picture = "Picture"
    public static let video = "Video"
    public static let playVideo = "Play video"
    public static func media(isVideo: Bool, name: String) -> String { "\(isVideo ? video : picture): \(name)" }
    public static let addPicture = "Add a picture"
    public static let close = "Close"
    /// Where the viewer is among the conversation's pictures.
    public static func pictureNumber(_ number: Int, of count: Int) -> String { "\(number) of \(count)" }
    /// Desktop's way back to the newest message, and whether the agent
    /// is working as it shows, which UI tests read.
    public static let jumpToLatest = "Jump to latest"
    public static let jumpWorking = "working"
    public static let jumpIdle = "idle"
    /// A tile's accessibility value, which UI tests wait on.
    public static let mediaLoading = "loading"
    public static let mediaLoaded = "loaded"
    public static let mediaFailed = "failed"

    // Files and artifacts a tool showed, as desktop's result cards.
    /// What kind of file a presented item is, in a word, from its media type.
    public static func fileKind(kind: String, mimeType: String) -> String {
        if mimeType == "application/pdf" { return "PDF" }
        if kind == "document" { return "Document" }
        let parts = mimeType.split(separator: "/", maxSplits: 1).map(String.init)
        switch parts.first {
        case "image": return "Image"
        case "video": return "Video"
        case "audio": return "Audio"
        case "text" where parts.count > 1: return parts[1] == "plain" ? "Text" : parts[1].uppercased()
        default: return "File"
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
        case "html": "Web page"
        case "image": "Image"
        case "image_series": "Image series"
        case "video": "Video"
        case "document": "File"
        case "rich_document": "Document"
        case "todo": "Todo list"
        case "calendar": "Calendar"
        case "gen_ui": "Gen UI"
        default: "Artifact"
        }
    }

    /// A creation's card names its kind; a change's, the version it made.
    public static func artifactDetail(type: String, version: Int) -> String {
        version == 1 ? artifactKind(type) : "\(artifactKind(type)) · Version \(version)"
    }

    public static let untitledArtifact = "Untitled artifact"
    public static func open(_ title: String) -> String { "Open \(title)" }
    public static let artifactDeleted = "This artifact was deleted."
    public static let artifactUnavailable = "This artifact couldn’t be loaded. Check that your computer is on."
    public static let artifactLive = "This page runs on your computer. Open it there."
    public static let fileUnavailable = "This file couldn’t be loaded. Check that your computer is on."

    // Settings, from the computer's picture.
    public static let accounts = "Accounts"
    public static let happySettings = "Happy settings"
    public static let openSettings = "Settings"
    public static let edit = "Edit"
    public static let done = "Done"
    public static let searchSettings = "Search settings"
    public static let connectAgentTile = "Connect Agent"
    public static let more = "More"
    public static let account = "Account"
    public static let appearance = "Appearance"
    public static let language = "Language"
    public static let disconnect = "Disconnect"
    public static let signOut = "Sign out"
    public static var addHappyAccount: String { AccountKind.addCLIAccount }
    /// What an agent connection is, said where its kind is named.
    public static let agentConnection = AccountKind.agent
    /// What a Happy account on the relay is, and what one with no name of
    /// its own yet is called (one made for a computer goes by the computer
    /// once it has paired).
    public static let legacyAccount = AccountKind.cli
    public static var disconnectTitle: String { AccountKind.disconnectAgentTitle }
    public static var signOutTitle: String { AccountKind.signOutCLITitle }
    public static let removeDetail = "This removes the connection and its credentials from this phone."
    public static let couldNotRename = "Could not rename"
    public static let couldNotSwitch = "Could not switch"
    public static let couldNotRemove = "Could not remove"
    public static let nothingFound = "Nothing found"
    // The QR sheet: nothing is shared, so Scan comes first.
    public static let qrCode = "QR Code"
    public static let qrText = "Scan a Happy Agent pairing code, or a Happy CLI code from the terminal or another device."
    public static let scanQRCode = "Scan QR Code"
    public static let enterLink = "Enter link manually"

    // The composer's pickers (desktop's ComposerModelControl, flattened).
    public static let model = "Model"
    /// The permission modes a message runs with (API.md's `permissionMode`).
    public static let permission = "Permission"
    public static func permissionName(_ mode: String) -> String {
        switch mode {
        case "auto": "Auto"
        case "full_access": "Full access"
        default: mode
        }
    }
    public static func permissionDetail(_ mode: String) -> String? {
        switch mode {
        case "auto": "Anything past its workspace is reviewed first."
        case "full_access": "Acts on the whole computer without asking."
        default: nil
        }
    }

    public static let provider = "Provider"
    public static let effort = "Effort"
    /// Desktop's Speed menu; its choices are named by the computer.
    public static let speed = "Speed"
    /// The effort chip's name when it opens the speeds too.
    public static let effortAndSpeedKind = "Effort and speed"
    /// The effort chip with a speed other than the default: "High · Fast".
    public static func effortAndSpeed(_ effort: String, _ speed: String) -> String { "\(effort) · \(speed)" }
    public static let modelsNotConfigured = "Models not configured"
    public static let hiddenAccount = "Hidden account. It still works; it’s only kept out of the lists."
    public static func accountRemoved(_ name: String) -> String { "The \(name) account is no longer configured on this Happy Agent." }
    public static func accountOff(_ name: String) -> String { "The \(name) account is switched off, so nothing is sent to it." }
    public static func window(_ kind: AccountUsage.Window.Kind) -> String {
        switch kind {
        case .week: "Week"
        case .session: "Session"
        }
    }
    public static let usageUnknown = "Usage unknown"
    public static let limitReached = "Limit reached"
    public static func usageWindow(_ label: String, left: Int, resets: String?) -> String {
        resets.map { "\(label) · \(left)% left · resets \($0)" } ?? "\(label) · \(left)% left"
    }
    public static func limitResets(_ when: String) -> String { "Limit resets \(when)" }
    public static func serviceAccount(_ service: String, _ account: String) -> String { "\(service) · \(account)" }
    /// Desktop's service header: "Claude (Current CLI)".
    public static func serviceHeader(_ service: String, _ account: String) -> String { "\(service) (\(account))" }
    public static func chipLabel(_ kind: String, _ value: String) -> String { "\(kind): \(value)" }
    /// The lists' names, as desktop labels its panels.
    public static let selectModel = "Select model"
    /// Under a team endpoint's model: the exact name it is sent as.
    public static func sentAs(_ wire: String) -> String { "Sent as \(wire)" }
    public static let selectEffort = "Select effort"
    public static let selectSpeed = "Select speed"
    public static let selectEffortAndSpeed = "Select effort and speed"
    public static func accountsOf(_ service: String) -> String { "\(service) account" }
    /// A Happy Cloud connection as a choice: the provider picks which of its accounts.
    public static let anyAccount = "Any account"
    /// Under a connection's accounts: a pick is where a chat starts, not a promise.
    public static let fallsBack = "Falls back to another account if refused"
    /// A provider's heading, read aloud: its name, the account it names, and each window it shows.
    public static func headingLabel(_ service: String, _ account: String?, _ windows: [String]) -> String {
        ([account.map { "\(service) account: \($0)" } ?? service] + windows).joined(separator: ", ")
    }
    /// A gauge: the share left, alone at a row's end or with "left" in the windows.
    public static func usageLeft(_ percent: Int) -> String { "\(percent)%" }
    public static func percentLeft(_ percent: Int) -> String { "\(percent)% left" }
    public static func windowLeft(_ label: String, _ percent: Int) -> String { "\(label) \(percent)% left" }
    public static func resets(_ when: String) -> String { "resets \(when)" }
    public static let updating = "Updating…"
    public static let couldntRefresh = "Couldn’t refresh"
    public static func updated(_ age: String) -> String { "Updated \(age)" }
    public static func updatedFailed(_ when: String) -> String { "Updated \(when) · couldn’t refresh" }
    public static func windowAsOf(_ label: String, _ when: String) -> String { "\(label) as of \(when)" }
    /// `usageAge`: how long ago, in a word.
    public static func age(_ date: Date, now: Date) -> String {
        let minutes = Int(now.timeIntervalSince(date) / 60)
        if minutes < 1 { return "just now" }
        if minutes < 60 { return "\(minutes) min ago" }
        let hours = minutes / 60
        if hours < 20 { return "\(hours) hr ago" }
        return "at \(clock(date, now: now))"
    }

    /// `clockTime`: the time, with its weekday when it isn't within the day.
    public static func clock(_ date: Date, now: Date) -> String {
        let time = date.formatted(date: .omitted, time: .shortened)
        return abs(now.timeIntervalSince(date)) < 20 * 3600 ? time : "\(date.formatted(.dateTime.weekday(.abbreviated))) \(time)"
    }

    /// `localDayTime`: today's time alone; any other day leads with its weekday.
    public static func dayTime(_ date: Date, now: Date) -> String {
        let time = date.formatted(date: .omitted, time: .shortened)
        return Calendar.current.isDate(date, inSameDayAs: now) ? time : "\(date.formatted(.dateTime.weekday(.abbreviated))) \(time)"
    }
}

// Home cards over new work's composer, as desktop's home shows them.
extension Strings {
    public enum HomeCards {
        public static let greeting = "Hello again 👋"
        public static let ask = "What can I help with?"
        public static let showAll = "Show all suggestions"
        public static let close = "Close suggestions"
        public static let startFailed = "Couldn't start this"
        /// No model to start on yet: the composer's picker has none.
        public static let noModel = "Pick a model in the composer first."
        public static let ok = "OK"
    }
}
