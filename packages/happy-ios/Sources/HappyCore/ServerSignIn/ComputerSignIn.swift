import Foundation
import HappyCrypto
import HappyWire

/// Signing a computer in from this phone (`SignInRequestLink`): Happy
/// Desktop made a key pair, put its request at the relay and shows the
/// public key as a QR code with four emoji. The phone approves it for the
/// Happy Cloud server open here.
///
/// 1. `claim`: the scanned key and the SHA-256 of a secret made here for
///    this scan alone, kept in memory only. The relay answers the
///    computer's signed request, which is verified against the scanned key
///    before anything of it is shown; one that doesn't verify is cancelled.
/// 2. The person compares the computer's name and the four emoji derived
///    here from the key and the request (`emoji`).
/// 3. `approve`: the cluster seals a grant for the computer with the
///    server's own access token (refreshed once after a `401`), and the
///    sealed grant goes to the relay as it is; or `reject`, which cancels.
///
/// Only the relay (`HappyCloud.accounts`) and the cluster (`HappyCloud.api`)
/// are called, never a host from the code. `429` and `503` are asked again
/// after the time they say, or a growing pause. Neither the key, the
/// secret, the request, a token nor the grant is ever logged (`description`).
public struct ComputerSignIn: Sendable, CustomStringConvertible {
    public let link: SignInRequestLink
    private let secret: String
    private let http: any HTTPTransport
    private let relay: String
    private let api: String
    /// Shared by copies of this scan. Relay cancellation can erase an
    /// already published result, even when its acknowledgement was lost.
    private actor Delivery {
        enum State { case open, submitting(UUID?), cancelled }
        private(set) var state = State.open
        /// Only one of cancellation or initial submission can go first.
        func begin(_ action: State) -> State {
            let previous = state
            if case .open = previous { state = action }
            return previous
        }
    }
    private let delivery = Delivery()

    /// A lost acknowledgement is resolved only by this grant's redemption.
    public var submittedHandoff: UUID? {
        get async {
            guard case .submitting(let handoff) = await delivery.state else { return nil }
            return handoff
        }
    }
    /// How a pause before asking again is waited out; tests make it short.
    var pause: @Sendable (Duration) async throws -> Void = { try await Task.sleep(for: $0) }
    /// How many times a busy answer (`429`, `503`) is asked again.
    static let retries = 3

    public var description: String { "ComputerSignIn(redacted)" }

    public init(_ link: SignInRequestLink, http: any HTTPTransport, relay: String = HappyCloud.accounts, api: String = HappyCloud.api) {
        self.link = link
        self.http = http
        self.relay = relay
        self.api = api
        secret = CanonicalBase64URL.encode(OAuthSignInRequest.randomBytes(32))
    }

    /// The request's ID as the relay names it: b64url(SHA-256(publicKey)).
    static func id(_ publicKey: Data) -> String { CanonicalBase64URL.encode(Hashing.sha256(publicKey)) }

    public enum Platform: String, Sendable { case macos, windows, linux, ios, android }

    /// The computer as its signed request names it.
    public struct Computer: Equatable, Sendable {
        public var name: String
        public var platform: Platform
        public var appVersion: String
    }

    /// The computer's request, verified: what is shown, and what goes on to
    /// the cluster and back to the relay as it came.
    public struct Request: Equatable, Sendable, CustomStringConvertible {
        public let id: String
        let publicKey: String
        let document: String
        let signature: String
        public let expiresAt: Date
        public let computer: Computer
        public let emoji: [String]

        public var description: String { "ComputerSignIn.Request(redacted)" }
    }

    /// The open server's access token, and a new one once the cluster
    /// refused it (nil: none to be had).
    public struct Bearer: Sendable {
        public var current: @Sendable () async throws -> String
        public var renew: @Sendable (_ refused: String) async -> String?
        public static let alwaysCurrent: @Sendable () async -> Bool = { true }
        public var isCurrent: @Sendable () async -> Bool
        var cancelHandoff: (@Sendable (_ handoff: String, _ token: String) async -> Void)?
        public init(current: @escaping @Sendable () async throws -> String, renew: @escaping @Sendable (String) async -> String?,
                    isCurrent: @escaping @Sendable () async -> Bool = Bearer.alwaysCurrent) {
            self.current = current; self.renew = renew; self.isCurrent = isCurrent
        }
    }

