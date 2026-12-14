import Foundation
import HappyCrypto
import HappyWire

/// Signing this phone in from Happy Desktop's code (`PhonePairingLink`):
/// Happy Desktop is signed in to a Happy Cloud server and offers this phone
/// the same account and server. Everything goes to Happy Cloud's own API
/// (`HappyCloud.api`), never to a host from the code; nothing carries a
/// credential of this phone's.
///
/// 1. `claim`: the code and the SHA-256 of a secret made here for this
///    scan alone, kept in memory only. The API answers four emoji, which
///    the phone shows as they are, when the code expires, and who
///    confirms them (`Confirmation`). A claim whose answer was lost is
///    asked again with the same secret, which answers the same
///    (`claimRetrying`).
/// 2. With `confirmation: "phone"` (Happy Desktop opted in), the person
///    compares the four here and says They match: only then `confirm`
///    (`POST /v1/phone-pairing/confirm`), asked again until it answers
///    while the code lasts, since a repeat answers the same. Don't match
///    is `cancel`. Without the field (an older Happy Desktop), the
///    computer confirms, as before. Any other value fails closed.
/// 3. `redeem`, every two seconds: `202` until the code is confirmed;
///    then, once, a new token set for that account and server, its own
///    refresh family.
/// 4. `cancel`, when the person cancels here; it is idempotent.
///
/// The server is named only by the redeemed tokens; its address is built
/// from the app's own base (`HappyCloud.server(named:)`). Neither the
/// code, the secret nor a token is ever logged (`description`).
public struct PhonePairing: Sendable, CustomStringConvertible {
    public let link: PhonePairingLink
    private let secret: String
    private let http: any HTTPTransport
    private let api: String

    public var description: String { "PhonePairing(redacted)" }

    public init(_ link: PhonePairingLink, http: any HTTPTransport, api: String = HappyCloud.api) {
        self.link = link
        self.http = http
        self.api = api
        secret = CanonicalBase64URL.encode(OAuthSignInRequest.randomBytes(32))
    }

    /// The lowercase hex SHA-256 of `secret`'s UTF-8 bytes.
    static func hash(_ secret: String) -> String {
        Hashing.sha256(Data(secret.utf8)).map { String(format: "%02x", $0) }.joined()
    }

    /// Who says the emoji match.
    public enum Confirmation: Equatable, Sendable {
        /// This phone: They match, then `confirm`.
        case phone
        /// Happy Desktop, as before the phone confirmed (no field).
        case desktop
    }

    public struct Claim: Equatable, Sendable {
        public var emoji: [String]
        public var expiresAt: Date
        public var confirmation: Confirmation = .desktop
    }

    /// The token set Happy Desktop's approval let this phone redeem.
    public struct Redeemed: Sendable {
        public var server: String
        public var access: OAuthAccess
        public var grant: OAuthGrant
        public var accountLabel: String?
    }

    public enum Answer: Sendable {
        case waiting
        case redeemed(Redeemed)
    }

    public enum Failure: Error, Equatable, Sendable {
        /// The code was claimed by another scan.
        case claimed
        case expired
        /// Desktop said the emoji don't match, or cancelled.
        case cancelled
        /// Wrong secret, or redeemed already (a lost answer: scan again).
        case notFound
        /// The account or Desktop's session is gone.
        case forbidden
        case invalid
        /// Busy or rate-limited: asked again later, within the expiry.
        case retry(after: Duration)
        case offline
    }

    /// Claims the code for this scan.
    public func claim() async throws -> Claim {
        struct Body: Decodable { let emoji: [String]; let expiresAt: Double; let confirmation: String? }
        let (status, data) = try await post("claim", ["code": link.code, "phoneSecretHash": Self.hash(secret)])
        guard status == 200 else { throw Self.failure(status, data) }
        guard let body = try? JSONDecoder().decode(Body.self, from: data), let emoji = PairingEmoji.valid(body.emoji) else { throw Failure.invalid }
        let confirmation: Confirmation
        switch body.confirmation {
        case nil: confirmation = .desktop
        case "phone": confirmation = .phone
        // A newer way to confirm this phone doesn't know: never guessed at.
        default: throw Failure.invalid
        }
        return Claim(emoji: emoji, expiresAt: Date(timeIntervalSince1970: body.expiresAt / 1000), confirmation: confirmation)
    }

    /// Claims, asking again with the same secret when no answer came
    /// (offline) or the API was busy: the same scan's claim answers the
    /// same while it lasts, so a lost answer is never a lost code.
    public func claimRetrying(attempts: Int = 4, delay: Duration = .seconds(1)) async throws -> Claim {
        var attempt = 1
        while true {
            do { return try await claim() }
            catch let failure as Failure where attempt < attempts {
                switch failure {
                case .offline: try await Task.sleep(for: delay)
                case .retry(let after): try await Task.sleep(for: max(after, delay))
                default: throw failure
                }
            }
            attempt += 1
        }
    }

