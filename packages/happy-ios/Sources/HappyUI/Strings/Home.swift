import Foundation
import HappyCore

// Copied verbatim from packages/happy-app/sources/text/translations/en.ts.
// A string happy-app spells out in a component stays English here, with the
// component and line that spell it out beside it.
extension Strings {
    public enum Home {
        /// `tabs.sessions`: the phone header's title.
        public static var sessionsTitle: String { L.tabs_sessions }

        /// `status.*`, the socket states HomeHeaderTitle.tsx names.
        public static func connectionStatus(_ status: RealtimeStatus) -> String {
            switch status {
            case .connected: L.status_connected
            case .connecting: L.status_connecting
            case .disconnected: L.status_disconnected
            case .error: L.status_error
            }
        }

        // Home's notice in place of the list (HomeNoticeViewController);
        // not in happy-app, which showed onboarding screens instead.
        public static var noComputerTitle: String { L.native_home_noComputerTitle }
        public static var noComputerDescription: String { L.native_home_noComputerDescription }
        public static var offlineDescription: String { L.native_home_offlineDescription }

        /// `sessionsFilter.title`: the filter menu's accessibility label.
        public static var filterTitle: String { L.sessionsFilter_title }
        /// `sessionsFilter.appearanceSettings`.
        public static var appearanceSettings: String { L.sessionsFilter_appearanceSettings }

        // The project list (ProjectHomeList.tsx).
        /// `sidebar.bots`.
        public static var bots: String { L.sidebar_bots }
        /// `sidebar.projects`.
        public static var projects: String { L.sidebar_projects }
        /// `sidebar.showAllWorkspaces`.
        public static func showAllWorkspaces(_ count: Int) -> String { L.sidebar_showAllWorkspaces(count: count) }
        /// `sidebar.showFewerWorkspaces`.
        public static var showFewerWorkspaces: String { L.sidebar_showFewerWorkspaces }
        /// `t('status.unknown')`, the word ProjectHomeList.tsx:128 passes as `unknownMachineText` for a chat with no
        /// computer; `ProjectHomeData` wraps it in `<…>`, as projectHomeList.ts:368 does.
        public static var unknownMachine: String { L.status_unknown }
        public static var createWorkspace: String { L.native_home_createWorkspace }  // ProjectHomeList.tsx:466, spelled out
        public static func createWorkspaceIn(_ project: String) -> String { L.native_home_createWorkspaceIn(project: project) }  // ProjectHomeList.tsx:520, spelled out
        /// A row's VoiceOver action for what a long press opens; native only.
        static var rowActions: String { L.native_home_rowActions }

        // The "Session" alert (useSessionQuickActions.ts).
        /// `profile.details`.
        public static var details: String { L.profile_details }
        /// `sessionInfo.resumeSession`.
        public static var resumeSession: String { L.sessionInfo_resumeSession }
        /// `session.forkAction`.
        public static var forkAction: String { L.session_forkAction }
        /// `session.duplicateAction`.
        public static var duplicateAction: String { L.session_duplicateAction }
        /// `sessionInfo.copyMetadata`.
        public static var copyMetadata: String { L.sessionInfo_copyMetadata }
        /// `sessionInfo.copyMetadata` + ' & Client Logs'.
        /// useSessionQuickActions.ts: `t('sessionInfo.copyMetadata') + ' & Client Logs'`.
        public static var copyMetadataAndLogs: String { L.native_home_copyMetadataAndLogs(copyMetadata: "\(copyMetadata)") }
        /// `sessionInfo.metadataCopied`.
        public static var metadataCopied: String { L.sessionInfo_metadataCopied }
        /// `sessionInfo.failedToCopyMetadata`.
        public static var failedToCopyMetadata: String { L.sessionInfo_failedToCopyMetadata }
        public static var resumeSessionSameMachineOnly: String { L.sessionInfo_resumeSessionSameMachineOnly }
        public static var resumeSessionMachineOffline: String { L.sessionInfo_resumeSessionMachineOffline }
        public static var resumeSessionMissingMachine: String { L.sessionInfo_resumeSessionMissingMachine }
        public static var resumeSessionMissingBackendId: String { L.sessionInfo_resumeSessionMissingBackendId }
        public static var resumeSessionUnexpectedDirectoryPrompt: String { L.sessionInfo_resumeSessionUnexpectedDirectoryPrompt }
        /// `session.forkErrorMissingMetadata`.
        public static var forkErrorMissingMetadata: String { L.session_forkErrorMissingMetadata }
        /// `session.forkErrorGeneric`.
        public static var forkErrorGeneric: String { L.session_forkErrorGeneric }
        // useHappyAction.ts's alert, hard-coded there.
        public static var actionError: String { L.native_home_actionError }
        public static var actionUnknownError: String { L.native_home_actionUnknownError }  // useHappyAction.ts:33, spelled out

        // The update banner (UpdateBanner.tsx).
        /// `updateBanner.nativeUpdateAvailable`.
        public static var nativeUpdateAvailable: String { L.updateBanner_nativeUpdateAvailable }
        /// `updateBanner.tapToUpdateAppStore`.
        public static var tapToUpdateAppStore: String { L.updateBanner_tapToUpdateAppStore }
        /// `updateBanner.whatsNew`.
        public static var whatsNew: String { L.updateBanner_whatsNew }
        /// `updateBanner.seeLatest`.
        public static var seeLatest: String { L.updateBanner_seeLatest }
    
