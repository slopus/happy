import Foundation

extension CloudServer {
    /// Whether the account may use a Happy Cloud server yet (the cluster's
    /// waitlist), as the server itself says: `GET /v0/server/access` with
    /// the server's token, and a `403` from any other route of it while
    /// it isn't active. Neither is a sign-out: the tokens stay.
    public enum Access: String, Equatable, Sendable {
        case active, waitlisted, banned

        /// The server's word. One this phone doesn't know waits, as
        /// waitlisted does, rather than letting the account in.
        public init(word: String) { self = Access(rawValue: word) ?? .waitlisted }

        /// A route's refusal for a server that isn't active: `403`
        /// `{ code: "server_waitlisted" | "server_banned" }`. Nil for any
        /// other answer, `403 forbidden` (not a member) among them.
        public init?(status: Int, body: Data) {
            guard status == 403, let object = try? JSONSerialization.jsonObject(with: body) as? [String: Any] else { return nil }
            switch object["code"] as? String {
            case "server_waitlisted": self = .waitlisted
            case "server_banned": self = .banned
            default: return nil
            }
        }

        /// Asks the server at `origin` once, with `token`: `200
        /// { access }`; a `404` is a server from before the waitlist,
        /// active. Nil when the token was refused (`401`): renew it and
        /// ask again. Anything else, `403 forbidden` among it, throws.
        public static func ask(_ origin: String, token: String, http: any HTTPTransport) async throws -> Access? {
            let base = origin.hasSuffix("/") ? String(origin.dropLast()) : origin
            guard let url = URL(string: base + "/v0/server/access") else { throw ServerSignInError.invalidURL }
            let response = try await http.send(HTTPRequest(method: "GET", url: url, headers: ["Accept": "application/json", "Authorization": "Bearer \(token)"]))
            switch response.status {
            case 200:
                struct Answer: Decodable { let access: String }
                guard let answer = try? JSONDecoder().decode(Answer.self, from: response.body) else { throw CloudAccountError.invalidResponse }
                return Access(word: answer.access)
            case 404: return .active
            case 401: return nil
            default:
                if let refusal = Access(status: response.status, body: response.body) { return refusal }
                struct Failure: Decodable { let code: String?; let error: String? }
                let failure = try? JSONDecoder().decode(Failure.self, from: response.body)
                throw CloudAccountError.refused(status: response.status, code: failure?.code, message: failure?.error)
            }
        }
    }
}
