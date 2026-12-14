import Foundation
import HappyWire

/// Approving Happy Desktop's Happy Cloud sign-in from a phone signed in to
/// the same server (`DesktopSignInLink`). Both go to that server's own
/// API, never to a host from the code:
///
/// 1. `preview` (`POST /v0/desktop-signin/preview`): who asks (the
///    computer's name), as whom, on which server, until when, and the four
///    emoji Happy Desktop shows. A preview without four showable emoji is
///    refused (`Failure.invalid`): nothing is approved on a comparison that
///    couldn't be made.
/// 2. `approve` (`POST /v0/desktop-signin/approve`), only after the
///    person said the emoji match, posted once. A second approval after a
///    success answers 404, so a lost answer is never asked again here: the
///    person is told it may have gone through and to look at the computer
///    (`Failure.unconfirmed`).
///
/// The only value approve accepts is a preview for this link, this member
/// and this server. Nothing from the link can select an endpoint.
public struct DesktopSignIn: Sendable {
    public enum Failure: Error, Equatable, Sendable {
        case signInRequired, forbidden, expired, invalid, rateLimited, unavailable
        /// Approve was sent and no answer came back: it may have gone through.
        case unconfirmed
    }

    public let computerName: String
    public let accountLabel: String
    public let serverName: String
    public let emoji: [String]
    public let expiresAt: Date
    /// The connection whose session approves.
    public var connection: String { session.id }
    fileprivate let session: Session
    fileprivate let link: DesktopSignInLink

    private struct Preview: Decodable {
        let computerName: String
        let accountLabel: String
        let serverId: UUID
        let serverName: String
        let expiresAt: Int64
        let emoji: [String]?
    }

    /// Whether a name the server sent can be shown as it is. The computer
    /// name is supplied by the requesting desktop, so nothing in it may
    /// break its line or reorder what is read: no control characters, no
    /// line or paragraph separators, and none of the bidi controls
    /// (marks, embeddings, overrides and isolates). The joiners names are
    /// written with stay: an emoji's zero-width joiner, Persian's
    /// zero-width non-joiner.
    static func valid(_ text: String) -> Bool {
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, text.utf8.count <= 1024 else { return false }
        return !text.unicodeScalars.contains { scalar in
            switch scalar.properties.generalCategory {
            case .control, .lineSeparator, .paragraphSeparator: true
            default: bidiControls.contains(scalar.value)
            }
        }
    }

    /// U+061C, U+200E–U+200F, U+202A–U+202E and U+2066–U+2069.
    private static let bidiControls: Set<UInt32> = Set([0x061C, 0x200E, 0x200F] + Array(0x202A...0x202E) + Array(0x2066...0x2069))

    fileprivate init(session: Session, link: DesktopSignInLink, now: Date = Date()) async throws {
        let data = try await session.post(link, approvingBefore: nil)
        guard let preview = try? JSONDecoder().decode(Preview.self, from: data), preview.serverName == session.name,
              Self.valid(preview.computerName), Self.valid(preview.accountLabel), let emoji = PairingEmoji.valid(preview.emoji) else { throw Failure.invalid }
        expiresAt = Date(timeIntervalSince1970: Double(preview.expiresAt) / 1000)
        guard expiresAt > now else { throw Failure.expired }
        computerName = preview.computerName
        accountLabel = preview.accountLabel
        serverName = preview.serverName
        self.emoji = emoji
        self.session = session
        self.link = link
    }