        // The dock (HomeDock.tsx), whose copy is written there in English.
        public static var dockPlaceholder: String { L.native_home_dockPlaceholder }  // HomeDock.tsx:1793, spelled out
        public static var selectMachine: String { L.native_home_selectMachine }  // HomeDock.tsx:1298, spelled out
        public static let noProject = "~"  // HomeDock.tsx:1303, spelled out
        public static var mainWorkspace: String { L.native_home_mainWorkspace }  // HomeDock.tsx:923, spelled out
        public static var noWorktree: String { L.native_home_noWorktree }  // HomeDock.tsx:923, spelled out
        public static var harnessHelp: String { L.native_home_harnessHelp }  // HomeDock.tsx:1315, spelled out
        public static var harnessHelpLabel: String { L.native_home_harnessHelpLabel }  // HomeDock.tsx:1563, spelled out
        public static let harnessHelpURL = URL(string: "https://happy.engineering/docs/quick-start/")!
        // HomeDock.tsx's pickers spell these out in English (its sheet's
        // "Machine" and "Projects"), so they stay English here too.
        public static var machineTitle: String { L.native_home_machineTitle }
        public static var projectTitle: String { L.native_home_projectTitle }  // HomeDock.tsx:1395, spelled out
        public static var projectsSection: String { L.native_home_projectsSection }
        public static var worktreeTitle: String { L.native_home_worktreeTitle }  // HomeDock.tsx:1427, spelled out
        public static var workspaceTitle: String { L.native_home_workspaceTitle }  // HomeDock.tsx:1427, spelled out
        public static var harnessTitle: String { L.native_home_harnessTitle }  // HomeDock.tsx:1442, spelled out
        /// `machineLauncher.enterCustomPath`.
        public static var enterCustomPath: String { L.machineLauncher_enterCustomPath }
        public static var customPathPlaceholder: String { L.native_home_customPathPlaceholder }  // HomeDock.tsx:1369, spelled out
        public static var interruptHint: String { L.native_home_interruptHint }  // HomeDock.tsx:2190, spelled out
        public static var addImage: String { L.native_home_addImage }  // HomeDock.tsx:1931, spelled out
        // useStartSessionFromDraft.ts's directory question.
        public static var createDirectoryTitle: String { L.native_home_createDirectoryTitle }  // useStartSessionFromDraft.ts:644, spelled out
        public static func createDirectoryMessage(_ directory: String) -> String {  // useStartSessionFromDraft.ts:645, spelled out
            L.native_home_createDirectoryMessage(directory: directory)
        }
        /// `common.create`.
        public static var create: String { L.common_create }

        // Making a bot (HomeDock.tsx), in English there.
        public static var composerSession: String { L.native_home_composerSession }
        public static var composerBot: String { L.native_home_composerBot }  // HomeDock.tsx:117, spelled out
        public static var composerKindLabel: String { L.native_home_composerKindLabel }  // HomeDock.tsx:2148, spelled out
        /// What a session is, under a compose chat's rows, as Happy Agent's
        /// new work says what a bot and a task are (`newWorkBotNote`).
        public static var sessionNote: String { L.native_home_sessionNote }
        public static var botLede: String { L.native_home_botLede }  // HomeDock.tsx:121, spelled out
        public static var createBot: String { L.native_home_createBot }  // HomeDock.tsx:2033, spelled out
    }

    /// The new-session screen (app/(app)/new/index.tsx). Its picker copy
    /// is written there in English; the rest is `t()`.
    public enum NewSession {
        /// `newSession.title`.
        public static var title: String { L.newSession_title }
        /// EmptyMainScreen.tsx's button, written there in English.
        public static var startNewSession: String { L.native_newSession_startNewSession }
        /// `newSession.machineOffline`.
        public static var machineOffline: String { L.newSession_machineOffline }
        /// `machine.offlineHelp`.
        public static var offlineHelp: String { L.machine_offlineHelp }
        public static var happyAgentOffline: String { L.native_newSession_happyAgentOffline }  // new/index.tsx:1258, spelled out
        /// `newSession.switchMachinesHint`.
        public static var switchMachinesHint: String { L.newSession_switchMachinesHint }
        public static var searchMachines: String { L.native_newSession_searchMachines }  // new/index.tsx:1324, spelled out
        public static var searchWorktrees: String { L.native_newSession_searchWorktrees }  // new/index.tsx:1326, spelled out
        public static var searchWorkspaces: String { L.native_newSession_searchWorkspaces }  // new/index.tsx:1326, spelled out
        public static var searchAgents: String { L.native_newSession_searchAgents }  // new/index.tsx:1328, spelled out
        public static var noResults: String { L.native_newSession_noResults }  // new/index.tsx:411, spelled out
        public static var pathPlaceholder: String { L.native_newSession_pathPlaceholder }  // new/index.tsx:656, spelled out
        public static func usingProject(_ name: String) -> String { L.native_newSession_usingProject(name: name) }  // new/index.tsx:675, spelled out
        public static var usingCustomPath: String { L.native_newSession_usingCustomPath }  // new/index.tsx:679, spelled out
        public static var recent: String { L.native_newSession_recent }  // new/index.tsx:684, spelled out
        public static var noRecentProjects: String { L.native_newSession_noRecentProjects }  // new/index.tsx:731, spelled out
        /// `settings.title`.
        public static var settings: String { L.settings_title }
        public static var voiceInput: String { L.native_newSession_voiceInput }  // new/index.tsx:2331, spelled out
        public static func agent(_ label: String) -> String { L.native_newSession_agent(label: label) }  // new/index.tsx:2286, spelled out
    }
}
