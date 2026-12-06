import Foundation

// Happy Cloud's waitlist, in Create your server's place for an account
// with no server, in Kirill's own voice: reserve the first server's
// handle, which joins the waitlist. Android's words
// (`cloud_account_waitlist_*`). English only, as the welcome's are.
extension Strings {
    enum CloudWaitlist {
        static let title = "Reserve server handle"
        /// His note's first thought; the second (`contact`) follows on a
        /// line of its own.
        static let body = "Happy Cloud is in beta, and I’m onboarding teams one at a time."
        /// Beside the picture: who is speaking.
        static let signature = "Kirill, Happy co-founder :D"
        static let join = "Reserve and join waitlist"
        /// Under `body`, the address in bold; never the person's name.
        static func contact(_ email: String) -> String { "Reserve your handle and I’ll email you at \(email) when it’s your turn." }
        /// Under `body` where the address isn't known.
        static let hold = "Reserve your handle and I’ll hold it until it’s your turn."

        /// Joined: the handle held.
        static let joinedTitle = "You’re on the waitlist!"
        /// Under the field once joined, `handle` with its `@`.
        static func secured(_ handle: String) -> String { "\(handle) is secured" }
        /// Over the joined action, which opens Start's Pair my computer.
        static let local = "Cloud is great, but why wait? Start using Happy on your computer or self-host today!"
        static let pair = "Set up Happy on my machine"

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

extension Strings.AccountSwitcher {
    /// A waitlisted Happy Cloud server's row, under its `@handle`. Android's
    /// word too.
    static let waitlist = "Waitlist"
}