    /// The person said the four emoji match: tells the API, once it
    /// answers `{approved: true}`. Only ever after They match.
    public func confirm() async throws {
        struct Body: Decodable { let approved: Bool }
        let (status, data) = try await post("confirm", ["code": link.code, "phoneSecret": secret])
        guard status == 200 else { throw Self.failure(status, data) }
        guard (try? JSONDecoder().decode(Body.self, from: data))?.approved == true else { throw Failure.invalid }
    }

    /// `confirm`, asked again while no answer comes or the API is busy,
    /// until `expiresAt`: a repeat answers the same until redeemed.
    public func confirmRetrying(until expiresAt: Date, interval: Duration = .seconds(2)) async throws {
        var backoff: Duration = .seconds(2)
        while Date() < expiresAt {
            try Task.checkCancellation()
            do { return try await confirm() }
            catch Failure.offline { try await Task.sleep(for: interval) }
            catch Failure.retry(let after) {
                try await Task.sleep(for: max(after, backoff))
                backoff = min(backoff * 2, .seconds(30))
            }
        }
        throw Failure.expired
    }

    /// Asks once whether the computer confirmed; redeemed, the tokens.
    public func redeem() async throws -> Answer {
        struct Body: Decodable {
            let access_token: String
            let token_type: String?
            let expires_in: Double?
            let refresh_token: String
            let accountLabel: String?
            let serverName: String
        }
        let (status, data) = try await post("redeem", ["code": link.code, "phoneSecret": secret])
        switch status {
        case 202: return .waiting
        case 200:
            guard let body = try? JSONDecoder().decode(Body.self, from: data), body.token_type.map({ $0.lowercased() == "bearer" }) ?? true,
                  HappyCloud.isValidName(body.serverName), !body.access_token.isEmpty, !body.refresh_token.isEmpty else { throw Failure.invalid }
            let server = HappyCloud.server(named: body.serverName)
            let method = HappyCloud.method(server: server)
            let grant = OAuthGrant(refreshToken: body.refresh_token, refreshUrl: method.refreshUrl, clientId: method.clientId, resource: method.resource, audience: server + "/")
            let access = OAuthAccess(token: body.access_token, expiresAt: body.expires_in.map { Date().addingTimeInterval($0) })
            return .redeemed(Redeemed(server: server, access: access, grant: grant, accountLabel: body.accountLabel))
        default: throw Self.failure(status, data)
        }
    }

    /// Tells the API this phone gave up; whatever it answers, nothing more is asked.
    public func cancel() async {
        _ = try? await post("cancel", ["code": link.code, "phoneSecret": secret])
    }

    /// Redeems every `interval` until the computer answers or `expiresAt`
    /// passes; busy or rate-limited, asked again after the time it says.
    public func waitForApproval(until expiresAt: Date, interval: Duration = .seconds(2)) async throws -> Redeemed {
        var backoff: Duration = .seconds(3)
        while Date() < expiresAt {
            try Task.checkCancellation()
            do {
                if case .redeemed(let redeemed) = try await redeem() { return redeemed }
                backoff = .seconds(3)
                try await Task.sleep(for: interval)
            } catch Failure.retry(let after) {
                try await Task.sleep(for: max(after, backoff))
                backoff = min(backoff * 2, .seconds(30))
            } catch Failure.offline {
                try await Task.sleep(for: interval)
            }
        }
        throw Failure.expired
    }

    private static func failure(_ status: Int, _ data: Data) -> Failure {
        let code = (try? JSONValue.decode(data))?["code"]?.stringValue
        switch status {
        case 409: return .claimed
        case 400: return .invalid
        case 410: return code == "cancelled" ? .cancelled : .expired
        case 404: return .notFound
        case 403: return .forbidden
        case 429: return .retry(after: .seconds(3))
        case 503, 500...599: return .retry(after: .seconds(2))
        default: return .invalid
        }
    }

    private func post(_ action: String, _ body: [String: String]) async throws -> (Int, Data) {
        guard let url = URL(string: api + "/v1/phone-pairing/" + action) else { throw Failure.invalid }
        let data = try JSONSerialization.data(withJSONObject: body, options: .sortedKeys)
        let request = HTTPRequest(method: "POST", url: url, headers: ["Content-Type": "application/json", "Accept": "application/json"], body: data)
        do {
            let response = try await http.send(request)
            return (response.status, response.body)
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw Failure.offline
        }
    }
}
