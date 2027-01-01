import Foundation
import HappyCore

extension Strings {
    /// Sharing a Space or an automaton with people (`Shares`). Not in
    /// happy-app's catalogs: every language's are in
    /// `TranslationCatalog.nativeSources` (`sharesSources`).
    enum Shares {

        /// Every Share menu's last item: the system share sheet with the link.
        static var share: String { L.native_shares_share }
        /// Share's sheet's title, naming what it shares.
        static func shareNamed(_ name: String) -> String { L.native_shares_shareNamed(name: name) }
        /// A held photo's, recording's or file's: the file itself, by the system's sheet.
        static var shareFile: String { L.native_shares_shareFile }
        /// A Space's or an automaton's item that opens the people picker.
        static var access: String { L.native_shares_access }
        /// The system share sheet with the item's link.
        static var shareLink: String { L.native_shares_shareLink }
        /// Every Share sheet's: the link copied, and the chat picker that
        /// opens one chat with the link in its composer.
        static var copyLink: String { L.native_shares_copyLink }
        static var sendTo: String { L.native_shares_sendTo }
        /// What a message's link is called where it is shared.
        static func messageIn(_ name: String) -> String { L.native_happyCards_messageIn(name: name) }
        /// A vault file's link whose file is gone, or never was the reader's.
        static var fileGoneTitle: String { L.native_shares_fileGoneTitle }
        static var fileGone: String { L.native_shares_fileGone }
        /// The picker's title.
        static var title: String { L.native_shares_title }
        /// The picker's button that shares.
        static var send: String { L.native_shares_send }
        /// A folder's and a private document's sheets.
        static var shareFolder: String { L.native_shares_shareFolder }
        static var shareDocument: String { L.native_shares_shareDocument }
        static var peopleWithAccess: String { L.native_shares_peopleWithAccess }
        static var everyoneHasIt: String { L.native_shares_everyoneHasIt }
        /// Under the people a private document may be shared with.
        static var documentNote: String { L.native_shares_documentNote }
        static var people: String { L.native_shares_people }
        static var search: String { L.native_shares_search }
        static var message: String { L.native_shares_message }
        static var messagePlaceholder: String { L.native_shares_messagePlaceholder }
        static var messageNone: String { L.native_shares_messageNone }
        static var loading: String { L.native_shares_loading }
        static var empty: String { L.native_shares_empty }
        static var noMatches: String { L.native_shares_noMatches }
        static var failedTitle: String { L.native_shares_failedTitle }
        static var notAllowed: String { L.native_shares_notAllowed }
        static var notVisible: String { L.native_shares_notVisible }
        static var badPeople: String { L.native_shares_badPeople }
        static func tooMany(_ count: Int) -> String { L.native_shares_tooMany(count: count) }
        static var failed: String { L.native_shares_failed }
        /// A shared row's line, while it is new.
        static func sharedBy(_ name: String?) -> String {
            guard let name, !name.isEmpty else { return L.native_shares_sharedWithYou }
            return L.native_shares_sharedBy(name: name)
        }
        /// What a share's confirmation says.
        static func shared(_ count: Int) -> String {
            return L.native_shares_shared(count: count)
        }

        static func failure(_ failure: HappyCore.Shares.Failure) -> String {
            switch failure {
            case .notAllowed: notAllowed
            case .notVisible: notVisible
            case .badPeople: badPeople
            case .tooMany: tooMany(HappyCore.Shares.maxPeople)
            case .other: failed
            }
        }
    }
}
