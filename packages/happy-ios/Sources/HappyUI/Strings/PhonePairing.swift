import HappyCore

extension Strings {
    /// Signing in from Happy Desktop's code (`PhonePairingViewController`).
    /// English only, as the first screen's are.
    enum PhonePairing {
        static let title = "Sign in with your computer"
        static let heading = "Use the Happy Cloud account on your computer"
        static let checking = "Checking the code…"
        static let hint = "Only sign in if all four match."
        static let opening = "Signing in…"
        static let watching = "Check that your computer shows the same four emoji, in this order, and confirm there."
        static let mismatch = "Nothing was signed in. If you didn’t start this on your own computer, ignore its code."
        static let cancel = "Cancel"
        static let close = "Close"
        static let emojiLabel = "Verification emoji: "
        static let failedTitle = "Couldn’t sign in"
        static let openFailed = "Happy couldn’t open the server. Show the QR code on your computer again and scan it."

        static func failed(_ failure: HappyCore.PhonePairing.Failure) -> String {
            switch failure {
            case .expired: "The code expired. Show the QR code on your computer again and scan it."
            case .cancelled: "It was cancelled on your computer. Show the QR code again to try once more."
            case .claimed: "Another phone scanned this code first. Show a new QR code on your computer."
            case .forbidden: "Your computer is no longer signed in. Sign in there again, then scan its new code."
            case .notFound, .invalid: "This code can’t be used anymore. Show the QR code on your computer again and scan it."
            case .retry, .offline: "Happy Cloud can’t be reached. Check your connection and scan the code again."
            }
        }
    }
}