    public enum Failure: Error, Equatable, Sendable {
        /// Another device claimed the code first.
        case claimed
        case expired
        /// The computer cancelled it.
        case cancelled
        /// Gone, or not known to the relay.
        case notFound
        /// The relay or the cluster refused what was sent, or answered
        /// something unreadable.
        case invalid
        /// The request didn't verify against the scanned key: never shown.
        case unverified
        /// Still busy or rate-limited after asking again.
        case busy
        case offline
        /// The server's session can't get a token the cluster takes.
        case unauthorized
        /// Another device approved the request already, or the computer
        /// redeemed it (the cluster's `400 invalid`, "already approved").
        case alreadyApproved
        /// The cluster won't let this member sign a computer in.
        case forbidden
        /// This phone's own sign-in came from another device, which can't be
        /// passed on again.
        case ineligible
    }

    // MARK: Claim

    /// Claims the scanned request and verifies it. A request that doesn't
    /// verify is cancelled before `unverified` is thrown.
    public func claim() async throws -> Request {
        struct Body: Decodable { let id: String; let publicKey: String; let document: String; let signature: String; let expiresAt: Double }
        let publicKey = CanonicalBase64URL.encode(link.publicKey)
        let (status, data) = try await post(relay + "/v2/auth/sign-in-request/claim", ["publicKey": publicKey, "claimHash": PhonePairing.hash(secret)])
        guard status == 200 else { throw Self.relayFailure(status, data) }
        guard let body = try? JSONDecoder().decode(Body.self, from: data) else {
            await cancel()
            throw Failure.unverified
        }
        guard let request = Self.verified(body.id, publicKey: body.publicKey, document: body.document, signature: body.signature,
                                          expiresAt: body.expiresAt, scanned: link.publicKey) else {
            await cancel()
            throw Failure.unverified
        }
        return request
    }

    /// The request, if it is the scanned key's: the same key, its ID, a
    /// signature by that key over the document, and a document this app reads.
    static func verified(_ id: String, publicKey: String, document: String, signature: String, expiresAt: Double, scanned: Data) -> Request? {
        guard CanonicalBase64URL.decode(publicKey) == scanned, id == Self.id(scanned),
              let documentBytes = CanonicalBase64URL.decode(document), let signatureBytes = CanonicalBase64URL.decode(signature), signatureBytes.count == 64,
              SigningKeyPair.verify(signature: signatureBytes, message: Data("happy-sign-in-request:v1\n".utf8) + documentBytes, publicKey: scanned),
              let computer = Self.computer(documentBytes), expiresAt.isFinite else { return nil }
        return Request(id: id, publicKey: publicKey, document: document, signature: signature, expiresAt: Date(timeIntervalSince1970: expiresAt / 1000),
                       computer: computer, emoji: emoji(publicKey: scanned, document: documentBytes))
    }

    /// The signed document: `{"v":1,"encryptionKey","name","platform","appVersion"}`.
    static func computer(_ document: Data) -> Computer? {
        guard case .object(let fields)? = try? JSONValue.decode(document), case .number(let v)? = fields["v"], v == 1,
              let key = fields["encryptionKey"]?.stringValue, CanonicalBase64URL.decode(key)?.count == 32,
              let name = fields["name"]?.stringValue, (1...100).contains(name.count),
              let platform = fields["platform"]?.stringValue.flatMap(Platform.init(rawValue:)),
              let version = fields["appVersion"]?.stringValue, version.count <= 40 else { return nil }
        return Computer(name: name, platform: platform, appVersion: version)
    }

    // MARK: Emoji

    /// The 64 emoji the four are drawn from, in the contract's order (❄
    /// without a variation selector).
    static let emojiTable: [String] = """
    🐶 🐱 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🐔 🐧 🐦 🦆 🦉 🐴 🦄 🐝 🦋 🐌 🐢 🐍 🐙 🦀 🐬 🐳 🦈 🐘 🦒 🦓 \
    🌵 🌲 🌻 🌹 🍀 🍄 🌙 ⭐ 🔥 🌈 \u{2744} 🍎 🍌 🍇 🍓 🍒 🍕 🍔 🍩 🍪 🎂 🍿 ⚽ 🏀 🎸 🎲 🚀 🚲 ⛵ 🎈 🔑 📚
    """.split(separator: " ").map(String.init)

    /// SHA-256 of `happy-sign-in-request:emoji:v1\n` ‖ key ‖ document; the
    /// first four bytes, each mod 64, pick from `emojiTable`.
    static func emoji(publicKey: Data, document: Data) -> [String] {
        let digest = Hashing.sha256(Data("happy-sign-in-request:emoji:v1\n".utf8) + publicKey + document)
        return digest.prefix(4).map { emojiTable[Int($0) % 64] }
    }

