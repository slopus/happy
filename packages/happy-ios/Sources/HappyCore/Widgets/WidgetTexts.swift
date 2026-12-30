import Foundation
import HappyCrypto

/// A text of a server's that its widgets rely on and it changes without an
/// app release: the code it has run before every widget's script (the
/// component classes and timers scripts use, `Widget.preamble`), or the
/// styles put before every widget's web page (`Widget.pageStyle`). A widget
/// names it by its SHA-256. It is kept with what else is kept of that server
/// and downloaded, from that server alone, only when its hash isn't there.
/// Bytes that don't match the hash are never used.
public struct WidgetTexts: Sendable {
    public enum Answer: Equatable, Sendable {
        case text(String)
        /// The server has another now: its widgets are to be read again.
        case gone
        case failed
    }

    private let offline: OfflineFile?
    private let folder: OfflineFile.Kept
    private let download: @Sendable (String) async throws -> Data?
    /// Reads the server's widgets again, which name the one it has now.
    public let reread: @Sendable () async -> Void

    /// `download`: the bytes for a hash; nil where the server doesn't have it.
    public init(offline: OfflineFile?, in folder: OfflineFile.Kept, download: @escaping @Sendable (String) async throws -> Data?, reread: @escaping @Sendable () async -> Void) {
        self.offline = offline
        self.folder = folder
        self.download = download
        self.reread = reread
    }

    /// The text `hash` names, from this phone or else from the server, asked once.
    public func read(_ hash: String) async -> Answer {
        guard Self.names(hash) else { return .failed }
        if let kept = held(hash) { return .text(kept) }
        do {
            guard let data = try await download(hash) else { return .gone }
            guard let text = Self.text(data, hash) else { return .failed }
            offline?.keep(data, as: hash, in: folder)
            return .text(text)
        } catch {
            return .failed
        }
    }

    /// The one of these this phone holds that was used last.
    public func newest() -> String? { offline?.newest(in: folder).flatMap(held) }

    private func held(_ hash: String) -> String? {
        offline?.kept(hash, in: folder).flatMap { Self.text($0, hash) }
    }

    /// Whether `hash` is a SHA-256 in lowercase hex: it names a file and a route.
    static func names(_ hash: String) -> Bool {
        hash.utf8.count == 64 && hash.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }

    /// `data` as text, where it is what `hash` names.
    private static func text(_ data: Data, _ hash: String) -> String? {
        matches(data, hash) ? String(data: data, encoding: .utf8) : nil
    }

    static func matches(_ data: Data, _ hash: String) -> Bool {
        Hashing.sha256(data).map { String(format: "%02x", $0) }.joined() == hash
    }

    /// How long until the next try after `failures` in a row: 1 s, doubled up to 30 s.
    public static func wait(_ failures: Int) -> Duration {
        .seconds(min(30, pow(2, Double(min(failures, 6) - 1))) * Double.random(in: 0.8...1.2))
    }
}

extension AgentClient {
    /// `GET /v0/widgets/preambles/:hash`; nil where the server has another (404).
    public func widgetPreamble(_ hash: String) async throws -> Data? { try await widgetText("preambles", hash) }

    /// `GET /v0/widgets/page-styles/:hash`; nil where the server has another (404).
    public func widgetPageStyles(_ hash: String) async throws -> Data? { try await widgetText("page-styles", hash) }

    private func widgetText(_ kind: String, _ hash: String) async throws -> Data? {
        do {
            return try await send("GET", "/v0/widgets/\(kind)/\(Self.escape(hash))", category: .query).body
        } catch AgentClientError.status(404, _, _) {
            return nil
        }
    }
}
