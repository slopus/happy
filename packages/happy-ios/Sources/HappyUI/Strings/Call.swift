import Foundation

/// The agent connection's voice call (`CallBarView`). New with the native
/// apps: happy-app has no such bar, so nothing here is in en.ts.
extension Strings {
    enum Call {
        static var start: String { L.native_call_start }
        static var title: String { "Happy" }
        static var connecting: String { L.native_call_connecting }
        static var muted: String { L.native_call_muted }
        static var mute: String { L.native_call_mute }
        static var unmute: String { L.native_call_unmute }
        static var end: String { L.native_call_end }
        static var close: String { L.native_call_close }
        static var listening: String { L.native_call_listening }
        static var userSpeaking: String { L.native_call_userSpeaking }
        static var agentSpeaking: String { L.native_call_agentSpeaking }
        static var openSettings: String { L.native_call_openSettings }
        static var notSetUp: String { L.native_call_notSetUp }
        static var microphone: String { L.native_call_microphone }
        static var subscription: String { L.native_call_subscription }
        static var limit: String { L.native_call_limit }
        static var authentication: String { L.native_call_authentication }
        static var connection: String { L.native_call_connection }
        // Voice's welcome and its paywall (`CallSheetViewController`).
        static var welcomeTitle: String { L.native_call_welcomeTitle }
        static var micReplay: String { L.native_call_micReplay }
        static var welcomeAsk: String { L.native_call_welcomeAsk }
        static var welcomeAct: String { L.native_call_welcomeAct }
        static var welcomeFree: String { L.native_call_welcomeFree }
        static var startSession: String { L.native_call_startSession }
        static func usedNote(_ when: String) -> String { L.native_call_usedNote(when: when) }
        static var usedNoteLater: String { L.native_call_usedNoteLater }
        static func at(_ time: String, day: String? = nil) -> String { day.map { L.native_call_at(value: "\($0)", time: time) } ?? L.native_call_at_2(time: time) }
        static func on(_ day: String) -> String { L.native_call_on(day: day) }
        static func supportFor(_ price: String) -> String { L.native_call_supportFor(price: price) }
        static var subscribeAllowance: String { L.native_call_subscribeAllowance(voiceHours: "\(Strings.Offer.voiceHours)") }
        static var subscribeSupport: String { L.native_call_subscribeSupport }
        static var subscribe: String { L.native_call_subscribe }
        static var upgradePreviewNote: String { L.native_call_upgradePreviewNote }
        static var upgradePreviewTitle: String { L.native_call_upgradePreviewTitle }
        static var upgradePreviewMessage: String { L.native_call_upgradePreviewMessage }
        static var ok: String { "OK" }
        static var done: String { L.native_call_done }
        static func accessibility(state: String, clock: String?) -> String {
            [L.native_call_accessibility, state, clock].compactMap { $0 }.joined(separator: ", ")
        }
    }
}
