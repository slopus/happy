import Foundation

extension Strings {
    /// What a scan says when it can't do what the code asks. happy-app's
    /// scanner ignores codes of the wrong kind, so this copy is new.
    public enum Scan {
        public static let notHappyTitle = "Not a Happy code"
        public static let notHappy = "On your computer, open Happy and choose Link Mobile App, then scan the code it shows."
        public static let alreadyUsedTitle = "Code already used"
        public static let alreadyUsed = "This code was already used or has expired. Show a new one on your computer and scan it again."
        public static let deviceNeedsAccountTitle = "No account to share"
        public static var deviceNeedsAccount: String { AccountKind.deviceNeedsCLIAccount }
        public static let accountNotShareableTitle = "Can’t share this account"
        public static var accountNotShareable: String { AccountKind.accountNotShareable }
        public static let invalidPhonePairingTitle = "Code can’t be used"
        public static let invalidPhonePairing = "This code isn’t complete. On your computer, show the QR code again and scan it."
        /// Happy Desktop's sign-in approval code, cut short.
        public static let invalidDesktopSignInTitle = "Code can’t be used"
        public static let invalidDesktopSignIn = "This code isn’t complete. On your computer, show the QR code again and scan it."
    }
}
