import Foundation

extension Strings.HappyCloud {
    /// A server the account may not use yet (`CloudServerAccessViewController`),
    /// in the words Android and the cluster use. Waitlisted, the screen
    /// says the waitlist's own words (`Strings.CloudWaitlist`).
    static var waitlistedTitle: String { Strings.CloudWaitlist.title }
    static let bannedTitle = "This server is unavailable"
    static let bannedBody = "This Happy Cloud server has been suspended. Contact support if you think this is a mistake."
}
