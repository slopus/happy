import Foundation
import HappyCore

/// English copy, taken verbatim from packages/happy-app/sources/text/translations/en.ts
/// so both apps say the same thing. A string happy-app reads with `t(key)`
/// is a getter for that key in the screens' language (`localized`), with
/// the English kept beside it; one happy-app spells out in a component stays
/// English, as it does there, with the component and line that spell it out
/// beside it. Keys follow en.ts's grouping.
public enum Strings {
    public enum Common {
        public static var cancel: String { L.common_cancel }
        public static var error: String { L.common_error }
        public static var success: String { L.common_success }
        public static var save: String { L.common_save }
        public static var continueAction: String { L.common_continue }
        public static var reset: String { L.common_reset }
        public static var logout: String { L.common_logout }
        public static var version: String { L.common_version }
        public static var urlPlaceholder: String { L.common_urlPlaceholder }
        public static var ok: String { L.common_ok }
        public static var back: String { L.common_back }
        public static var authenticate: String { L.common_authenticate }
        public static var copied: String { L.common_copied }
        public static var delete: String { L.common_delete }
        public static var scanning: String { L.common_scanning }
    }

    public enum Status {
        public static var online: String { L.status_online }
        public static var offline: String { L.status_offline }
        public static var permissionRequired: String { L.status_permissionRequired }
        public static var inputRequired: String { L.status_inputRequired }
        public static var unread: String { L.status_unread }
    }

    public enum Items {
        public static func copiedToClipboard(label: String) -> String { L.items_copiedToClipboard(label: label) }
    }

    public enum Onboarding {
        public static var headline: String { L.onboarding_headline }
        public static var propEncrypted: String { L.onboarding_propEncrypted }
        public static var propNoPassword: String { L.onboarding_propNoPassword }
        public static var propOpenSource: String { L.onboarding_propOpenSource }
        public static var createAccount: String { L.onboarding_createAccount }
        public static var restoreExisting: String { L.onboarding_restoreExisting }
        public static var linkTitle: String { L.onboarding_linkTitle }
        public static var installStep: String { L.onboarding_installStep }
        public static var installBodyPrefix: String { L.onboarding_installBodyPrefix }
        public static var installBodyLink: String { L.onboarding_installBodyLink }
        public static var installBodySuffix: String { L.onboarding_installBodySuffix }
        public static var openStep: String { L.onboarding_openStep }
        public static var openBody: String { L.onboarding_openBody }
        public static var scanButton: String { L.onboarding_scanButton }
        public static var pasteLink: String { L.onboarding_pasteLink }
        public static var pasteLinkTitle: String { L.onboarding_pasteLinkTitle }
        public static var pasteLinkMessage: String { L.onboarding_pasteLinkMessage }
        public static var pasteLinkConfirm: String { L.onboarding_pasteLinkConfirm }
        public static var linking: String { L.onboarding_linking }
        public static var linkFailed: String { L.onboarding_linkFailed }
        public static var terminalInstall: String { L.onboarding_terminalInstall }
        public static var terminalRun: String { L.onboarding_terminalRun }
        public static func offlineTitleOne(name: String) -> String { L.onboarding_offlineTitleOne(name: name) }
        public static var offlineTitleMany: String { L.onboarding_offlineTitleMany }
        public static func offlineLinkedStep(name: String) -> String { L.onboarding_offlineLinkedStep(name: name) }
        public static func offlineLinkedStepMany(count: Int) -> String { L.onboarding_offlineLinkedStepMany(count: count) }
        public static var offlineOpenStep: String { L.onboarding_offlineOpenStep }
        public static var offlineOpenBody: String { L.onboarding_offlineOpenBody }
        public static var offlineTroubleshoot: String { L.onboarding_offlineTroubleshoot }
        public static var linkAnother: String { L.onboarding_linkAnother }
        public static var getHelp: String { L.onboarding_getHelp }
        public static var helpMessage: String { L.onboarding_helpMessage }
        public static var helpDiscord: String { L.onboarding_helpDiscord }
        public static var helpBra1nDump: String { L.onboarding_helpBra1nDump }
        public static var helpEx3ndr: String { L.onboarding_helpEx3ndr }
        public static var helpIssues: String { L.onboarding_helpIssues }
        public static var settingsTitle: String { L.onboarding_settingsTitle }
        public static var settingsServer: String { L.onboarding_settingsServer }
        public static var settingsServerDefault: String { L.onboarding_settingsServerDefault }
        public static var logoutStartOver: String { L.onboarding_logoutStartOver }
        public static var logoutFooter: String { L.onboarding_logoutFooter }
        public static var logoutConfirmTitle: String { L.onboarding_logoutConfirmTitle }
        public static var logoutConfirmBody: String { L.onboarding_logoutConfirmBody }
        public static var restoreTitle: String { L.onboarding_restoreTitle }
        public static var restoreScan: String { L.onboarding_restoreScan }
        public static var restoreScanPath: String { L.onboarding_restoreScanPath }
        public static var restoreUseKey: String { L.onboarding_restoreUseKey }
        public static var secretKeyTitle: String { L.onboarding_secretKeyTitle }
        public static var secretKeyBody: String { L.onboarding_secretKeyBody }
        public static var restoreButton: String { L.onboarding_restoreButton }
        public static let desktopURL = URL(string: "https://happy.engineering")!
    }

