import Foundation

/// The label this phone keeps of the last Happy Cloud sign-in: the email
/// and the way it was made (Apple, Google, GitHub, email), so the sign-in
/// can say "Last used" on that way and fill in the address. It is a label
/// and nothing more: the account's session is never stored (a security
/// rule), so choosing it always starts a real sign-in. Kept in
/// UserDefaults, replaced by the next sign-in.
public struct CloudLastSignIn: Codable, Equatable, Sendable {
    /// The sign-in ways the phone knows, by the accounts service's names.
    public enum Method: String, Codable, Sendable { case apple, google, github, email }

    public var email: String?
    public var method: Method?

    public init(email: String?, method: Method?) {
        self.email = email
        self.method = method
    }

    static let key = "happy-cloud-last-sign-in"

    /// What was kept; nil when nothing was, or it was forgotten.
    public static func load(defaults: UserDefaults = .standard) -> CloudLastSignIn? {
        guard let data = defaults.data(forKey: key), let kept = try? JSONDecoder().decode(CloudLastSignIn.self, from: data),
              kept.email != nil || kept.method != nil else { return nil }
        return kept
    }

    /// Keeps the newest sign-in's label. A way not known (a test account's
    /// password) keeps the email alone; an email not known keeps the way.
    public static func remember(email: String?, method: Method?, defaults: UserDefaults = .standard) {
        let email = email?.trimmingCharacters(in: .whitespacesAndNewlines)
        let label = CloudLastSignIn(email: email?.isEmpty == false ? email : nil, method: method)
        guard label.email != nil || label.method != nil, let data = try? JSONEncoder().encode(label) else { return }
        defaults.set(data, forKey: key)
    }
}

/// The account as the API names it (`GET /v1/me`).
public struct CloudMe: Decodable, Equatable, Sendable {
    public var id: String
    public var name: String?
    public var email: String?
    /// Whether Happy Cloud is holding this account on its waitlist, as the
    /// API says: `"pending"` (not joined yet) or `"joined"`. Absent, or a
    /// word this build doesn't know, the account is let in and its
    /// onboarding starts, so the API opens and closes the waitlist without
    /// a new app.
    public var waitlist: CloudWaitlist? {
        waitlistWord.flatMap(CloudWaitlist.init(rawValue:))
    }
    private var waitlistWord: String?

    public init(id: String, name: String? = nil, email: String? = nil, waitlist: CloudWaitlist? = nil) {
        self.id = id
        self.name = name
        self.email = email
        waitlistWord = waitlist?.rawValue
    }

    private enum CodingKeys: String, CodingKey {
        case id, name, email
        case waitlistWord = "waitlist"
    }
}

/// Where an account stands on Happy Cloud's waitlist (`CloudMe.waitlist`).
public enum CloudWaitlist: String, Equatable, Sendable {
    /// Held, and not joined yet: asked to join.
    case pending
    /// Joined: told who will write, and where.
    case joined
}
