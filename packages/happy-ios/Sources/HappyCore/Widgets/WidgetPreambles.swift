import Foundation
import HappyCrypto

/// The code a server has run before every widget's script: the component
/// classes and timers scripts use, which it changes without an app release.
/// A widget names it by its SHA-256 (`Widget.preamble`). It is kept with
/// what else is kept of that server and downloaded, from that server alone,
/// only when its hash isn't there. Bytes that don't match the hash are never run.
public struct WidgetPreambles: Sendable {
    public enum Answer: Equatable, Sendable {
        case text(String)
        /// The server has another now: its widgets are to be read again.
        case gone
        case failed
    }

    private let offline: OfflineFile?
    private let download: @Sendable (String) async throws -> Data?
    /// Reads the server's widgets again, which name the preamble it has now.
    public let reread: @Sendable () async -> Void

    /// `download`: the bytes for a hash; nil where the server doesn't have it.
    public init(offline: OfflineFile?, download: @escaping @Sendable (String) async throws -> Data?, reread: @escaping @Sendable () async -> Void) {
        self.offline = offline
        self.download = download
        self.reread = reread
    }

    /// The preamble `hash` names, from this phone or else from the server, asked once.
    public func read(_ hash: String) async -> Answer {
        guard Self.names(hash) else { return .failed }
        if let kept = offline?.preamble(hash), let text = Self.text(kept, hash) { return .text(text) }
        do {
            guard let data = try await download(hash) else { return .gone }
            guard let text = Self.text(data, hash) else { return .failed }
            offline?.keepPreamble(data, hash: hash)
            return .text(text)
        } catch {
            return .failed
        }
    }

    /// Whether `hash` is a SHA-256 in lowercase hex: it names a file and a route.
    static func names(_ hash: String) -> Bool {
        hash.utf8.count == 64 && hash.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }

    /// `data` as text, where it is what `hash` names.
    private static func text(_ data: Data, _ hash: String) -> String? {
        guard Hashing.sha256(data).map({ String(format: "%02x", $0) }).joined() == hash else { return nil }
        return String(data: data, encoding: .utf8)
    }

    /// How long until the next try after `failures` in a row: 1 s, doubled up to 30 s.
    public static func wait(_ failures: Int) -> Duration {
        .seconds(min(30, pow(2, Double(min(failures, 6) - 1))) * Double.random(in: 0.8...1.2))
    }
}

extension AgentClient {
    /// `GET /v0/widgets/preambles/:hash`; nil where the server has another (404).
    public func widgetPreamble(_ hash: String) async throws -> Data? {
        do {
            return try await send("GET", "/v0/widgets/preambles/\(Self.escape(hash))", category: .query).body
        } catch AgentClientError.status(404, _, _) {
            return nil
        }
    }
}