    /// The Get help sheet's destinations, in happy-app's order for iOS.
    public static var helpLinks: [(title: String, url: URL)] { [
        (Onboarding.helpDiscord, URL(string: "https://discord.gg/fX9WBAhyfD")!),
        (Onboarding.helpBra1nDump, URL(string: "https://x.com/bra1n_dump")!),
        (Onboarding.helpEx3ndr, URL(string: "https://x.com/Ex3NDR")!),
        (Onboarding.helpIssues, URL(string: "https://github.com/slopus/happy/issues")!),
    ] }

    public enum Troubleshoot {
        public static var title: String { L.troubleshoot_title }
        public static var heading: String { L.troubleshoot_heading }
        public static var intro: String { L.troubleshoot_intro }
        public static var awakeStep: String { L.troubleshoot_awakeStep }
        public static var awakeBody: String { L.troubleshoot_awakeBody }
        public static var desktopStep: String { L.troubleshoot_desktopStep }
        public static var desktopBodyPrefix: String { L.troubleshoot_desktopBodyPrefix }
        public static var desktopBodyLink: String { L.troubleshoot_desktopBodyLink }
        public static var desktopBodySuffix: String { L.troubleshoot_desktopBodySuffix }
        public static var terminalStep: String { L.troubleshoot_terminalStep }
        public static var terminalBody: String { L.troubleshoot_terminalBody }
        public static var terminalComment: String { L.troubleshoot_terminalComment }
        public static var machines: String { L.troubleshoot_machines }
        public static var machineOffline: String { L.troubleshoot_machineOffline }
        public static func bannerTitleOne(name: String) -> String { L.troubleshoot_bannerTitleOne(name: name) }
        public static var bannerTitleMany: String { L.troubleshoot_bannerTitleMany }
        public static var bannerSubtitle: String { L.troubleshoot_bannerSubtitle }
        public static var copyAiPrompt: String { L.troubleshoot_copyAiPrompt }
        public static var copyAiPromptHint: String { L.troubleshoot_copyAiPromptHint }
        public static var copied: String { L.troubleshoot_copied }
        public static var copyFailed: String { L.troubleshoot_copyFailed }
    }

    public enum Sidebar {
        public static var sessionsTitle: String { L.sidebar_sessionsTitle }
        public static var showArchived: String { L.sidebar_showArchived }
        public static var hideArchived: String { L.sidebar_hideArchived }
    }

    public enum SessionHistory {
        public static var today: String { L.sessionHistory_today }
        public static var yesterday: String { L.sessionHistory_yesterday }
        public static func daysAgo(_ count: Int) -> String { L.sessionHistory_daysAgo(count: count) }
    }

    public enum Session {
        public static var newChat: String { L.session_newChat }
        public static var archiveAction: String { L.session_archiveAction }
        public static var actionsTitle: String { L.session_actionsTitle }
    }

    public enum SessionInfo {
        public static var archiveSession: String { L.sessionInfo_archiveSession }
        public static var failedToArchiveSession: String { L.sessionInfo_failedToArchiveSession }
        public static var botNeedsMachine: String { L.native_sessionInfo_botNeedsMachine }  // useSessionQuickActions.ts:265, spelled out
    }

    public enum EmptyMain {
        public static var noSessionsTitle: String { L.native_emptyMain_noSessionsTitle }  // EmptyMainScreen.tsx:192, spelled out
        public static var noSessionsDescription: String { L.native_emptyMain_noSessionsDescription }  // EmptyMainScreen.tsx:193, spelled out
    }

    public enum Connect {
        public static var enterSecretKey: String { L.connect_enterSecretKey }
        public static var invalidSecretKey: String { L.connect_invalidSecretKey }
    }

