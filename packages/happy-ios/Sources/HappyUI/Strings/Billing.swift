import Foundation
import HappyCore

// Settings › Billing, in desktop's words (`HappyAgentPaymentsSettings`).
// happy-app has no such page, so en.ts has none; they stay English in
// every language, as a server's push words do (`Strings.CloudPush`).
extension Strings {
    enum Billing {
        static let title = "Billing"
        static let loading = "Reading billing…"
        static let loadFailed = "Couldn’t read billing. Tap to retry."
        static let stale = "Billing may be out of date."
        static let testMode = "Test mode"
        static let testModeFooter = "Stripe is in test mode, so no real money moves. Use a Stripe test card."
        static let unavailable = "Payments are off on this server for now. Your balance is shown as it stands."

        static let credit = "Credit"
        static let balance = "Balance"
        static let noCredit = "No credit yet"
        static func available(_ amount: String) -> String { "\(amount) available" }
        static func availableHeld(_ available: String, _ held: String) -> String { "\(available) available · \(held) held for work under way" }
        static func pending(_ amount: String) -> String { "\(amount) on its way from Stripe" }
        static let amount = "Amount"
        static let other = "Other…"
        static let otherTitle = "Add credit"
        static func otherMessage(_ min: String, _ max: String) -> String { "From \(min) to \(max)." }
        static let addCredit = "Add credit"
        static let creditFooter = "Paid through Stripe, which opens in your browser. Agents spend from this credit. No card on file is needed."
        static func outOfRange(_ min: String, _ max: String) -> String { "A top-up is from \(min) to \(max)." }

        static let paymentMethod = "Payment method"
        static let nothingOnFile = "Nothing on file yet"
        static let addCard = "Add card"
        static let replace = "Replace"
        static let methodFooter = "Optional. Stripe keeps the card; the app never sees it. Top-ups are charged to it."
        static let methodNoneFooter = "Optional. A card or Link on file lets you add credit in one step. Stripe keeps it; the app never sees it."
        static let billingHistory = "Billing history"
        static let openStripe = "Open Stripe"
        static let billingHistoryFooter = "Invoices, receipts, and changing or removing the card, on Stripe."

        static let cap = "Monthly spending cap"
        static let capRow = "Cap"
        static let noCap = "No cap"
        static func spentOf(_ spent: String, _ limit: String) -> String { "\(spent) of \(limit) spent this month" }
        static func spent(_ spent: String) -> String { "\(spent) spent this month" }
        static let capFooter = "Agents stop spending for the rest of the month once it is reached."
        static let capPrompt = "Leave it empty for no cap."
        static let capInvalid = "A cap is an amount, or empty for none."
        static let save = "Save"

        static let activity = "Activity"
        static let nothingYet = "Nothing yet"
        static let nothingYetDetail = "Top-ups and what agents spend appear here."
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
        static let noAddress = "The server gave no Stripe address."
    }
}
