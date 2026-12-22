import Foundation
import HappyWire

/// Where ChatGPT's browser sign-in comes back to the phone
/// (`GET /v0/provider-clis/codex` `signIn.loopback`): OpenAI's Codex client
/// redirects only to `http://127.0.0.1:<port><path>`, so the app listens
/// there, says which port it bound, and hands what arrives to the server.
/// The server keeps the PKCE verifier and `state`; the phone only sees the
/// authorize page and the callback's address.
public struct CloudSignInLoopback: Equatable, Sendable {
    public static let host = "127.0.0.1"

    /// In the order to try them.
    public var ports: [Int]
    public var path: String

    public init(ports: [Int], path: String) {
        self.ports = ports
        self.path = path
    }

    /// From a `providerCli`'s `signIn`: only where `methods` has `browser`
    /// and `loopback` is there, on 127.0.0.1 and nowhere else. Otherwise nil,
    /// and the sign-in stays the device code.
    public init?(signIn: JSONValue?) {
        guard let signIn, signIn["methods"]?.arrayValue?.contains(.string("browser")) == true,
              let loopback = signIn["loopback"], loopback["host"]?.stringValue == Self.host,
              let path = loopback["path"]?.stringValue, path.hasPrefix("/") else { return nil }
        let ports = (loopback["ports"]?.arrayValue ?? []).compactMap(\.numberValue).compactMap { value -> Int? in
            let port = Int(exactly: value)
            return port.flatMap { (1...65535).contains($0) ? $0 : nil }
        }
        guard !ports.isEmpty else { return nil }
        self.init(ports: ports, path: path)
    }
}

/// What the loopback listener does with one HTTP request. Pure, so the
/// rules (only `GET <path>`, only the sign-in's own `state`) are tested
/// on Linux; `LoopbackCallbackListener` only moves the bytes.
public enum LoopbackCallback {
    public enum Outcome: Equatable, Sendable {
        /// Another path or method: 404, and keep listening.
        case notFound
        /// The callback's path, but not this sign-in's `state` (or not yet
        /// known): refused, and keep listening.
        case mismatched
        /// The sign-in's callback: `url` is what OpenAI sent, rebuilt whole,
        /// to forward once; `failed` when it carries `error=`.
        case callback(url: String, failed: Bool)
    }

    /// The most a request's head may be; anything longer is refused.
    public static let headLimit = 16 * 1024

    /// The request line of `head` (`GET /auth/callback?… HTTP/1.1`) against
    /// the sign-in's `path` and expected `state`.
    public static func outcome(head: String, port: Int, path: String, state: String?) -> Outcome {
        let line = head.split(separator: "\r\n", maxSplits: 1, omittingEmptySubsequences: false).first ?? ""
        let parts = line.split(separator: " ", omittingEmptySubsequences: true)
        guard parts.count == 3, parts[0] == "GET", parts[2].hasPrefix("HTTP/1.") else { return .notFound }
        let target = String(parts[1])
        guard target.hasPrefix("/"), let components = URLComponents(string: "http://\(CloudSignInLoopback.host):\(port)\(target)"),
              components.path == path else { return .notFound }
        let query = components.queryItems ?? []
        guard let state, !state.isEmpty, query.first(where: { $0.name == "state" })?.value == state else { return .mismatched }
        return .callback(url: "http://\(CloudSignInLoopback.host):\(port)\(target)", failed: query.contains { $0.name == "error" })
    }

    /// The whole reply for `outcome`: a small page that needs nothing else
    /// to show, and the connection closes after it.
    public static func reply(_ outcome: Outcome) -> Data {
        let (status, title, text): (String, String, String) = switch outcome {
        case .callback(_, failed: false): ("200 OK", "Signed in", "Signed in — return to Happy.")
        case .callback(_, failed: true): ("200 OK", "Sign-in didn’t finish", "ChatGPT didn’t finish the sign-in. Return to Happy to try again.")
        case .mismatched: ("400 Bad Request", "Not this sign-in", "This address isn’t for the sign-in Happy is waiting for.")
        case .notFound: ("404 Not Found", "Not found", "Nothing here.")
        }
        let page = """
        <!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">\
        <title>\(title)</title><style>body{font:17px -apple-system,system-ui,sans-serif;display:flex;min-height:90vh;\
        align-items:center;justify-content:center;text-align:center;color:#111;background:#fff}\
        @media(prefers-color-scheme:dark){body{color:#eee;background:#000}}</style></head>\
        <body><p>\(text)</p></body></html>
        """
        let body = Data(page.utf8)
        let head = "HTTP/1.1 \(status)\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: \(body.count)\r\n"
            + "Cache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n"
        return Data(head.utf8) + body
    }
}