    fileprivate struct Session: Sendable {
        let id: String
        let member: String
        let name: String
        let authorization: ServerAuthorization
        let http: any HTTPTransport

        func post(_ link: DesktopSignInLink, approvingBefore deadline: Date?) async throws -> Data {
            let origin = HappyCloud.server(named: name)
            let action = deadline == nil ? "preview" : "approve"
            guard let url = URL(string: origin + "/v0/desktop-signin/" + action) else { throw Failure.invalid }
            var token: String
            do { token = try await authorization.bearer() }
            catch { throw await authorization.state == .needsSignIn ? Failure.signInRequired : Failure.unavailable }
            for attempt in 0...1 {
                try Task.checkCancellation()
                if let deadline, deadline <= Date() { throw Failure.expired }
                guard OAuthAudience(origin + "/")?.accepts(token) == true else { throw Failure.signInRequired }
                let response: HTTPResponse
                do {
                    response = try await http.send(HTTPRequest(method: "POST", url: url, headers: [
                        "Authorization": "Bearer \(token)", "Content-Type": "application/json", "Accept": "application/json"
                    ], body: try JSONEncoder().encode(link)))
                } catch is CancellationError {
                    throw CancellationError()
                } catch {
                    // An approval that left may have landed; a preview asked nothing.
                    throw deadline == nil ? Failure.unavailable : Failure.unconfirmed
                }
                switch response.status {
                case 200: return response.body
                case 400: throw Failure.invalid
                case 401 where attempt == 0:
                    switch await authorization.renew(after: token) {
                    case .token(let next): token = next
                    case .signIn: throw Failure.signInRequired
                    case .failed: throw Failure.unavailable
                    }
                case 401: throw Failure.signInRequired
                case 403: throw Failure.forbidden
                case 404, 410: throw Failure.expired
                case 429: throw Failure.rateLimited
                case 500...599 where deadline != nil: throw Failure.unconfirmed
                default: throw Failure.unavailable
                }
            }
            throw Failure.signInRequired
        }
    }
}

extension AgentConnections {
    /// Only Cloud's own server grant qualifies. A pairing (even one using a
    /// Cloud-looking URL), a relay, and a custom OAuth provider never do.
    private func desktopSession(_ id: String) -> DesktopSignIn.Session? {
        guard let credential = credential(for: id), let origin = credential.publicUrl,
              let name = HappyCloud.serverName(origin), let signIn = credential.signIn,
              let member = signIn.userId, !member.isEmpty, refusals[id] == nil,
              usable.contains(where: { $0.id == id && !$0.revoked && $0.server == origin }) else { return nil }
        let method = HappyCloud.method(server: origin)
        let grant = signIn.grant
        guard signIn.method.tokenUrl == method.tokenUrl, grant.clientId == method.clientId,
              grant.refreshUrl == method.refreshUrl, grant.resource == method.resource,
              grant.audience == nil || grant.audience == origin + "/" else { return nil }
        return .init(id: id, member: member, name: name, authorization: authorization(credential, for: id), http: tokens.http)
    }

    /// The Happy Cloud servers signed in here that can approve a computer's sign-in.
    public var desktopSignInAccounts: [AgentConnection] { usable.filter { desktopSession($0.id) != nil } }

    public func previewDesktopSignIn(_ link: DesktopSignInLink, on id: String) async throws -> DesktopSignIn {
        guard let session = desktopSession(id) else { throw DesktopSignIn.Failure.signInRequired }
        return try await DesktopSignIn(session: session, link: link)
    }

    /// Approves, once, after the person said the four emoji match: the
    /// request is posted a single time, and a failure is thrown, never
    /// tried again here. Approved, the server's Setup desktop app is done
    /// (`SetupDesktopOffer`): the computer is linked.
    public func approveDesktopSignIn(_ preview: DesktopSignIn, offers: SetupDesktopOffer = .shared) async throws {
        struct Answer: Decodable { let approved: Bool }
        let shown = preview.session
        guard PairingEmoji.valid(preview.emoji) != nil else { throw DesktopSignIn.Failure.invalid }
        guard let current = desktopSession(shown.id), current.authorization === shown.authorization,
              current.name == shown.name, current.member == shown.member else { throw DesktopSignIn.Failure.signInRequired }
        let data = try await current.post(preview.link, approvingBefore: preview.expiresAt)
        guard (try? JSONDecoder().decode(Answer.self, from: data))?.approved == true else { throw DesktopSignIn.Failure.invalid }
        offers.answer(current.id)
    }
}
