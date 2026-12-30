import Foundation

/// Where someone with no server open belongs. This is the only place that
/// is decided: a launch, the end of a sign-in, a sign-out, the switcher's
/// Add and a link all ask here, once, before anything moves.
public enum OnboardingPlace: Equatable, Sendable {
    /// Nobody is signed in: the variant's first screen.
    case first
    /// Your servers.
    case servers
    /// Open Happy on your computer.
    case computer

    /// `servers`: how many each account signed in here has, one whose setup
    /// chat is unfinished among them; nil for a list that couldn't be read.
    /// One unread list among empty ones may hold a server, so it is Your
    /// servers, which says so and offers to try again.
    public init(servers: [Int?]) {
        if servers.isEmpty { self = .first }
        else if servers.allSatisfy({ $0 == 0 }) { self = .computer }
        else { self = .servers }
    }
}
