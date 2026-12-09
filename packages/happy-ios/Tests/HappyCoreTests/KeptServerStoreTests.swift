import Foundation
import XCTest
@testable import HappyCore
import HappyWire

/// Credentials in memory, telling the test when they are first read (a
/// start's restore): the wait inside `addServer` a store's check must come
/// after.
private final class ReadCredentials: AgentConnectionCredentialStore, @unchecked Sendable {
    private let lock = NSLock()
    private var values: [String: AgentConnectionCredentials] = [:]
    private var told = false
    let read: @Sendable () -> Void

    init(read: @escaping @Sendable () -> Void) { self.read = read }

    func all() throws -> [String: AgentConnectionCredentials] {
        let first = lock.withLock { () -> Bool in
            defer { told = true }
            return !told
        }
        if first { read() }
        return lock.withLock { values }
    }
    func save(_ credentials: AgentConnectionCredentials, id: String) throws { lock.withLock { values[id] = credentials } }
    func remove(id: String) throws { _ = lock.withLock { values.removeValue(forKey: id) } }
}

/// Credentials whose first read fails (the Keychain not yet open after a
/// start, say), then reads as stored.
private final class FlakyCredentials: AgentConnectionCredentialStore, @unchecked Sendable {
    private let lock = NSLock()
    private var values: [String: AgentConnectionCredentials]
    private var failing: Int
    init(_ values: [String: AgentConnectionCredentials], failing: Int) {
        self.values = values
        self.failing = failing
    }
    struct Unreadable: Error {}
    func all() throws -> [String: AgentConnectionCredentials] {
        try lock.withLock {
            if failing > 0 {
                failing -= 1
                throw Unreadable()
            }
            return values
        }
    }
    func save(_ credentials: AgentConnectionCredentials, id: String) throws { lock.withLock { values[id] = credentials } }
    func remove(id: String) throws { _ = lock.withLock { values.removeValue(forKey: id) } }
}

/// Whether what a store is for still wants it: allowed until told.
private final class Allowed: @unchecked Sendable {
    private let lock = NSLock()
    private var value = true
    var now: Bool { lock.withLock { value } }
    func refuse() { lock.withLock { value = false } }
}

/// A server's answer to `GET /v0/server/access`, whatever is asked.
private actor AccessServer: HTTPTransport {
    var access = "active"
    private(set) var asked = 0
    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        asked += 1
        return HTTPResponse(status: 200, body: Data(#"{"access":"\#(access)"}"#.utf8))
    }
}

private actor ReadyDaemon: AgentTransport {
    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        HTTP1Response(status: 200, body: Data((path == "/v0/health" ? #"{"ready":true}"# : "{}").utf8))
    }
    func close() async {}
}

/// A kept Happy Cloud server on the phone, as the connect flow stores and
/// asks it: its store checked at the store itself, after every wait
/// (`addServer(storing:)`), and its access read apart from being kept
/// (`readAccess`, `apply`).
@MainActor
final class KeptServerStoreTests: XCTestCase {
    private let method = OAuthMethod(id: "jwt", name: "Happy Cloud", authorizationUrl: "https://auth.example/authorize",
                                     tokenUrl: "https://auth.example/token", clientId: "happy")

    private func record() -> ServerSignInRecord {
        ServerSignInRecord(method: method, grant: OAuthGrant(refreshToken: "r", clientId: "happy"), userId: "u1")
    }

    private var access: OAuthAccess { OAuthAccess(token: "a", expiresAt: Date().addingTimeInterval(3600)) }

    /// The store's check is asked after the restore it waits for, right
    /// before storing: refused during that wait, nothing is stored, though
    /// it was allowed when the store began.
    func testAStoreRefusedDuringItsWaitsStoresNothing() async throws {
        let allowed = Allowed()
        let manager = AgentConnections(credentials: ReadCredentials(read: { allowed.refuse() }), directory: nil, makeTransport: { _ in ReadyDaemon() })
        await manager.setForeground(false)
        struct Refused: Error {}
        XCTAssertTrue(allowed.now, "allowed as the store begins")
        do {
            _ = try await manager.addServer(try AgentOrigin(HappyCloud.server(named: "hello")), signIn: record(), access: access, name: "hello",
                                            select: false, waitlisted: true, storing: { if !allowed.now { throw Refused() } })
            XCTFail("stored after it was refused")
        } catch is Refused {}
        XCTAssertTrue(manager.accounts.isEmpty, "stored after it was refused: \(manager.accounts.map(\.id))")
        XCTAssertTrue(manager.waitlisted.isEmpty)
    }

    /// Reading a kept server's access changes nothing kept of it; only
    /// applying what it said does: let in, it is no longer waitlisted and
    /// can be switched to. Asking and keeping at once (`access`, the app's
    /// own recheck) does both.
    func testReadingAccessChangesNothingUntilItIsApplied() async throws {
        let server = AccessServer()
        let manager = AgentConnections(credentials: InMemoryAgentConnectionCredentialStore(), directory: nil, makeTransport: { _ in ReadyDaemon() })
        manager.tokens = OAuthTokenClient(http: server)
        await manager.setForeground(false)
        let kept = try await manager.addServer(try AgentOrigin(HappyCloud.server(named: "hello")), signIn: record(), access: access, name: "hello",
                                               select: false, waitlisted: true)
        XCTAssertTrue(manager.isWaitlisted(kept.id))

        let read = try await manager.readAccess(kept.id)
        XCTAssertEqual(read, .active)
        XCTAssertTrue(manager.isWaitlisted(kept.id), "reading the answer let it in")
        XCTAssertFalse(manager.usable.contains { $0.id == kept.id })

        manager.apply(read, to: kept.id)
        XCTAssertFalse(manager.isWaitlisted(kept.id))
        XCTAssertTrue(manager.usable.contains { $0.id == kept.id }, "let in, and not switchable")

        // The app's own recheck asks and keeps at once.
        let other = try await manager.addServer(try AgentOrigin(HappyCloud.server(named: "other")), signIn: record(), access: access, name: "other",
                                                select: false, waitlisted: true)
        let admitted = await manager.recheckWaitlisted()
        XCTAssertEqual(admitted, [other.id])
        XCTAssertFalse(manager.isWaitlisted(other.id))
    }

    /// A read of the stored sign-ins that fails is not an answer about
    /// them: asked for a kept server's access while the store can't be
    /// read yet, it is read again, and the server is asked, never taken
    /// for signed out.
    func testAKeptServersSignInThatCouldNotBeReadIsReadAgain() async throws {
        let server = AccessServer()
        let stored = InMemoryAgentConnectionCredentialStore()
        let first = AgentConnections(credentials: stored, directory: nil, makeTransport: { _ in ReadyDaemon() })
        await first.setForeground(false)
        let kept = try await first.addServer(try AgentOrigin(HappyCloud.server(named: "hello")), signIn: record(), access: access, name: "hello",
                                             select: false, waitlisted: true)

        let restarted = AgentConnections(credentials: FlakyCredentials(try stored.all(), failing: 2), directory: nil, makeTransport: { _ in ReadyDaemon() })
        restarted.tokens = OAuthTokenClient(http: server)
        await restarted.setForeground(false)
        let read = try await restarted.readAccess(kept.id)
        XCTAssertEqual(read, .active)
        let asked = await server.asked
        XCTAssertEqual(asked, 1)
    }
}
