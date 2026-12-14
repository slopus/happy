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
        /// A computer's sign-in request that isn't well-formed.
        public static let invalidSignInRequest = "This code isn’t complete. On your computer, show the QR code again and scan it."
        /// Happy Desktop's old code for approving its Happy Cloud sign-in here.
        public static let retiredDesktopSignInTitle = "Sign in on your computer"
        public static let retiredDesktopSignIn = "This code is no longer used. In Happy on your computer, sign in to Happy Cloud with the same account you use here."
    }
}
