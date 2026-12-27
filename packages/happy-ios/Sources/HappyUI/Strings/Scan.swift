import Foundation

extension Strings {
    /// What a scan says when it can't do what the code asks. happy-app's
    /// scanner ignores codes of the wrong kind, so this copy is new.
    public enum Scan {
        public static var notHappyTitle: String { L.native_scan_notHappyTitle }
        public static var notHappy: String { L.native_scan_notHappy }
        /// The code for downloading this app.
        public static var downloadCodeTitle: String { L.native_scan_downloadCodeTitle }
        public static var downloadCode: String { L.native_scan_downloadCode }
        public static var alreadyUsedTitle: String { L.native_scan_alreadyUsedTitle }
        public static var alreadyUsed: String { L.native_scan_alreadyUsed }
        public static var deviceNeedsAccountTitle: String { L.native_scan_deviceNeedsAccountTitle }
        public static var deviceNeedsAccount: String { AccountKind.deviceNeedsCLIAccount }
        public static var accountNotShareableTitle: String { L.native_scan_accountNotShareableTitle }
        public static var accountNotShareable: String { AccountKind.accountNotShareable }
        public static var invalidPhonePairingTitle: String { L.native_scan_invalidPhonePairingTitle }
        public static var invalidPhonePairing: String { L.native_scan_invalidPhonePairing }
        /// A computer's sign-in request that isn't well-formed.
        public static var invalidSignInRequest: String { L.native_scan_invalidSignInRequest }
        /// Happy Desktop's old code for approving its Happy Cloud sign-in here.
        public static var retiredDesktopSignInTitle: String { L.native_scan_retiredDesktopSignInTitle }
        public static var retiredDesktopSignIn: String { L.native_scan_retiredDesktopSignIn }
    }
}
