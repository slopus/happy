import Foundation

/// An invite to a Happy Cloud server: the token its private link carries.
/// The token is a bearer secret: it lives in memory only, goes nowhere but
/// the API's two invite calls, and the invite never prints it.
public struct CloudInvite: Equatable, Sendable, CustomStringConvertible, CustomDebugStringConvertible {
    public let token: String

    /// A token as the cluster makes them: 43 of `A-Z a-z 0-9 _ -`.
    public init?(token: String) {
        guard token.utf8.count == 43,
              token.utf8.allSatisfy({ (65...90).contains($0) || (97...122).contains($0) || (48...57).contains($0) || $0 == 45 || $0 == 95 })
        else { return nil }
        self.token = token
    }

    /// The invite in `url`; nil for any other link, and for an invite link
    /// whose token isn't one (`CloudInviteLink.invalid`).
    public init?(url: URL) {
        guard case .invite(let invite) = CloudInviteLink(url: url) else { return nil }
        self = invite
    }

    public var description: String { "CloudInvite(…)" }
    public var debugDescription: String { description }
}

/// A link to an invite, in any of its forms:
///
/// - `https://<name>.<web>/join#<token>`, the link people are sent: on
///   the server's own web app host (a universal link; `<web>` is
///   `HappyCloud.web`, `<name>` a name the accounts service could accept);
/// - `https://<join>/#<token>` (`<join>` is `HappyCloud.join`), its path
///   `/` or none, and `https://<web>/join#<token>`, the links people were
///   sent before it, still taken;
/// - `happy://cloud/join#<token>`, what the web page's Open in Happy opens.
///
/// One grammar, the same on every Happy client, read off the link as it
/// was written:
///
/// - the scheme and the host in any case; nothing else in the authority
///   (userinfo or a port, even an empty one, makes it another link);
/// - the path exactly `/join` (on the join host `/` or empty): not
///   `/join/`, not `/Join`, not a percent-encoded spelling of it;
/// - the token is the fragment and only ever the fragment. A query is
///   ignored (links pick up `?utm_source=…` on their way), and a token in
///   one is never read.
///
/// The web host's other pages (its server picker at `/`) and a server
/// host's other paths (its web app's pages and share links,
/// `CloudWebLink`) are not invite links.
public enum CloudInviteLink: Equatable, Sendable {
    case invite(CloudInvite)
    /// A link to the invite page without a token that could be one: no
    /// fragment, a misshapen one, or two of them. It opens as an invite
    /// that doesn't work, and nothing is asked of the network.
    case invalid

    /// The invite link `url` is; nil for any other link.
    public init?(url: URL) {
        self.init(url.absoluteString)
    }

    /// The invite link `text` is; nil for anything else.
    public init?(_ text: String) {
        guard let parts = CloudLinkText(text) else { return nil }
        switch (parts.scheme, parts.authority) {
        case ("https", HappyCloud.join.lowercased()):
            guard parts.path.isEmpty || parts.path == "/" else { return nil }
        case ("https", HappyCloud.web.lowercased()), ("happy", "cloud"):
            guard parts.path.utf8.elementsEqual("/join".utf8) else { return nil }
        case ("https", let host) where host.hasSuffix("." + HappyCloud.web.lowercased())
            && HappyCloud.isValidName(String(host.dropLast(HappyCloud.web.count + 1))):
            guard parts.path.utf8.elementsEqual("/join".utf8) else { return nil }
        default: return nil
        }
        // Everything after the first `#`: a second one is in no token.
        guard let fragment = parts.fragment, let invite = CloudInvite(token: String(fragment)) else {
            self = .invalid
            return
        }
        self = .invite(invite)
    }
}

/// What an invite offers (`POST /v1/invites/preview`): the server and
/// the role it gives, by the role's name.
public struct CloudInvitePreview: Decodable, Equatable, Sendable {
    public struct Server: Decodable, Equatable, Sendable {
        public var name: String
        public var displayName: String?
        /// A `data:` URL, or nil.
        public var image: String?

        public init(name: String, displayName: String? = nil, image: String? = nil) {
            self.name = name; self.displayName = displayName; self.image = image
        }

        public var title: String { displayName.flatMap { $0.isEmpty ? nil : $0 } ?? name }

        public var imageData: Data? { CloudInvitePreview.bytes(image) }
    }
    /// Who sent it: their display name, which they may never have set, and
    /// their picture. nil once they deleted their account.
    public struct Inviter: Decodable, Equatable, Sendable {
        public var name: String?
        /// A `data:` URL, or nil.
        public var image: String?

        public init(name: String?, image: String? = nil) { self.name = name; self.image = image }

        public var imageData: Data? { CloudInvitePreview.bytes(image) }
    }
    public var server: Server
    public var roleName: String?
    public var inviter: Inviter?
    /// When the invite stops working (`expiresAt`, RFC 3339); nil when the
    /// answer has none that reads as a date.
    public var expiresAt: Date?

    public init(server: Server, roleName: String?, inviter: Inviter? = nil, expiresAt: Date? = nil) {
        self.server = server; self.roleName = roleName; self.inviter = inviter; self.expiresAt = expiresAt
    }

    private enum CodingKeys: String, CodingKey { case server, roleName, inviter, expiresAt }

    public init(from decoder: any Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        server = try values.decode(Server.self, forKey: .server)
        roleName = try values.decodeIfPresent(String.self, forKey: .roleName)
        inviter = try values.decodeIfPresent(Inviter.self, forKey: .inviter)
        expiresAt = (try? values.decodeIfPresent(String.self, forKey: .expiresAt)).flatMap { $0 }.flatMap(Self.date)
    }

