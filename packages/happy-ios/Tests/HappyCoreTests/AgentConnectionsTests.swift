import Foundation
import XCTest
@testable import HappyCore
import HappyCrypto
import HappyWire

actor IdentityTransport: AgentTransport {
    var name = "Verified Mac"
    var image = Data([1, 2, 3])
    var etag = "\"v1\""
    var revoked = false
    var noAvatar = false
    var requests: [(String, [String: String])] = []
    var closed = false
    var failuresRemaining = 0
    var patches: [Data] = []
    /// The health `instanceId`, raw: nil leaves it out, as older daemons do.
    var instanceId: String?
    func report(instanceId: String?) { self.instanceId = instanceId }
    func failNext(_ count: Int) { failuresRemaining = count }
    func configure(name: String? = nil, etag: String? = nil, noAvatar: Bool? = nil, revoked: Bool? = nil) {
        if let name { self.name = name }; if let etag { self.etag = etag }; if let noAvatar { self.noAvatar = noAvatar }; if let revoked { self.revoked = revoked }
    }
    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        requests.append((path, headers))
        if method == "PATCH" {
            patches.append(body ?? Data())
            if let patch = try? JSONSerialization.jsonObject(with: body ?? Data()) as? [String: [String: String]], let next = patch["node"]?["name"] { name = next }
        }
        if failuresRemaining > 0 { failuresRemaining -= 1; throw PairingError.unavailable }
        if revoked { return HTTP1Response(status: 401) }
        switch path {
        case "/v0/health":
            let instance = instanceId.map { #","instanceId":"\#($0)""# } ?? ""
            return HTTP1Response(status: 200, body: Data(#"{"ready":true,"version":{"protocol":27}\#(instance)}"#.utf8))
        case "/v0/config":
            let avatar: Any = noAvatar ? NSNull() : ["thumbhash": "same-placeholder"]
            return HTTP1Response(status: 200, body: try JSONSerialization.data(withJSONObject: ["config": ["node": ["name": name, "avatar": avatar]]]))
        case "/v0/node/avatar":
            if headers["If-None-Match"] == etag { return HTTP1Response(status: 304) }
            return HTTP1Response(status: 200, headers: ["content-type": "image/png", "etag": etag], body: image)
        default: throw PairingError.invalidResponse
        }
    }
    func close() { closed = true }
    func paths() -> [String] { requests.map(\.0) }
}

private actor CancelledIdentityTransport: AgentTransport {
    var started = false
    var closed = false
    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        if path == "/v0/health" {
            started = true
            // Deliver a late successful response after cancellation to prove
            // it cannot recreate a removed account or its cached identity.
            try? await Task.sleep(for: .seconds(30))
            return HTTP1Response(status: 200, body: Data(#"{"ready":true,"version":{"protocol":27}}"#.utf8))
        }
        return HTTP1Response(status: 200, body: Data(#"{"config":{"node":{"name":"Late response","avatar":null}}}"#.utf8))
    }
    func close() { closed = true }
}

@MainActor
final class AgentConnectionsTests: XCTestCase {
    func testRepeatedPairingAndFailedPersistenceLeaveExistingClientUsable() async throws {
        let store = FailingAgentCredentialStore()
        let identity = IdentityTransport()
        let manager = AgentConnections(credentials: store, directory: nil, makeTransport: { _ in identity })
        await manager.setForeground(false)
        var original = value()
        original.publicUrl = "https://agent.example"
        let account = try await manager.add(original, name: "Mac")
        let client = manager.transport(original, for: account.id)
        _ = try await client.request("/v0/health", credential: original.deviceToken)
        let repeated = try await manager.add(value(), name: "Mac")
        XCTAssertEqual(repeated.id, account.id)
        XCTAssertEqual(manager.credential(for: account.id)?.publicUrl, original.publicUrl)
        _ = try await client.request("/v0/health", credential: original.deviceToken)

        store.setFailing(true)
        do { _ = try await manager.add(value(), name: "Mac"); XCTFail("failed save accepted") } catch { }
        store.setFailing(false)
        _ = try await client.request("/v0/health", credential: original.deviceToken)
        await identity.configure(revoked: true)
        do { _ = try await manager.add(value(), name: "Mac"); XCTFail("revoked pairing accepted") }
        catch { XCTAssertEqual(error as? PairingError, .revoked) }
        await identity.configure(revoked: false)
        _ = try await client.request("/v0/health", credential: original.deviceToken)
        XCTAssertEqual(manager.credential(for: account.id), original)
        await client.close()
    }
    private func value(_ id: String = "device") -> AgentConnectionCredentials {
        AgentConnectionCredentials(address: "tcAddress", port: 24781, deviceID: id, deviceToken: CanonicalBase64URL.encode(Data(repeating: 7, count: 32)))
    }
    private func directory() throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }; return url
    }
    func testSeparateKeychainRecoverySelectionAndRemoval() async throws {
        let backend = AccountsKeychain()
        let store = KeychainAgentConnectionCredentialStore(backend: backend)
        let directory = try directory()
        let manager = AgentConnections(credentials: store, directory: directory, makeTransport: { _ in IdentityTransport() })
        await manager.setForeground(false)
        let first = try await manager.add(value(), name: "Untrusted QR name")
        XCTAssertEqual(first.name, "Verified Mac")
        XCTAssertNil(try backend.copyData(SecureStoreCredentialStore.item.writeTarget))
        XCTAssertEqual(try backend.accounts(service: KeychainAgentConnectionCredentialStore.service), [first.id])
        XCTAssertEqual(try store.all()[first.id], value())
        let registry = try Data(contentsOf: directory.appendingPathComponent("direct-accounts.json"))
        XCTAssertFalse(String(decoding: registry, as: UTF8.self).contains(value().deviceToken))
        XCTAssertFalse(String(decoding: registry, as: UTF8.self).contains(value().address))
        let restored = AgentConnections(credentials: store, directory: directory)
        await restored.setForeground(false); try await restored.restore()
        XCTAssertEqual(restored.activeID, first.id); XCTAssertEqual(restored.accounts.first?.name, "Verified Mac")
        try await restored.remove(first.id)
        XCTAssertTrue(try store.all().isEmpty); XCTAssertNil(restored.activeID); XCTAssertTrue(restored.accounts.isEmpty)
    }
    /// The app deleted and installed again: its Keychain item stays, its
    /// registry doesn't. The computer is not brought back, and its
    /// credential goes.
    func testAReinstallForgetsTheComputersLeftInTheKeychain() async throws {
        let backend = AccountsKeychain()
        let store = KeychainAgentConnectionCredentialStore(backend: backend)
        let installed = try directory()
        let manager = AgentConnections(credentials: store, directory: installed, makeTransport: { _ in IdentityTransport() })
        await manager.setForeground(false)
        let first = try await manager.add(value(), name: "Gone Mac")
        XCTAssertEqual(try store.all().keys.sorted(), [first.id])
        // Same install, launched again: still paired.
        let relaunched = AgentConnections(credentials: store, directory: installed)
        await relaunched.setForeground(false); try await relaunched.restore()
        XCTAssertEqual(relaunched.activeID, first.id)
        // A fresh container beside the same Keychain.
        let reinstalled = AgentConnections(credentials: store, directory: try directory())
        await reinstalled.setForeground(false); try await reinstalled.restore()
        XCTAssertTrue(reinstalled.accounts.isEmpty)
        XCTAssertNil(reinstalled.active)
        XCTAssertTrue(try store.all().isEmpty)
    }

    func testIdentityETagRefreshRenameAndAvatarRemoval() async throws {
        let transport = IdentityTransport()
        let original = AgentConnection(id: "direct-one", name: "QR name")
        let first = try await AgentIdentity.refresh(original, transport: transport, token: "token")
        XCTAssertEqual(first.name, "Verified Mac"); XCTAssertEqual(first.avatar, Data([1, 2, 3]))
        await transport.configure(name: "Renamed Mac")
        let second = try await AgentIdentity.refresh(first, transport: transport, token: "token")
        XCTAssertEqual(second.name, "Renamed Mac"); XCTAssertEqual(second.avatar, first.avatar)
        await transport.configure(etag: "\"v2\"")
        let third = try await AgentIdentity.refresh(second, transport: transport, token: "token")
        XCTAssertEqual(third.avatarETag, "\"v2\"")
        await transport.configure(noAvatar: true)
        let last = try await AgentIdentity.refresh(third, transport: transport, token: "token")
        XCTAssertNil(last.avatar); XCTAssertNil(last.avatarETag)
    }
    /// The health `instanceId` instance links are matched against, kept
    /// only when it is one, and dropped when a daemon stops reporting it.
    func testIdentityKeepsTheHealthInstanceID() async throws {
        let transport = IdentityTransport()
        let original = AgentConnection(id: "direct-one", name: "QR name")
        let none = try await AgentIdentity.refresh(original, transport: transport, token: "token")
        XCTAssertNil(none.instanceId)
        await transport.report(instanceId: "k3x9q2m7p0a4b8c1d5e6f7g2")
        let read = try await AgentIdentity.refresh(none, transport: transport, token: "token")
        XCTAssertEqual(read.instanceId, "k3x9q2m7p0a4b8c1d5e6f7g2")
        XCTAssertEqual(try JSONDecoder().decode(AgentConnection.self, from: JSONEncoder().encode(read)).instanceId, read.instanceId)
        await transport.report(instanceId: "Not-An-Instance")
        let bad = try await AgentIdentity.refresh(read, transport: transport, token: "token")
        XCTAssertNil(bad.instanceId)
    }

    func testInstanceLinksOpenOnlyOnTheirInstallation() {
        let instance = "k3x9q2m7p0a4b8c1d5e6f7g2"
        var mine = AgentConnection(id: "mine", name: "Mine"); mine.instanceId = instance
        var again = AgentConnection(id: "again", name: "Same server, signed in again"); again.instanceId = instance
        var other = AgentConnection(id: "other", name: "Other"); other.instanceId = "zzzzzzzzzzzzzzzzzzzzzzzz"
        let older = AgentConnection(id: "older", name: "Older daemon")
        let all = [older, other, mine, again]
        let link = "happy://\(instance)/artifacts/q3report?version=2"
        guard case .open(let id, let opened) = InstanceLinkRoute.route(link, connections: all, active: nil) else { return XCTFail("not opened") }
        XCTAssertEqual(id, "mine")
        XCTAssertEqual(opened.target, .reference(.init(kind: .artifact, id: "q3report", version: 2)))
        guard case .open(let active, _) = InstanceLinkRoute.route(link, connections: all, active: "again") else { return XCTFail("not opened") }
        XCTAssertEqual(active, "again", "the one in use wins")
        XCTAssertEqual(InstanceLinkRoute.route("happy://yyyyyyyyyyyyyyyyyyyyyyyy/artifacts/q3report", connections: all, active: "mine"), .unknownInstance)
        XCTAssertEqual(InstanceLinkRoute.route("happy://artifacts/q3report", connections: all, active: "mine"), .notOpened, "no installation named")
        XCTAssertEqual(InstanceLinkRoute.route("happy://\(instance)/nonsense", connections: all, active: "mine"), .notOpened)
        XCTAssertEqual(InstanceLinkRoute.route("happy-file://agents/a1/Foo.tsx", connections: all, active: "mine"), .notOpened)
        XCTAssertEqual(InstanceLinkRoute.route("happy://session/abc", connections: all, active: "mine"), .notALink)
        XCTAssertEqual(InstanceLinkRoute.route("happy://oauth/callback?code=c", connections: all, active: "mine"), .notALink)
        XCTAssertEqual(InstanceLinkRoute.route("https://example.com", connections: all, active: "mine"), .notALink)
        // A scanned server code for an installation here shows that one.
        XCTAssertEqual(InstanceLinkRoute.connection(for: instance, in: all, active: "again"), "again")
        XCTAssertEqual(InstanceLinkRoute.connection(for: instance, in: all, active: "other"), "mine")
        XCTAssertNil(InstanceLinkRoute.connection(for: "yyyyyyyyyyyyyyyyyyyyyyyy", in: all, active: "mine"))
        // It isn't a Happy link, so it opens nothing as one.
        XCTAssertEqual(InstanceLinkRoute.route("happy://\(instance)/server?url=https%3A%2F%2Fhappy.acme.example%2F", connections: all, active: "mine"), .notOpened)
    }

    func testRenameSendsTheNodeNameAndShowsItAtOnce() async throws {
        let transport = IdentityTransport()
        let manager = AgentConnections(credentials: KeychainAgentConnectionCredentialStore(backend: AccountsKeychain()), directory: try directory(), makeTransport: { _ in transport })
        await manager.setForeground(false)
        let account = try await manager.add(value(), name: "QR name")
        var changes = 0
        manager.onChange = { changes += 1 }
        try await manager.rename(account.id, to: "Studio Mac")
        XCTAssertEqual(manager.accounts.first?.name, "Studio Mac")
        XCTAssertGreaterThan(changes, 0)
        let sent = await transport.patches
        XCTAssertEqual(sent.count, 1)
        XCTAssertEqual(try JSONSerialization.jsonObject(with: sent[0]) as? [String: [String: String]], ["node": ["name": "Studio Mac"]])
    }

    /// A signed-in server's session ending erases what this phone kept of
    /// it, its tokens included, and shows only the way back in; another
    /// server is untouched; signing in again starts afresh.
    func testAnEndedSessionErasesThatServerOnly() async throws {
        let transport = IdentityTransport()
        let manager = AgentConnections(credentials: KeychainAgentConnectionCredentialStore(backend: AccountsKeychain()), directory: try directory(), makeTransport: { _ in transport })
        await manager.setForeground(false)
        let method = OAuthMethod(id: "jwt", name: "Happy Cloud", authorizationUrl: "https://auth.example/authorize", tokenUrl: "https://auth.example/token", clientId: "happy")
        func record(_ refresh: String) -> ServerSignInRecord {
            ServerSignInRecord(method: method, grant: OAuthGrant(refreshToken: refresh, clientId: "happy"), userId: "u1")
        }
        let access = OAuthAccess(token: "a", expiresAt: nil)
        let ended = try await manager.addServer(try AgentOrigin("https://ended.example"), signIn: record("r-ended"), access: access, name: "ended")
        let kept = try await manager.addServer(try AgentOrigin("https://kept.example"), signIn: record("r-kept"), access: access, name: "kept")
        XCTAssertNotNil(manager.syncEngine(for: ended.id))
        let folder = try XCTUnwrap(OfflineFile.directory(for: ended.id))
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data("kept".utf8).write(to: folder.appendingPathComponent("direct.sqlite"))

        let authorization = try XCTUnwrap(manager.credential(for: ended.id).map { manager.authorization($0, for: ended.id) })
        await authorization.signInRequired()
        for _ in 0..<200 where !manager.signedOut(ended.id) { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertTrue(manager.signedOut(ended.id))
        XCTAssertNil(manager.credential(for: ended.id)?.signIn?.grant.refreshToken, "the refresh token was kept")
        XCTAssertEqual(manager.credential(for: ended.id)?.publicUrl, "https://ended.example", "the way back in was lost")
        XCTAssertNil(manager.syncEngine(for: ended.id), "a signed-out server still syncs")
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.path), "what was kept of it is still on the phone")
        XCTAssertFalse(manager.signedOut(kept.id))
        XCTAssertEqual(manager.credential(for: kept.id)?.signIn?.grant.refreshToken, "r-kept")
        XCTAssertNotNil(manager.syncEngine(for: kept.id))

        let again = try await manager.addServer(try AgentOrigin("https://ended.example"), signIn: record("r-new"), access: access, name: "ended")
        XCTAssertEqual(again.id, ended.id, "signing in again made another account")
        XCTAssertFalse(manager.signedOut(ended.id))
        XCTAssertEqual(manager.credential(for: ended.id)?.signIn?.grant.refreshToken, "r-new")
        XCTAssertNotNil(manager.syncEngine(for: ended.id))
    }

    /// A Happy Cloud server an earlier build signed in to, whose refresh
    /// token the accounts service issued, is signed out at launch and its
    /// data erased, with nothing sent; one the API issued, and a team's own
    /// server, are untouched.
    func testALaunchEndsCloudSessionsTheAPIDidNotIssue() async throws {
        let store = InMemoryAgentConnectionCredentialStore()
        let directory = try directory()
        let manager = AgentConnections(credentials: store, directory: directory, makeTransport: { _ in IdentityTransport() })
        await manager.setForeground(false)
        let method = HappyCloud.method(server: HappyCloud.server(named: "acme"))
        func record(_ refreshUrl: String) -> ServerSignInRecord {
            ServerSignInRecord(method: method, grant: OAuthGrant(refreshToken: "r", refreshUrl: refreshUrl, clientId: "happy"), userId: "u1")
        }
        let access = OAuthAccess(token: "a", expiresAt: nil)
        let old = try await manager.addServer(try AgentOrigin(HappyCloud.server(named: "acme")), signIn: record("https://auth.happy.engineering/token"), access: access, name: "Acme")
        let current = try await manager.addServer(try AgentOrigin(HappyCloud.server(named: "globex")), signIn: record(HappyCloud.api + "/token"), access: access, name: "Globex")
        let team = try await manager.addServer(try AgentOrigin("https://happy.acme.example"), signIn: record("https://auth.happy.engineering/token"), access: access, name: "Team")
        let folder = try XCTUnwrap(OfflineFile.directory(for: old.id))
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data("kept".utf8).write(to: folder.appendingPathComponent("direct.sqlite"))

        let relaunched = AgentConnections(credentials: store, directory: directory, makeTransport: { _ in IdentityTransport() })
        await relaunched.setForeground(false)
        try await relaunched.restore()
        XCTAssertTrue(relaunched.signedOut(old.id))
        XCTAssertNil(relaunched.credential(for: old.id)?.signIn?.grant.refreshToken)
        XCTAssertEqual(relaunched.credential(for: old.id)?.publicUrl, HappyCloud.server(named: "acme"), "the way back in was lost")
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.path), "an ended server's data is still on the phone")
        XCTAssertFalse(relaunched.signedOut(current.id))
        XCTAssertEqual(relaunched.credential(for: current.id)?.signIn?.grant.refreshToken, "r")
        XCTAssertFalse(relaunched.signedOut(team.id), "a team's own server refreshes wherever it says")
    }

    /// A Happy Cloud server that turned its account away is held as that
    /// (`refusals`), told once, signed in all the while; asking it again
    /// with its bearer holds what it says now, and active lets it in.
    func testAWaitlistedServerIsHeldUntilItSaysActive() async throws {
        let manager = AgentConnections(credentials: InMemoryAgentConnectionCredentialStore(), directory: nil, makeTransport: { _ in IdentityTransport() })
        await manager.setForeground(false)
        let origin = HappyCloud.server(named: "acme")
        let http = AccessHTTP()
        manager.tokens = OAuthTokenClient(http: http)
        let record = ServerSignInRecord(method: HappyCloud.method(server: origin), grant: OAuthGrant(refreshToken: "r", refreshUrl: HappyCloud.api + "/token", clientId: "happy"), userId: "u1")
        let server = try await manager.addServer(try AgentOrigin(origin), signIn: record, access: OAuthAccess(token: "a", expiresAt: nil), name: "Acme")
        var changes = 0
        manager.onChange = { changes += 1 }
        manager.refused(server.id, .waitlisted)
        manager.refused(server.id, .waitlisted)
        XCTAssertEqual(manager.refusals, [server.id: .waitlisted])
        XCTAssertEqual(changes, 1)
        XCTAssertFalse(manager.signedOut(server.id))

        await http.answer(#"{"access":"banned"}"#)
        let banned = try await manager.access(server.id)
        XCTAssertEqual(banned, .banned)
        XCTAssertEqual(manager.refusals, [server.id: .banned])
        await http.answer(#"{"access":"active"}"#)
        let active = try await manager.access(server.id)
        XCTAssertEqual(active, .active)
        XCTAssertTrue(manager.refusals.isEmpty)
        let sent = await http.requests
        XCTAssertEqual(sent.map(\.url.absoluteString), [origin + "/v0/server/access", origin + "/v0/server/access"])
        XCTAssertEqual(sent.first?.headers["Authorization"], "Bearer a")
        XCTAssertFalse(manager.signedOut(server.id))
        XCTAssertNotNil(manager.credential(for: server.id)?.signIn?.grant.refreshToken)
    }

    /// Asked right after a start, before the kept servers were read back:
    /// a sign-in still being restored hasn't ended. The ask waits for it
    /// and asks with it.
    func testAKeptServerAskedWhileItIsRestoredIsNotSignedOut() async throws {
        let store = InMemoryAgentConnectionCredentialStore()
        let http = AccessHTTP()
        let origin = HappyCloud.server(named: "acme")
        let record = ServerSignInRecord(method: HappyCloud.method(server: origin), grant: OAuthGrant(refreshToken: "r", refreshUrl: HappyCloud.api + "/token", clientId: "happy"), userId: nil)
        let manager = AgentConnections(credentials: store, directory: nil, makeTransport: { _ in IdentityTransport() })
        await manager.setForeground(false)
        let id = try await manager.addServer(try AgentOrigin(origin), signIn: record, access: OAuthAccess(token: "a", expiresAt: nil), name: "acme", select: false, waitlisted: true).id

        let started = AgentConnections(credentials: store, directory: nil, makeTransport: { _ in IdentityTransport() })
        await started.setForeground(false)
        started.tokens = OAuthTokenClient(http: http)
        await http.answer(#"{"access":"waitlisted"}"#)
        func encode(_ object: [String: Any]) -> String {
            try! JSONSerialization.data(withJSONObject: object, options: .sortedKeys).base64EncodedString()
                .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        }
        let token = encode(["alg": "RS256", "typ": "JWT"]) + "." + encode(["aud": origin + "/", "sub": "steve"]) + ".c2ln"
        await http.answerToken(#"{"access_token":"\#(token)","token_type":"Bearer","expires_in":3600,"refresh_token":"r2"}"#)
        let access = try await started.access(id)
        XCTAssertEqual(access, .waitlisted)
        XCTAssertFalse(started.signedOut(id))
    }

    /// A sign-in again to a server already kept whose row couldn't be
    /// stored: the connection there goes on with the sign-in it had, and
    /// the new one is in use nowhere.
    func testASignInAgainNotStoredLeavesTheOldOneInUse() async throws {
        let store = FailingAgentCredentialStore()
        let manager = AgentConnections(credentials: store, directory: nil, makeTransport: { _ in IdentityTransport() })
        await manager.setForeground(false)
        let origin = HappyCloud.server(named: "acme")
        func record(_ refresh: String) -> ServerSignInRecord {
            ServerSignInRecord(method: HappyCloud.method(server: origin), grant: OAuthGrant(refreshToken: refresh, refreshUrl: HappyCloud.api + "/token", clientId: "happy"), userId: "u1")
        }
        let id = try await manager.addServer(try AgentOrigin(origin), signIn: record("old"), access: OAuthAccess(token: "a", expiresAt: nil), name: "acme", select: false, waitlisted: true).id
        store.setFailing(true)
        do {
            _ = try await manager.addServer(try AgentOrigin(origin), signIn: record("new"), access: OAuthAccess(token: "b", expiresAt: nil), name: "acme", select: false, waitlisted: true)
            XCTFail("stored")
        } catch {}
        XCTAssertEqual(manager.credential(for: id)?.signIn?.grant.refreshToken, "old")
        let bearer = try await manager.authorization(try XCTUnwrap(manager.credential(for: id)), for: id).bearer()
        XCTAssertEqual(bearer, "a", "the sign-in not stored is in use")
    }

    /// The kept waitlisted servers asked quietly: the one let in is a
    /// normal server again and named; one still waiting stays as it was.
    func testWaitlistedServersAreAskedAgain() async throws {
        let manager = AgentConnections(credentials: InMemoryAgentConnectionCredentialStore(), directory: nil, makeTransport: { _ in IdentityTransport() })
        await manager.setForeground(false)
        let http = AccessHTTP()
        manager.tokens = OAuthTokenClient(http: http)
        func keep(_ name: String) async throws -> String {
            let origin = HappyCloud.server(named: name)
            let record = ServerSignInRecord(method: HappyCloud.method(server: origin), grant: OAuthGrant(refreshToken: "r", refreshUrl: HappyCloud.api + "/token", clientId: "happy"), userId: nil)
            return try await manager.addServer(try AgentOrigin(origin), signIn: record, access: OAuthAccess(token: "a", expiresAt: nil), name: name, select: false, waitlisted: true).id
        }
        let acme = try await keep("acme")
        XCTAssertEqual(manager.waitlisted.map(\.id), [acme])
        let none = await manager.recheckWaitlisted()
        XCTAssertEqual(none, [])
        XCTAssertTrue(manager.isWaitlisted(acme))
        await http.answer(#"{"access":"active"}"#)
        let admitted = await manager.recheckWaitlisted()
        XCTAssertEqual(admitted, [acme])
        XCTAssertFalse(manager.isWaitlisted(acme))
        XCTAssertTrue(manager.refusals.isEmpty)
        XCTAssertFalse(manager.signedOut(acme), "its sign-in kept")
        let after = await manager.recheckWaitlisted()
        XCTAssertEqual(after, [], "nothing left to ask")
    }

    /// The waitlist's refusal is never a revocation: the check that read
    /// `403 server_waitlisted` as revoked ended the kept server's session,
    /// so it could never be asked again (the bug).
    func testTheWaitlistsRefusalIsNoRevocation() async throws {
        let refusing = RefusingTransport()
        let account = AgentConnection(id: "s", name: "acme")
        do {
            _ = try await AgentIdentity.refresh(account, transport: refusing, token: "t")
            XCTFail("refused")
        } catch PairingError.revoked {
            XCTFail("read as revoked")
        } catch {}
    }

    /// A Happy Cloud server wears the placeholder its name picks, as
    /// desktop's rail draws `@acme`; another server is picked by its origin.
    func testACloudServerIsPickedByItsName() async throws {
        let manager = AgentConnections(credentials: InMemoryAgentConnectionCredentialStore(), directory: nil, makeTransport: { _ in IdentityTransport() })
        await manager.setForeground(false)
        let method = OAuthMethod(id: "jwt", name: "Happy Cloud", authorizationUrl: "https://auth.example/authorize", tokenUrl: "https://auth.example/token", clientId: "happy")
        let record = ServerSignInRecord(method: method, grant: OAuthGrant(refreshToken: "r", clientId: "happy"), userId: "u1")
        let access = OAuthAccess(token: "a", expiresAt: nil)
        let cloud = try await manager.addServer(try AgentOrigin(HappyCloud.server(named: "acme")), signIn: record, access: access, name: "Acme")
        let other = try await manager.addServer(try AgentOrigin("https://happy.acme.example"), signIn: record, access: access, name: "Acme")
        XCTAssertEqual(manager.placeholderSeed(for: cloud.id), "acme")
        XCTAssertEqual(manager.placeholderSeed(for: other.id), "agent:https://happy.acme.example")
    }

    /// Leaving a server says its farewell (the app takes its push
    /// registration off) while its session still works, a server of the
    /// team's own as a Happy Cloud one.
    func testLeavingAServerSaysFarewellFirst() async throws {
        actor Farewells {
            var ids: [String] = []
            func add(_ id: String) { ids.append(id) }
        }
        let manager = AgentConnections(credentials: InMemoryAgentConnectionCredentialStore(), directory: nil, makeTransport: { _ in IdentityTransport() })
        await manager.setForeground(false)
        let method = OAuthMethod(id: "jwt", name: "Happy Cloud", authorizationUrl: "https://auth.example/authorize", tokenUrl: "https://auth.example/token", clientId: "happy")
        // No refresh token: nothing is revoked over the network here.
        let record = ServerSignInRecord(method: method, grant: OAuthGrant(clientId: "happy"), userId: "u1")
        let access = OAuthAccess(token: "a", expiresAt: nil)
        let farewells = Farewells()
        manager.cloudFarewell = { id, _, _ in await farewells.add(id) }
        let acme = try await manager.addServer(try AgentOrigin(HappyCloud.server(named: "acme")), signIn: record, access: access, name: "Acme")
        let globex = try await manager.addServer(try AgentOrigin(HappyCloud.server(named: "globex")), signIn: record, access: access, name: "Globex")
        let own = try await manager.addServer(try AgentOrigin("https://happy.acme.example"), signIn: record, access: access, name: "Own")
        try await manager.remove(acme.id)
        let said = await farewells.ids
        XCTAssertEqual(said, [acme.id], "remove waits for the farewell")
        try await manager.remove(own.id)
        _ = manager.forget(globex.id)
        for _ in 0..<50 where await farewells.ids.count < 3 { try await Task.sleep(for: .milliseconds(20)) }
        let all = await farewells.ids
        XCTAssertEqual(all, [acme.id, own.id, globex.id])
    }

    /// Happy Cloud's list joins several servers before one is opened: one
    /// added without selecting it leaves the open one open, here and on disk.
    func testAServerCanBeAddedWithoutOpeningIt() async throws {
        let store = InMemoryAgentConnectionCredentialStore()
        let directory = try directory()
        let manager = AgentConnections(credentials: store, directory: directory, makeTransport: { _ in IdentityTransport() })
        await manager.setForeground(false)
        let method = OAuthMethod(id: "jwt", name: "Happy Cloud", authorizationUrl: "https://auth.example/authorize", tokenUrl: "https://auth.example/token", clientId: "happy")
        let record = ServerSignInRecord(method: method, grant: OAuthGrant(refreshToken: "r", clientId: "happy"), userId: "u1")
        let access = OAuthAccess(token: "a", expiresAt: nil)
        let open = try await manager.addServer(try AgentOrigin(HappyCloud.server(named: "acme")), signIn: record, access: access, name: "Acme")
        let kept = try await manager.addServer(try AgentOrigin(HappyCloud.server(named: "globex")), signIn: record, access: access, name: "Globex", select: false)
        XCTAssertEqual(manager.activeID, open.id)
        XCTAssertEqual(manager.accounts.map(\.id), [open.id, kept.id])
        let reloaded = AgentConnections(credentials: store, directory: directory, makeTransport: { _ in IdentityTransport() })
        await reloaded.setForeground(false)
        try await reloaded.restore()
        XCTAssertEqual(reloaded.activeID, open.id)
        XCTAssertEqual(Set(reloaded.accounts.map(\.id)), [open.id, kept.id])
    }

    func testRevocationStopsRetryAndBackgroundPauses() async throws {
        let transport = IdentityTransport()
        let manager = AgentConnections(credentials: InMemoryAgentConnectionCredentialStore(), directory: nil, makeTransport: { _ in transport })
        manager.refreshInterval = .milliseconds(5)
        await manager.setForeground(false)
        let account = try await manager.add(value(), name: "Mac")
        await transport.configure(revoked: true)
        await manager.setForeground(true)
        for _ in 0..<100 where manager.accounts.first?.status != .revoked { try await Task.sleep(for: .milliseconds(5)) }
        XCTAssertEqual(manager.accounts.first?.status, .revoked)
        let count = await transport.paths().count
        try await Task.sleep(for: .milliseconds(30))
        let afterWait = await transport.paths().count
        XCTAssertEqual(afterWait, count)
        await manager.setForeground(false); await manager.setForeground(true)
        let afterForeground = await transport.paths().count
        XCTAssertEqual(afterForeground, count)
        try await manager.remove(account.id)
        XCTAssertTrue(manager.accounts.isEmpty)
        XCTAssertEqual(AgentConnections.retryDelay(0), 1); XCTAssertEqual(AgentConnections.retryDelay(100), 30)
    }
    func testMixedRelayAndAgentSelectionRestoreAndInactiveRemoval() async throws {
        let backend = AccountsKeychain(); let connectionStore = KeychainAgentConnectionCredentialStore(backend: backend)
        let directory = try directory()
        func controller() -> AccountController {
            AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "test", credentialStore: InMemoryCredentialStore(), storeDirectory: directory,
                accountCredentialStore: KeychainAccountCredentialStore(backend: backend), agentConnectionCredentialStore: connectionStore,
                agentTransport: { _ in IdentityTransport() }, rnServerImport: { .confirmed(ServerConfig.defaultServerURL) }, transport: FakeHTTP(), connector: FakeConnector())
        }
        let account = controller()
        await account.agentConnections.setForeground(false)
        let legacy = Credentials(token: "token", secret: Data(repeating: 4, count: 32))
        try await account.signIn(legacy)
        let legacyID = try XCTUnwrap(account.session?.keys.anonID)
        try await account.addAgentConnection(value(), name: "Mac")
        let agentConnectionID = try XCTUnwrap(account.agentConnections.activeID)
        XCTAssertNil(account.session); XCTAssertEqual(account.accounts.count, 2)
        XCTAssertEqual(account.accounts.filter(\.isActive).map(\.id), [agentConnectionID])
        let restored = controller(); await restored.agentConnections.setForeground(false); await restored.restore()
        XCTAssertNil(restored.session); XCTAssertEqual(restored.agentConnections.activeID, agentConnectionID)
        try await restored.switchAccount(to: legacyID)
        XCTAssertEqual(restored.session?.keys.anonID, legacyID); XCTAssertNil(restored.agentConnections.activeID)
        try await restored.switchAccount(to: agentConnectionID)
        XCTAssertNil(restored.session)
        // The old registry's active legacy ID must not make this inactive
        // removal replace the current direct home.
        try await restored.signOut(accountID: legacyID)
        XCTAssertEqual(restored.agentConnections.activeID, agentConnectionID); XCTAssertNil(restored.session)
        try await restored.signOut(accountID: agentConnectionID)
        XCTAssertTrue(restored.accounts.isEmpty); XCTAssertNil(restored.agentConnections.activeID)
    }
    /// Where a computer is a home of its own: the last choice opens at
    /// launch; with none, a paired computer, never Welcome; and signing the
    /// last Happy account out opens the computer.
    func testFallsBackToAComputer() async throws {
        let backend = AccountsKeychain(); let connectionStore = KeychainAgentConnectionCredentialStore(backend: backend)
        let directory = try directory()
        func controller(fallsBack: Bool = true) -> AccountController {
            let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "test", credentialStore: InMemoryCredentialStore(), storeDirectory: directory,
                accountCredentialStore: KeychainAccountCredentialStore(backend: backend), agentConnectionCredentialStore: connectionStore,
                agentTransport: { _ in IdentityTransport() }, rnServerImport: { .confirmed(ServerConfig.defaultServerURL) }, transport: FakeHTTP(), connector: FakeConnector())
            account.fallsBackToAgentConnection = fallsBack
            return account
        }
        let account = controller()
        await account.agentConnections.setForeground(false)
        let agentConnectionID = try await { () async throws -> String in
            try await account.addAgentConnection(value(), name: "Mac")
            return try XCTUnwrap(account.agentConnections.activeID)
        }()
        try await account.signIn(Credentials(token: "token", secret: Data(repeating: 4, count: 32)))
        let legacyID = try XCTUnwrap(account.session?.keys.anonID)

        // The Happy account was chosen last: it opens.
        var restored = controller(); await restored.agentConnections.setForeground(false); await restored.restore()
        XCTAssertEqual(restored.session?.keys.anonID, legacyID)
        try await restored.switchAccount(to: agentConnectionID)
        restored = controller(); await restored.agentConnections.setForeground(false); await restored.restore()
        XCTAssertEqual(restored.agentConnections.activeID, agentConnectionID, "the computer chosen last didn't open")

        // Signing the only Happy account out from it opens the computer.
        try await restored.switchAccount(to: legacyID)
        try await restored.signOut(accountID: legacyID)
        XCTAssertEqual(restored.agentConnections.activeID, agentConnectionID)
        if case .agentConnection = restored.state {} else { XCTFail("Welcome instead of the computer") }

        // Nothing chosen at all: the computer, not Welcome; without the
        // fallback, as before.
        try await restored.agentConnections.select(nil)
        let plain = controller(fallsBack: false); await plain.agentConnections.setForeground(false); await plain.restore()
        XCTAssertNil(plain.agentConnections.activeID)
        if case .signedOut = plain.state {} else { XCTFail("opened something without the fallback") }
        let falling = controller(); await falling.agentConnections.setForeground(false); await falling.restore()
        XCTAssertEqual(falling.agentConnections.activeID, agentConnectionID)

        // The old filter's choice: the computer, over a Happy account.
        try await falling.signIn(Credentials(token: "token2", secret: Data(repeating: 5, count: 32)))
        XCTAssertNotNil(falling.session)
        let carried = controller(); await carried.agentConnections.setForeground(false); await carried.restore(openingAgentConnection: true, preferred: "nope")
        XCTAssertEqual(carried.agentConnections.activeID, agentConnectionID)
        XCTAssertNil(carried.session)
        try await carried.signOut(accountID: agentConnectionID)
    }

    /// The Direct connection experiment off: paired computers stay stored
    /// but aren't listed, opened at launch or switched to; hiding the one
    /// open opens the Happy account; showing them again brings them back.
    func testHiddenComputersStayPairedButNeverOpen() async throws {
        let backend = AccountsKeychain(); let connectionStore = KeychainAgentConnectionCredentialStore(backend: backend)
        let directory = try directory()
        func controller(shows: Bool) -> AccountController {
            let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "test", credentialStore: InMemoryCredentialStore(), storeDirectory: directory,
                accountCredentialStore: KeychainAccountCredentialStore(backend: backend), agentConnectionCredentialStore: connectionStore,
                agentTransport: { _ in IdentityTransport() }, rnServerImport: { .confirmed(ServerConfig.defaultServerURL) }, transport: FakeHTTP(), connector: FakeConnector())
            account.fallsBackToAgentConnection = true
            account.showsAgentConnections = shows
            return account
        }
        let account = controller(shows: true)
        await account.agentConnections.setForeground(false)
        try await account.signIn(Credentials(token: "token", secret: Data(repeating: 4, count: 32)))
        let legacyID = try XCTUnwrap(account.session?.keys.anonID)
        try await account.addAgentConnection(value(), name: "Mac")
        let agentConnectionID = try XCTUnwrap(account.agentConnections.activeID)

        // Hidden while open: the Happy account opens, the computer stays paired.
        await account.setShowsAgentConnections(false)
        XCTAssertEqual(account.session?.keys.anonID, legacyID)
        XCTAssertEqual(account.accounts.map(\.id), [legacyID])
        XCTAssertEqual(account.agentConnections.accounts.map(\.id), [agentConnectionID])
        do {
            try await account.switchAccount(to: agentConnectionID)
            XCTFail("switched to a hidden computer")
        } catch {}

        // At launch, hidden, the computer neither opens nor stands in.
        try await account.signOut(accountID: legacyID)
        if case .signedOut = account.state {} else { XCTFail("a hidden computer stood in for Welcome: \(account.state)") }
        let launched = controller(shows: false); await launched.agentConnections.setForeground(false); await launched.restore()
        if case .signedOut = launched.state {} else { XCTFail("a hidden computer opened at launch") }
        XCTAssertTrue(launched.accounts.isEmpty)

        // Shown again with nothing open: listed, and it opens, as at launch.
        await launched.setShowsAgentConnections(true)
        XCTAssertEqual(launched.accounts.map(\.id), [agentConnectionID])
        XCTAssertEqual(launched.agentConnections.activeID, agentConnectionID)
        if case .agentConnection = launched.state {} else { XCTFail("a shown computer didn't open over Welcome: \(launched.state)") }
        try await launched.signOut(accountID: agentConnectionID)
    }

    func testRemovalAwaitsCancellationAndDiscardsLateIdentity() async throws {
        let store = InMemoryAgentConnectionCredentialStore()
        try store.save(value(), id: "direct-cancel")
        let transport = CancelledIdentityTransport()
        let manager = AgentConnections(credentials: store, directory: nil, makeTransport: { _ in transport })
        try await manager.restore()
        for _ in 0..<100 {
            if await transport.started { break }
            try await Task.sleep(for: .milliseconds(5))
        }
        try await manager.remove("direct-cancel")
        XCTAssertTrue(manager.accounts.isEmpty); XCTAssertTrue(try store.all().isEmpty)
        let closed = await transport.closed
        XCTAssertTrue(closed)
        await manager.setForeground(false); await manager.setForeground(true)
        XCTAssertTrue(manager.accounts.isEmpty)
    }
    func testFailedInstanceRetriesWithoutAffectingAnother() async throws {
        let failing = IdentityTransport(); let healthy = IdentityTransport()
        let manager = AgentConnections(credentials: InMemoryAgentConnectionCredentialStore(), directory: nil, makeTransport: { $0.deviceID == "failing" ? failing : healthy })
        await manager.setForeground(false)
        await failing.failNext(2)
        let first = try await manager.add(value("failing"), name: "First")
        let second = try await manager.add(value("healthy"), name: "Second")
        await manager.setForeground(true)
        for _ in 0..<300 {
            if manager.accounts.allSatisfy({ $0.status == .connected }) { break }
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTAssertEqual(manager.accounts.first { $0.id == first.id }?.status, .connected)
        XCTAssertEqual(manager.accounts.first { $0.id == second.id }?.status, .connected)
        let attempts = await failing.paths().filter { $0 == "/v0/health" }.count
        XCTAssertGreaterThanOrEqual(attempts, 3)
        await manager.setForeground(false)
        XCTAssertTrue(manager.accounts.allSatisfy { $0.status == .paused })
    }
    func testAnIdentityCheckClosesItsTransportUntilTheNext() async throws {
        let transport = IdentityTransport()
        let manager = AgentConnections(credentials: InMemoryAgentConnectionCredentialStore(), directory: nil, makeTransport: { _ in transport })
        XCTAssertEqual(manager.refreshInterval, .seconds(600))
        _ = try await manager.add(value("quiet"), name: "Mac")
        for _ in 0..<100 where manager.accounts.first?.status != .connected { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(manager.accounts.first?.status, .connected)
        // Its tunnels are gone while it waits ten minutes for the next check.
        let closed = await transport.closed
        XCTAssertTrue(closed)
        let checks = await transport.paths().filter { $0 == "/v0/health" }.count
        XCTAssertEqual(checks, 1)
        await manager.setForeground(false)
    }

    /// While the open account's engine runs, its name and picture come
    /// with the engine's bootstrap: no identity check of its own goes out,
    /// and a rename goes over the engine's tunnels, with no transport (so
    /// no Tailcat client) of its own.
    func testTheRunningEngineIdentifiesItsAccount() async throws {
        let transport = IdentityTransport()
        let made = Counter()
        let manager = AgentConnections(credentials: InMemoryAgentConnectionCredentialStore(), directory: nil, makeTransport: { _ in made.increment(); return transport })
        manager.refreshInterval = .milliseconds(20)
        let account = try await manager.add(value("shared"), name: "Mac")
        let engine = try XCTUnwrap(manager.syncEngine(for: account.id))
        func checks() async -> Int { await transport.paths().filter { $0 == "/v0/config" || $0 == "/v0/health" }.count }
        try await Task.sleep(for: .milliseconds(100))
        let before = (checks: await checks(), made: made.value)
        try await Task.sleep(for: .milliseconds(200))
        let after = await checks()
        XCTAssertEqual(after, before.checks, "ten intervals went by")
        try await manager.rename(account.id, to: "Studio Mac")
        XCTAssertEqual(made.value, before.made)
        await engine.stop()
        try await manager.remove(account.id)
    }

    func testPeriodicIdentityRefreshStopsInBackgroundAndAfterRemoval() async throws {
        let transport = IdentityTransport()
        let manager = AgentConnections(credentials: InMemoryAgentConnectionCredentialStore(), directory: nil, makeTransport: { _ in transport })
        manager.refreshInterval = .milliseconds(20)
        let account = try await manager.add(value("periodic"), name: "Mac")
        for _ in 0..<100 {
            if await transport.paths().filter({ $0 == "/v0/config" }).count >= 3 { break }
            try await Task.sleep(for: .milliseconds(10))
        }
        await manager.setForeground(false)
        let count = await transport.paths().count
        try await Task.sleep(for: .milliseconds(60))
        let background = await transport.paths().count
        XCTAssertEqual(background, count)
        try await manager.remove(account.id)
        await manager.setForeground(true)
        try await Task.sleep(for: .milliseconds(60))
        let removed = await transport.paths().count
        XCTAssertEqual(removed, count)
    }
}

/// A Happy Cloud server's `/v0/server/access`, answering what it was told.
private actor AccessHTTP: HTTPTransport {
    var requests: [HTTPRequest] = []
    private var body = #"{"access":"waitlisted"}"#
    private var token = #"{"error":"invalid_grant"}"#
    func answer(_ body: String) { self.body = body }
    /// What the token endpoint answers a refresh.
    func answerToken(_ body: String) { token = body }
    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        requests.append(request)
        if request.url.path.hasSuffix("/token") { return HTTPResponse(status: 200, body: Data(token.utf8)) }
        return HTTPResponse(status: 200, body: Data(body.utf8))
    }
}

private final class Counter: @unchecked Sendable {
    private let lock = NSLock()
    private var count = 0
    var value: Int { lock.withLock { count } }
    func increment() { lock.withLock { count += 1 } }
}

private final class FailingAgentCredentialStore: AgentConnectionCredentialStore, @unchecked Sendable {
    private let lock = NSLock()
    private let base = InMemoryAgentConnectionCredentialStore()
    private var failing = false
    func setFailing(_ value: Bool) { lock.withLock { failing = value } }
    func all() throws -> [String: AgentConnectionCredentials] { try base.all() }
    func save(_ credentials: AgentConnectionCredentials, id: String) throws {
        if lock.withLock({ failing }) { throw PairingError.unavailable }
        try base.save(credentials, id: id)
    }
    func remove(id: String) throws { try base.remove(id: id) }
}
/// A server whose member has no profile yet: connected, asked their name,
/// never marked as needing to sign in again.
final class ProfileRequiredIdentityTests: XCTestCase {
    private actor Server: AgentTransport {
        func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) throws -> HTTP1Response {
            if path == "/v0/health" { return HTTP1Response(status: 200, body: Data(#"{"ready":true,"version":{"protocol":27}}"#.utf8)) }
            return HTTP1Response(status: 403, headers: ["content-type": "application/json"], body: Data(#"{"error":"Name needed","code":"profile_required"}"#.utf8))
        }
        func browserConnection() async throws -> any BrowserStream { throw BrowserError.unavailable }
        func close() {}
    }

    func testAMemberWithNoProfileStaysConnected() async throws {
        let account = AgentConnection(id: "server", name: "Acme")
        let read = try await AgentIdentity.refresh(account, transport: Server(), token: "t")
        XCTAssertFalse(read.revoked)
        XCTAssertEqual(read.status, .connected)
        XCTAssertEqual(read.name, "Acme")
    }
}

private actor RefusingTransport: AgentTransport {
    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        HTTP1Response(status: 403, headers: ["content-type": "application/json"], body: Data(#"{"code":"server_waitlisted","error":"This server is on the wait list."}"#.utf8))
    }
    func close() {}
}
