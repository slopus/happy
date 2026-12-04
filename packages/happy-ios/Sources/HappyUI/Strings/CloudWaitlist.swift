import Foundation
import HappyCore

// Happy Cloud's waitlist (happy-desktop's, word for word): Join waitlist on
// the welcome, Reserve your team handle for an account on no server, and
// You're on the waitlist after it, or for a server that hasn't let the
// account in yet. English only, as the rest of Happy Cloud's are.
extension Strings {
    enum CloudWaitlist {
        /// The welcome's one action before the sign-in, in Apple's place.
        static let join = "Join waitlist"
        /// Quiet, under Join waitlist.
        static let joinNote = "Reserve your team’s handle. We’ll email you as soon as there’s room."

        /// An account on no server yet: its team's handle, kept for it.
        static let reserveTitle = "Reserve your team handle"
        static let reserveMessage = "Pick the handle your team will use. We’ll hold it for you while you’re on the waitlist."
        static let reserveAction = "Reserve my team’s handle"

        /// After reserving, and a server that hasn't let the account in.
        static let title = "You’re on the waitlist"
        /// Who writes, and to where: the account's email, drawn bold
        /// (`email(in:)`); without one known, the sentence without it.
        static func body(email: String?) -> String {
            guard let email, !email.isEmpty else { return "Kirill, Happy’s cofounder, will email you as soon as there’s room for your team." }
            return "Kirill, Happy’s cofounder, will email you at \(email) as soon as there’s room for your team."
        }
        /// The handle's card under it.
        static let reserved = "Reserved for your team"
        /// Closes the flow after reserving.
        static let done = "Done"
    }
}
