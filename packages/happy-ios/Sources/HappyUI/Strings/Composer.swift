import Foundation
import HappyCore

// The composer's copy, verbatim from happy-app's en.ts. A string happy-app
// reads with `t('key')` reads the screens' catalog under that key
// (`localized`, main thread only); the call it comes from is noted. The
// accessibility labels AgentInput.tsx writes as literals stay English, as
// there.
extension Strings {
    public enum Composer {
        /// SessionView.tsx `placeholder={t('session.inputPlaceholder')}`.
        public static var inputPlaceholder: String { L.session_inputPlaceholder }
        /// An agent's chat (iOS only): the placeholder names who reads it.
        public static func reply(to name: String) -> String { L.native_composer_reply(name: name) }

        /// The full-screen editor (iOS only, as Telegram's input expands):
        /// the button at the text's top right once it is past the lines the
        /// card shows, and the one that puts the text back in the card.
        public static var expandEditor: String { L.native_composer_expandEditor }
        public static var collapseEditor: String { L.native_composer_collapseEditor }
        /// The compact card's button for the chips (iOS only, for a phone
        /// held sideways with the keyboard up).
        public static var options: String { L.native_composer_options }
        /// The switch between the full card and the one-row card, where the
        /// person picks (iOS only, an iPad or an iPhone Duo): the full
        /// card's button, and the options menu's row back.
        public static var oneRow: String { L.native_composer_oneRow }
        public static var fullComposer: String { L.native_composer_fullComposer }

        /// AgentInput.tsx `t('agentInput.permissionMode.title')`: the chip's
        /// label and its menu's heading.
        public static var permissionModeTitle: String { L.agentInput_permissionMode_title }
        /// AgentInput.tsx `t('agentInput.codexPermissionMode.title')`.
        public static var codexPermissionModeTitle: String { L.agentInput_codexPermissionMode_title }
        /// AgentInput.tsx `t('agentInput.geminiPermissionMode.title')`.
        public static var geminiPermissionModeTitle: String { L.agentInput_geminiPermissionMode_title }
        /// AgentInput.tsx `t('agentInput.model.title')`.
        public static var modelTitle: String { L.agentInput_model_title }
        /// AgentInput.tsx `{t('agentInput.model.configureInCli')}`.
        public static var configureModelsInCli: String { L.agentInput_model_configureInCli }
        /// AgentInput.tsx `t('agentInput.effort.title')`.
        public static var effortTitle: String { L.agentInput_effort_title }

        /// AgentInput.tsx `t('agentInput.context.detailContext', { used, total })`.
        public static func detailContext(used: String, total: String) -> String { L.agentInput_context_detailContext(used: used, total: total) }
        /// AgentInput.tsx `t('agentInput.context.percentContext', { percent })`.
        public static func percentContext(_ percent: Int) -> String { L.agentInput_context_percentContext(percent: percent) }
        /// AgentInput.tsx `t('agentInput.context.percentWeek', { percent })`.
        public static func percentWeek(_ percent: Int) -> String { L.agentInput_context_percentWeek(percent: percent) }
        /// AgentInput.tsx `t('agentInput.usagePopup.session')`.
        public static var usageSession: String { L.agentInput_usagePopup_session }
        /// AgentInput.tsx `t('agentInput.usagePopup.week')`.
        public static var usageWeek: String { L.agentInput_usagePopup_week }
        /// AgentInput.tsx `t('agentInput.usagePopup.resets', { time })`.
        public static func usageResets(_ time: String) -> String { L.agentInput_usagePopup_resets(time: time) }

        /// AgentInputSuggestionView.tsx `t('agentInput.suggestion.fileLabel')`.
        public static var fileLabel: String { L.agentInput_suggestion_fileLabel }
        /// AgentInputSuggestionView.tsx `t('agentInput.suggestion.folderLabel')`.
        public static var folderLabel: String { L.agentInput_suggestion_folderLabel }

        /// sessionUtils.ts `t('status.permissionRequired')`.
        public static var permissionRequired: String { L.status_permissionRequired }
        /// sessionUtils.ts `t('status.inputRequired')`.
        public static var inputRequired: String { L.status_inputRequired }
        /// sessionUtils.ts `t('status.online')`.
        public static var online: String { L.status_online }
        /// sessionUtils.ts `t('status.lastSeen', { time })`.
        public static func lastSeen(_ time: String) -> String { L.status_lastSeen(time: time) }
        /// sessionUtils.ts `formatLastSeen`: `t('time.justNow')`.
        public static var justNow: String { L.time_justNow }
        /// sessionUtils.ts `formatLastSeen`: `t('time.minutesAgo', { count })`.
        public static func minutesAgo(_ count: Int) -> String { L.time_minutesAgo(count: count) }
        /// sessionUtils.ts `formatLastSeen`: `t('time.hoursAgo', { count })`.
        public static func hoursAgo(_ count: Int) -> String { L.time_hoursAgo(count: count) }
        /// sessionUtils.ts `formatLastSeen`: `t('sessionHistory.daysAgo', { count })`.
        public static func daysAgo(_ count: Int) -> String { L.sessionHistory_daysAgo(count: count) }

        /// AgentInput.tsx `accessibilityLabel={t('settings.title')}`: the
        /// wide composer's gear.
        public static var settingsTitle: String { L.settings_title }

        /// AgentInput.tsx `accessibilityLabel="Add photo"`, a literal.
        public static var addPhoto: String { L.native_composer_addPhoto }
        /// AgentInput.tsx `accessibilityLabel={shouldShowStopButton ? 'Stop' … : 'Send'}`, literals.
        public static var stop: String { L.native_composer_stop }
        public static var send: String { L.native_composer_send }
    }

    /// en.ts `imageUpload`: useImagePicker.ts's alerts, and sync.ts's
    /// "Images Not Supported" and "Upload Failed".
    public enum ImageUpload {
        public static var chooseFromLibrary: String { L.imageUpload_chooseFromLibrary }
        public static var permissionTitle: String { L.imageUpload_permissionTitle }
        public static var permissionMessage: String { L.imageUpload_permissionMessage }
        public static var limitTitle: String { L.imageUpload_limitTitle }
        public static func limitMessage(_ max: Int) -> String { L.imageUpload_limitMessage(max: max) }
        public static var fileTooLargeTitle: String { L.imageUpload_fileTooLargeTitle }
        public static func fileTooLargeMessage(name: String, maxMb: Int) -> String { L.imageUpload_fileTooLargeMessage(name: name, maxMb: maxMb) }
        public static func filesAtMost(maxMb: Int) -> String { L.imageUpload_filesAtMost(maxMb: maxMb) }
        public static func photosAtMost(maxMb: Int) -> String { L.imageUpload_photosAtMost(maxMb: maxMb) }
        public static var uploadFailedTitle: String { L.imageUpload_uploadFailedTitle }
        public static func uploadFailedMessage(_ count: Int) -> String { L.imageUpload_uploadFailedMessage(count: count) }
        public static var notSupportedTitle: String { L.imageUpload_notSupportedTitle }
        public static var notSupportedMessage: String { L.imageUpload_notSupportedMessage }
        public static var nothingToPasteTitle: String { L.imageUpload_nothingToPasteTitle }
        public static var nothingToPasteMessage: String { L.imageUpload_nothingToPasteMessage }
    }
}
