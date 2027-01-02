#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// A profile's settings page as a list of what is on it: each row's id,
/// title and icon. The page draws its rows from these, and home's search
/// finds them here, so the two can never name a setting differently.
enum SettingsIndex {
    struct Entry: Equatable {
        var id: String
        var title: String
        var glyph: String
        var tile: SettingsRow.Tile
    }

    static var profile: Entry { Entry(id: "profile", title: Strings.Profile.title, glyph: "person-circle-outline", tile: .gray) }
    static var changeAgentName: Entry { Entry(id: "change-agent-name", title: Strings.changeAgentName, glyph: "create-outline", tile: .blue) }
    static var changeAgentAvatar: Entry { Entry(id: "change-agent-avatar", title: Strings.changeAgentAvatar, glyph: "image-outline", tile: .orange) }
    static var hideProjects: Entry { Entry(id: "hide-projects", title: L.native_settings_hideProjects, glyph: "folder-outline", tile: .orange) }
    /// On Appearance, this phone's own: whether a shimmer still runs in Low Power Mode.
    static var shimmerInLowPower: Entry { Entry(id: "shimmer-in-low-power", title: Strings.LowPowerShimmer.title, glyph: "flash-outline", tile: .orange) }
    /// On Appearance, this phone's own: whether a run of tool calls is one line in a chat.
    static var groupToolCalls: Entry { Entry(id: "group-tool-calls", title: Strings.ToolSections.title, glyph: "layers-outline", tile: .indigo) }
    /// On Appearance, this phone's own: whether an agent's reasoning shows in a chat.
    static var showThinking: Entry { Entry(id: "show-thinking", title: Strings.ThinkingShown.title, glyph: "bulb-outline", tile: .purple) }
    /// On Appearance, this phone's own: whether an agent's chat is drawn in bubbles on the wallpaper.
    static var alwaysBubbles: Entry { Entry(id: "always-bubbles", title: Strings.AlwaysBubbles.title, glyph: "chatbubbles-outline", tile: .blue) }
    /// On Appearance, this phone's own: whether an unread subtask's row stands out on home.
    /// On Appearance, the person's own on this server: whether home lists subtasks.
    static var hideSubtasks: Entry { Entry(id: "hide-subtasks", title: Strings.SubtasksHidden.title, glyph: "git-branch-outline", tile: .gray) }
    /// On Appearance, the person's own on this server: whether others see that they read.
    static var sendReadReceipts: Entry { Entry(id: "send-read-receipts", title: Strings.Receipts.send, glyph: "checkmark-done-outline", tile: .green) }
    /// The server's own settings, for its owner.
    static var server: Entry { Entry(id: "server-settings", title: Strings.ServerSettings.title, glyph: "server-outline", tile: .gray) }
    static var highlightSubtasks: Entry { Entry(id: "highlight-subtasks", title: Strings.SubtaskHighlight.title, glyph: "git-branch-outline", tile: .blue) }
    static var connection: Entry { Entry(id: "connection", title: Strings.Connection.title, glyph: "pulse-outline", tile: .teal) }
    static var computes: Entry { Entry(id: "computes", title: Strings.Compute.title, glyph: "server-outline", tile: .blue) }
    static var secrets: Entry { Entry(id: "secrets", title: Strings.CloudMetadata.secrets, glyph: "key-outline", tile: .indigo) }
    /// A Happy Cloud server's people and its teams.
    static var members: Entry { Entry(id: "members", title: Strings.Members.title, glyph: "people-outline", tile: .blue) }
    /// Everywhere the person's Happy account is signed in, on a Happy
    /// Cloud server whose health says `accountDevices`. Not in `computer`:
    /// search would find it where the server doesn't list them.
    static var devices: Entry { Entry(id: "devices", title: Strings.Devices.title, glyph: "phone-portrait-outline", tile: .blue) }
    static var teams: Entry { Entry(id: "teams", title: Strings.Teams.title, glyph: "layers-outline", tile: .teal) }
    /// A server's credit, card, cap and ledger, where the reader may
    /// manage payments (`BillingViewController`). Not in `computer`:
    /// search would find it where the server refuses it.
    static var billing: Entry { Entry(id: "billing", title: Strings.Billing.title, glyph: "card-outline", tile: .green) }
    static var account: Entry { Entry(id: "account", title: Strings.Settings.account, glyph: "person-circle-outline", tile: .blue) }
    static var backupRestore: Entry { Entry(id: "backup-restore", title: Strings.BackupRestore.title, glyph: "key-outline", tile: .green) }
    static var language: Entry { Entry(id: "language", title: Strings.SettingsLanguage.title, glyph: "language-outline", tile: .green) }
    static var agents: Entry { Entry(id: "agents", title: Strings.Settings.agents, glyph: "options-outline", tile: .teal) }
    static var providers: Entry { Entry(id: "providers", title: Strings.Providers.title, glyph: "key-outline", tile: .indigo) }
    /// A computer's Codex, Claude and Grok accounts and their sign-in,
    /// where its health serves it.
    static var providerAccounts: Entry { Entry(id: "provider-accounts", title: Strings.ProviderAccounts.title, glyph: "key-outline", tile: .orange) }
    /// A Happy Cloud server's two documents every agent follows.
    static var instructions: Entry { Entry(id: "instructions", title: Strings.PolicyDocuments.title(.instructions), glyph: "document-text-outline", tile: .gray) }
    static var securityPolicy: Entry { Entry(id: "security-policy", title: Strings.PolicyDocuments.title(.security), glyph: "shield-checkmark-outline", tile: .green) }
    /// Its access policies, read-only (`PoliciesViewController`).
    static var policies: Entry { Entry(id: "policies", title: Strings.Policies.title, glyph: "shield-outline", tile: .indigo) }
    /// What each provider account has spent: a year of daily tokens, plans and models.
    static var usage: Entry { Entry(id: "usage", title: Strings.Usage.title, glyph: "flash-outline", tile: .teal) }
    /// The computer's machine overview, after Usage (`MonitorScreens`).
    static var systemMonitor: Entry { Entry(id: "system-monitor", title: Strings.Monitor.title, glyph: "hardware-chip-outline", tile: .blue) }
    /// Last in the Agents group, as desktop's Settings has it, where the
    /// server serves plugins. Not in `computer`, which home's search reads:
    /// home's own Plugins row is found there already.
    static var plugins: Entry { Entry(id: "plugins", title: Strings.Plugins.title, glyph: "plugin", tile: .orange) }
    /// On Agents, this phone's own: whether home's microphone opens the task it starts.
    static var dictationOpensTask: Entry { Entry(id: "dictation-opens-task", title: Strings.Record.opensTask, glyph: "mic-outline", tile: .blue) }
    /// On Agents, this phone's own: whether dictation listens in two languages.
    static var multilingualDictation: Entry { Entry(id: "multilingual-dictation", title: Strings.Record.multilingual, glyph: "language-outline", tile: .green) }
    /// On Agents, this phone's own: the chat's pages beside it, a preview.
    static var chatPages: Entry { Entry(id: "chat-pages", title: Strings.ChatPages.setting, glyph: "albums-outline", tile: .purple) }
    /// On Agents, with chat pages: the context ring, or the line.
    /// On Agents, with chat pages: the send button a shade off the glass, or white.
    static var subtleSend: Entry { Entry(id: "subtle-send", title: Strings.ChatPages.subtleSend, glyph: "arrow-up-circle-outline", tile: .purple) }
    static var scanTerminal: Entry { Entry(id: "scan-terminal", title: Strings.connectTerminal, glyph: "qr-code-outline", tile: .indigo) }
    static var enterTerminal: Entry { Entry(id: "enter-terminal", title: Strings.enterTerminalURL, glyph: "link-outline", tile: .indigo) }
    /// An agent connection's Support Happy row, under Profile, and its Voice page.
    static var supportBoba: Entry { Entry(id: "support-boba", title: Strings.AgentVoice.supportTitle, glyph: "heart", tile: .red) }
    static var agentVoice: Entry { Entry(id: "agent-voice", title: Strings.AgentVoice.title, glyph: "mic-outline", tile: .orange) }
    static var supportUs: Entry { Entry(id: "support-us", title: Strings.SupportUs.title, glyph: "heart-outline", tile: .red) }
    static var dataStorage: Entry { Entry(id: "data-storage", title: Strings.DataStorage.title, glyph: "server-outline", tile: .green) }
    /// A server's push settings, where it keeps phones to notify
    /// (`CloudPushSettingsViewController`): always on Happy Cloud.
    static var notifications: Entry { Entry(id: "notifications", title: Strings.CloudPush.title, glyph: "notifications-outline", tile: .red) }
    /// Privacy, a page of its own: this phone's Analytics switch.
    static var privacySettings: Entry { Entry(id: "privacy-settings", title: Strings.SettingsAccount.privacy, glyph: "lock-closed-outline", tile: .blue) }
    /// This phone's own Analytics switch, on every kind of account's Privacy page.
    static var analytics: Entry { Entry(id: "device-analytics", title: Strings.SettingsAccount.analytics, glyph: "analytics-outline", tile: .blue) }
    /// On Privacy, this phone's own: what agents may do in this app on a
    /// server without asking (`ClientToolPermissions`). Not in `computer`:
    /// search would find it where the server has no client tools.
    static var agentActions: Entry { Entry(id: "agent-actions", title: Strings.ClientTools.settingsTitle, glyph: "hand-left-outline", tile: .teal) }
    /// On Privacy: who is told where this device is. Not in `computer`:
    /// search would find it where the server keeps no locations.
    static var location: Entry { Entry(id: "location", title: Strings.UserLocation.title, glyph: "location-outline", tile: .green) }
    static var appearance: Entry { Entry(id: "appearance", title: Strings.Settings.appearance, glyph: "color-palette-outline", tile: .purple) }
    static var about: Entry { Entry(id: "about", title: Strings.Settings.about, glyph: "information-circle-outline", tile: .gray) }
    static var connectAgent: Entry { Entry(id: "connect-agent", title: Strings.SettingsActions.addAgent, glyph: "add-outline", tile: .action) }
    static var addAccount: Entry { Entry(id: "add-account", title: Strings.addHappyAccount, glyph: "person-add-outline", tile: .gray) }
    static var whatsNew: Entry { Entry(id: "whats-new", title: Strings.Settings.whatsNew, glyph: "sparkles-outline", tile: .orange) }
    /// To the Happy team; on a conversation's own page too.
    static var feedback: Entry { Entry(id: "send-feedback", title: Strings.Feedback.title, glyph: "feedback", tile: .green) }
    static var githubRepo: Entry { Entry(id: "github-repo", title: Strings.Settings.github, glyph: "logo-github", tile: .gray) }
    static var reportIssue: Entry { Entry(id: "report-issue", title: Strings.Settings.reportIssue, glyph: "bug-outline", tile: .red) }
    static var privacy: Entry { Entry(id: "privacy", title: Strings.Settings.privacyPolicy, glyph: "shield-checkmark-outline", tile: .blue) }
    static var terms: Entry { Entry(id: "terms", title: Strings.Settings.termsOfService, glyph: "document-text-outline", tile: .gray) }
    static var eula: Entry { Entry(id: "eula", title: Strings.Settings.eula, glyph: "document-text-outline", tile: .gray) }
    static var version: Entry { Entry(id: "version", title: Strings.Common.version, glyph: "information-circle-outline", tile: .gray) }

