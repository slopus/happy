import Foundation

// Announcements at the top of home. English only, as Happy Cloud's
// waitlist is.
extension Strings {
    enum HomeAnnouncements {
        /// A waitlisted Happy Cloud server let in, `handle` with its `@`.
        static func letInTitle(_ handle: String) -> String { L.native_homeAnnouncements_letInTitle(handle: handle) }
        /// What a tap does: its onboarding.
        static var letInBody: String { L.native_homeAnnouncements_letInBody }
    }
}
