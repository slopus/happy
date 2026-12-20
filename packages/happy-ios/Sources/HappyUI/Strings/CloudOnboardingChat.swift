import Foundation
import HappyCore

// Happy Cloud's onboarding chat (happy-cluster docs/onboarding-chat.md).
// English only, as the rest of Happy Cloud's steps are.
extension Strings {
    enum CloudOnboardingChat {
        /// The typing indicator, to VoiceOver.
        static var typing: String { L.native_cloudOnboardingChat_typing }
        static var placeholder: String { L.native_cloudOnboardingChat_placeholder }
        static var send: String { L.native_cloudOnboardingChat_send }
        static var complete: String { L.native_cloudOnboardingChat_complete }
        /// The theme picker's pill, naming the look tried.
        static func useTheme(_ name: String) -> String { L.native_cloudOnboardingChat_useTheme(name: name) }
        static var tryAgain: String { L.native_cloudOnboardingChat_tryAgain }
        /// A server in Your servers whose chat is still open.
        static var listedTitle: String { L.native_cloudOnboardingChat_listedTitle }
        static var listedSubtitle: String { L.native_cloudOnboardingChat_listedSubtitle }

        /// Under an answer that hasn't reached the server after a few tries.
        static var reconnecting: String { L.native_cloudOnboardingChat_reconnecting }
        /// The phone couldn't sign in to the server a setup step is done on; it keeps trying.
        static var notJoined: String { L.native_cloudOnboardingChat_notJoined }
        /// The agent hasn't moved on for much longer than it takes.
        static var stalled: String { L.native_cloudOnboardingChat_stalled }
        /// The agent can't carry on, or the chat can't be reached: over Continue manually.
        static var fallback: String { L.native_cloudOnboardingChat_fallback }
        static var continueManually: String { L.native_cloudOnboardingChat_continueManually }

        static func problem(_ problem: OnboardingChatState.Problem) -> String {
            let reason: OnboardingChatState.Reason
            let what: String
            switch problem {
            case .read(let r): (reason, what) = (r, L.native_cloudOnboardingChat_reason_read)
            case .send(let r): (reason, what) = (r, L.native_cloudOnboardingChat_reason_send)
            case .complete(let r): (reason, what) = (r, L.native_cloudOnboardingChat_reason_complete)
            }
            switch reason {
            case .unknownMessage: return L.native_cloudOnboardingChat_problem_unknownMessage(what: "\(what)")
            case .invalidAnswer(let message?): return "\(what) \(message)"
            case .invalidAnswer(nil): return L.native_cloudOnboardingChat_problem_invalidAnswer(what: "\(what)")
            case .tooLong: return L.native_cloudOnboardingChat_problem_tooLong
            case .tooMany: return L.native_cloudOnboardingChat_problem_tooMany
            case .notCompletable: return L.native_cloudOnboardingChat_problem_notCompletable
            case .unreadable: return L.native_cloudOnboardingChat_problem_unreadable(what: "\(what)")
            case .refused(let message?): return "\(what) \(message)"
            case .refused(nil): return what
            }
        }
    }
}
