import Foundation
import HappyCore

extension Strings {
    /// The team's Happy credits ran out in a conversation, and adding more.
    enum Credit {
        static var add: String { L.native_credit_add }
        static var askOwner: String { L.native_credit_askOwner }
        /// What the failure card says after its reason; nil: nothing more is known.
        static func guidance(_ credit: TeamCredit) -> String? {
            switch credit {
            case .unknown: nil
            case .askOwner: askOwner
            case .spent: L.native_credit_addToContinue
            case .capped: L.native_credit_capped
            case .available: L.native_credit_available
            }
        }
        static var confirming: String { L.native_credit_confirming }
        static var unconfirmed: String { L.native_credit_unconfirmed }
    }
}
