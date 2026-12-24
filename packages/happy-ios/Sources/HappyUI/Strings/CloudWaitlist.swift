import Foundation

// Happy Cloud's waitlist, in Create your server's place for an account
// with no server, in Kirill's own voice: reserve the first server's
// handle, which joins the waitlist. Android's words
// (`cloud_account_waitlist_*`). English only, as the welcome's are.
extension Strings {
    enum CloudWaitlist {
        static var title: String { L.native_cloudWaitlist_title }
        /// His note, one paragraph, where the address isn't known.
        static var body: String { L.native_cloudWaitlist_body }
        /// His note with the address in bold; never the person's name.
        static func contact(_ email: String) -> String {
            L.native_cloudWaitlist_contact(email: email)
        }
        /// Right under his note, beside the picture: who is speaking.
        static var signature: String { L.native_cloudWaitlist_signature }
        static var join: String { L.native_cloudWaitlist_join }

        /// Joined: the handle held.
        static var joinedTitle: String { L.native_cloudWaitlist_joinedTitle }
        /// At the locked field's end once joined, before the green check.
        static var secured: String { L.native_cloudWaitlist_secured }
        /// Joined, under the field, over Email me, X and Discord.
        static var offer: String { L.native_cloudWaitlist_offer }
        static var email: String { L.native_cloudWaitlist_email }
        /// Where Email me writes to.
        static let kirillEmail = "kirill@happy.engineering" // TODO: confirm address with Kirill
        /// Email me's subject and body, `handle` with its `@`; the body ends
        /// where the person writes on.
        static func mailSubject(_ handle: String) -> String { L.native_cloudWaitlist_mailSubject(handle: handle) }
        static func mailBody(_ handle: String) -> String {
            L.native_cloudWaitlist_mailBody(handle: handle)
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
        /// The joined action, which opens Start's Pair my computer.
        static var pair: String { L.native_cloudWaitlist_pair }

        // What the name check says under the field, `handle` with its `@`.
        static func checking(_ handle: String) -> String { L.native_cloudWaitlist_checking(handle: handle) }
        static func available(_ handle: String) -> String { L.native_cloudWaitlist_available(handle: handle) }
        static func taken(_ handle: String) -> String { L.native_cloudWaitlist_taken(handle: handle) }
        static func unavailable(_ handle: String) -> String { L.native_cloudWaitlist_unavailable(handle: handle) }
        static var rules: String { L.native_cloudWaitlist_rules }
        static func checkFailed(_ handle: String) -> String { L.native_cloudWaitlist_checkFailed(handle: handle) }

        static func joinFailed(_ handle: String) -> String { L.native_cloudWaitlist_joinFailed(handle: handle) }

        static var xLabel: String { L.native_cloudWaitlist_xLabel }
        static var discordLabel: String { L.native_cloudWaitlist_discordLabel }
        static let x = URL(string: "https://x.com/bra1n_dump")!
        static let discord = URL(string: "https://discord.gg/fX9WBAhyfD")!
    }
}

extension Strings.AccountSwitcher {
    /// A waitlisted Happy Cloud server's row, under its `@handle`. Android's
    /// word too.
    static var waitlist: String { L.native_accountSwitcher_waitlist }
}
