#if canImport(UIKit)
import Foundation

/// How the first screen and Happy Cloud's welcome put Happy Cloud, while
/// the words are compared. A debug build takes `-startVariant P|A|B|C` at
/// launch (the harness's screenshots); every other build is `P`.
///
/// - P: the first screen sells it, "Join the Happy Cloud waitlist" with a
///   quiet paragraph over the toggle, and opens the welcome on the sign-in.
/// - A: a plain "Tell me more", tagged Waitlist; the welcome sells it with
///   its own slides and offers Join waitlist.
/// - B: A, with the welcome's first slides the two selling points.
/// - C: B, with "Explore Happy Cloud" tagged Beta: the waitlist is said
///   only on the welcome, by Join waitlist and its note.
enum StartVariant: String, CaseIterable {
    case p = "P", a = "A", b = "B", c = "C"

    static var current: StartVariant {
        #if DEBUG
        UserDefaults.standard.string(forKey: "startVariant").flatMap { StartVariant(rawValue: $0.uppercased()) } ?? .p
        #else
        .p
        #endif
    }

    /// Start's words on the toggle's Happy Cloud half.
    var cloudAction: String {
        switch self {
        case .p: Strings.Start.cloudAction
        case .a, .b: Strings.Start.cloudTellMore
        case .c: Strings.Start.cloudExplore
        }
    }

    /// The tag on the toggle's Happy Cloud half.
    var cloudTag: String { self == .c ? Strings.Start.cloudBetaTag : Strings.Start.cloudTag }

    /// Whether the quiet paragraph sits over the toggle (and keeps its room).
    var hasNote: Bool { self == .p }

    /// Whether the welcome's first slides are the selling points.
    var sellsInSlides: Bool { self == .b || self == .c }

    /// Where Happy Cloud's welcome opens from the first screen: on the
    /// sign-in where the first screen sold it, else on Join waitlist.
    var welcomeOpensOn: CloudWelcomeViewController.Waitlist { self == .p ? .signIn : .offer }
}
#endif
