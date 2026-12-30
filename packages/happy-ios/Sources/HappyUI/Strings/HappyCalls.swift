import Foundation

// Happy Calls, in desktop's words (`happy-desktop-ui` HappyCall*). happy-app
// has no calls, so en.ts has none; they stay English in every language, as
// messaging's do.
extension Strings {
    enum HappyCalls {
        static var startCall: String { L.native_happyCalls_startCall }
        static var joinCall: String { L.native_happyCalls_joinCall }
        static var join: String { L.native_happyCalls_join }
        static var leaveCall: String { L.native_happyCalls_leaveCall }
        static var cancelCall: String { L.native_happyCalls_cancelCall }
        static var startQuestion: String { L.native_happyCalls_startQuestion }
        static var joinQuestion: String { L.native_happyCalls_joinQuestion }
        static var cancel: String { L.native_happyCalls_cancel }
        /// The line said before anyone joins a call.
        static var recordedNotice: String { L.native_happyCalls_recordedNotice }
        /// That line's second half, said beside the Recording badge, which says the first.
        static var playbackNotice: String { L.native_happyCalls_playbackNotice }
        static var endsCurrent: String { L.native_happyCalls_endsCurrent + recordedNotice }
        static var recording: String { L.native_happyCalls_recording }
        static var joining: String { L.native_happyCalls_joining }
        static var ringing: String { L.native_happyCalls_ringing }
        static var connecting: String { L.native_happyCalls_connecting }
        static var reconnecting: String { L.native_happyCalls_reconnecting }
        static var mute: String { L.native_happyCalls_mute }
        static var unmute: String { L.native_happyCalls_unmute }
        static var microphoneRetry: String { L.native_happyCalls_microphoneRetry }
        static var microphoneUnavailable: String { L.native_happyCalls_microphoneUnavailable }
        static var stillHear: String { L.native_happyCalls_stillHear }
        static var tryAgain: String { L.native_happyCalls_tryAgain }
        static var openSettings: String { L.native_happyCalls_openSettings }
        static var callingYou: String { L.native_happyCalls_callingYou }
        static func callingYou(in title: String) -> String { L.native_happyCalls_callingYou_2(title: title) }
        static var answeringEnds: String { L.native_happyCalls_answeringEnds }
        static var accept: String { L.native_happyCalls_accept }
        static var decline: String { L.native_happyCalls_decline }
        static var inProgress: String { L.native_happyCalls_inProgress }
        static func people(_ count: Int) -> String { L.native_happyCalls_people(count: count) }
        static var joiningEnds: String { L.native_happyCalls_joiningEnds }
        static var youreIn: String { L.native_happyCalls_youreIn }
        static var calling: String { L.native_happyCalls_calling }
        static var incoming: String { L.native_happyCalls_incoming }
        static var missed: String { L.native_happyCalls_missed }
        static var declined: String { L.native_happyCalls_declined }
        static var notConnected: String { L.native_happyCalls_notConnected }
        static var voiceCall: String { L.native_happyCalls_voiceCall }
        static func started(_ time: String) -> String { L.native_happyCalls_started(time: time) }
        static var saving: String { L.native_happyCalls_saving }
        static var preparing: String { L.native_happyCalls_preparing }
        static var recordingUnavailable: String { L.native_happyCalls_recordingUnavailable }
        static var callUnavailable: String { L.native_happyCalls_callUnavailable }
        static var deleteCall: String { L.native_happyCalls_deleteCall }
        static var deleteCallBody: String { L.native_happyCalls_deleteCallBody }
        static var play: String { L.native_happyCalls_play }
        static var pause: String { L.native_happyCalls_pause }
        static var position: String { L.native_happyCalls_position }
        static var you: String { L.native_happyCalls_you }
        /// CallKit's caller where the push named nobody.
        static var someone: String { L.native_happyCalls_someone }

        /// A call's length: "45 s", "12 min", "1 h 5 min".
        static func length(milliseconds: Double) -> String {
            let seconds = max(0, Int((milliseconds / 1000).rounded()))
            if seconds < 60 { return L.native_happyCalls_seconds(seconds: seconds) }
            let minutes = Int((Double(seconds) / 60).rounded())
            if minutes < 60 { return L.native_happyCalls_minutes(minutes: minutes) }
            let hours = minutes / 60
            let rest = minutes % 60
            return rest == 0 ? L.native_happyCalls_length(hours: hours) : L.native_happyCalls_length_2(hours: hours, rest: "\(rest)")
        }

        /// A running clock: "00:42", "12:05", "1:02:09".
        static func clock(milliseconds: Double) -> String {
            let total = max(0, Int(milliseconds / 1000))
            let hours = total / 3600, minutes = (total % 3600) / 60, seconds = total % 60
            return hours > 0 ? String(format: "%d:%02d:%02d", hours, minutes, seconds) : String(format: "%02d:%02d", minutes, seconds)
        }
    }
}
