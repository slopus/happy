import Foundation

// Copy for session info, the machine screen, the file viewer and changes,
// verbatim from packages/happy-app/sources/text/translations/en.ts. Strings
// those screens hard-code in English are marked as such.

extension Strings {
    /// sessionInfo.* and the session.* keys info.tsx reads.
    public enum SessionDetail {
        public static var quickActions: String { L.sessionInfo_quickActions }
        public static var viewMachine: String { L.sessionInfo_viewMachine }
        public static var viewMachineSubtitle: String { L.sessionInfo_viewMachineSubtitle }
        public static var resumeSession: String { L.sessionInfo_resumeSession }
        public static var resumeSessionSubtitle: String { L.sessionInfo_resumeSessionSubtitle }
        public static var resumeSessionSameMachineOnly: String { L.sessionInfo_resumeSessionSameMachineOnly }
        public static var resumeSessionMachineOffline: String { L.sessionInfo_resumeSessionMachineOffline }
        public static var resumeSessionMissingMachine: String { L.sessionInfo_resumeSessionMissingMachine }
        public static var resumeSessionMissingBackendId: String { L.sessionInfo_resumeSessionMissingBackendId }
        public static var resumeSessionUnexpectedDirectoryPrompt: String { L.sessionInfo_resumeSessionUnexpectedDirectoryPrompt }
        public static var forkAction: String { L.session_forkAction }
        public static var forkSubtitle: String { L.session_forkSubtitle }
        public static var duplicateAction: String { L.session_duplicateAction }
        public static var duplicateSubtitle: String { L.session_duplicateSubtitle }
        public static var forkedFromLabel: String { L.session_forkedFromLabel }
        public static var forkedFromSubtitle: String { L.session_forkedFromSubtitle }
        public static var forkErrorMissingMetadata: String { L.session_forkErrorMissingMetadata }
        public static var forkErrorGeneric: String { L.session_forkErrorGeneric }
        public static var archiveSession: String { L.sessionInfo_archiveSession }
        public static var archiveSessionSubtitle: String { L.sessionInfo_archiveSessionSubtitle }
        public static var deleteSession: String { L.sessionInfo_deleteSession }
        public static var deleteSessionSubtitle: String { L.sessionInfo_deleteSessionSubtitle }
        public static var deleteSessionWarning: String { L.sessionInfo_deleteSessionWarning }
        public static var cliVersionOutdated: String { L.sessionInfo_cliVersionOutdated }
        public static var updateCliInstructions: String { L.sessionInfo_updateCliInstructions }
        public static var happySessionId: String { L.sessionInfo_happySessionId }
        public static var happySessionIdCopied: String { L.sessionInfo_happySessionIdCopied }
        public static var failedToCopySessionId: String { L.sessionInfo_failedToCopySessionId }
        public static var claudeCodeSessionId: String { L.sessionInfo_claudeCodeSessionId }
        public static var claudeCodeSessionIdCopied: String { L.sessionInfo_claudeCodeSessionIdCopied }
        public static var failedToCopyClaudeCodeSessionId: String { L.sessionInfo_failedToCopyClaudeCodeSessionId }
        public static var codexThreadId: String { L.sessionInfo_codexThreadId }
        public static var codexThreadIdCopied: String { L.sessionInfo_codexThreadIdCopied }
        public static var failedToCopyCodexThreadId: String { L.sessionInfo_failedToCopyCodexThreadId }
        public static var connectionStatus: String { L.sessionInfo_connectionStatus }
        public static var created: String { L.sessionInfo_created }
        public static var lastUpdated: String { L.sessionInfo_lastUpdated }
        public static var sequence: String { L.sessionInfo_sequence }
        public static var metadata: String { L.sessionInfo_metadata }
        public static var host: String { L.sessionInfo_host }
        public static var path: String { L.sessionInfo_path }
        public static var cliVersion: String { L.sessionInfo_cliVersion }
        public static var operatingSystem: String { L.sessionInfo_operatingSystem }
        public static var aiProvider: String { L.sessionInfo_aiProvider }
        public static var processId: String { L.sessionInfo_processId }
        public static var happyHome: String { L.sessionInfo_happyHome }
        public static var copyMetadata: String { L.sessionInfo_copyMetadata }
        public static var metadataCopied: String { L.sessionInfo_metadataCopied }
        public static var failedToCopyMetadata: String { L.sessionInfo_failedToCopyMetadata }
        public static var agentState: String { L.sessionInfo_agentState }
        public static var controlledByUser: String { L.sessionInfo_controlledByUser }
        public static var pendingRequests: String { L.sessionInfo_pendingRequests }
        public static var activity: String { L.sessionInfo_activity }
        public static var thinking: String { L.sessionInfo_thinking }
        public static var thinkingSince: String { L.sessionInfo_thinkingSince }
        public static var worktreeCleanupTitle: String { L.sessionInfo_worktreeCleanupTitle }
        public static var worktreeCleanupMessage: String { L.sessionInfo_worktreeCleanupMessage }
        public static var worktreeCleanupDelete: String { L.sessionInfo_worktreeCleanupDelete }
        public static var worktreeCleanupKeep: String { L.sessionInfo_worktreeCleanupKeep }
        /// errors.sessionDeleted / sessionDeletedDescription.
        public static var sessionDeleted: String { L.errors_sessionDeleted }
        public static var sessionDeletedDescription: String { L.errors_sessionDeletedDescription }
        public static var loading: String { L.common_loading }
        public static var yes: String { L.common_yes }
        public static var no: String { L.common_no }

