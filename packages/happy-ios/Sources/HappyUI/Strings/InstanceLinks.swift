import Foundation

// Instance links (`happy://<instanceId>/…`) have no screen in happy-app;
// these are this app's own, the unknown-instance one in the edge SSO
// contract's words.
extension Strings {
    enum InstanceLinks {
        static let unknownTitle = "Can’t Open Link"
        static let unknown = "This link belongs to a Happy server you’re not connected to."
        /// A Happy Cloud server's web link, `@acme`'s, on a phone not signed in to it.
        static func unknownServer(_ handle: String) -> String {
            "This link belongs to \(handle) on Happy Cloud, which you’re not signed in to on this phone."
        }
        static let signIn = "Sign In"
        static let notOpenedTitle = "Can’t Open Link"
        static let notOpened = "This link doesn’t say which Happy server it belongs to, so it can’t be opened from outside Happy."
        static let copyLink = "Copy Link"
        /// Desktop's words: "Copy link to task", "… to artifact".
        static func copyLink(to noun: String) -> String { "Copy link to \(noun)" }
        static let copied = "Link copied"
        /// A held message's, desktop's words.
        static let copyMessageLink = "Copy link"
    }
}