    /// What a computer's settings show, its pages' rows and the agent's
    /// picture's menu (the two asks) included, in their order; Connection
    /// is Data and Storage's. Disconnect is left
    /// out: a search doesn't offer to take the computer away.
    static var computer: [Entry] {
        [appearance, hideProjects, shimmerInLowPower, groupToolCalls, showThinking, alwaysBubbles, hideSubtasks, sendReadReceipts, highlightSubtasks, profile, changeAgentName, changeAgentAvatar, agentVoice, dataStorage, connection, supportBoba, agents, usage, systemMonitor, dictationOpensTask, multilingualDictation, chatPages, subtleSend, privacySettings, analytics, connectAgent, addAccount] + aboutRows
    }

    /// Search offers the same monitor sources as Settings. Cloud also has
    /// no project settings; paired and self-hosted agents keep them.
    static func computer(isCloud: Bool, computeAvailable: Bool = false, monitorAvailable: Bool = false) -> [Entry] {
        let entries = monitorAvailable ? computer : computer.filter { $0.id != systemMonitor.id }
        guard isCloud else { return entries }
        return entries.filter { $0.id != hideProjects.id }.flatMap { entry in
            entry.id == usage.id ? (computeAvailable ? [computes] : []) + [secrets, policies, entry]
                : entry.id == privacySettings.id ? [members, teams, entry]
                : entry.id == dataStorage.id ? [entry, notifications] : [entry]
        }
    }

    /// What a Happy account's settings show under its accounts card, in
    /// their order: the same places as a computer's, with the account's own
    /// pages beside them. Sign out is left out, as Disconnect is.
    static var happyAccount: [Entry] {
        [account, backupRestore, appearance, language, agentVoice, agents, dataStorage, connection, scanTerminal, enterTerminal, supportUs, privacySettings, analytics] + aboutRows
    }

    /// The About page's rows.
    static var aboutRows: [Entry] { [whatsNew, feedback, githubRepo, reportIssue, privacy, terms, eula, version] }
}

extension SettingsRow {
    /// `entry`'s row: its id, title and icon.
    init(_ entry: SettingsIndex.Entry, image: UIImage? = nil, value: String? = nil, accessory: SettingsLayout.Accessory = .chevron, isOn: Bool = false, action: (() -> Void)? = nil, toggled: ((Bool) -> Void)? = nil) {
        self.init(id: entry.id, title: entry.title, icon: (entry.glyph, entry.tile), image: image, value: value, accessory: accessory, isOn: isOn, action: action, toggled: toggled)
    }
}
#endif
