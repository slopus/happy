import Foundation

/// A server the Happy Cloud account belongs to (`GET /v1/servers`).
public struct CloudServer: Codable, Equatable, Sendable {
    /// The person's role on it: a built-in one, or a team's own role ID,
    /// which the cluster defines (`other`). A role this phone doesn't know
    /// never loses the server.
    public enum Role: Codable, Equatable, Sendable {
        case owner, admin, member, viewer
        case other(String)

        public init(from decoder: Decoder) throws {
            let id = try decoder.singleValueContainer().decode(String.self)
            self = switch id {
            case "owner": .owner
            case "admin": .admin
            case "member": .member
            case "viewer": .viewer
            default: .other(id)
            }
        }

        public func encode(to encoder: Encoder) throws {
            var container = encoder.singleValueContainer()
            try container.encode(id)
        }

        public var id: String {
            switch self {
            case .owner: "owner"
            case .admin: "admin"
            case .member: "member"
            case .viewer: "viewer"
            case .other(let id): id
            }
        }
    }
    /// The server's picture (its node avatar), served by the accounts
    /// service under the account's token.
    public struct Image: Codable, Equatable, Sendable {
        public var thumbhash: String?
        public var width: Int?
        public var height: Int?
        public var url: String
        public init(thumbhash: String?, width: Int?, height: Int?, url: String) {
            self.thumbhash = thumbhash; self.width = width; self.height = height; self.url = url
        }
    }
    public var id: String
    public var name: String
    public var url: String
    public var role: Role?
    /// The server's own name for itself (its node name), when it has one.
    public var displayName: String?
    public var image: Image?
    /// A temporary server whose onboarding chat is still open: a tap opens
    /// the chat, not the server (docs/onboarding-chat.md in happy-cluster).
    public var onboardingChatOpen: Bool?
    /// The account's private server, its alone (`"private": true`; absent
    /// on a team's). An account has at most one; it is listed first, and
    /// without a display name it is "Personal" (docs/private-servers.md in
    /// happy-cluster).
    public var isPrivate: Bool?

    private enum CodingKeys: String, CodingKey { case id, name, url, role, displayName, image, onboardingChatOpen = "onboarding_chat_open", isPrivate = "private" }

    public init(id: String, name: String, url: String, role: Role?, displayName: String? = nil, image: Image? = nil, onboardingChatOpen: Bool? = nil, isPrivate: Bool? = nil) {
        self.id = id; self.name = name; self.url = url; self.role = role; self.displayName = displayName; self.image = image
        self.onboardingChatOpen = onboardingChatOpen
        self.isPrivate = isPrivate
    }

    public var title: String { displayName.flatMap { $0.isEmpty ? nil : $0 } ?? name }

    /// Its display name, if it has one of its own (not just its `name`).
    public var ownDisplayName: String? { displayName.flatMap { $0.isEmpty || $0 == name ? nil : $0 } }

    /// The origin the app signs in to: built from the name and the app's
    /// own base, never taken from `url`, so the accounts service can't
    /// send a sign-in anywhere else.
    public var origin: String? { HappyCloud.isValidName(name) ? HappyCloud.server(named: name) : nil }
}

public enum CloudAccountError: Error, Equatable, Sendable {
    /// The account's pass expired or was refused; sign in to the account
    /// again.
    case signInRequired
    /// `{ code, error }` from the accounts API.
    case refused(status: Int, code: String?, message: String?)
    /// A test account's password tried too often; it opens again after
    /// `retryAfter` seconds.
    case locked(retryAfter: TimeInterval?)
    /// Email codes asked for or tried too often (`429 rate_limited`); ask
    /// again after `retryAfter` seconds.
    case rateLimited(retryAfter: TimeInterval?, message: String?)
    case invalidResponse
}

