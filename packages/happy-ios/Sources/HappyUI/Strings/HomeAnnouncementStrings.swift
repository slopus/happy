import Foundation

// Announcements at the top of home. English only, as Happy Cloud's
// waitlist is.
extension Strings {
    enum HomeAnnouncements {
        /// A waitlisted Happy Cloud server let in, `handle` with its `@`.
        static func letInTitle(_ handle: String) -> String { "\(handle) Happy Cloud server is ready for you!" }
        /// What a tap does: its onboarding.
        static let letInBody = "You’re off the waitlist. Tap to finish setting it up."
    }
}
