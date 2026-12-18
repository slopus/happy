#if canImport(UIKit)
import Foundation
@testable import HappyCore
import HappyWire
@testable import HappyUI
import XCTest

/// A server that answers its bootstrap and nothing else, so its engine
/// runs and keeps its database open.
private actor BootstrapTransport: AgentTransport {
    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        if method == "GET", path == "/v0/bootstrap/desktop" {
            return HTTP1Response(status: 200, body: Data(#"{"cursor":"c","profile":{"userId":"me","name":"Me"},"projects":[],"workspaces":[],"health":{"ok":true}}"#.utf8))
        }
        return HTTP1Response(status: 404, body: Data(#"{"error":"Not here.","code":"not_found"}"#.utf8))
    }
    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.notConnectedToInternet) }
    func reset() async {}
    func close() async {}
}

/// Unpairing forgets what the phone kept of a server only once its engine
/// has closed the database in that folder. Deleted under an open SQLite
/// file, each later read and write of it was a disk I/O error (83 of them
/// in one run of this suite).
@MainActor
final class HostedSessionForgetTests: XCTestCase {
    private func until(_ condition: () async -> Bool) async throws {
        let deadline = ContinuousClock.now + .seconds(5)
        while await !condition(), ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(20)) }
        let met = await condition()
        XCTAssertTrue(met)
    }

    func testTheFolderGoesOnlyOnceTheEngineHasClosedItsDatabase() async throws {
        let transport = BootstrapTransport()
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "forget-test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in transport })
        await account.agentConnections.setForeground(false)
        let server = HappyCloud.server(named: "acme")
        let connection = try await account.agentConnections.addServer(AgentOrigin(server),
            signIn: ServerSignInRecord(method: HappyCloud.method(server: server), grant: OAuthGrant(clientId: "test"), userId: "me"),
            access: OAuthAccess(token: "test", expiresAt: nil), name: "Forget test")
        addTeardownBlock { @MainActor in try? await account.agentConnections.remove(connection.id) }
        let context = AppContext(account: account, variant: .preview, version: "test")
        let session = try XCTUnwrap(Session.session(for: connection.id, context: context))
        let engine = session.engine
        await engine.start()
        let folder = try XCTUnwrap(OfflineFile.directory(for: connection.id))
        let database = folder.appendingPathComponent("direct.sqlite")
        try await until { FileManager.default.fileExists(atPath: database.path) }
        let running = await engine.running
        XCTAssertTrue(running, "the engine stopped before the session was forgotten")

        Session.forget(connection.id)
        try await until { !FileManager.default.fileExists(atPath: folder.path) }
        let stillRunning = await engine.running
        XCTAssertFalse(stillRunning, "the folder went while the engine still had its database open")
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.path), "the stopped engine wrote the folder back")
    }
}
#endif