    public enum Settings {
        public static var title: String { L.settings_title }
        public static var github: String { L.settings_github }
        public static var account: String { L.settings_account }
        public static var appearance: String { L.settings_appearance }
        public static var about: String { L.settings_about }
        public static var aboutFooter: String { L.settings_aboutFooter }
        public static var whatsNew: String { L.settings_whatsNew }
        public static var reportIssue: String { L.settings_reportIssue }
        public static var privacyPolicy: String { L.settings_privacyPolicy }
        public static var termsOfService: String { L.settings_termsOfService }
        public static var eula: String { L.settings_eula }
        public static var agents: String { L.native_settings_agents }  // SettingsView.tsx:341, spelled out
    }

    /// Where the About rows lead (SettingsView.tsx).
    public enum Links {
        public static let github = URL(string: "https://github.com/slopus/happy")!
        public static let githubDetail = "slopus/happy"  // SettingsView.tsx:381, spelled out
        public static let issues = URL(string: "https://github.com/slopus/happy/issues")!
        public static let privacy = URL(string: "https://happy.engineering/privacy/")!
        public static let terms = URL(string: "https://happy.engineering/terms/")!
        public static let eula = URL(string: "https://www.apple.com/legal/internet-services/itunes/dev/stdeula/")!
    }

    public enum SettingsAppearance {
        public static var theme: String { L.settingsAppearance_theme }
        public static var themeDescription: String { L.settingsAppearance_themeDescription }
        public static var themeAdaptive: String { L.settingsAppearance_themeOptions_adaptive }
        public static var themeLight: String { L.settingsAppearance_themeOptions_light }
        public static var themeDark: String { L.settingsAppearance_themeOptions_dark }
        public static var themeAdaptiveDescription: String { L.settingsAppearance_themeDescriptions_adaptive }
        public static var themeLightDescription: String { L.settingsAppearance_themeDescriptions_light }
        public static var themeDarkDescription: String { L.settingsAppearance_themeDescriptions_dark }
        public static var chat: String { L.settingsAppearance_chat }
        public static var chatDescription: String { L.settingsAppearance_chatDescription }
        public static var usageLimitShowRemaining: String { L.settingsAppearance_usageLimitShowRemaining }
        public static var usageLimitShowRemainingDescription: String { L.settingsAppearance_usageLimitShowRemainingDescription }
        public static var userMessageBubbleColor: String { L.settingsAppearance_userMessageBubbleColor }
        public static var userMessageBubbleColorDescription: String { L.settingsAppearance_userMessageBubbleColorDescription }
        public static func bubbleColorName(_ color: String) -> String {
            switch color {
            case "blue": L.settingsAppearance_userMessageBubbleColorOptions_blue
            case "green": L.settingsAppearance_userMessageBubbleColorOptions_green
            case "purple": L.settingsAppearance_userMessageBubbleColorOptions_purple
            case "rose": L.settingsAppearance_userMessageBubbleColorOptions_rose
            case "sand": L.settingsAppearance_userMessageBubbleColorOptions_sand
            default: L.settingsAppearance_userMessageBubbleColorOptions_gray
            }
        }
        public static var display: String { L.settingsAppearance_display }
        public static var displayDescription: String { L.settingsAppearance_displayDescription }
        public static var compactToolCalls: String { L.settingsAppearance_compactToolCalls }
        public static var compactToolCallsDescription: String { L.settingsAppearance_compactToolCallsDescription }
        public static var showLineNumbersInToolViews: String { L.settingsAppearance_showLineNumbersInToolViews }
        public static var showLineNumbersInToolViewsDescription: String { L.settingsAppearance_showLineNumbersInToolViewsDescription }
        public static var alwaysShowContextSize: String { L.settingsAppearance_alwaysShowContextSize }
        public static var alwaysShowContextSizeDescription: String { L.settingsAppearance_alwaysShowContextSizeDescription }
        public static var input: String { L.settingsAppearance_input }
        public static var inputDescription: String { L.settingsAppearance_inputDescription }
        public static var showHarnessIconInSessionHeader: String { L.settingsAppearance_showHarnessIconInSessionHeader }
        public static var showHarnessIconInSessionHeaderDescription: String { L.settingsAppearance_showHarnessIconInSessionHeaderDescription }
        public static var showHarnessIconsInSessionList: String { L.settingsAppearance_showHarnessIconsInSessionList }
        public static var showHarnessIconsInSessionListDescription: String { L.settingsAppearance_showHarnessIconsInSessionListDescription }
        public static var avatars: String { L.settingsAppearance_avatars }
        public static var avatarsDescription: String { L.settingsAppearance_avatarsDescription }
        public static var avatarStyle: String { L.settingsAppearance_avatarStyle }
        public static func avatarStyleName(_ style: String) -> String {
            switch style {
            case "pixelated": L.settingsAppearance_avatarStyleOptions_pixelated
            case "gradient": L.settingsAppearance_avatarStyleOptions_gradient
            default: L.settingsAppearance_avatarStyleOptions_brutalist
            }
        }
        public static var avatarMonochrome: String { L.settingsAppearance_avatarMonochrome }
        public static var avatarMonochromeDescription: String { L.settingsAppearance_avatarMonochromeDescription }
        public static var fileDiffsSidebar: String { L.native_settingsAppearance_fileDiffsSidebar }  // appearance.tsx:494, spelled out
        public static var fileDiffsSidebarDescription: String { L.native_settingsAppearance_fileDiffsSidebarDescription }  // appearance.tsx:495, spelled out
    }

