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
    /// Whether a server this account makes now starts on Happy Cloud's
    /// waitlist: `GET /v1/me`'s `server_waitlist`, beside `account`. Missing
    /// is false.
    public var serverWaitlist: Bool

    private enum CodingKeys: String, CodingKey { case id, name, email }

    public init(id: String, name: String? = nil, email: String? = nil, serverWaitlist: Bool = false) {
        self.id = id
        self.name = name
        self.email = email
        self.serverWaitlist = serverWaitlist
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        self.init(id: try container.decode(String.self, forKey: .id),
                  name: try container.decodeIfPresent(String.self, forKey: .name),
                  email: try container.decodeIfPresent(String.self, forKey: .email))
    }
}
