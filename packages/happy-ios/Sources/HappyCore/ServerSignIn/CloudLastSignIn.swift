import Foundation

/// The label this phone keeps of the last Happy Cloud sign-in: the email
/// and the way it was made (Apple, Google, GitHub, email), so the sign-in
/// can say "Last used" on that way and fill in the address. It is a label
/// only. The account grant and any anonymous key live in the Keychain. Kept in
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
public struct CloudMe: Codable, Equatable, Sendable {
    public var id: String
    public var name: String?
    public var email: String?

    public var anonymous: Bool?
    public var username: String?

    public init(id: String, name: String? = nil, email: String? = nil, anonymous: Bool? = nil, username: String? = nil) {
        self.id = id
        self.name = name
        self.email = email
        self.anonymous = anonymous
        self.username = username
    }
}

/// `GET /v1/servers`: the account's servers, whether a server it makes now
/// starts on the waitlist (missing: no), whether an account with none gets
/// the onboarding chat in place of the name form (missing: no), and who the
/// account is.
public struct CloudHome: Decodable, Equatable, Sendable {
    public var servers: [CloudServer]
    public var serverWaitlist: Bool?
    public var onboardingChat: Bool?
    public var account: CloudMe?

    private enum CodingKeys: String, CodingKey { case servers, serverWaitlist = "server_waitlist", onboardingChat = "onboarding_chat", account }
}
