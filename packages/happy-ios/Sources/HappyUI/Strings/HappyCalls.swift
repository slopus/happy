import Foundation

// Happy Calls, in desktop's words (`happy-desktop-ui` HappyCall*). happy-app
// has no calls, so en.ts has none; they stay English in every language, as
// messaging's do.
extension Strings {
    enum HappyCalls {
        static let startCall = "Start call"
        static let joinCall = "Join call"
        static let join = "Join"
        static let leaveCall = "Leave call"
        static let cancelCall = "Cancel call"
        static let startQuestion = "Start a call?"
        static let joinQuestion = "Join the call?"
        static let cancel = "Cancel"
        /// The line said before anyone joins a call.
        static let recordedNotice = "Calls are recorded. Everyone in the call can play it back."
        /// That line's second half, said beside the Recording badge, which says the first.
        static let playbackNotice = "Everyone in the call can play it back."
        static let endsCurrent = "This ends your current call. " + recordedNotice
        static let recording = "Recording"
        static let joining = "Joining…"
        static let ringing = "Ringing…"
        static let connecting = "Connecting…"
        static let reconnecting = "Reconnecting…"
        static let mute = "Mute microphone"
        static let unmute = "Unmute microphone"
        static let microphoneRetry = "Microphone unavailable. Try again"
        static let microphoneUnavailable = "Microphone unavailable"
        static let stillHear = "You can still hear everyone."
        static let tryAgain = "Try again"
        static let openSettings = "Open Settings"
        static let callingYou = "Calling you"
        static func callingYou(in title: String) -> String { "Calling you in \(title)" }
        static let answeringEnds = "Answering ends your current call."
        static let accept = "Accept"
        static let decline = "Decline"
        static let inProgress = "Call in progress"
        static func inProgress(people: Int) -> String { people == 1 ? "Call in progress · 1 person" : "Call in progress · \(people) people" }
        static let joiningEnds = "Joining ends your current call."
        static let youreIn = "You're in this call."
        static let calling = "Calling…"
        static let incoming = "Incoming call"
        static let missed = "Missed call"
        static let declined = "Call declined"
        static let notConnected = "Call didn't connect"
        static let voiceCall = "Voice call"
        static func started(_ time: String) -> String { "Started \(time)" }
        static let saving = "Saving recording…"
        static let preparing = "Preparing recording…"
        static let recordingUnavailable = "Recording unavailable"
        static let play = "Play recording"
        static let pause = "Pause recording"
        static let position = "Recording position"
        static let you = "You"
        /// CallKit's caller where the push named nobody.
        static let someone = "Happy call"

        /// A call's length: "45 s", "12 min", "1 h 5 min".
        static func length(milliseconds: Double) -> String {
            let seconds = max(0, Int((milliseconds / 1000).rounded()))
            if seconds < 60 { return "\(seconds) s" }
            let minutes = Int((Double(seconds) / 60).rounded())
            if minutes < 60 { return "\(minutes) min" }
            let hours = minutes / 60
            let rest = minutes % 60
            return rest == 0 ? "\(hours) h" : "\(hours) h \(rest) min"
        }

        /// A running clock: "00:42", "12:05", "1:02:09".
        static func clock(milliseconds: Double) -> String {
            let total = max(0, Int(milliseconds / 1000))
            let hours = total / 3600, minutes = (total % 3600) / 60, seconds = total % 60
            return hours > 0 ? String(format: "%d:%02d:%02d", hours, minutes, seconds) : String(format: "%02d:%02d", minutes, seconds)
        }
    }
}
