import Foundation
import HappyWire

/// A signed-in team server's transport. Every request, stream and tunnel
/// carries the account's current access token in `Authorization` (never a
/// query string), whatever credential its caller passed.
///
/// A refusal is read as the edge SSO contract (v2) says:
/// - a `401` with Happy's JSON asks discovery about the same token: not
///   authenticated refreshes once and repeats; authenticated as a known
///   member was transient and repeats once; authenticated with no user is
///   a member with no profile yet, who is asked their name: callers see
///   Happy's `403` `profile_required`, never a sign-out;
/// - a `401` that isn't Happy's (the edge's), a redirect, or a `403` that
///   isn't Happy's JSON needs signing in at once on a team server, whose
///   edge may enforce SSO. Happy Cloud's edge enforces none: there it is
///   a deploy or the network, refreshed and repeated once, then a `503`;
/// - a refresh the authorization server refuses needs signing in, on any
///   server. On Happy Cloud it is the only thing that does;
/// - Happy Cloud's `403` `server_waitlisted` or `server_banned` (a server
///   not open to the account yet, or closed) is told to `refused` and
///   reaches callers as it is, an ordinary error: nothing is refreshed or
///   signed out.
///
/// Once signing in is needed, the server is marked so and every caller
/// sees a plain `401`, which they already take as "this account can't get
/// in any more".
///
/// The transport under it never follows redirects (raw HTTP/1.1), so a load
/// balancer sending the request to its identity provider is seen here as
/// the 3xx it is.
public final class SignedInTransport: SelfMeteringTransport {
    let base: any AgentTransport
    let authorization: ServerAuthorization
    /// `GET /v0/authentication` with a token.
    let discover: @Sendable (String) async throws -> AuthenticationDiscovery
    /// Happy Cloud: only the accounts service refusing a refresh signs out.
    let cloud: Bool
    /// Happy Cloud said the server isn't open to the account (`CloudServer.Access`).
    let refused: @Sendable (CloudServer.Access) -> Void

    public init(base: any AgentTransport, authorization: ServerAuthorization, cloud: Bool = false, refused: @escaping @Sendable (CloudServer.Access) -> Void = { _ in },
                discover: @escaping @Sendable (String) async throws -> AuthenticationDiscovery) {
        self.base = base; self.authorization = authorization; self.cloud = cloud; self.refused = refused; self.discover = discover
    }

    /// The server at `origin`, its discovery asked over HTTPS.
    public convenience init(base: any AgentTransport, authorization: ServerAuthorization, origin: String, refused: @escaping @Sendable (CloudServer.Access) -> Void = { _ in }) {
        let discovery = ServerDiscovery()
        self.init(base: base, authorization: authorization, cloud: HappyCloud.isCloud(origin), refused: refused) { token in
            guard let origin = try? AgentOrigin(origin) else { throw ServerSignInError.invalidURL }
            return try await discovery.discover(origin, token: token)
        }
    }

    public func attach(_ metrics: ConnectionMetrics) { (base as? any SelfMeteringTransport)?.attach(metrics) }