    // MARK: Answer

    /// The emoji don't match: the request is cancelled.
    public func reject(_ request: Request) async { await cancel() }

    /// Tells the relay this phone gave up; whatever it answers, nothing more is asked.
    public func cancel() async {
        guard case .open = await delivery.begin(.cancelled) else { return }
        _ = try? await post(relay + "/v2/auth/sign-in-request/cancel", ["id": Self.id(link.publicKey), "claimSecret": secret], retries: 0)
    }

    /// Only the final onboarding step has an intent. It belongs to the
    /// cluster request alone, outside both the signed document and the relay.
    public enum Intent: String, Sendable { case inference, pair }

    private struct Grant: Decodable {
        let sealed: String
        let onboarding: String?
        let handoffId: String?
    }

    /// The cluster seals a grant for the computer and the relay passes it
    /// on. An older cluster may ignore the intent, so return only its echo.
    @discardableResult
    public func approve(_ request: Request, bearer: Bearer, onboarding: Intent? = nil,
                        rejected: (@Sendable (String) async -> Void)? = nil) async throws -> Intent? {
        let (grant, token) = try await grant(request, bearer: bearer, onboarding: onboarding)
        // The cluster rechecks inference when it grants the request. It may
        // have accepted the other intent since the phone's last read.
        let accepted = onboarding == nil ? nil : grant.onboarding.flatMap(Intent.init(rawValue:))
        let handoff = accepted == .inference ? grant.handoffId.flatMap(UUID.init(uuidString:)) : nil
        let (status, data) = try await post(relay + "/v2/auth/sign-in-request/result",
                                            ["id": request.id, "claimSecret": secret, "result": grant.sealed],
                                            retriesOffline: true, bearer: bearer, handoff: handoff) {
            guard handoff != nil, let id = grant.handoffId else { return }
            // Dismissing the scanner can cancel its task. Cleanup belongs
            // to the issued grant and must survive that dismissal.
            await Task {
                if let cancel = bearer.cancelHandoff { await cancel(id, token) }
                else { await rejected?(id) }
            }.value
        }
        guard status == 204 else { throw Self.relayFailure(status, data) }
        return accepted
    }

    private func grant(_ request: Request, bearer: Bearer, onboarding: Intent?) async throws -> (Grant, String) {
        let body = ["requestId": request.id, "publicKey": request.publicKey, "document": request.document, "signature": request.signature]
        guard await bearer.isCurrent() else { throw Failure.cancelled }
        var token: String
        do { token = try await bearer.current() } catch is CancellationError { throw CancellationError() } catch { throw Failure.unauthorized }
        var renewed = false
        while true {
            let (status, data) = try await post(api + "/v1/device-grants", body, authorization: token, onboarding: onboarding, bearer: bearer)
            switch status {
            case 200:
                guard let grant = try? JSONDecoder().decode(Grant.self, from: data), CanonicalBase64URL.decode(grant.sealed) != nil else { throw Failure.invalid }
                return (grant, token)
            case 401:
                guard await bearer.isCurrent() else { throw Failure.cancelled }
                guard !renewed, let next = await bearer.renew(token) else { throw Failure.unauthorized }
                renewed = true
                token = next
            case 403: throw Self.code(data) == "ineligible" ? Failure.ineligible : Failure.forbidden
            case 400 where Self.message(data)?.lowercased().contains("already approved") == true: throw Failure.alreadyApproved
            case 429, 500...599: throw Failure.busy
            default: throw Failure.invalid
            }
        }
    }

    // MARK: Requests

    private static func code(_ data: Data) -> String? { (try? JSONValue.decode(data))?["code"]?.stringValue }
    private static func message(_ data: Data) -> String? { (try? JSONValue.decode(data))?["error"]?.stringValue }

    static func relayFailure(_ status: Int, _ data: Data) -> Failure {
        switch status {
        case 409: .claimed
        case 410: code(data) == "cancelled" ? .cancelled : .expired
        case 404: .notFound
        case 429, 500...599: .busy
        default: .invalid
        }
    }

