import Foundation

// Happy Cloud's waitlist, after signing in, in Kirill's own voice: the
// account is asked to join it instead of starting onboarding, then told who
// will write, and where. English only, as the welcome's are.
extension Strings {
    enum CloudWaitlist {
        /// Under the picture: who is speaking.
        static let signature = "Kirill, cofounder"
        static let title = "Thanks for signing up"
        static let body = "Happy Cloud is in beta, and I’m personally onboarding every early team. Join the waitlist and I’ll reach out soon."
        static let join = "Join waitlist"
        static let reach = "You can always reach me directly: @bra1n_dump"

        static let joinedTitle = "You’re on the waitlist"
        /// After joining: thanks, by name where the account has one, and the
        /// address the email goes to where it is known.
        static func joinedBody(name: String?, email: String?) -> String {
            let thanks = name.map { $0.trimmingCharacters(in: .whitespaces) }.flatMap { $0.isEmpty ? nil : $0 }
                .map { "Thanks, \($0.split(separator: " ").first.map(String.init) ?? $0)." } ?? "Thank you."
            guard let email, !email.isEmpty else { return "\(thanks) I’ll email you as soon as it’s your turn." }
            return "\(thanks) I’ll email you at \(email) as soon as it’s your turn."
        }
        static let done = "Done"
        static let dm = "Can’t wait? DM me: @bra1n_dump"

        static let joinFailed = "Couldn’t join the waitlist. Try again."
        static let x = URL(string: "https://x.com/bra1n_dump")!
    }
}