    public enum SessionsFilter {
        public static var groupingTitle: String { L.sessionsFilter_groupingTitle }
        public static var flatList: String { L.sessionsFilter_flatList }
        public static var groupByProject: String { L.sessionsFilter_groupByProject }
    }

    public enum SettingsFeatures {
        public static var groupToolCalls: String { L.settingsFeatures_groupToolCalls }
        public static var groupToolCallsSubtitle: String { L.settingsFeatures_groupToolCallsSubtitle }
    }

    public enum SettingsLanguage {
        public static var title: String { L.settingsLanguage_title }
        public static var description: String { L.settingsLanguage_description }
        public static var currentLanguage: String { L.settingsLanguage_currentLanguage }
        public static var automatic: String { L.settingsLanguage_automatic }
        public static var automaticSubtitle: String { L.settingsLanguage_automaticSubtitle }
        public static var needsRestart: String { L.settingsLanguage_needsRestart }
        public static var needsRestartMessage: String { L.settingsLanguage_needsRestartMessage }
    }

    public enum SettingsAccount {
        public static var anonymousId: String { L.settingsAccount_anonymousId }
        public static var publicId: String { L.settingsAccount_publicId }
        public static var notAvailable: String { L.settingsAccount_notAvailable }
        public static var linkNewDevice: String { L.settingsAccount_linkNewDevice }
        public static var linkNewDeviceSubtitle: String { L.settingsAccount_linkNewDeviceSubtitle }
        public static var name: String { L.settingsAccount_name }
        public static var analytics: String { L.settingsAccount_analytics }
        public static var privacy: String { L.settingsAccount_privacy }
        /// Turning analytics off held for this run but wasn't saved. Not in
        /// happy-app's catalogs: every language's are in `TranslationCatalog.nativeSources`.
        /// What the Analytics switches send, under them: the privacy policy's
        /// facts (PRIVACY.md, "Analytics"). Every language's is in
        /// `TranslationCatalog.nativeSources`.
        public static var analyticsFooter: String { L.native_settingsAccount_analyticsFooter }
        public static var analyticsNotSaved: String { L.native_settingsAccount_analyticsNotSaved }
        public static var backupDescription: String { L.settingsAccount_backupDescription }
        public static var secretKey: String { L.settingsAccount_secretKey }
        public static var secretKeyLabel: String { L.settingsAccount_secretKeyLabel }
        public static var secretKeyCopied: String { L.settingsAccount_secretKeyCopied }
        public static var logoutConfirm: String { L.settingsAccount_logoutConfirm }
    }

    /// settings/account.tsx's push section, which en.ts does not cover.
    public enum Push {
        public static var title: String { L.native_push_title }  // account.tsx:506, spelled out
        public static var footer: String { L.native_push_footer }  // account.tsx:507, spelled out
        public static var permission: String { L.native_push_permission }  // account.tsx:510, spelled out
        public static var requestAgain: String { L.native_push_requestAgain }  // account.tsx:518, spelled out
        public static var enabled: String { L.native_push_enabled }  // account.tsx:239, spelled out
        public static var openSettingsTitle: String { L.native_push_openSettingsTitle }  // account.tsx:246, spelled out
        public static var openedSettings: String { L.native_push_openedSettings }  // account.tsx:246, spelled out
        public static var notGranted: String { L.native_push_notGranted }  // account.tsx:250, spelled out
        public static var requestFailed: String { L.native_push_requestFailed }  // account.tsx:253, spelled out
        public static func registeredTokens(_ count: Int) -> String { L.native_push_registeredTokens(count: count) }  // account.tsx:544, spelled out
        public static var tokensFooter: String { L.native_push_tokensFooter }  // account.tsx:545, spelled out
        public static var noTokens: String { L.native_push_noTokens }  // account.tsx:549, spelled out
        public static var deleteTitle: String { L.native_push_deleteTitle }  // account.tsx:290, spelled out
        public static func deleteMessage(_ fingerprint: String) -> String { L.native_push_deleteMessage(fingerprint: fingerprint) }  // account.tsx:291, spelled out
        public static var deleteFailed: String { L.native_push_deleteFailed }  // account.tsx:305, spelled out
        public static var loadFailed: String { L.native_push_loadFailed }  // account.tsx:149, spelled out
    }

