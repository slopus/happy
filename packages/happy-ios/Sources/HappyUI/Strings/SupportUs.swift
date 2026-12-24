import Foundation

extension Strings {
    public enum SupportUs {
        // Existing happy-app copy, including its graceful purchase failure.
        public static var title: String { L.settings_supportUs }
        public static var subtitle: String { L.settings_supportUsSubtitle }
        public static var thankYou: String { L.settings_supportUsSubtitlePro }
        public static var unavailable: String { L.native_supportUs_unavailable }

        // Native's interim purchase page; the RN app hosts these controls
        // inside its remotely configured paywall instead.
        public static var subscriptions: String { L.native_supportUs_subscriptions }
        public static var subscribe: String { L.native_supportUs_subscribe }
        public static var restore: String { L.native_supportUs_restore }
        public static var notAvailable: String { L.native_supportUs_notAvailable }
        public static var restoreUnavailable: String { L.native_supportUs_restoreUnavailable }
        public static var statusUnavailable: String { L.native_supportUs_statusUnavailable }
        public static var manage: String { L.native_supportUs_manage }
        public static var appStore: String { L.native_supportUs_appStore }
        public static var manageFooter: String { L.native_supportUs_manageFooter }
        public static var linkFailed: String { L.native_supportUs_linkFailed }
    }
}
