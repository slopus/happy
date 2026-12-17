import Foundation
import HappyCore

// Happy Cloud's onboarding chat (happy-cluster docs/onboarding-chat.md).
// English only, as the rest of Happy Cloud's steps are.
extension Strings {
    enum CloudOnboardingChat {
        /// The typing indicator, to VoiceOver.
        static let typing = "Happy is writing"
        static let placeholder = "Message"
        static let send = "Send"
        static let complete = "Complete"
        static let tryAgain = "Try again"
        /// A server in Your servers whose chat is still open.
        static let listedTitle = "New server"
        static let listedSubtitle = "Finish setting it up"

        static func problem(_ problem: OnboardingChatState.Problem) -> String {
            let reason: OnboardingChatState.Reason
            let what: String
            switch problem {
            case .read(let r): (reason, what) = (r, "The chat couldn’t be loaded.")
            case .send(let r): (reason, what) = (r, "Your message wasn’t sent.")
            case .complete(let r): (reason, what) = (r, "Your server couldn’t be set up.")
            }
            switch reason {
            case .unreachable: return "\(what) \(HappyCloud.unreachable)"
            case .tooMany: return "This chat has taken all the messages it can."
            case .notCompletable: return "The chat isn’t finished yet."
            case .message(let message): return "\(what) \(message)"
            }
        }
    }
}