    /// app/(app)/settings/agents.tsx, which en.ts does not cover.
    public enum Agents {
        public static var machines: String { L.native_agents_machines }
        public static var noMachines: String { L.native_agents_noMachines }  // agents.tsx:188, spelled out
        public static var noMachinesSubtitle: String { L.native_agents_noMachinesSubtitle }  // agents.tsx:189, spelled out
        public static var defaults: String { L.native_agents_defaults }  // agents.tsx:228, spelled out
        public static var clearOverrides: String { L.native_agents_clearOverrides }  // agents.tsx:231, spelled out
        public static var clearOverridesSubtitle: String { L.native_agents_clearOverridesSubtitle }  // agents.tsx:232, spelled out
        public static var useCodeDefault: String { L.native_agents_useCodeDefault }  // agents.tsx:153, spelled out
        public static var customModel: String { L.native_agents_customModel }  // agents.tsx:168, spelled out
        public static var customModelSubtitle: String { L.native_agents_customModelSubtitle }  // agents.tsx:169, spelled out
        public static var customModelTitle: String { L.native_agents_customModelTitle }  // agents.tsx:91, spelled out
        public static var customModelMessage: String { L.native_agents_customModelMessage }  // agents.tsx:92, spelled out
        public static var customModelPlaceholder: String { L.native_agents_customModelPlaceholder }  // agents.tsx:95, spelled out
    }

    public enum Changelog {
        public static var noEntriesAvailable: String { L.changelog_noEntriesAvailable }
    }

    public enum Server {
        public static var title: String { L.server_title }
        public static var serverUrlLabel: String { L.server_serverUrlLabel }
        public static var selfHostFooter: String { L.server_selfHostFooter }
        public static var enterServerUrl: String { L.server_enterServerUrl }
        public static var notValidHappyServer: String { L.server_notValidHappyServer }
        public static var changeServer: String { L.server_changeServer }
        public static var continueWithServer: String { L.server_continueWithServer }
        public static var resetToDefault: String { L.server_resetToDefault }
        public static var resetServerDefault: String { L.server_resetServerDefault }
        public static var validating: String { L.server_validating }
        public static var validatingServer: String { L.server_validatingServer }
        public static var serverReturnedError: String { L.server_serverReturnedError }
        public static var failedToConnectToServer: String { L.server_failedToConnectToServer }
        public static var currentlyUsingCustomServer: String { L.server_currentlyUsingCustomServer }
        public static var invalidFormat: String { L.errors_invalidFormat }
    }

    public enum Modals {
        public static var authenticateTerminal: String { L.modals_authenticateTerminal }
        public static var pasteUrlFromTerminal: String { L.modals_pasteUrlFromTerminal }
        public static var invalidAuthUrl: String { L.modals_invalidAuthUrl }
        public static var failedToConnectTerminal: String { L.modals_failedToConnectTerminal }
        public static var terminalConnectedSuccessfully: String { L.modals_terminalConnectedSuccessfully }
        public static var deviceLinkedSuccessfully: String { L.modals_deviceLinkedSuccessfully }
        public static var failedToLinkDevice: String { L.modals_failedToLinkDevice }
        public static var cameraPermissionsRequiredToScanQr: String { L.modals_cameraPermissionsRequiredToScanQr }
        public static var developerMode: String { L.modals_developerMode }
        public static var developerModeEnabled: String { L.modals_developerModeEnabled }
        public static var developerModeDisabled: String { L.modals_developerModeDisabled }
        public static var disconnect: String { L.modals_disconnect }
        // Not in happy-app, which still accepts v1 terminals.
        public static var terminalNeedsUpdate: String { L.native_modals_terminalNeedsUpdate }
    }

    public enum Errors {
        public static var authenticationFailed: String { L.errors_authenticationFailed }
    }
}
