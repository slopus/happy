import Foundation

// Copied verbatim from packages/happy-app/sources/text/translations/en.ts.
// A `localized` string is keyed by the t() call happy-app makes for it, at
// the cited line; the rest are this app's own.
extension Strings {
    public enum Tablet {
        /// `sidebar.newSession` (SidebarView.tsx 119, ProjectGroup.tsx 131).
        public static var newSession: String { L.sidebar_newSession }

        /// The owl in the main panel with nothing open beside the sidebar,
        /// named by its one action, as desktop's EmptyState names its scene
        /// (happy-desktop `EmptyState.tsx`).
        public static var replayIllustration: String { L.native_tablet_replayIllustration }
        /// The sidebar's button, as iPadOS names it.
        public static var hideSidebar: String { L.native_tablet_hideSidebar }
        public static var showSidebar: String { L.native_tablet_showSidebar }
        /// The lines between panels, as VoiceOver says and adjusts them.
        public static var sidebarWidth: String { L.native_tablet_sidebarWidth }
        public static var conversationWidth: String { L.native_tablet_conversationWidth }
        public static var resetWidth: String { L.native_tablet_resetWidth }
    }
}
