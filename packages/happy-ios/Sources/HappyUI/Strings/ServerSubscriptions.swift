import HappyCore

extension Strings {
    enum ServerSubscriptions {

        static var title: String { L.native_subscriptions_title }
        static var attention: String { L.native_subscriptions_attention }
        static var expired: String { L.native_subscriptions_expired }
        static var empty: String { L.native_subscriptions_empty }
        static var reading: String { L.native_subscriptions_reading }
        static var failed: String { L.native_subscriptions_failed }
        static var missing: String { L.native_subscriptions_missing }
        static var unknown: String { L.native_subscriptions_unknown }
        static func monthly(_ value: String) -> String { L.native_subscriptions_monthly(value: value) }
        static var noPrice: String { L.native_subscriptions_noPrice }
        static var approved: String { L.native_subscriptions_approved }
        static func renew(_ value: String) -> String { L.native_subscriptions_renew(value: value) }
        static func ends(_ value: String) -> String { L.native_subscriptions_ends(value: value) }
        static func ended(_ value: String) -> String { L.native_subscriptions_ended(value: value) }
        static func grace(_ value: String) -> String { L.native_subscriptions_grace(value: value) }
        static func retryDate(_ value: String) -> String { L.native_subscriptions_retryDate(value: value) }
        static func paid(_ value: String) -> String { L.native_subscriptions_paid(value: value) }
        static var on: String { L.native_subscriptions_on }
        static var off: String { L.native_subscriptions_off }
        static var consent: String { L.native_subscriptions_consent }
        static var credit: String { L.native_subscriptions_credit }
        static var cap: String { L.native_subscriptions_cap }
        static var priceChanged: String { L.native_subscriptions_priceChanged }
        static var unavailable: String { L.native_subscriptions_unavailable }
        static var canceled: String { L.native_subscriptions_canceled }
        static var expiredReason: String { L.native_subscriptions_expiredReason }
        static var released: String { L.native_subscriptions_released }
        static var serverCredit: String { L.native_subscriptions_serverCredit }
        static var remaining: String { L.native_subscriptions_remaining }
        static var manage: String { L.native_subscriptions_manage }
        static var enable: String { L.native_subscriptions_enable }
        static var resume: String { L.native_subscriptions_resume }
        static var approve: String { L.native_subscriptions_approve }
        static var cancel: String { L.native_subscriptions_cancel }
        static var endNow: String { L.native_subscriptions_endNow }
        static var retry: String { L.native_subscriptions_retry }
        static func retryTerms(_ value: String) -> String { L.native_subscriptions_retryTerms(value: value) }
        static func terms(_ value: String) -> String { L.native_subscriptions_terms(value: value) }
        static var now: String { L.native_subscriptions_now }
        static func starts(_ value: String) -> String { L.native_subscriptions_starts(value: value) }
        static func stop(_ value: String) -> String { L.native_subscriptions_stop(value: value) }
        static var stopNow: String { L.native_subscriptions_stopNow }
        static var phoneLoss: String { L.native_subscriptions_phoneLoss }
        static var mailLoss: String { L.native_subscriptions_mailLoss }
        static var keep: String { L.native_subscriptions_keep }
        static var changed: String { L.native_subscriptions_changed }
        static var changeFailed: String { L.native_subscriptions_changeFailed }
        static var queued: String { L.native_subscriptions_queued }
        static var working: String { L.native_subscriptions_working }
        static var billing: String { L.native_subscriptions_billing }
    }
}
