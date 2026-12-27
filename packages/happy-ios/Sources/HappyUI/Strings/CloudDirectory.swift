import HappyCore

extension Strings {
    enum CloudDirectory {
        static var anonymous: String { L.native_cloudConnect_anonymous }
        static var anonymousAccount: String { L.native_cloudConnect_anonymousAccount }
        static var anonymousWarning: String { L.native_cloudConnect_anonymousWarning }
        static var accounts: String { L.native_cloudConnect_accounts }
        static var addAccount: String { L.native_cloudConnect_addAccount }
        static var signOut: String { L.native_cloudConnect_signOut }
        static var signOutWarning: String { L.native_cloudConnect_signOutWarning }
        static var removeKey: String { L.native_cloudConnect_removeKey }
        static var removeKeyWarning: String { L.native_cloudConnect_removeKeyWarning }
    }
}
