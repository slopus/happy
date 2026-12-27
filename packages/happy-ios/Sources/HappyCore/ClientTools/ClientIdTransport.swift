import Foundation
import HappyWire

/// Names this process on every API request to a server with client tools
/// (`X-Happy-Client-Id`), by the ID it registers its tools with, so an
/// agent is told which app a message came from. It is the whole of
/// `AgentClient.transport`, so what a feature sends past `AgentClient.send`
/// is named too. A server without the capability, or not yet heard to have
/// it, gets every request as it was.
///
/// Raw connections (the browser's, an artifact page's own requests) are not
/// the app speaking and carry no ID.
struct ClientIdTransport: AgentTransport {
    static let header = "X-Happy-Client-Id"

    let base: any AgentTransport
    let clientId: String
    let health: ServedHealth

    private var served: Bool { health.said?["capabilities"]?[ClientToolWire.capability]?.boolValue == true }

    private func named(_ headers: [String: String] = [:]) -> [String: String] {
        guard served else { return headers }
        return headers.merging([Self.header: clientId]) { _, own in own }
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        try await base.request(method: method, path: path, credential: credential, body: body, headers: named(headers))
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String], category: RequestCategory) async throws -> HTTP1Response {
        try await base.request(method: method, path: path, credential: credential, body: body, headers: named(headers), category: category)
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream {
        try await base.stream(path: path, credential: credential, headers: named(headers))
    }

    // The ways without headers go by the ones that take them, once there is one to send.

    func upload(path: String, credential: String, body: Data) async throws -> HTTP1Response {
        guard served else { return try await base.upload(path: path, credential: credential, body: body) }
        return try await base.request(method: "PUT", path: path, credential: credential, body: body, headers: named(), category: .file)
    }

    func send(method: String, path: String, credential: String, body: Data, upload: Bool, sent: @escaping @Sendable (Int) -> Void) async throws -> HTTP1Response {
        guard served else { return try await base.send(method: method, path: path, credential: credential, body: body, upload: upload, sent: sent) }
        return try await base.send(method: method, path: path, credential: credential, body: body, headers: named(), category: upload ? .file : .query, sent: sent)
    }

    func send(method: String, path: String, credential: String, body: Data, category: RequestCategory, sent: @escaping @Sendable (Int) -> Void) async throws -> HTTP1Response {
        guard served else { return try await base.send(method: method, path: path, credential: credential, body: body, category: category, sent: sent) }
        return try await base.send(method: method, path: path, credential: credential, body: body, headers: named(), category: category, sent: sent)
    }

    func send(method: String, path: String, credential: String, body: Data, headers: [String: String], category: RequestCategory, sent: @escaping @Sendable (Int) -> Void) async throws -> HTTP1Response {
        try await base.send(method: method, path: path, credential: credential, body: body, headers: named(headers), category: category, sent: sent)
    }

    func browserConnection() async throws -> any BrowserStream { try await base.browserConnection() }
    func proxyTunnel(_ path: String, credential: String) async throws -> any BrowserStream { try await base.proxyTunnel(path, credential: credential) }
    func bearer(_ credential: String) async throws -> String { try await base.bearer(credential) }
    func reset() async { await base.reset() }
    func reset(_ category: RequestCategory) async { await base.reset(category) }
    func resumed() async { await base.resumed() }
    func warm(_ count: Int) async { await base.warm(count) }
    func close() async { await base.close() }
}
