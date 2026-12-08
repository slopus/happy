import Foundation
import HappyCore

// Settings › Billing, read-only, in desktop's words (`HappyAgentPaymentsSettings`).
// happy-app has no such page, so en.ts has none; they stay English in
// every language, as a server's push words do (`Strings.CloudPush`).
extension Strings {
    enum Billing {
        static let title = "Billing"
        static let loading = "Reading billing…"
        static let loadFailed = "Couldn’t read billing. Tap to retry."
        static let stale = "Billing may be out of date."
        static let refused = "You can’t see billing on this server."

        static let credit = "Credit"
        static let balance = "Balance"
        static let noCredit = "No credit yet"
        static func available(_ amount: String) -> String { "\(amount) available" }
        static func availableHeld(_ available: String, _ held: String) -> String { "\(available) available · \(held) held for work under way" }
        static func pending(_ amount: String) -> String { "\(amount) pending" }

        static let cap = "Monthly spending cap"
        static let capRow = "Cap"
        static let noCap = "No cap"
        static func spentOf(_ spent: String, _ limit: String) -> String { "\(spent) of \(limit) spent this month" }
        static func spent(_ spent: String) -> String { "\(spent) spent this month" }

        static let activity = "Activity"
        static let nothingYet = "Nothing yet"
        static let showOlder = "Show older"
        static func balanceAfter(_ amount: String) -> String { "Balance \(amount)" }
        static let topUp = "Top-up"
        static let charge = "Agent work"
        static let refund = "Refund"
        static let adjustment = "Adjustment"
        static let entry = "Ledger entry"
        static let stripe = "Stripe"
        static let operatorName = "Operator"
        static let anAgent = "An agent"
        static let aMember = "A member"
        static let failed = "That didn’t go through"
    }
}
