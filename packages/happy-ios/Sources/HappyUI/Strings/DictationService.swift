import Foundation
import HappyCore

/// Settings › Agents › Dictation and the microphone's wait for a
/// transcription service. New with the native apps: the words are in
/// Localization/*.json.
extension Strings {
    enum DictationService {
        /// Settings › Agents: the row, and the page it opens.
        static var title: String { L.native_dictation_title }
        static var onDevice: String { L.native_dictation_onDevice }
        static var service: String { L.native_dictation_service }
        static var footer: String { L.native_dictation_footer }
        static var backend: String { L.native_dictation_backend }
        static var url: String { L.native_dictation_url }
        static var urlNotSet: String { L.native_dictation_urlNotSet }
        static var urlPlaceholder: String { "https://transcribe.example.com" }
        static var urlMessage: String { L.native_dictation_urlMessage }
        static var urlInvalid: String { L.native_dictation_urlInvalid }
        static var model: String { L.native_dictation_model }
        static var modelOther: String { L.native_dictation_modelOther }
        static var modelsNeedURL: String { L.native_dictation_modelsNeedURL }
        static var modelsLoading: String { L.native_dictation_modelsLoading }
        static var modelsEmpty: String { L.native_dictation_modelsEmpty }
        static var modelUnlisted: String { L.native_dictation_modelUnlisted }
        static var modelWarning: String { L.native_dictation_modelWarning }
        static var testUnlisted: String { L.native_dictation_testUnlisted }
        static func modelsFailure(_ error: TranscriptionFailure) -> String {
            switch error {
            case .unauthorized: L.native_dictation_modelsUnauthorized
            case .rejected(404): L.native_dictation_modelsNotFound
            case .timedOut: L.native_dictation_modelsTimedOut
            case .malformed: L.native_dictation_modelsMalformed
            default: L.native_dictation_modelsFailed
            }
        }
        static var modelMessage: String { L.native_dictation_modelMessage }
        static var key: String { L.native_dictation_key }
        static var keySet: String { L.native_dictation_keySet }
        static var keyNotSet: String { L.native_dictation_keyNotSet }
        static var keyMessage: String { L.native_dictation_keyMessage }
        static var keyRemove: String { L.native_dictation_keyRemove }
        static var keyFailed: String { L.native_dictation_keyFailed }
        static var test: String { L.native_dictation_test }
        static var testing: String { L.native_dictation_testing }
        static var testOK: String { L.native_dictation_testOK }
        static var testWorks: String { L.native_dictation_testWorks }
        static var testFailed: String { L.native_dictation_testFailed }
        static var testOutdated: String { L.native_dictation_testOutdated }
        static var serviceFooter: String { L.native_dictation_serviceFooter }
        static var sendsRightAway: String { L.native_dictation_sendsRightAway }
        /// The microphone's VoiceOver hint when a service's words come as a draft.
        static var dictateToDraftHint: String { L.native_dictation_dictateToDraftHint }
        /// The locked button then: it ends the recording, the words come as a draft.
        static var finishToDraft: String { L.native_dictation_finishToDraft }
        static var sendsFooter: String { L.native_dictation_sendsFooter }
        static var needsURL: String { L.native_dictation_needsURL }
        static var save: String { L.native_dictation_save }

        /// The composer's placeholder while the service works.
        static var transcribing: String { L.native_dictation_transcribing }
        /// VoiceOver for the microphone meanwhile: a tap cancels.
        static var cancelTranscribing: String { L.native_dictation_cancelTranscribing }
        static var cancelTranscribingHint: String { L.native_dictation_cancelTranscribingHint }
        static var failedTitle: String { L.native_dictation_failedTitle }
        /// The same recording to the service once more.
        static var retryService: String { L.native_dictation_retryService }
        static var retryOnDevice: String { L.native_dictation_retryOnDevice }
        static var discard: String { L.native_dictation_discard }
        static var recordingFailed: String { L.native_dictation_recordingFailed }

        static func failure(_ failure: TranscriptionFailure) -> String {
            switch failure {
            case .unreachable: L.native_dictation_unreachable
            case .timedOut: L.native_dictation_timedOut
            case .unauthorized: L.native_dictation_unauthorized
            case .tooLarge: L.native_dictation_tooLarge
            case .serverError(let status): L.native_dictation_serverError(status: "\(status)")
            // Often not the service at all: a server name that leads
            // elsewhere while the VPN it needs is off.
            case .rejected(404): L.native_dictation_notFound
            case .rejected(let status): L.native_dictation_rejected(status: "\(status)")
            case .malformed: L.native_dictation_malformed
            case .cancelled: L.native_dictation_cancelled
            }
        }
    }
}