    /// Posts `body`, asking again after a `429` or `503` (and, with
    /// `retriesOffline`, after no answer) up to `retries` times.
    private func post(_ address: String, _ body: [String: String], authorization: String? = nil, onboarding: Intent? = nil,
                      retries: Int = Self.retries, retriesOffline: Bool = false, bearer: Bearer? = nil,
                      handoff: UUID? = nil, rejected: (@Sendable () async -> Void)? = nil) async throws -> (Int, Data) {
        guard let url = URL(string: address) else { throw Failure.invalid }
        var headers = ["Content-Type": "application/json", "Accept": "application/json"]
        if let authorization { headers["Authorization"] = "Bearer " + authorization }
        let request = HTTPRequest(method: "POST", url: url, headers: headers, body: try JSONSerialization.data(withJSONObject: body, options: .sortedKeys))
            .cloudCredentials(onboarding: onboarding)
        var backoff: Duration = .seconds(1)
        var attempt = 0
        while true {
            if let bearer {
                let current = await bearer.isCurrent()
                if Task.isCancelled || !current {
                    // No result was ever submitted. On a retry an earlier
                    // attempt could already have reached the desktop.
                    if attempt == 0 { await rejected?() }
                    try Task.checkCancellation()
                    throw Failure.cancelled
                }
            }
            if let rejected, attempt == 0 {
                switch await delivery.begin(.submitting(handoff)) {
                case .open: break
                case .cancelled: await rejected(); throw Failure.cancelled
                case .submitting: throw Failure.alreadyApproved
                }
            }
            let response: HTTPResponse
            do {
                response = try await http.send(request)
            } catch is CancellationError {
                throw CancellationError()
            } catch {
                guard retriesOffline, attempt < retries else { throw Failure.offline }
                attempt += 1
                try await pause(backoff)
                backoff = min(backoff * 2, .seconds(30))
                continue
            }
            // After a lost acknowledgement the relay may already have
            // delivered the grant. Only an explicit first refusal can undo it.
            if attempt == 0, [400, 403, 404, 410].contains(response.status) { await rejected?() }
            guard response.status == 429 || response.status == 503, attempt < retries else { return (response.status, response.body) }
            attempt += 1
            let said = response.headers.first { $0.key.lowercased() == "retry-after" }.flatMap { Int($0.value.trimmingCharacters(in: .whitespaces)) }
            try await pause(min(max(said.map { Duration.seconds($0) } ?? .zero, backoff), .seconds(30)))
            backoff = min(backoff * 2, .seconds(30))
        }
    }
}

extension ComputerSignIn {
    /// Which of `kept`, the Happy Cloud servers signed in to here, a code
    /// scanned outside setup is for: the server whose onboarding chat is open
    /// (`chats`, the account's, by origin), never the one that happens to be
    /// `open` behind it; with no chat open, or none known of (the list not
    /// read, nil), the open one. Nil where it is known to be unsure, and the
    /// person picks: more than one chat, or a chat's server not signed in to here.
    public static func server(among kept: [AgentConnection], open: String?, chats: [String]?) -> String? {
        guard let chats, !chats.isEmpty else { return kept.contains { $0.id == open } ? open : nil }
        return chats.count == 1 ? InstanceLinkRoute.connection(server: chats[0], in: kept, active: open) : nil
    }

    /// What each saved sign-in is called where the person picks one: its
    /// `name` alone where no other reads the same; else with its server's
    /// address, and on one server its `member`'s name, where one is kept.
    public static func names(_ signIns: [(name: String, server: String, member: String?)]) -> [String] {
        let placed = signIns.map { each in
            signIns.contains { $0.name == each.name && $0.server != each.server }
                ? "\(each.name) · \(HappyCloud.handle(server: each.server) ?? each.server)" : each.name
        }
        return zip(placed, signIns).map { name, each in
            guard let member = each.member, placed.filter({ $0 == name }).count > 1 else { return name }
            return "\(name) · \(member)"
        }
    }

    /// Which of `named`, saved sign-ins by ID with their final `names`, may
    /// be picked. Of those that still read the same only the `open` one
    /// (`openOne`), which the person can tell; with none of them open, none.
    public static func offers(_ named: [(id: String, name: String)], open: String?) -> (offered: Set<String>, openOne: String?) {
        let alike = Dictionary(grouping: named, by: \.name).filter { $0.value.count > 1 }
        let openOne = open.flatMap { id in alike.values.contains { $0.contains { $0.id == id } } ? id : nil }
        let hidden = Set(alike.values.flatMap { $0.map(\.id) }).subtracting(openOne.map { [$0] } ?? [])
        return (Set(named.map(\.id)).subtracting(hidden), openOne)
    }
}