    /// An RFC 3339 time, with or without a fraction of a second (the
    /// cluster's has six digits).
    public static func date(_ text: String) -> Date? {
        if let date = try? Date(text, strategy: .iso8601) { return date }
        if let date = try? Date(text, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)) { return date }
        // A fraction the parser won't take (too long): the second it is in.
        guard let dot = text.firstIndex(of: "."), let end = text[dot...].dropFirst().firstIndex(where: { !("0"..."9").contains($0) }) else { return nil }
        return try? Date(String(text[..<dot] + text[end...]), strategy: .iso8601)
    }

    /// A picture's bytes, from its base64 `data:` URL.
    static func bytes(_ image: String?) -> Data? {
        guard let image, image.hasPrefix("data:"), let comma = image.firstIndex(of: ","),
              image[..<comma].hasSuffix(";base64") else { return nil }
        return Data(base64Encoded: String(image[image.index(after: comma)...]))
    }
}

/// Why an invite can't be taken, from the API's `code`.
public enum CloudInviteError: Error, Equatable, Sendable {
    /// Unknown or malformed.
    case invalid
    case expired
    case revoked
    /// Every use of it is taken.
    case exhausted
    /// An invite for one email address, already taken; perhaps by this
    /// account.
    case accepted
    /// It is for another email address; `hint` is that address, partly
    /// hidden (`s…@…`).
    case emailMismatch(hint: String?)
}

/// An invite refused: why, and the sentence the API said it in (its
/// `error`), which is what the person is shown. nil when nothing was
/// asked (a link without a token), or the answer had none.
public struct CloudInviteRefusal: Error, Equatable, Sendable {
    public var reason: CloudInviteError
    public var message: String?

    public init(_ reason: CloudInviteError, message: String? = nil) {
        self.reason = reason
        self.message = message.flatMap { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : $0 }
    }
}

/// A link the app opens in Happy Cloud's flow, whatever Settings' Happy
/// Cloud switch says:
///
/// - an invite, in either form (`CloudInviteLink`);
/// - `happy://cloud/servers`, the account's servers: what the web's join
///   page opens once someone has joined in a phone's browser, so the
///   server just joined is there to open. Signed out it is the welcome.
///   Read as an invite link is: scheme and host in any case, nothing else
///   in the authority, the path exactly `/servers`; a query or a fragment
///   is ignored. Only the `happy://` form: the web host has no such page.
public enum CloudLink: Equatable, Sendable {
    case invite(CloudInviteLink)
    case servers
    /// One server, by its Happy Cloud handle (without the `@`):
    /// `https://<web>/servers/<name>` or `happy://cloud/servers/<name>`.
    case server(String)

    public init?(url: URL) {
        self.init(url.absoluteString)
    }

    public init?(_ text: String) {
        if let invite = CloudInviteLink(text) {
            self = .invite(invite)
        } else if let parts = CloudLinkText(text), parts.scheme == "happy", parts.authority == "cloud", parts.path.utf8.elementsEqual("/servers".utf8) {
            self = .servers
        } else if let name = Self.serverName(text) {
            self = .server(name)
        } else {
            return nil
        }
    }

    /// `/servers/<name>` on the web host or `happy://cloud`, the name as
    /// written and a name the accounts service could accept
    /// (`HappyCloud.isValidName`: lowercase, so `/servers/Acme` is none).
    /// A query or fragment is ignored; anything after the name, a
    /// trailing `/` included, is no server link.
    private static func serverName(_ text: String) -> String? {
        guard let parts = CloudLinkText(text) else { return nil }
        switch (parts.scheme, parts.authority) {
        case ("https", HappyCloud.web.lowercased()), ("happy", "cloud"): break
        default: return nil
        }
        guard parts.path.hasPrefix("/servers/") else { return nil }
        let name = String(parts.path.dropFirst("/servers/".count))
        return HappyCloud.isValidName(name) ? name : nil
    }

    /// The invite to open on; nil for the servers.
    public var invite: CloudInviteLink? {
        if case .invite(let invite) = self { invite } else { nil }
    }
}

/// A link as it was written, cut where a URL is cut and not decoded: so
/// `/join/`, `/%6Aoin` and a host with a port are what they say, not what
/// a parser would make of them.
struct CloudLinkText {
    /// Lowercased; nil'd out (no link) when either has a letter outside ASCII.
    let scheme: String
    let authority: String
    /// From the authority's end to the first `?` or `#`, as written.
    let path: Substring
    /// Everything after the first `#`; nil without one.
    let fragment: Substring?

    init?(_ text: String) {
        // ASCII only, so that no other letter folds to one of ours.
        func lowered(_ part: Substring) -> String? { part.utf8.allSatisfy { $0 < 128 } ? part.lowercased() : nil }
        guard let colon = text.range(of: "://"), let scheme = lowered(text[..<colon.lowerBound]) else { return nil }
        let rest = text[colon.upperBound...]
        let authorityEnd = rest.firstIndex { $0 == "/" || $0 == "?" || $0 == "#" } ?? rest.endIndex
        guard let authority = lowered(rest[..<authorityEnd]) else { return nil }
        let after = rest[authorityEnd...]
        self.scheme = scheme
        self.authority = authority
        path = after[..<(after.firstIndex { $0 == "?" || $0 == "#" } ?? after.endIndex)]
        fragment = after.firstIndex(of: "#").map { after[after.index(after: $0)...] }
    }
}
