import Foundation
import HappyCore

// A Happy Cloud server's instructions and security policy, in its settings.
extension Strings {
    enum PolicyDocuments {
        static func title(_ document: PolicyDocument) -> String {
            document == .instructions ? L.native_policyDocuments_title : L.native_policyDocuments_title_2
        }
        static func about(_ document: PolicyDocument) -> String {
            document == .instructions
                ? L.native_policyDocuments_about
                : L.native_policyDocuments_about_2
        }
        static var ownersOnly: String { L.native_policyDocuments_ownersOnly }
        static var empty: String { L.native_policyDocuments_empty }
        static var save: String { L.native_policyDocuments_save }
        static var loading: String { L.native_policyDocuments_loading }
        static var loadFailed: String { L.native_policyDocuments_loadFailed }
        static var tryAgain: String { L.native_policyDocuments_tryAgain }
        static var saveFailed: String { L.native_policyDocuments_saveFailed }
        static var notAllowed: String { L.native_policyDocuments_notAllowed }
        static func tooLong(_ limit: Int) -> String { L.native_policyDocuments_tooLong(limit: limit / 1024) }
        static var discardTitle: String { L.native_policyDocuments_discardTitle }
        static var discard: String { L.native_policyDocuments_discard }
        static var keepEditing: String { L.native_policyDocuments_keepEditing }
    }
}
