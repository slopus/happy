import HappyCore

extension Strings {
    enum ServerSubscriptions {
        private static func word(_ key: String, _ english: String) -> String {
            localized("native.subscriptions.\(key)", english)
        }

        private static func word(_ key: String, _ value: String, _ english: String) -> String {
            localized("native.subscriptions.\(key)", ["value": .text(value)], english)
        }

        static var title: String { word("title", "Subscriptions") }
        static var attention: String { word("attention", "Needs attention") }
        static var expired: String { word("expired", "Expired subscriptions") }
        static var empty: String { word("empty", "No subscriptions") }
        static var reading: String { word("reading", "Checking subscriptions…") }
        static var failed: String { word("failed", "Couldn’t load subscriptions. Tap to retry.") }
        static var missing: String { word("missing", "This subscription is no longer listed.") }
        static var unknown: String { word("unknown", "Status unavailable") }
        static func monthly(_ value: String) -> String { word("monthly", value, "\(value) per month") }
        static var noPrice: String { word("noPrice", "Price unavailable") }
        static var approved: String { word("approved", "Last approved price") }
        static func renew(_ value: String) -> String { word("renew", value, "Renews \(value)") }
        static func ends(_ value: String) -> String { word("ends", value, "Ends \(value)") }
        static func ended(_ value: String) -> String { word("ended", value, "Ended \(value)") }
        static func grace(_ value: String) -> String { word("grace", value, "Grace period ends \(value)") }
        static func retryDate(_ value: String) -> String { word("retryDate", value, "Next attempt \(value)") }
        static func paid(_ value: String) -> String { word("paid", value, "Paid through \(value)") }
        static var on: String { word("on", "Auto-renewal on") }
        static var off: String { word("off", "Auto-renewal off") }
        static var consent: String { word("consent", "Approval required") }
        static var credit: String { word("credit", "Not enough credit") }
        static var cap: String { word("cap", "Spending cap reached") }
        static var priceChanged: String { word("priceChanged", "Price changed") }
        static var unavailable: String { word("unavailable", "Service unavailable") }
        static var canceled: String { word("canceled", "Canceled") }
        static var expiredReason: String { word("expiredReason", "Expired") }
        static var released: String { word("released", "Released") }
        static var serverCredit: String { word("serverCredit", "Available credit") }
        static var remaining: String { word("remaining", "Left under the monthly cap") }
        static var manage: String { word("manage", "Manage renewal") }
        static var enable: String { word("enable", "Turn on auto-renewal") }
        static var resume: String { word("resume", "Resume auto-renewal") }
        static var approve: String { word("approve", "Approve renewal") }
        static var cancel: String { word("cancel", "Turn off auto-renewal") }
        static var endNow: String { word("endNow", "End service now") }
        static var retry: String { word("retry", "Retry renewal") }
        static func retryTerms(_ value: String) -> String { word("retryTerms", value, "Happy will schedule another attempt. If it succeeds, \(value) will come from this server’s Happy credits.") }
        static func terms(_ value: String) -> String { word("terms", value, "Happy will deduct \(value) each month from this server’s Happy credits until you cancel in Billing. This covers the base rental only.") }
        static var now: String { word("now", "You may be charged now.") }
        static func starts(_ value: String) -> String { word("starts", value, "First charge on \(value).") }
        static func stop(_ value: String) -> String { word("stop", value, "Service will end on \(value).") }
        static var stopNow: String { word("stopNow", "Service will end immediately, even though the grace period is still open.") }
        static var phoneLoss: String { word("phoneLoss", "You could lose this number permanently.") }
        static var mailLoss: String { word("mailLoss", "You could permanently lose this inbox and its email.") }
        static var keep: String { word("keep", "Keep service") }
        static var changed: String { word("changed", "This subscription changed. Review the latest details before confirming again.") }
        static var changeFailed: String { word("changeFailed", "Couldn’t confirm the change. Check the latest status before trying again.") }
        static var queued: String { word("queued", "Retry requested. Renewal is still pending.") }
        static var working: String { word("working", "Updating subscription…") }
        static var billing: String { word("billing", "Billing") }
    }
}
