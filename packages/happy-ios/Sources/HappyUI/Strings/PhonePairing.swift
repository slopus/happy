import HappyCore

extension Strings {
    /// Signing in from Happy Desktop's code (`PhonePairingViewController`).
    /// English only, as the first screen's are.
    enum PhonePairing {
        static let title = "Confirm on your computer"
        static let body = "Check that your computer shows the same four emoji, then confirm there."
        static let opening = "Opening Happy…"
        static let cancel = "Cancel"
        static let close = "Close"
        static let emojiLabel = "Verification emoji: "
        static let failedTitle = "Couldn’t sign in"
        static let saveFailed = "This code was already used. Check your connection, show a new QR code on your computer, then scan it and confirm again."
        static let openFailedTitle = "Couldn’t open the server"
        static let openFailed = "Your server is saved on this phone. Close this screen and open the server from your accounts. You don’t need to scan again."

        static func failed(_ failure: HappyCore.PhonePairing.Failure) -> String {
            switch failure {
            case .expired: "The code expired. Show the QR code on your computer again and scan it."
            case .cancelled: "It was cancelled on your computer. Show the QR code again to try once more."
            case .claimed: "Another phone scanned this code first. Show a new QR code on your computer."
            case .forbidden: "Your computer is no longer signed in. Sign in there again, then scan its new code."
            case .notFound, .invalid: "This code can’t be used anymore. Show the QR code on your computer again and scan it."
            case .retry, .offline: "Happy couldn’t connect. Check your internet connection and scan the code again."
            }
        }
    }
}
