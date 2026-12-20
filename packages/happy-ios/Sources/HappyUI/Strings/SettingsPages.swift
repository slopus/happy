import Foundation

extension Strings {
    /// Screen titles of the settings pages.
    public enum SettingsTitles {
        /// en.ts `navigation.whatsNew`.
        public static var whatsNew: String { L.navigation_whatsNew }
    }

    /// hooks/useHappyAction.ts's alert, which is hard-coded there.
    public enum SettingsActions {
        public static var error: String { L.native_settingsActions_error }
        public static var unknownError: String { L.native_settingsActions_unknownError }  // useHappyAction.ts:33, spelled out
    }

    /// settings/account.tsx's push rows that `Strings.Push` lacks; hard-coded
    /// English there too.
    public enum PushDevice {
        public static var reregister: String { L.native_pushDevice_reregister }  // account.tsx:531, spelled out
        public static var refreshed: String { L.native_pushDevice_refreshed }  // account.tsx:275, spelled out
        public static var notEnabledYet: String { L.native_pushDevice_notEnabledYet }  // account.tsx:271, spelled out
        public static var refreshFailed: String { L.native_pushDevice_refreshFailed }  // account.tsx:278, spelled out
        public static var thisDevice: String { L.native_pushDevice_thisDevice }  // account.tsx:561, spelled out
    }

    /// The account switcher at the top of Settings › Account. happy-app has
    /// one account per install, so this copy is new.
    public enum AccountSwitcher {
        public static var title: String { L.native_accountSwitcher_title }
        public static var footer: String { L.native_accountSwitcher_footer }
        public static var addAccount: String { L.native_accountSwitcher_addAccount }
        /// The account switcher's one way to add an account or a connection:
        /// Self Hosted or Happy Cloud, or a scanned code.
        public static var add: String { L.native_accountSwitcher_add }
        /// The bar's switcher, to VoiceOver.
        public static var switcher: String { L.native_accountSwitcher_switcher }
        public static var signOut: String { L.native_accountSwitcher_signOut }
        public static func signOutConfirm(_ name: String) -> String {
            L.native_accountSwitcher_signOutConfirm(name: name)
        }
        /// An account made for a computer has no key to back up: its secret
        /// is on this phone only (the computer got its content key).
        public static func signOutMadeForComputer(_ name: String) -> String {
            L.native_accountSwitcher_signOutMadeForComputer(name: name)
        }
        public static var switchFailed: String { L.native_accountSwitcher_switchFailed }
        public static var signOutFailed: String { L.native_accountSwitcher_signOutFailed }
    }
}