/// The Happy Cloud account: a session at the cluster's API, good for the
/// picker's calls and for minting a token per server. Signing in (Sign in
/// with Apple or Google, a code sent by email, a test account, or the
/// authorization code flow in the browser) gets a five-minute identity
/// token from the accounts service, which `POST /v1/session` at the API
/// trades for the session. CloudDirectory keeps only its rotating refresh
/// token in the Keychain. Each server's own token,
/// from `serverToken`, is the lasting session there. The session's token
/// goes only to the API, never to a server; the identity token only to
/// `/v1/session`.
public actor CloudAccount {
    /// The app's client at the accounts service: every identity token must
    /// name it in `aud`.
    static let clientId = "happy"
    /// How the account signs in in the browser, for an identity token
    /// alone (`scope=openid`, no resource); fixed, not discovered.
    public static let method = OAuthMethod(
        id: "accounts", name: HappyCloud.name, authorizationUrl: HappyCloud.accounts + "/authorize", tokenUrl: HappyCloud.accounts + "/token",
        clientId: clientId, scope: "openid")
    /// The session's grant: every token must be for the API, and its refresh
    /// token goes only to the API's `/token`.
    static let session = OAuthGrant(refreshUrl: HappyCloud.api + "/token", clientId: clientId, resource: HappyCloud.api + "/", audience: HappyCloud.api + "/")
    /// How long the session's refresh token lasts (contract: 30 days).
    static let lifetime: TimeInterval = 30 * 24 * 3600

    /// The authorization request to open in the browser. `provider` names
    /// the identity provider to go straight to (`github`, `apple`): the
    /// accounts service then skips its own chooser page and redirects there
    /// at once; an unknown name shows the chooser.
    public static func request(provider: String? = nil, redirectUri: String = OAuthRedirect.uri) throws -> OAuthSignInRequest {
        var method = method
        if let provider, var parts = URLComponents(string: method.authorizationUrl) {
            parts.queryItems = [URLQueryItem(name: "provider", value: provider)]
            method.authorizationUrl = parts.string ?? method.authorizationUrl
        }
        // The request's audience is unused: the code buys an identity token.
        return try OAuthSignInRequest(method: method, audience: OAuthAudience(HappyCloud.api + "/")!, redirectUri: redirectUri)
    }

    private var access: OAuthAccess
    private var grant: OAuthGrant
    /// The idle deadline slides on every rotation. The picker reads it
    /// synchronously when choosing its first screen.
    private nonisolated let deadline: Deadline
    public nonisolated var expiresAt: Date { deadline.value }
    private final class Deadline: @unchecked Sendable {
        private let lock = NSLock()
        private var date: Date
        init(_ date: Date) { self.date = date }
        var value: Date {
            get { lock.withLock { date } }
            set { lock.withLock { date = newValue } }
        }
    }
    typealias Expired = @MainActor @Sendable (CloudAccountStore.Version) -> Void
    private var binding: (store: CloudAccountStore, version: CloudAccountStore.Version, expired: Expired)?
    private var source: CloudAccountStore.Source?
    private var needsSave = false
    private let http: any HTTPTransport
    private let tokens: OAuthTokenClient
    private let now: @Sendable () -> Date

    init(access: OAuthAccess, grant: OAuthGrant, http: any HTTPTransport, now: @escaping @Sendable () -> Date,
         binding: (CloudAccountStore, CloudAccountStore.Version, Expired)? = nil) {
        self.binding = binding
        self.access = access
        self.grant = grant
        deadline = Deadline(grant.refreshToken == nil ? access.expiresAt ?? now() : now().addingTimeInterval(Self.lifetime))
        self.http = http
        tokens = OAuthTokenClient(http: http, now: now)
        self.now = now
    }

    init(restoring token: String, store: CloudAccountStore, version: CloudAccountStore.Version,
         http: any HTTPTransport, now: @escaping @Sendable () -> Date, expired: @escaping Expired) {
        var grant = Self.session
        grant.refreshToken = token
        self.init(access: OAuthAccess(token: "", expiresAt: .distantPast), grant: grant, http: http, now: now, binding: (store, version, expired))
    }

    func keep(_ me: CloudMe, in store: CloudAccountStore, expired: @escaping Expired) async throws -> CloudDirectory.Entry {
        guard !ended, binding == nil, let token = grant.refreshToken else { throw CloudAccountError.invalidResponse }
        let version = try await store.install(me, token: token, source: source)
        binding = (store, version, expired)
        return CloudDirectory.Entry(version: version, me: me, hasKey: source != nil, session: self)
    }

    /// Whether the session is still worth using, with a minute to spare
    /// for the call about to use it.
    public nonisolated func isLive(at date: Date = Date()) -> Bool { expiresAt.timeIntervalSince(date) > 60 }

    /// Exchanges the browser's redirect for an identity token, and that for
    /// the account's session.
    public static func signIn(_ request: OAuthSignInRequest, callback: URL, http: any HTTPTransport = NoRedirectURLSessionTransport(),
                              now: @escaping @Sendable () -> Date = Date.init) async throws -> CloudAccount {
        let identity = try await OAuthTokenClient(http: http, now: now).identity(request, callback: callback)
        return try await start(identity: identity, http: http, now: now)
    }

    /// Trades an identity token for the account's session
    /// (`POST /v1/session`). A 401 here is the identity token refused
    /// (expired, already used, or not this app's), not a session ending.
    static func start(identity: String, http: any HTTPTransport, now: @escaping @Sendable () -> Date) async throws -> CloudAccount {
        let response = try await http.send(HTTPRequest(method: "POST", url: URL(string: HappyCloud.api + "/v1/session")!,
                                                       headers: ["Accept": "application/json", "Content-Type": "application/json"],
                                                       body: try JSONEncoder().encode(["id_token": identity])).cloudCredentials())
        guard (200..<300).contains(response.status) else { throw refusal(response, endsPass: false) }
        let (access, grant) = try OAuthTokenClient(http: http, now: now).accept(response.body, previous: session, typed: false)
        return CloudAccount(access: access, grant: grant, http: http, now: now)
    }

    /// The identity token in a sign-in's answer, then the session for it.
    private static func start(answer: HTTPResponse, http: any HTTPTransport, now: @escaping @Sendable () -> Date) async throws -> CloudAccount {
        try await start(identity: try IdentityToken.accept(answer.body, clientId: clientId), http: http, now: now)
    }

    /// No private key leaves the account store. The one-use identity token
    /// follows the same exchange as every other provider.
    static func anonymous(proof: CloudAccountStore.Proof, source: CloudAccountStore.Source, http: any HTTPTransport,
                          now: @escaping @Sendable () -> Date) async throws -> CloudAccount {
        let url = try OAuthURL.secure(HappyCloud.accounts + "/v2/auth/anonymous")
        let response = try await http.send(HTTPRequest(method: "POST", url: url,
            headers: ["Accept": "application/json", "Content-Type": "application/json"], body: try JSONEncoder().encode(proof)))
        try checkIdentityAnswer(response)
        let account = try await start(answer: response, http: http, now: now)
        await account.signed(with: source)
        return account
    }

    private func signed(with source: CloudAccountStore.Source) { self.source = source }

    /// Signs in with an identity token the phone got natively
    /// (`POST /v2/auth/native`): Apple's, with the raw nonce its hash was
    /// asked with, and the person's name, which Apple gives only the first
    /// time.
    public static func signIn(provider: String, idToken: String, nonce: String, authorizationCode: String?, name: String?,
                              http: any HTTPTransport = NoRedirectURLSessionTransport(), now: @escaping @Sendable () -> Date = Date.init) async throws -> CloudAccount {
        var body = ["provider": provider, "idToken": idToken, "nonce": nonce]
        body["authorizationCode"] = authorizationCode
        if let name, !name.isEmpty { body["name"] = name }
        let response = try await http.send(HTTPRequest(method: "POST", url: URL(string: HappyCloud.accounts + "/v2/auth/native")!,
                                                       headers: ["Accept": "application/json", "Content-Type": "application/json"], body: try JSONEncoder().encode(body)))
        // A 401 here is the identity token refused, not a session ending.
        guard (200..<300).contains(response.status) else { throw refusal(response, endsPass: false) }
        return try await start(answer: response, http: http, now: now)
    }

    /// A test account's sign-in, by the login and password an operator made
    /// for it. The password goes only into this one request.
    public static func signIn(login: String, password: String,
                              http: any HTTPTransport = NoRedirectURLSessionTransport(), now: @escaping @Sendable () -> Date = Date.init) async throws -> CloudAccount {
        let response = try await http.send(HTTPRequest(method: "POST", url: URL(string: HappyCloud.accounts + "/v2/auth/password")!,
                                                       headers: ["Accept": "application/json", "Content-Type": "application/json"],
                                                       body: try JSONEncoder().encode(["login": login, "password": password])))
        if response.status == 429 { throw CloudAccountError.locked(retryAfter: retryAfter(response)) }
        guard (200..<300).contains(response.status) else { throw refusal(response, endsPass: false) }
        return try await start(answer: response, http: http, now: now)
    }

    /// Sends a one-time sign-in code to `email` (`POST /v2/auth/email/start`,
    /// answered `202`). The first half of signing in by email; no browser.
    public static func startEmailSignIn(email: String, http: any HTTPTransport = NoRedirectURLSessionTransport()) async throws {
        let response = try await http.send(HTTPRequest(method: "POST", url: URL(string: HappyCloud.accounts + "/v2/auth/email/start")!,
                                                       headers: ["Accept": "application/json", "Content-Type": "application/json"],
                                                       body: try JSONEncoder().encode(["email": email])))
        try checkIdentityAnswer(response)
    }

    /// Signs in with the code `startEmailSignIn` sent to `email`
    /// (`POST /v2/auth/email/verify`): an identity token, as Apple's gets.
    public static func signIn(email: String, code: String,
                              http: any HTTPTransport = NoRedirectURLSessionTransport(), now: @escaping @Sendable () -> Date = Date.init) async throws -> CloudAccount {
        let response = try await http.send(HTTPRequest(method: "POST", url: URL(string: HappyCloud.accounts + "/v2/auth/email/verify")!,
                                                       headers: ["Accept": "application/json", "Content-Type": "application/json"],
                                                       body: try JSONEncoder().encode(["email": email, "code": code])))
        try checkIdentityAnswer(response)
        return try await start(answer: response, http: http, now: now)
    }

    /// A refused email step: `429 rate_limited` with when to ask again,
    /// else `{ code, error }` (`invalid_email`, `invalid_code`,
    /// `unsupported_provider`, `unavailable`).
    private static func checkIdentityAnswer(_ response: HTTPResponse) throws {
        if response.status == 429 {
            struct Failure: Decodable { let error: String? }
            let message = (try? JSONDecoder().decode(Failure.self, from: response.body))?.error
            throw CloudAccountError.rateLimited(retryAfter: retryAfter(response), message: message)
        }
        guard (200..<300).contains(response.status) else { throw refusal(response, endsPass: false) }
    }

    /// A 429's wait in seconds: the body's `retryAfter`, else the
    /// `Retry-After` header's.
    private static func retryAfter(_ response: HTTPResponse) -> TimeInterval? {
        struct Wait: Decodable { let retryAfter: TimeInterval? }
        return (try? JSONDecoder().decode(Wait.self, from: response.body))?.retryAfter
            ?? response.headers.first { $0.key.lowercased() == "retry-after" }.flatMap { TimeInterval($0.value.trimmingCharacters(in: .whitespaces)) }
    }

    #if DEBUG
    /// An account from an access token alone, for the harness's screenshots
    /// and the screens' tests. It has nothing to refresh with.
    public static func preview(token: String, expiresAt: Date? = nil, http: any HTTPTransport = NoRedirectURLSessionTransport()) -> CloudAccount {
        CloudAccount(access: OAuthAccess(token: token, expiresAt: expiresAt ?? Date().addingTimeInterval(3600)), grant: session, http: http, now: Date.init)
    }
    #endif

    /// Forgets the account grant earlier builds kept in the Keychain: the
    /// account has no refresh token now.
    public static func forgetKeptGrant(backend: any KeychainBackend) {
        backend.delete(KeychainItemQuery(service: "happy-ios:cloud-account", account: Data("account".utf8), generic: Data("account".utf8)))
    }

    /// Who is signed in: `GET /v1/me`'s account, for an invite's sign-in's label.
    public func me() async throws -> CloudMe {
        struct Response: Decodable { let account: CloudMe }
        return try await call("GET", "/v1/me", as: Response.self).account
    }

    /// `GET /v1/servers`, whole: the list, the waitlist's setting and the account.
    public func home() async throws -> CloudHome {
        try await call("GET", "/v1/servers", as: CloudHome.self)
    }

    public enum Availability: Equatable, Sendable { case available, taken, reserved, invalid }

    public func availability(_ name: String) async throws -> Availability {
        struct Response: Decodable { let available: Bool; let reason: String? }
        let query = name.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? name
        let answer = try await call("GET", "/v1/servers/availability?name=\(query)", as: Response.self)
        if answer.available { return .available }
        switch answer.reason { case "taken": return .taken; case "reserved": return .reserved; default: return .invalid }
    }

    /// A fresh key for one create the person asked for (`idempotency_key`):
    /// a lowercase UUID v4, made when the create starts and sent unchanged
    /// on every retry of it, so a lost answer never makes a second server.
    public static func idempotencyKey() -> String { UUID().uuidString.lowercased() }

    /// Makes the server `name`; for one this account already made, that
    /// server. `idempotencyKey` (`idempotencyKey()`) is the create's: the
    /// same key again answers the server it made.
    public func create(_ name: String, idempotencyKey: String) async throws -> CloudServer {
        struct Response: Decodable { let server: CloudServer }
        return try await call("POST", "/v1/servers", body: ["name": name, "idempotency_key": idempotencyKey], as: Response.self).server
    }

    /// What `invite` offers, before it is taken and before anyone signs
    /// in: `POST /v1/invites/preview` needs no session and gets none, so
    /// the invite is shown first and the account's token goes only to the
    /// accept.
    public static func preview(_ invite: CloudInvite, http: any HTTPTransport = NoRedirectURLSessionTransport()) async throws -> CloudInvitePreview {
        let response = try await http.send(HTTPRequest(method: "POST", url: URL(string: HappyCloud.api + "/v1/invites/preview")!,
                                                       headers: ["Accept": "application/json", "Content-Type": "application/json"],
                                                       body: try JSONEncoder().encode(["token": invite.token])))
        guard (200..<300).contains(response.status) else { throw inviteRefusal(response, endsPass: false) }
        guard let value = try? JSONDecoder().decode(CloudInvitePreview.self, from: response.body) else { throw CloudAccountError.invalidResponse }
        return value
    }

    /// Takes `invite`: the account joins its server, which it returns.
    public func accept(_ invite: CloudInvite) async throws -> CloudServer {
        struct Response: Decodable { let server: CloudServer }
        let body = try JSONEncoder().encode(["token": invite.token])
        let response = try await send("POST", url: URL(string: HappyCloud.api + "/v1/invites/accept")!, body: body, refuse: { Self.inviteRefusal($0) })
        guard let value = try? JSONDecoder().decode(Response.self, from: response.body) else { throw CloudAccountError.invalidResponse }
        return value.server
    }

    /// An invite refused, as a `CloudInviteRefusal` when its `code` is
    /// one, with the sentence beside it (`error`). A 401 is the session's
    /// (`endsPass`), whatever it says.
    private static func inviteRefusal(_ response: HTTPResponse, endsPass: Bool = true) -> any Error {
        struct Failure: Decodable { let code: String?; let error: String?; let emailHint: String? }
        let failure = try? JSONDecoder().decode(Failure.self, from: response.body)
        let reason: CloudInviteError? = switch response.status == 401 ? nil : failure?.code {
        case "invalid": .invalid
        case "expired": .expired
        case "revoked": .revoked
        case "exhausted": .exhausted
        case "accepted": .accepted
        case "email_mismatch": .emailMismatch(hint: failure?.emailHint)
        default: nil
        }
        guard let reason else { return refusal(response, endsPass: endsPass) }
        return CloudInviteRefusal(reason, message: failure?.error)
    }

    /// A server image's bytes. Only from the API's origin: the session's
    /// token goes nowhere else.
    public func image(_ image: CloudServer.Image) async throws -> Data {
        guard let url = URL(string: image.url), OAuthOrigin(image.url) == OAuthOrigin(HappyCloud.api) else { throw CloudAccountError.invalidResponse }
        let response = try await send("GET", url: url, accept: "image/*")
        return response.body
    }

    /// Ends a session for good, a cloud server's when the person removes
    /// it or the account's when they sign out of it: its refresh token's
    /// family is revoked at the API (RFC 7009, `POST /revoke`, always 200).
    /// Only a grant the API issued is sent there. Best effort: it is
    /// dropped on the phone either way.
    public static func revoke(_ grant: OAuthGrant, http: any HTTPTransport = NoRedirectURLSessionTransport()) async {
        guard let token = grant.refreshToken, grant.refreshUrl == HappyCloud.api + "/token" else { return }
        let form = OAuthForm.encode([("token", token), ("client_id", grant.clientId)])
        _ = try? await http.send(HTTPRequest(method: "POST", url: URL(string: HappyCloud.api + "/revoke")!,
                                             headers: ["Content-Type": "application/x-www-form-urlencoded"], body: form))
    }

    /// Signs the account out: nothing more is sent under its session, and
    /// the session is revoked at the API. The servers already on the phone
    /// keep their own.
    public func signOut() async {
        guard !ended else { return }
        ended = true
        deadline.value = .distantPast
        refreshing?.cancel()
        await Self.revoke(grant, http: http)
    }

    /// A token for `server`, the person's lasting session there: its
    /// access and refresh tokens, which refresh at the API's token endpoint
    /// without the account (`POST /v1/servers/:id/token`).
    public func serverToken(for server: CloudServer) async throws -> (OAuthAccess, OAuthGrant) {
        guard let origin = server.origin else { throw CloudAccountError.invalidResponse }
        let method = HappyCloud.method(server: origin)
        let id = server.id.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-_"))) ?? server.id
        let response = try await send("POST", url: URL(string: HappyCloud.api + "/v1/servers/\(id)/token")!, body: Data("{}".utf8))
        let grant = OAuthGrant(refreshUrl: method.refreshUrl, clientId: method.clientId, resource: method.resource, audience: origin + "/")
        return try tokens.accept(response.body, previous: grant, typed: false)
    }

    /// Whether the account may use `server`, asked with a token for it
    /// (`serverToken`; `CloudServer.Access.ask`), and that token, which
    /// signs in to an active one. A token the server refuses is replaced
    /// once.
    public func admission(to server: CloudServer) async throws -> (access: CloudServer.Access, token: (OAuthAccess, OAuthGrant)) {
        guard let origin = server.origin else { throw CloudAccountError.invalidResponse }
        for _ in 0..<2 {
            let token = try await serverToken(for: server)
            if let access = try await CloudServer.Access.ask(origin, token: token.0.token, http: http) { return (access, token) }
        }
        throw CloudAccountError.refused(status: 401, code: "unauthorized", message: nil)
    }

    private func call<T: Decodable>(_ method: String, _ path: String, body: [String: String]? = nil, as: T.Type) async throws -> T {
        let response = try await send(method, url: URL(string: HappyCloud.api + path)!, body: try body.map { try JSONEncoder().encode($0) })
        guard let value = try? JSONDecoder().decode(T.self, from: response.body) else { throw CloudAccountError.invalidResponse }
        return value
    }

    /// One request under the session. An access token about to run out is
    /// refreshed first; a 401 refreshes it once and repeats the request. The
    /// API refusing the refresh, a second 401, or the session running out
    /// ends the account; a refresh that fails on the network keeps it.
    func send(_ method: String, url: URL, body: Data? = nil, accept: String = "application/json", headers extra: [String: String] = [:],
                      refuse: (HTTPResponse) -> any Error = { refusal($0) }) async throws -> HTTPResponse {
        guard OAuthOrigin(url.absoluteString) == OAuthOrigin(HappyCloud.api), url.user == nil, url.password == nil else {
            throw OAuthError.crossOrigin
        }
        try await renew()
        var used = access.token
        var response = try await send(method, url: url, body: body, accept: accept, headers: extra, token: used)
        if response.status == 401 {
            try await refresh(after: used)
            used = access.token
            response = try await send(method, url: url, body: body, accept: accept, headers: extra, token: used)
            if response.status == 401, access.token == used { await expire() }
        }
        guard (200..<300).contains(response.status) else { throw refuse(response) }
        return response
    }

    private func send(_ method: String, url: URL, body: Data?, accept: String, headers extra: [String: String], token: String) async throws -> HTTPResponse {
        var headers = extra.merging(["Accept": accept, "Authorization": "Bearer \(token)"]) { $1 }
        if body != nil { headers["Content-Type"] = "application/json" }
        let response = try await http.send(HTTPRequest(method: method, url: url, headers: headers, body: body).cloudCredentials())
        guard !ended else { throw CloudAccountError.signInRequired }
        return response
    }

    /// Whether the session ended: refused at refresh, or refused again
    /// right after one.
    private var ended = false
    private var refreshing: Task<Void, any Error>?

    /// Restore has an empty bearer and must refresh before any request.
    /// A foreground refresh and on-demand callers share this same flight.
    func renew(force: Bool = false) async throws {
        guard !ended else { throw CloudAccountError.signInRequired }
        if let refreshing { return try await refreshing.value }
        if force || needsSave || access.token.isEmpty || (access.expiresAt?.timeIntervalSince(now()) ?? .infinity) <= 60 {
            try await refresh(after: access.token)
        }
    }

    func renewalDelay() -> TimeInterval {
        if needsSave { return 1 }
        return max(1, min(3600, (access.expiresAt?.timeIntervalSince(now()) ?? 3600) - 60))
    }

    private func expire() async {
        guard !ended else { return }
        ended = true
        if let binding {
            deadline.value = .distantPast
            try? await binding.store.rotate(binding.version, token: nil)
            await binding.expired(binding.version)
        }
    }

    private func refresh(after used: String) async throws {
        guard !ended else { throw CloudAccountError.signInRequired }
        if let refreshing { return try await refreshing.value }
        guard access.token == used else { return }
        let task = Task { try await self.rotate() }
        refreshing = task
        try await task.value
    }

    /// The task owns both the exchange and the commit. Waiters never apply
    /// a completed result themselves. Retry a failed Keychain write with the
    /// replacement token in memory, never by spending the old one again.
    private func rotate() async throws {
        defer { refreshing = nil }
        guard !ended else { throw CloudAccountError.signInRequired }
        if !needsSave {
            let result: (OAuthAccess, OAuthGrant)
            do { result = try await tokens.refresh(grant) }
            catch OAuthError.network { throw OAuthError.network }
            catch is CancellationError { throw CancellationError() }
            catch OAuthError.server(let code, _) where code == "temporarily_unavailable" || code == "server_error" { throw OAuthError.network }
            catch {
                await expire()
                throw CloudAccountError.signInRequired
            }
            guard !ended else { throw CloudAccountError.signInRequired }
            (access, grant) = result
            deadline.value = now().addingTimeInterval(Self.lifetime)
            needsSave = binding != nil
        }
        if let binding {
            try await binding.store.rotate(binding.version, token: grant.refreshToken)
            guard !ended else { throw CloudAccountError.signInRequired }
            needsSave = false
        }
    }

    static func refusal(_ response: HTTPResponse, endsPass: Bool = true) -> CloudAccountError {
        if response.status == 401, endsPass { return .signInRequired }
        struct Failure: Decodable { let code: String?; let error: String? }
        let failure = try? JSONDecoder().decode(Failure.self, from: response.body)
        return .refused(status: response.status, code: failure?.code, message: failure?.error)
    }
}
