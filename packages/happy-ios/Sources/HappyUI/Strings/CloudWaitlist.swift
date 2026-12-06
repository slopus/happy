import Foundation

// Happy Cloud's waitlist, in Create your server's place for an account
// with no server, in Kirill's own voice: reserve the first server's
// handle, which joins the waitlist. Android's words
// (`cloud_account_waitlist_*`). English only, as the welcome's are.
extension Strings {
    enum CloudWaitlist {
        static let title = "Reserve server handle"
        static let body = "Happy Cloud is in beta, and I’m personally onboarding teams one at a time. Reserve your server’s handle now: it becomes your team’s address, and I’ll hold it for you until your turn."
        /// Beside the picture: who is speaking.
        static let signature = "Kirill, Happy co-founder"
        static let join = "Reserve and join waitlist"
        /// Under the action, with the address in bold; never the person's name.
        static func contact(_ email: String) -> String { "I’ll email \(email) when it’s your turn." }

        // Joined: the handle held, `handle` with its `@`; the address, in
        // bold, moves into his note, which says less where it isn't known.
        static func joinedTitle(_ handle: String) -> String { "You’re on the waitlist and \(handle) is secured!" }
        static func joinedBody(_ handle: String, email: String) -> String {
            "Happy Cloud is in beta, and I’m personally onboarding teams one at a time. I’ll hold \(handle) for you until it’s your turn. When it is, I’ll email you at \(email)."
        }
        static func joinedBodyWithoutEmail(_ handle: String) -> String {
            "Happy Cloud is in beta, and I’m personally onboarding teams one at a time. I’ll hold \(handle) for you until it’s your turn. When it is, I’ll email you."
        }
        /// Over Pair my computer, in the action's place once joined.
        static let local = "Cloud is great, but local Happy ain’t bad either!"
        static let pair = Strings.Start.computerAction

        // What the name check says under the field, `handle` with its `@`.
        static func checking(_ handle: String) -> String { "Checking \(handle)…" }
        static func available(_ handle: String) -> String { "\(handle) is available" }
        static func taken(_ handle: String) -> String { "\(handle) is taken. Try another." }
        static func unavailable(_ handle: String) -> String { "\(handle) isn’t available. Try another." }
        static let rules = "Use 3–32 lowercase letters, digits or hyphens."
        static func checkFailed(_ handle: String) -> String { "Couldn’t check \(handle). Check your connection." }

        static func joinFailed(_ handle: String) -> String { "Couldn’t join the waitlist, so \(handle) isn’t reserved yet. Try again." }

        static let xLabel = "Kirill on X"
        static let discordLabel = "Happy on Discord"
        static let x = URL(string: "https://x.com/bra1n_dump")!
        static let discord = URL(string: "https://discord.gg/fX9WBAhyfD")!
    }
}