        // Hard-coded in info.tsx.
        public static var resumeCommand: String { L.native_sessionDetail_resumeCommand }
        public static var client: String { L.native_sessionDetail_client }
        public static var model: String { L.native_sessionDetail_model }
        public static var sandbox: String { L.native_sessionDetail_sandbox }
        public static var dangerouslySkipPermissions: String { L.native_sessionDetail_dangerouslySkipPermissions }
        /// info.tsx 488: `t('sessionInfo.copyMetadata') + '\n& Client Logs'`.
        public static var copyMetadataAndLogs: String { copyMetadata + L.native_sessionDetail_copyMetadataAndLogs }
        public static var subagents: String { L.native_sessionDetail_subagents }
        public static var workflows: String { L.native_sessionDetail_workflows }
        public static var backgroundProcesses: String { L.native_sessionDetail_backgroundProcesses }
        public static var tasks: String { L.native_sessionDetail_tasks }
        public static var updateCommand: String { L.native_sessionDetail_updateCommand }
        public static var rawJSON: String { L.native_sessionDetail_rawJSON }
        public static var rawAgentState: String { L.native_sessionDetail_rawAgentState }
        public static var rawMetadata: String { L.native_sessionDetail_rawMetadata }
        public static var rawSession: String { L.native_sessionDetail_rawSession }

        // useHappyAction's alert.
        public static var actionError: String { L.native_sessionDetail_actionError }
        public static var unknownError: String { L.native_sessionDetail_unknownError }

        // DuplicateSheet.tsx.
        public static var duplicateSheetTitle: String { L.session_duplicateSheetTitle }
        public static var duplicateSheetSubtitle: String { L.session_duplicateSheetSubtitle }
        public static var duplicateSheetConfirm: String { L.session_duplicateSheetConfirm }
        public static var duplicateSheetEmpty: String { L.session_duplicateSheetEmpty }
        public static var duplicateRowDisabled: String { L.session_duplicateRowDisabled }
        /// time.*, the rewind points' ages.
        public static var justNow: String { L.time_justNow }
        public static func minutesAgo(_ count: Int) -> String { L.time_minutesAgo(count: count) }
        public static func hoursAgo(_ count: Int) -> String { L.time_hoursAgo(count: count) }
        public static func daysAgo(_ count: Int) -> String { L.time_daysAgo(count: count) }
    }

    /// machine.* and the copy machine/[id].tsx hard-codes.
    public enum MachineDetail {
        public static var status: String { L.machine_status }
        public static var stopDaemon: String { L.machine_stopDaemon }
        public static var lastKnownPid: String { L.machine_lastKnownPid }
        public static var lastKnownHttpPort: String { L.machine_lastKnownHttpPort }
        public static var startedAt: String { L.machine_startedAt }
        public static var cliVersion: String { L.machine_cliVersion }
        public static var daemonStateVersion: String { L.machine_daemonStateVersion }
        public static var cliAvailability: String { L.machine_cliAvailability }
        public static var cliInstalled: String { L.machine_cliInstalled }
        public static var cliNotFound: String { L.machine_cliNotFound }
        public static var lastDetected: String { L.machine_lastDetected }
        public static var sessions: String { L.tabs_sessions }
        public static var machineGroup: String { L.machine_machineGroup }
        public static var host: String { L.machine_host }
        public static var machineId: String { L.machine_machineId }
        public static var username: String { L.machine_username }
        public static var homeDirectory: String { L.machine_homeDirectory }
        public static var platform: String { L.machine_platform }
        public static var architecture: String { L.machine_architecture }
        public static var lastSeen: String { L.machine_lastSeen }
        public static var never: String { L.machine_never }
        public static var metadataVersion: String { L.machine_metadataVersion }
        public static var back: String { L.machine_back }
        public static var dangerZone: String { L.machine_dangerZone }
        public static var delete: String { L.machine_delete }
        public static var deleteFooter: String { L.machine_deleteFooter }
        public static var deleteConfirmTitle: String { L.machine_deleteConfirmTitle }
        public static var deleteConfirmMessage: String { L.machine_deleteConfirmMessage }
        public static var deleteFailed: String { L.machine_deleteFailed }
        /// status.unknown, getSessionSubtitle's fallback.
        public static var unknown: String { L.status_unknown }
        public static var rename: String { L.common_rename }

