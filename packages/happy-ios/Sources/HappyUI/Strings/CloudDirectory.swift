import HappyCore

extension Strings {
    enum CloudDirectory {
        static var accounts: String { L.native_cloudConnect_accounts }
        static var addAccount: String { L.native_cloudConnect_addAccount }
        static var noServers: String { L.native_cloudConnect_noServers }
        static var scanDesktop: String { L.native_cloudConnect_scanDesktop }
        static var signOut: String { L.native_cloudConnect_signOut }
        static var signOutWarning: String { L.native_cloudConnect_signOutWarning }
    }
}
