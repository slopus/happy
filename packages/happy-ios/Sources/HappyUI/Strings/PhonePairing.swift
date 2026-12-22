import HappyCore

extension Strings {
    /// Signing in from Happy Desktop's code (`PhonePairingViewController`).
    /// English only, as the first screen's are.
    enum PhonePairing {
        static var title: String { L.native_phonePairing_title }
        static var body: String { L.native_phonePairing_body }
        static var opening: String { L.native_phonePairing_opening }
        static var cancel: String { L.native_phonePairing_cancel }
        static var close: String { L.native_phonePairing_close }
        static var emojiLabel: String { L.native_phonePairing_emojiLabel }
        static var failedTitle: String { L.native_phonePairing_failedTitle }
        static var saveFailed: String { L.native_phonePairing_saveFailed }
        static var openFailedTitle: String { L.native_phonePairing_openFailedTitle }
        static var openFailed: String { L.native_phonePairing_openFailed }

        static func failed(_ failure: HappyCore.PhonePairing.Failure) -> String {
            switch failure {
            case .expired: L.native_phonePairing_failed_expired
            case .cancelled: L.native_phonePairing_failed_cancelled
            case .claimed: L.native_phonePairing_failed_claimed
            case .forbidden: L.native_phonePairing_failed_forbidden
            case .notFound, .invalid: L.native_phonePairing_failed_notFound
            case .retry, .offline: L.native_phonePairing_failed_retry
            }
        }
    }
}
