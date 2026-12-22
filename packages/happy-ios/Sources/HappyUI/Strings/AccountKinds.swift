import Foundation
import HappyCore

extension Strings {
    /// The two kinds of account, as everything the person sees names them:
    /// Happy Agent for an agent connection (Happy Protocol V2), Happy CLI for
    /// a Happy account on the relay (the code's `legacy`). The product names
    /// stay as they are in every language; the words around them are in
    /// `TranslationCatalog.nativeSources`. "Legacy" is never shown.
    public enum AccountKind {
        public static let agent = "Happy Agent"
        public static let cli = "Happy CLI"

        /// The kind, then what else says which one it is: "Happy CLI · @steve",
        /// "Happy Agent · Online".
        public static func subtitle(_ kind: String, _ detail: String?) -> String {
            guard let detail, !detail.isEmpty else { return kind }
            return "\(kind) · \(detail)"
        }

        /// One account to VoiceOver: its name and its kind.
        public static func spoken(_ name: String, _ kind: String) -> String {
            name == kind ? name : "\(name), \(kind)"
        }

        public static var addCLIAccount: String { L.native_accountKind_addCLIAccount }
        /// The pairing screen's title.
        public static var connectAgent: String { L.native_accountKind_connectAgent }
        /// The scanner's ⋯: restoring a Happy CLI account from its key.
        public static var restoreCLIAccount: String { L.native_accountKind_restoreCLIAccount }
        /// The scanner's ⋯: the relay server Happy CLI accounts sign in on.
        public static var cliServer: String { L.native_accountKind_cliServer }
        public static var disconnectAgentTitle: String { L.native_accountKind_disconnectAgentTitle }
        public static var signOutCLITitle: String { L.native_accountKind_signOutCLITitle }
        public static var deviceNeedsCLIAccount: String {
            L.native_accountKind_deviceNeedsCLIAccount
        }
        public static var accountNotShareable: String {
            L.native_accountKind_accountNotShareable
        }
        public static var enterLinkMessage: String {
            L.native_accountKind_enterLinkMessage
        }
        /// A page the browser loads through an agent connection.
        public static func agentUnreachable(_ name: String) -> String {
            L.native_accountKind_agentUnreachable(name: name)
        }
        /// Backup & Restore's row: another Happy CLI account beside this one.
        public static var restoreAnotherCLIAccount: String { L.native_accountKind_restoreAnotherCLIAccount }
        public static var restoreAnotherFooter: String {
            L.native_accountKind_restoreAnotherFooter
        }
    }
}
