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

/// The account as the API names it (`GET /v1/servers`' `account`, and
/// `GET /v1/me`).
public struct CloudMe: Decodable, Equatable, Sendable {
    public var id: String
    public var name: String?
    public var email: String?

    public init(id: String, name: String? = nil, email: String? = nil) {
        self.id = id
        self.name = name
        self.email = email
    }
}

/// One answer of `GET /v1/servers`: the account's servers, whether a
/// server it makes now starts on Happy Cloud's waitlist, and the account.
public struct CloudHome: Decodable, Equatable, Sendable {
    public var servers: [CloudServer]
    /// `server_waitlist`. Missing (an older API) is false.
    public var serverWaitlist: Bool
    /// `account`. Missing (an older API): who it is isn't known, and no
    /// email is shown.
    public var account: CloudMe?

    private enum CodingKeys: String, CodingKey { case servers, serverWaitlist = "server_waitlist", account }

    public init(servers: [CloudServer], serverWaitlist: Bool = false, account: CloudMe? = nil) {
        self.servers = servers
        self.serverWaitlist = serverWaitlist
        self.account = account
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        servers = try container.decode([CloudServer].self, forKey: .servers)
        serverWaitlist = (try? container.decodeIfPresent(Bool.self, forKey: .serverWaitlist)) ?? false
        // One this phone can't read is one it doesn't know: the list still shows.
        account = try? container.decodeIfPresent(CloudMe.self, forKey: .account)
    }
}
