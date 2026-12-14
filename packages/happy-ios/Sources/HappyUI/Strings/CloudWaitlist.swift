import Foundation

// Happy Cloud's waitlist, in Create your server's place for an account
// with no server, in Kirill's own voice: reserve the first server's
// handle, which joins the waitlist. Android's words
// (`cloud_account_waitlist_*`). English only, as the welcome's are.
extension Strings {
    enum CloudWaitlist {
        static let title = "Reserve server handle"
        /// His note, one paragraph, where the address isn't known.
        static let body = "Happy Cloud is in beta, and I’m onboarding teams one at a time. Reserve your handle and I’ll hold it until it’s your turn."
        /// His note with the address in bold; never the person's name.
        static func contact(_ email: String) -> String {
            "Happy Cloud is in beta, and I’m onboarding teams one at a time. Reserve your handle and I’ll email you at \(email) when it’s your turn."
        }
        /// Right under his note, beside the picture: who is speaking.
        static let signature = "Kirill, Happy co-founder"
        static let join = "Reserve and join waitlist"

        /// Joined: the handle held.
        static let joinedTitle = "You’re on the waitlist!"
        /// At the locked field's end once joined, before the green check.
        static let secured = "Secured"
        /// Joined, under the field, over Email me, X and Discord.
        static let offer = "Don’t want to wait your turn? Just message me :D"
        static let email = "Email me"
        /// Where Email me writes to.
        static let kirillEmail = "kirill@happy.engineering" // TODO: confirm address with Kirill
        /// Email me's subject and body, `handle` with its `@`; the body ends
        /// where the person writes on.
        static func mailSubject(_ handle: String) -> String { "Let me in: \(handle)" }
        static func mailBody(_ handle: String) -> String {
            "Hey Kirill, I reserved \(handle) and would love to get in early. Here’s what I’d use Happy Cloud for: "
        }
        /// Email me's `mailto:`, prefilled, percent-encoded (a space as
        /// %20, never +).
        static func mail(_ handle: String) -> URL {
            var mail = URLComponents()
            mail.scheme = "mailto"
            mail.path = kirillEmail
            mail.queryItems = [URLQueryItem(name: "subject", value: mailSubject(handle)), URLQueryItem(name: "body", value: mailBody(handle))]
            return mail.url!
        }
        /// The joined action, which opens Start's Pair self hosted agent.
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