/// Hands a callback's address to the server
/// (`POST /v0/provider-clis/<cli>/sign-in/callback`), once: one
/// `mutationId` for an address across retries, and an address already
/// taken is not sent again. The address is a secret: kept only in memory
/// for as long as this lives, never logged.
public actor CloudSignInCallbackForwarder {
    private let client: AgentClient
    private let cli: CloudSignIn.CLI
    private let sleep: @Sendable (Double) async throws -> Void
    private var mutations: [String: String] = [:]
    private var taken: [String: CloudSignIn] = [:]

    /// Waits `seconds`: the default between tries, stored once rather than
    /// a closure literal in a default argument (`AsyncDefaultArgumentTests`).
    public static let taskSleep: @Sendable (Double) async throws -> Void = { try await Task.sleep(for: .seconds($0)) }

    public init(client: AgentClient, cli: CloudSignIn.CLI, sleep: @escaping @Sendable (Double) async throws -> Void = CloudSignInCallbackForwarder.taskSleep) {
        self.client = client
        self.cli = cli
        self.sleep = sleep
    }

    /// Sends `url`, trying again up to `attempts` times while the network
    /// fails. A status from the server (400, 409) is thrown as it is.
    public func forward(_ url: String, attempts: Int = 4) async throws -> CloudSignIn {
        if let done = taken[url] { return done }
        let mutation = mutations[url] ?? AgentClient.mutationId()
        mutations[url] = mutation
        var attempt = 0
        while true {
            attempt += 1
            do {
                let result = try await client.forwardCloudSignInCallback(cli, url: url, mutationId: mutation)
                taken[url] = result
                return result
            } catch let error as AgentClientError {
                throw error
            } catch {
                guard attempt < attempts, !(error is CancellationError) else { throw error }
                try await sleep(Double(attempt))
            }
        }
    }
}

extension CloudSignIn {
    /// The `state` of the authorize page's address: the one a callback must
    /// carry. The app never makes one.
    public var state: String? {
        url.flatMap { URLComponents(url: $0, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "state" }?.value }
    }

    /// Waiting for the browser to come back to 127.0.0.1.
    public var browser: Bool { method == "browser" }
}

extension AgentClient {
    static func mutationId() -> String { "ios-" + UUID().uuidString.lowercased() }

    /// Where `cli`'s browser sign-in comes back, when the server offers it
    /// (`GET /v0/provider-clis/<cli>`); nil keeps the device code.
    public func cloudSignInLoopback(_ cli: CloudSignIn.CLI) async -> CloudSignInLoopback? {
        guard let value = try? await decode(JSONValue.self, "GET", "/v0/provider-clis/\(cli.rawValue)") else { return nil }
        return CloudSignInLoopback(signIn: (value["providerCli"] ?? value)["signIn"])
    }

    /// Hands the callback's whole address to the server: 200 with the
    /// sign-in, 409 when nothing waits for one, 400 when it isn't this
    /// sign-in's (which keeps waiting).
    public func forwardCloudSignInCallback(_ cli: CloudSignIn.CLI, url: String, mutationId: String) async throws -> CloudSignIn {
        let value = try await decode(JSONValue.self, "POST", "/v0/provider-clis/\(cli.rawValue)/sign-in/callback", json: .object([
            "url": .string(url), "mutationId": .string(mutationId),
        ]))
        guard let signIn = CloudSignIn(cli: cli, value["providerCli"]) else { throw AgentClientError.invalidResponse }
        return signIn
    }
}
