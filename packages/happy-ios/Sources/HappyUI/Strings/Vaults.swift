import Foundation
import HappyCore

// A vault Surface's words. Like the todo, document and artifact screens
// they follow Happy Desktop and stay English in every language.
extension Strings {
    enum Vaults {
        /// A listed vault the person's role may not open.
        static var locked: String { L.native_vaults_locked }
        static var title: String { L.native_vaults_title }

        // The browser.
        static var loading: String { L.native_vaults_loading }
        static var empty: String { L.native_vaults_empty }
        static var emptyInTrash: String { L.native_vaults_emptyInTrash }
        static var emptyReadOnly: String { L.native_vaults_emptyReadOnly }
        static var missing: String { L.native_vaults_missing }
        static var inTrash: String { L.native_vaults_inTrash }
        static var uploads: String { L.native_vaults_uploads }
        static var add: String { L.native_vaults_add }
        static var more: String { L.native_vaults_more }
        static var newFolder: String { L.native_vaults_newFolder }
        static var uploadFiles: String { L.native_vaults_uploadFiles }
        static var uploadPhotos: String { L.native_vaults_uploadPhotos }
        static var sortBy: String { L.native_vaults_sortBy }
        static var sortName: String { L.native_vaults_sortName }
        static var sortDate: String { L.native_vaults_sortDate }
        static var sortSize: String { L.native_vaults_sortSize }
        static var ascending: String { L.native_vaults_ascending }
        static var descending: String { L.native_vaults_descending }
        static var trash: String { L.native_vaults_trash }
        static var settings: String { L.native_vaults_settings }
        static var downloadFolder: String { L.native_vaults_downloadFolder }
        static var downloadVault: String { L.native_vaults_downloadVault }
        static var app: String { L.native_vaults_app }
        static var folder: String { L.native_vaults_folder }

        // Actions.
        static var open: String { L.native_vaults_open }
        static var rename: String { L.native_vaults_rename }
        static var move: String { L.native_vaults_move }
        static var share: String { L.native_vaults_share }
        static var downloadZip: String { L.native_vaults_downloadZip }
        static var history: String { L.native_vaults_history }
        static var uploadNewVersion: String { L.native_vaults_uploadNewVersion }
        static var delete: String { L.native_vaults_delete }
        static var restore: String { L.native_vaults_restore }
        static var restoreTo: String { L.native_vaults_restoreTo }
        static var cancel: String { L.native_vaults_cancel }
        static var create: String { L.native_vaults_create }
        static var save: String { L.native_vaults_save }
        static var retry: String { L.native_vaults_retry }
        static var cancelUpload: String { L.native_vaults_cancelUpload }
        static var namePlaceholder: String { L.native_vaults_namePlaceholder }
        static var renameTitle: String { L.native_vaults_renameTitle }
        static var newFolderTitle: String { L.native_vaults_newFolderTitle }
        static var untitledFolder: String { L.native_vaults_untitledFolder }
        static var failedTitle: String { L.native_vaults_failedTitle }
        static func nameTaken(_ name: String) -> String { L.native_vaults_nameTaken(name: name) }
        static var artifactSuffixRefused: String { L.native_vaults_artifactSuffixRefused }
        static var invalidName: String { L.native_vaults_invalidName }
        static var changedElsewhere: String { L.native_vaults_changedElsewhere }
        static var gone: String { L.native_vaults_gone }
        static var inTrashRefused: String { L.native_vaults_inTrashRefused }
        static var tooLarge: String { L.native_vaults_tooLarge }
        static var nameTakenShort: String { L.native_vaults_nameTakenShort }
        static var invalidUpload: String { L.native_vaults_invalidUpload }
        static var offline: String { L.native_vaults_offline }
        static func replaceTitle(_ name: String) -> String { L.native_vaults_replaceTitle(name: name) }
        static var replaceMessage: String { L.native_vaults_replaceMessage }
        static var replace: String { L.native_vaults_replace }
        static var keepBoth: String { L.native_vaults_keepBoth }
        static func sending(_ percent: Int) -> String { L.native_vaults_sending(percent: percent) }
        static var placing: String { L.native_vaults_placing }
        static func uploadFailed(_ reason: String) -> String { L.native_vaults_uploadFailed(reason: reason) }
        static var downloading: String { L.native_vaults_downloading }
        static func items(_ count: Int) -> String { L.native_vaults_items(count: count) }

        // Move.
        static func moveTitle(_ name: String) -> String { L.native_vaults_moveTitle(name: name) }
        static var moveHere: String { L.native_vaults_moveHere }
        static var restoreHere: String { L.native_vaults_restoreHere }
        static var noFolders: String { L.native_vaults_noFolders }
        static var cantMoveHere: String { L.native_vaults_cantMoveHere }

