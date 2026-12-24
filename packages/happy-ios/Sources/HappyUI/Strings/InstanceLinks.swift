import Foundation

// Instance links (`happy://<instanceId>/…`) have no screen in happy-app;
// these are this app's own, the unknown-instance one in the edge SSO
// contract's words.
extension Strings {
    enum InstanceLinks {
        static var unknownTitle: String { L.native_instanceLinks_unknownTitle }
        static var unknown: String { L.native_instanceLinks_unknown }
        /// A Happy Cloud server's web link, `@acme`'s, on a phone not signed in to it.
        static func unknownServer(_ handle: String) -> String {
            L.native_instanceLinks_unknownServer(handle: handle)
        }
        static var signIn: String { L.native_instanceLinks_signIn }
        static var notOpenedTitle: String { L.native_instanceLinks_notOpenedTitle }
        static var notOpened: String { L.native_instanceLinks_notOpened }
        static var copyLink: String { L.native_instanceLinks_copyLink }
        /// Desktop's words: "Copy link to task", "… to artifact".
        static func copyLink(to noun: String) -> String { L.native_instanceLinks_copyLink_2(noun: noun) }
        static var copied: String { L.native_instanceLinks_copied }
        /// A held message's, desktop's words.
        static var copyMessageLink: String { L.native_instanceLinks_copyMessageLink }
    }
}
