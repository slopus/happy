import Foundation
import HappyCore

/// Settings › Agents › Dictation and the microphone's wait for a
/// transcription service. New with the native apps: nothing here is in
/// en.ts.
extension Strings {
    enum DictationService {
        /// Settings › Agents: the row, and the page it opens.
        static var title: String { "Dictation" }
        static var onDevice: String { "On this iPhone" }
        static var service: String { "Transcription service" }
        static var footer: String { "On this iPhone, what you say never leaves the phone. A transcription service gets each recording once you stop, and the words come back as text. Nothing is uploaded unless you choose a service here." }
        static var backend: String { "Transcribe" }
        static var url: String { "Server URL" }
        static var urlNotSet: String { "Not set" }
        static var urlPlaceholder: String { "https://transcribe.example.com" }
        static var urlMessage: String { "The base URL of an OpenAI-compatible service. Recordings go to /v1/audio/transcriptions there." }
        static var urlInvalid: String { "Enter an https:// address, or http:// to a device on your local network." }
        static var model: String { "Model" }
        static var modelOther: String { "Other…" }
        static var modelsNeedURL: String { "Set a server URL to see models." }
        static var modelsLoading: String { "Loading models…" }
        static var modelsEmpty: String { "No transcription models listed. Enter a name." }
        static var modelUnlisted: String { "Not listed by the server" }
        static var modelWarning: String { "The server doesn’t list this model. It may use a different model or reject the recording." }
        static var testUnlisted: String { "Model not listed by the server" }
        static func modelsFailure(_ error: TranscriptionFailure) -> String {
            switch error {
            case .unauthorized: "Check the API key to see models."
            case .rejected(404): "No model list here (404). Enter a name."
            case .timedOut: "Model list timed out. Enter a name."
            case .malformed: "Can’t read the model list. Enter a name."
            default: "Can’t fetch models. Enter a name."
            }
        }
        static var modelMessage: String { "The model name the service expects, for example whisper-1." }
        static var key: String { "API key" }
        static var keySet: String { "Set" }
        static var keyNotSet: String { "None" }
        static var keyMessage: String { "Sent as a bearer token. It is kept in this iPhone’s Keychain and never shown again." }
        static var keyRemove: String { "Remove Key" }
        static var keyFailed: String { "The key couldn’t be saved in the Keychain." }
        static var test: String { "Test Connection" }
        static var testing: String { "Testing…" }
        static var testOK: String { "The service answered." }
        static var testWorks: String { "Works" }
        static var testFailed: String { "Failed" }
        static var testOutdated: String { "The settings changed during the test. Test again." }
        static var serviceFooter: String { "Works with any service that offers OpenAI’s audio transcription API, including one you host yourself. If it fails, nothing goes into the chat; you can send the recording again, or try it on this iPhone." }
        static var sendsRightAway: String { "Send Right Away" }
        /// The microphone's VoiceOver hint when a service's words come as a draft.
        static var dictateToDraftHint: String { "Hold to talk, let go to get the words as a draft. Slide left to cancel, up to keep talking hands-free." }
        /// The locked button then: it ends the recording, the words come as a draft.
        static var finishToDraft: String { "Done, as Draft" }
        static var sendsFooter: String { "Off: when you let go, or tap the check while talking hands-free, the service’s words come as a draft to check before you send. On: they’re sent as soon as they’re back, unless the text or pictures in the composer differ from before by then; then everything stays a draft. Stop always leaves a draft, and so does dictating into text already in the composer. Otherwise dictation on this iPhone sends when you let go." }
        static var needsURL: String { "Set the server URL first." }
        static var save: String { "Save" }

        /// The composer's placeholder while the service works.
        static var transcribing: String { "Transcribing…" }
        /// VoiceOver for the microphone meanwhile: a tap cancels.
        static var cancelTranscribing: String { "Cancel transcription" }
        static var cancelTranscribingHint: String { "Tap to stop waiting; the recording is discarded." }
        static var failedTitle: String { "Transcription failed" }
        /// The same recording to the service once more.
        static var retryService: String { "Try Again" }
        static var retryOnDevice: String { "Try on This iPhone" }
        static var discard: String { "Discard" }
        static var recordingFailed: String { "The recording couldn’t be saved, so nothing was sent." }

        static func failure(_ failure: TranscriptionFailure) -> String {
            switch failure {
            case .unreachable: "The transcription service can’t be reached. Check your connection or VPN."
            case .timedOut: "The transcription service took too long to answer."
            case .unauthorized: "The transcription service refused the API key."
            case .tooLarge: "The recording is too long for the transcription service."
            case .serverError(let status): "The transcription service had a problem (\(status))."
            // Often not the service at all: a server name that leads
            // elsewhere while the VPN it needs is off.
            case .rejected(404): "Nothing at this address takes recordings (404). Check the server URL, or whether a VPN the service needs is on."
            case .rejected(let status): "The transcription service refused the recording (\(status))."
            case .malformed: "The transcription service’s answer couldn’t be read."
            case .cancelled: "The transcription was cancelled."
            }
        }
    }
}