        // Trash.
        static var trashTitle: String { L.native_vaults_trashTitle }
        static var trashEmpty: String { L.native_vaults_trashEmpty }
        static var trashLoading: String { L.native_vaults_trashLoading }
        static func trashKept(_ days: Int?) -> String {
            guard let days else { return L.native_vaults_trashKept }
            return L.native_vaults_trashKept_2(days: days)
        }
        static func deletedFrom(_ path: String, _ when: String) -> String { L.native_vaults_deletedFrom(when: when, path: path) }

        // History.
        static var historyTitle: String { L.native_vaults_historyTitle }
        static var historyLoading: String { L.native_vaults_historyLoading }
        static var historyUnavailable: String { L.native_vaults_historyUnavailable }
        static var versions: String { L.native_vaults_versions }
        static var activity: String { L.native_vaults_activity }
        static func version(_ number: Int) -> String { L.native_vaults_version(number: number) }
        static var current: String { L.native_vaults_current }
        static var pinned: String { L.native_vaults_pinned }
        static var pin: String { L.native_vaults_pin }
        static var unpin: String { L.native_vaults_unpin }
        static var preview: String { L.native_vaults_preview }
        static var restoreVersion: String { L.native_vaults_restoreVersion }
        static func restoredFrom(_ number: Int) -> String { L.native_vaults_restoredFrom(number: number) }
        static func restoreConfirm(_ number: Int) -> String { L.native_vaults_restoreConfirm(number: number) }
        static var pinnedNote: String { L.native_vaults_pinnedNote }
        static var agent: String { L.native_vaults_agent }
        static var someone: String { L.native_vaults_someone }
        static func created(_ name: String) -> String { L.native_vaults_created(name: name) }
        static func renamed(_ from: String, _ to: String) -> String { L.native_vaults_renamed(from: from, to: to) }
        static var moved: String { L.native_vaults_moved }
        static var deleted: String { L.native_vaults_deleted }
        static var restored: String { L.native_vaults_restored }
        static func versionMade(_ number: Int) -> String { L.native_vaults_versionMade(number: number) }
        static func versionRestored(_ number: Int, _ from: Int) -> String { L.native_vaults_versionRestored(number: number, from: from) }
        static func pinnedVersion(_ number: Int) -> String { L.native_vaults_pinnedVersion(number: number) }
        static func unpinnedVersion(_ number: Int) -> String { L.native_vaults_unpinnedVersion(number: number) }
        static var changed: String { L.native_vaults_changed }

        // Settings.
        static var settingsTitle: String { L.native_vaults_settingsTitle }
        static var keepVersions: String { L.native_vaults_keepVersions }
        static var presetTimeMachine: String { L.native_vaults_presetTimeMachine }
        static var presetDefault: String { L.native_vaults_presetDefault }
        static var presetTimeMachineDetail: String { L.native_vaults_presetTimeMachineDetail }
        static var presetKeepEverything: String { L.native_vaults_presetKeepEverything }
        static var presetKeepEverythingDetail: String { L.native_vaults_presetKeepEverythingDetail }
        static var presetLastTen: String { L.native_vaults_presetLastTen }
        static var presetLastTenDetail: String { L.native_vaults_presetLastTenDetail }
        static var presetCustom: String { L.native_vaults_presetCustom }
        static var presetCustomDetail: String { L.native_vaults_presetCustomDetail }
        static var rules: String { L.native_vaults_rules }
        static var keepAllFor: String { L.native_vaults_keepAllFor }
        static var thinAfter: String { L.native_vaults_thinAfter }
        static func tier(_ after: Int, _ every: Int) -> String { L.native_vaults_tier(after: "\(days(after))", every: "\(days(every))") }
        static var addTier: String { L.native_vaults_addTier }
        static var removeTier: String { L.native_vaults_removeTier }
        static var maxVersions: String { L.native_vaults_maxVersions }
        static var maxAge: String { L.native_vaults_maxAge }
        static var noLimit: String { L.native_vaults_noLimit }
        static func versionsCount(_ count: Int) -> String { L.native_vaults_versionsCount(count: count) }
        static var trashDuration: String { L.native_vaults_trashDuration }
        static var forever: String { L.native_vaults_forever }
        static func days(_ count: Int) -> String {
            switch count {
            case 0: L.native_vaults_days_0
            case 1: L.native_vaults_days_1
            case 7: L.native_vaults_days_7
            case 365: L.native_vaults_days_365
            default: L.native_vaults_days(count: count)
            }
        }
        static var afterDaysTitle: String { L.native_vaults_afterDaysTitle }
        static var everyDaysTitle: String { L.native_vaults_everyDaysTitle }
        static var numberPlaceholder: String { L.native_vaults_numberPlaceholder }
        static var selected: String { L.native_vaults_selected }
        static var settingsLoading: String { L.native_vaults_settingsLoading }
        static var saveFailed: String { L.native_vaults_saveFailed }
    }
}