    /// What callers see once the server needs signing in.
    static let signInRequired = HTTP1Response(status: 401, headers: ["content-type": "application/json"],
                                              body: Data(#"{"error":"Unauthorized","code":"unauthorized"}"#.utf8))
    /// What callers see while the member has no profile: Happy's own
    /// refusal, an ordinary error, until the name step saves one.
    static let profileRequired = HTTP1Response(status: 403, headers: ["content-type": "application/json"],
                                               body: Data(#"{"error":"This server needs your name before you can use it.","code":"profile_required"}"#.utf8))
    /// What callers see when Happy Cloud's edge kept answering in the
    /// server's place: try again later. Said as Happy not connecting,
    /// never as the server being down.
    static let unavailable = HTTP1Response(status: 503, headers: ["content-type": "application/json"],
                                           body: Data(#"{"error":"Happy couldn’t connect. Check your internet connection and try again.","code":"unavailable"}"#.utf8))

    private enum Outcome { case token(String), signIn, profileRequired, unavailable }

    private func token() async throws -> Outcome {
        do { return .token(try await authorization.bearer()) }
        catch {
            // The refresh just refused is as final for the request that made
            // it as for those after; one that wasn't answered isn't.
            if await authorization.state == .needsSignIn { return .signIn }
            throw error
        }
    }

    /// After `response` came back for `token`: the token to repeat with,
    /// nil when `response` stands, or what callers see instead. `again`:
    /// it already was repeated once.
    private func retry(_ status: Int, contentType: String?, body: Data, token: String, again: Bool = false) async throws -> Outcome? {
        if cloud, let access = CloudServer.Access(status: status, body: body) {
            refused(access)
            return nil
        }
        guard SignInRequired.check(status: status, contentType: contentType, body: body) else { return nil }
        if status == 401, SignInRequired.isHappyError(contentType: contentType, body: body) {
            let who: AuthenticationDiscovery
            do { who = try await discover(token) }
            catch ServerSignInError.rejected { return await edge(again: again, token: token) }
            if who.authenticated {
                // A member with no profile yet is asked their name.
                guard who.userId != nil else { return .profileRequired }
                return again ? await gaveUp() : .token(token)
            }
            if again { return await gaveUp() }
            switch await authorization.renew(after: token) {
            case .token(let next): return .token(next)
            case .failed(let error): throw error
            case .signIn: return .signIn
            }
        }
        return await edge(again: again, token: token)
    }

    /// The edge answered in the server's place.
    private func edge(again: Bool, token: String) async -> Outcome {
        guard cloud else {
            await authorization.signInRequired()
            return .signIn
        }
        if again { return .unavailable }
        switch await authorization.renew(after: token) {
        case .token(let next): return .token(next)
        case .failed: return .unavailable
        case .signIn: return .signIn
        }
    }

    /// Refused again after repeating: a team server needs signing in;
    /// Happy Cloud is unavailable for now.
    private func gaveUp() async -> Outcome {
        if cloud { return .unavailable }
        await authorization.signInRequired()
        return .signIn
    }

    private static func response(_ outcome: Outcome) -> HTTP1Response {
        switch outcome {
        case .profileRequired: profileRequired
        case .unavailable: unavailable
        case .signIn, .token: signInRequired
        }
    }

    /// Sends with the current token, and once more after a refresh.
    private func signed(_ call: (String) async throws -> HTTP1Response) async throws -> HTTP1Response {
        guard case .token(let first) = try await token() else { return Self.signInRequired }
        let response = try await call(first)
        guard let outcome = try await retry(response.status, contentType: response.headers["content-type"], body: response.body, token: first) else { return response }
        guard case .token(let next) = outcome else { return Self.response(outcome) }
        let again = try await call(next)
        guard let second = try await retry(again.status, contentType: again.headers["content-type"], body: again.body, token: next, again: true) else { return again }
        return Self.response(second)
    }

    public func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        try await signed { try await base.request(method: method, path: path, credential: $0, body: body, headers: headers) }
    }

    public func request(method: String, path: String, credential: String, body: Data?, headers: [String: String], category: RequestCategory) async throws -> HTTP1Response {
        try await signed { try await base.request(method: method, path: path, credential: $0, body: body, headers: headers, category: category) }
    }

    private func sending(file: Bool, sent: @escaping @Sendable (Int) -> Void,
                         call: @escaping @Sendable (String, @escaping @Sendable (Int) -> Void) async throws -> HTTP1Response) async throws -> HTTP1Response {
        guard cloud, file else { return try await signed { try await call($0, sent) } }
        let progress = CloudProgress()
        return try await progress.watch { [self] in
            try await signed { token in
                try await call(token) { count in progress.wrote(count); sent(count) }
            }
        }
    }

    public func upload(path: String, credential: String, body: Data) async throws -> HTTP1Response {
        try await signed { try await base.upload(path: path, credential: $0, body: body) }
    }

    public func send(method: String, path: String, credential: String, body: Data, upload: Bool, sent: @escaping @Sendable (Int) -> Void) async throws -> HTTP1Response {
        try await sending(file: upload, sent: sent) { [base] token, report in
            try await base.send(method: method, path: path, credential: token, body: body, upload: upload, sent: report)
        }
    }

    public func send(method: String, path: String, credential: String, body: Data, category: RequestCategory, sent: @escaping @Sendable (Int) -> Void) async throws -> HTTP1Response {
        try await sending(file: category == .file, sent: sent) { [base] token, report in
            try await base.send(method: method, path: path, credential: token, body: body, category: category, sent: report)
        }
    }

    public func send(method: String, path: String, credential: String, body: Data, headers: [String: String], category: RequestCategory, sent: @escaping @Sendable (Int) -> Void) async throws -> HTTP1Response {
        try await sending(file: category == .file, sent: sent) { [base] token, report in
            try await base.send(method: method, path: path, credential: token, body: body, headers: headers, category: category, sent: report)
        }
    }

    private func streamToken() async throws -> Outcome {
        guard cloud else { return try await token() }
        let start = ContinuousClock.now
        defer { CloudRecoveryTiming.record(.credential, since: start) }
        return try await token()
    }

    /// The event stream. A refused head is read whole so its body can be
    /// told apart from Happy's JSON.
    public func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream {
        guard case .token(var token) = try await streamToken() else { return Self.closed(Self.signInRequired) }
        for attempt in 0..<2 {
            let stream = try await base.stream(path: path, credential: token, headers: headers)
            guard ((300..<400).contains(stream.status) && stream.status != 304) || stream.status == 401 || stream.status == 403 else { return stream }
            var body = Data()
            for try await bytes in stream.body {
                body.append(bytes)
                if body.count > 65536 { break }
            }
            let contentType = stream.headers["content-type"]
            switch try await retry(stream.status, contentType: contentType, body: body, token: token, again: attempt > 0) {
            case nil: return Self.closed(HTTP1Response(status: stream.status, headers: stream.headers, body: body))
            case .token(let next)? where attempt == 0: token = next
            case let outcome?: return Self.closed(Self.response(outcome))
            }
        }
        return Self.closed(Self.unavailable)
    }

    private static func closed(_ response: HTTP1Response) -> HTTP1Stream {
        HTTP1Stream(status: response.status, headers: response.headers, body: AsyncThrowingStream { $0.yield(response.body); $0.finish() })
    }

    public func proxyTunnel(_ path: String, credential: String) async throws -> any BrowserStream {
        guard case .token(var token) = try await token() else { throw AgentClientError.revoked }
        for attempt in 0..<2 {
            do { return try await base.proxyTunnel(path, credential: token) }
            catch let refusal as TunnelRefusal {
                switch try await retry(refusal.status, contentType: refusal.contentType, body: refusal.body, token: token, again: attempt > 0) {
                case .token(let next)? where attempt == 0: token = next
                case nil: throw BrowserError.upstream(refusal.status)
                case .profileRequired?: throw BrowserError.upstream(403)
                case .unavailable?: throw BrowserError.upstream(503)
                default: throw AgentClientError.revoked
                }
            }
        }
        throw AgentClientError.revoked
    }

    public func bearer(_ credential: String) async throws -> String {
        guard case .token(let token) = try await token() else { throw AgentClientError.revoked }
        return token
    }

    public func browserConnection() async throws -> any BrowserStream { try await base.browserConnection() }
    public func reset() async { await base.reset() }
    public func reset(_ category: RequestCategory) async { await base.reset(category) }
    public func resumed() async { await base.resumed() }
    public func warm(_ count: Int) async { await base.warm(count) }
    public func close() async { await base.close() }
}