        // Hard-coded in machine/[id].tsx.
        public static var notFound: String { L.native_machineDetail_notFound }
        public static var stopDaemonTitle: String { L.native_machineDetail_stopDaemonTitle }
        public static var stopDaemonMessage: String { L.native_machineDetail_stopDaemonMessage }
        /// The stop alert's buttons (machine/[id].tsx 56, 60), written there
        /// in English, unlike the row's `machine.stopDaemon` and
        /// `common.cancel` elsewhere.
        public static var stopDaemonCancel: String { L.native_machineDetail_stopDaemonCancel }
        public static var stopDaemonConfirm: String { L.native_machineDetail_stopDaemonConfirm }
        /// A failed rename's alert title (machine/[id].tsx 144), in English
        /// there, where the screen's other failures say `common.error`.
        public static var renameErrorTitle: String { L.native_machineDetail_renameErrorTitle }
        public static var daemonStopped: String { L.native_machineDetail_daemonStopped }
        public static var stopDaemonFailed: String { L.native_machineDetail_stopDaemonFailed }
        public static var renameTitle: String { L.native_machineDetail_renameTitle }
        public static var renameMessage: String { L.native_machineDetail_renameMessage }
        public static var renamePlaceholder: String { L.native_machineDetail_renamePlaceholder }
        public static var renamed: String { L.native_machineDetail_renamed }
        public static var renameFailed: String { L.native_machineDetail_renameFailed }
    }

    /// files.* and diff.*.
    public enum FilesDetail {
        public static var changes: String { L.files_changes }
        public static func changedFiles(_ count: Int) -> String { L.files_changedFiles(count: count) }
        public static func loadingFile(_ fileName: String) -> String { L.files_loadingFile(fileName: fileName) }
        public static var binaryFile: String { L.files_binaryFile }
        public static var cannotDisplayBinary: String { L.files_cannotDisplayBinary }
        public static var diff: String { L.files_diff }
        public static var file: String { L.files_file }
        public static var fileEmpty: String { L.files_fileEmpty }
        public static var noChanges: String { L.files_noChanges }
        public static var retry: String { L.common_retry }

        // Hard-coded in file.tsx.
        public static var failedToRead: String { L.native_filesDetail_failedToRead }
        public static var failedToLoad: String { L.native_filesDetail_failedToLoad }
    }

    /// common.fileViewer: file.tsx's title. Its back title, common.files,
    /// never shows: iOS draws the back button minimal.
    public enum FileViewerDetail {
        public static var title: String { L.common_fileViewer }
    }

    /// changes.tsx's title (sessionInfo.viewChanges) and the copy
    /// HappyAgentDiffView.tsx and useHappyAgentGitFiles.ts hard-code.
    public enum ChangesDetail {
        public static var title: String { L.sessionInfo_viewChanges }

        // Hard-coded in HappyAgentDiffView.tsx.
        public static var updateHappyAgent: String { L.native_changesDetail_updateHappyAgent }
        public static var comparisonUnavailable: String { L.native_changesDetail_comparisonUnavailable }
        public static var noFileDetails: String { L.native_changesDetail_noFileDetails }
        public static var contentsMatch: String { L.native_changesDetail_contentsMatch }
        public static var loadFailed: String { L.native_changesDetail_loadFailed }
        // Hard-coded in useHappyAgentGitFiles.ts.
        public static var fileLoadFailed: String { L.native_changesDetail_fileLoadFailed }
    }

    public enum DiffDetail {
        /// `diff.showMoreLines` (DiffFileView.tsx 185), read on the main
        /// thread only (DiffFileView.apply).
        public static func showMoreLines(_ count: Int) -> String { L.diff_showMoreLines(count: count) }
        // Read on the main thread only: the changes list's section plans,
        // made off it, take theirs in their input (`DiffSectionWords`,
        // `sizeHint`); a diff's rows read theirs when they are configured.
        public static func tapToExpand(_ count: Int) -> String { L.diff_tapToExpand(count: count) }
        public static var imageBefore: String { L.diff_imageBefore }
        public static var imageAfter: String { L.diff_imageAfter }
        public static func unchangedLines(_ count: Int) -> String { L.diff_unchangedLines(count: count) }
        public static var noChanges: String { L.diff_noChanges }
        public static var binaryFile: String { L.diff_binaryFile }

        // Hard-coded in DiffFileHeader.tsx (drawn uppercase).
        public static var badgeNew: String { L.native_diffDetail_badgeNew }
        public static var badgeDeleted: String { L.native_diffDetail_badgeDeleted }
        public static var badgeRenamed: String { L.native_diffDetail_badgeRenamed }
    }
}
