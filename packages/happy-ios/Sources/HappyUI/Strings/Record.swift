import Foundation

/// The microphone button and its recording screen (`RecordButton`). New
/// with the native apps: happy-app has no such button, so nothing here is in
/// en.ts. The words are Telegram's.
extension Strings {
    enum Record {
        /// VoiceOver for the button.
        static var dictate: String { L.native_record_dictate }
        static var dictateHint: String { L.native_record_dictateHint }
        static var slideToCancel: String { L.native_record_slideToCancel }
        static var cancel: String { L.native_record_cancel }
        static var send: String { L.native_record_send }
        /// The locked pill: stop, and have the words as a draft.
        static var stop: String { L.native_record_stop }
        /// Settings › Agents: whether a task started from home's
        /// microphone opens.
        static var opensTask: String { L.native_record_opensTask }
        static var opensTaskFooter: String { L.native_record_opensTaskFooter }
        /// Settings › Agents: whether a recording listens in two languages.
        static var multilingual: String { L.native_record_multilingual }
        static var multilingualFooter: String { L.native_record_multilingualFooter }
        static var lock: String { L.native_record_lock }
        static var microphoneTitle: String { L.native_record_microphoneTitle }
        static var microphoneMessage: String { L.native_record_microphoneMessage }
        static var speechTitle: String { L.native_record_speechTitle }
        static var speechMessage: String { L.native_record_speechMessage }
        static var unavailableTitle: String { L.native_record_unavailableTitle }
        static var unavailableMessage: String { L.native_record_unavailableMessage }
        static var nothingHeard: String { L.native_record_nothingHeard }
        static var openSettings: String { L.native_record_openSettings }
    }
}
