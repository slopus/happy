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
        /// The theme picker's pill, naming the look tried.
        static func useTheme(_ name: String) -> String { "Use \(name)" }
        static let tryAgain = "Try again"
        /// A server in Your servers whose chat is still open.
        static let listedTitle = "New server"
        static let listedSubtitle = "Finish setting it up"

        /// Under an answer that hasn't reached the server after a few tries.
        static let reconnecting = "Reconnecting…"
        /// The phone couldn't sign in to the server a setup step is done on; it keeps trying.
        static let notJoined = "Couldn’t connect to your server for this step. Trying again…"
        /// The agent hasn't moved on for much longer than it takes.
        static let stalled = "This is taking longer than it should."

        static func problem(_ problem: OnboardingChatState.Problem) -> String {
            let reason: OnboardingChatState.Reason
            let what: String
            switch problem {
            case .read(let r): (reason, what) = (r, "The chat couldn’t be loaded.")
            case .send(let r): (reason, what) = (r, "Your answer wasn’t taken.")
            case .complete(let r): (reason, what) = (r, "Your server couldn’t be set up.")
            }
            switch reason {
            case .unknownMessage: return "\(what) The chat moved on; answer its latest message."
            case .invalidAnswer(let message?): return "\(what) \(message)"
            case .invalidAnswer(nil): return "\(what) Try a different answer."
            case .tooLong: return "That’s too long for one message. Try something shorter."
            case .tooMany: return "This chat has taken all the messages it can."
            case .notCompletable: return "The chat isn’t finished yet."
            case .unreadable: return "\(what) The app couldn’t read Happy Cloud’s answer. Updating the app may help."
            case .refused(let message?): return "\(what) \(message)"
            case .refused(nil): return what
            }
        }
    }
}
