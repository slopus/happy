import Foundation
import HappyCore

// The account and ledger retain desktop’s wording. The page title matches
// the cancellation instructions in the native subscription translations.
extension Strings {
    enum Billing {
        static var title: String { Strings.ServerSubscriptions.billing }
        static var loading: String { L.native_billing_loading }
        static var loadFailed: String { L.native_billing_loadFailed }
        static var stale: String { L.native_billing_stale }
        static var refused: String { L.native_billing_refused }

        static var credit: String { L.native_billing_credit }
        static var balance: String { L.native_billing_balance }
        static var noCredit: String { L.native_billing_noCredit }
        static func available(_ amount: String) -> String { L.native_billing_available(amount: amount) }
        static func availableHeld(_ available: String, _ held: String) -> String { L.native_billing_availableHeld(available: available, held: held) }
        static func pending(_ amount: String) -> String { L.native_billing_pending(amount: amount) }

        static var cap: String { L.native_billing_cap }
        static var capRow: String { L.native_billing_capRow }
        static var noCap: String { L.native_billing_noCap }
        static func spentOf(_ spent: String, _ limit: String) -> String { L.native_billing_spentOf(spent: spent, limit: limit) }
        static func spent(_ spent: String) -> String { L.native_billing_spent(spent: spent) }

        static var activity: String { L.native_billing_activity }
        static var nothingYet: String { L.native_billing_nothingYet }
        static var showOlder: String { L.native_billing_showOlder }
        static func balanceAfter(_ amount: String) -> String { L.native_billing_balanceAfter(amount: amount) }
        static var topUp: String { L.native_billing_topUp }
        static var charge: String { L.native_billing_charge }
        static var refund: String { L.native_billing_refund }
        static var adjustment: String { L.native_billing_adjustment }
        static var entry: String { L.native_billing_entry }
        static let stripe = "Stripe"
        static var operatorName: String { L.native_billing_operatorName }
        static var anAgent: String { L.native_billing_anAgent }
        static var aMember: String { L.native_billing_aMember }
        static var failed: String { L.native_billing_failed }
    }
}
