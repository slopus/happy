import Foundation
import HappyWire
import XCTest
@testable import HappyCore

@MainActor
final class CloudDirectoryTests: XCTestCase {
    private let http = FakeHTTP()
    private let keychain = AccountsKeychain()
    private let api = HappyCloud.api

    private func directory() -> CloudDirectory {
        let directory = CloudDirectory(backend: keychain, http: http)
        directory.setForeground(false)
        return directory
    }

    private func offer(_ id: String, token: String = "refresh") {
        let identity = #"{"id_token":"\#(jwt(id, aud: "happy"))","expires_in":300}"#
        http.onRaw("POST /v2/auth/password", identity)
        http.onRaw("POST /v1/session", tokens(token))
        http.onRaw("GET /v1/me", #"{"account":{"id":"\#(id)","username":null}}"#)
    }

    private func tokens(_ refresh: String) -> String {
        #"{"access_token":"\#(jwt(refresh, aud: api + "/"))","token_type":"Bearer","expires_in":3600,"refresh_token":"\#(refresh)"}"#
    }

    private func saved(_ entry: CloudDirectory.Entry) throws -> FakeKeychain.Stored {
        let key = Data(entry.id.utf8)
        let service = try XCTUnwrap(keychain.items.services.first { $0.hasPrefix("happy-ios:cloud-sessions:") })
        return try XCTUnwrap(keychain.items.stored(KeychainItemQuery(service: service, account: key, generic: key)))
    }

    private func signIn(_ id: String, on directory: CloudDirectory) async throws -> CloudDirectory.Entry {
        offer(id, token: "refresh-" + id)
        let account = try await CloudAccount.signIn(login: id, password: "password", http: http)
        return try await directory.keep(account)
    }

    func testSessionRotationIsSingleFlightDurableAndFenced() async throws {
        let first = directory()
        let original = try await signIn("one", on: first)
        let stored = try saved(original)
        XCTAssertEqual(stored.accessibility, .afterFirstUnlockThisDeviceOnly)
        XCTAssertFalse(String(decoding: stored.data, as: UTF8.self).contains(jwt("refresh-one", aud: api + "/")))
        let second = directory()
        try await second.restore()
        let session = try XCTUnwrap(second.entries.first?.session)
        http.onRaw("POST /token", tokens("rotated"))
        http.onRaw("GET /v1/servers", #"{"servers":[]}"#)
        try await withThrowingTaskGroup(of: Void.self) { group in
            for _ in 0..<12 { group.addTask { _ = try await session.home() } }
            try await group.waitForAll()
        }
        let requests = http.requests("POST /token")
        XCTAssertEqual(requests.count, 1)
        XCTAssertEqual(requests.first?.url.absoluteString, api + "/token")
        let form = String(decoding: try XCTUnwrap(requests.first?.body), as: UTF8.self).removingPercentEncoding
        XCTAssertEqual(Set(form?.split(separator: "&").map(String.init) ?? []),
                       ["grant_type=refresh_token", "client_id=happy", "resource=" + api + "/", "refresh_token=refresh-one"])
        let data = try saved(original).data
        XCTAssertTrue(String(decoding: data, as: UTF8.self).contains("rotated"))
        let third = directory()
        try await third.restore()
        let restored = try XCTUnwrap(third.entries.first?.session)
        for status in [503, 429, 502, 200, 403] {
            http.onRaw("POST /token", "unexpected response", status: status)
            do { _ = try await restored.home(); XCTFail("Transient failure expected") } catch OAuthError.network {}
            XCTAssertEqual(try saved(original).data, data)
            XCTAssertTrue(third.entries.first?.session === restored)
        }
        http.onRaw("POST /token", tokens("next"))
        _ = try await restored.home()
        XCTAssertTrue(String(decoding: try XCTUnwrap(http.requests("POST /token").last?.body), as: UTF8.self).contains("refresh_token=rotated"))
        let replacement = try await signIn("one", on: third)
        do { try await session.renew(force: true); XCTFail("Old session was allowed to rotate") } catch CloudAccountError.signInRequired {}
        XCTAssertTrue(String(decoding: try saved(replacement).data, as: UTF8.self).contains("refresh-one"))
        http.onRaw("POST /token", #"{"error":"invalid_grant"}"#, status: 400)
        do { try await replacement.session?.renew(force: true); XCTFail() } catch CloudAccountError.signInRequired {}
        XCTAssertNil(third.entries.first?.session)
        let after = directory()
        try await after.restore()
        XCTAssertNil(after.entries.first?.session)
    }

    func testAutomaticRenewalOnRestoreAndForegroundWithoutPicker() async throws {
        let original = try await signIn("one", on: directory())
        let restored = CloudDirectory(backend: keychain, http: http)
        http.onRaw("POST /token", tokens("restored"))
        try await restored.restore()
        try await wait { try String(decoding: self.saved(original).data, as: UTF8.self).contains("restored") }
        XCTAssertEqual(http.requests("POST /token").count, 1)
        restored.setForeground(false)
        http.onRaw("POST /token", tokens("resumed"))
        restored.setForeground(true)
        try await wait { try String(decoding: self.saved(original).data, as: UTF8.self).contains("resumed") }
        XCTAssertEqual(http.requests("POST /token").count, 2)
        XCTAssertTrue(http.requests("GET /v1/servers").isEmpty)
        try await restored.remove(XCTUnwrap(restored.entries.first))
        try await wait { !self.http.requests("POST /revoke").isEmpty }
        let revoke = try XCTUnwrap(http.requests("POST /revoke").first)
        XCTAssertEqual(revoke.url.absoluteString, api + "/revoke")
        XCTAssertEqual(Set(String(decoding: try XCTUnwrap(revoke.body), as: UTF8.self).split(separator: "&").map(String.init)),
                       ["client_id=happy", "token=resumed"])
    }

    func testLogoutDuringRefreshCannotRestoreGrant() async throws {
        let requested = Gate(), release = Gate()
        let transport = HeldRouteHTTP(http, route: "POST /token", requested: requested, release: release)
        _ = try await signIn("one", on: directory())
        let restored = CloudDirectory(backend: keychain, http: transport)
        restored.setForeground(false)
        try await restored.restore()
        let entry = try XCTUnwrap(restored.entries.first)
        let session = try XCTUnwrap(entry.session)
        http.onRaw("POST /token", tokens("late"))
        let flight = Task { try await session.renew() }
        await requested.wait()
        try await restored.remove(entry)
        await release.open()
        do { try await flight.value; XCTFail("Signed-out session was renewed") } catch {}
        let checked = directory()
        try await checked.restore()
        XCTAssertTrue(checked.entries.isEmpty)
    }

    private func wait(until ready: () throws -> Bool) async throws {
        for _ in 0..<100 {
            if try ready() { return }
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTFail("Expected session operation did not finish")
    }

    /// Two accounts, `one` and `two`, that have each joined the server "same".
    private func joined() async throws -> (controller: AccountController, one: CloudDirectory.Entry, a: String, b: String) {
        let directory = directory()
        let one = try await signIn("one", on: directory)
        let two = try await signIn("two", on: directory)
        let controller = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: SecureStoreCredentialStore(backend: keychain), storeDirectory: nil, cloudDirectory: directory,
            transport: http, connector: FakeConnector())
        controller.agentConnections.tokens = OAuthTokenClient(http: http)
        await controller.agentConnections.setForeground(false)
        http.onRaw("POST /revoke", "")
        let a = try await join(controller, one, user: "maya", grant: "maya")
        let b = try await join(controller, two, user: "river", grant: "river")
        XCTAssertTrue(a.added && b.added)
        return (controller, one, a.id, b.id)
    }

    /// Signs in to "same" through `account`, or, with none, by a scan.
    private func join(_ controller: AccountController, _ account: CloudDirectory.Entry?, user: String, grant refresh: String,
                      waitlisted: Bool = false) async throws -> (id: String, added: Bool) {
        let origin = try AgentOrigin(HappyCloud.server(named: "same"))
        let method = HappyCloud.method(server: origin.value)
        let grant = OAuthGrant(refreshToken: refresh, refreshUrl: method.refreshUrl, clientId: "happy", resource: method.resource, audience: method.resource)
        let access = OAuthAccess(token: jwt(refresh, aud: origin.value + "/"), expiresAt: .distantFuture)
        return try await controller.addServer(.init(origin: origin, record: .init(method: method, grant: grant, userId: user), access: access),
                                              open: false, waitlisted: waitlisted, owner: account?.session, serverID: account == nil ? nil : "same")
    }

    /// The refresh tokens ended at Happy Cloud's API, in order.
    private var revoked: [String] {
        http.requests("POST /revoke").compactMap { request in
            String(decoding: request.body ?? Data(), as: UTF8.self).split(separator: "&").first { $0.hasPrefix("token=") }.map { String($0.dropFirst(6)) }
        }
    }

    private func bearer(_ id: String, in connections: AgentConnections) async throws -> String {
        try await connections.authorization(XCTUnwrap(connections.credential(for: id)), for: id).bearer()
    }

    /// Desktop's code names a server and its member, never an account. The
    /// same member's connection, joined through an account, opens as it is:
    /// a paired session can't sign a computer in, so it never replaces the
    /// account's, and is ended.
    func testAScannedServerKeepsTheSignInItsAccountAlreadyHas() async throws {
        let (controller, one, a, b) = try await joined()
        let connections = controller.agentConnections
        let before = connections.credential(for: a), token = try await bearer(a, in: connections)
        let scanned = try await join(controller, nil, user: "maya", grant: "scanned")
        XCTAssertEqual(scanned.id, a)
        XCTAssertFalse(scanned.added)
        XCTAssertEqual(connections.accounts.map(\.id).sorted(), [a, b].sorted(), "no second row")
        XCTAssertEqual(before?.signIn?.grant.refreshToken, "maya")
        XCTAssertEqual(connections.credential(for: a), before)
        XCTAssertEqual(connections.membership(for: a), CloudMembership(accountID: one.id, serverID: "same"))
        let kept = try await bearer(a, in: connections)
        XCTAssertEqual(kept, token)
        try await wait { self.revoked == ["scanned"] }
        try await controller.switchAccount(to: a)
        XCTAssertEqual(connections.activeID, a)
        // Its account's own tap still finds it, and another person's scan is their own.
        let tapped = try await join(controller, one, user: "maya", grant: "again")
        XCTAssertEqual(tapped.id, a)
        XCTAssertEqual(connections.credential(for: a)?.signIn?.grant.refreshToken, "again")
        let guest = try await join(controller, nil, user: "guest", grant: "guest")
        XCTAssertTrue(guest.added)
        XCTAssertNil(connections.membership(for: guest.id))
        XCTAssertEqual(connections.credential(for: b)?.signIn?.grant.refreshToken, "river", "the other member's is untouched")
        XCTAssertEqual(controller.cloudDirectory?.entries.count, 2)
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(revoked, ["scanned"])
    }

    /// Its sign-in ended: the scan signs it in again, still its account's.
    func testAScanRepairsItsAccountsConnectionWhoseSignInEnded() async throws {
        let (controller, one, a, b) = try await joined()
        let connections = controller.agentConnections
        await connections.sessionEnded(a)
        XCTAssertTrue(connections.signedOut(a))
        let scanned = try await join(controller, nil, user: "maya", grant: "scanned")
        XCTAssertEqual(scanned.id, a)
        XCTAssertFalse(scanned.added)
        XCTAssertFalse(connections.signedOut(a))
        XCTAssertEqual(connections.credential(for: a)?.signIn?.grant.refreshToken, "scanned")
        XCTAssertEqual(connections.membership(for: a), CloudMembership(accountID: one.id, serverID: "same"), "still the account's")
        let token = try await bearer(a, in: connections)
        XCTAssertEqual(token, jwt("scanned", aud: HappyCloud.server(named: "same") + "/"))
        XCTAssertEqual(connections.accounts.map(\.id).sorted(), [a, b].sorted())
        try await controller.switchAccount(to: a)
        XCTAssertEqual(connections.activeID, a)
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(revoked, [], "the scanned session is the one in use")
    }

    /// Kept on the waitlist, a connection can't be opened. A scan lets it
    /// open, on the sign-in it has.
    func testAScanOpensItsAccountsWaitlistedConnection() async throws {
        let (controller, one, a, _) = try await joined()
        let connections = controller.agentConnections
        _ = try await join(controller, one, user: "maya", grant: "waiting", waitlisted: true)
        XCTAssertTrue(connections.isWaitlisted(a))
        let scanned = try await join(controller, nil, user: "maya", grant: "scanned")
        XCTAssertEqual(scanned.id, a)
        XCTAssertFalse(connections.isWaitlisted(a))
        XCTAssertNil(connections.refusals[a])
        XCTAssertEqual(connections.credential(for: a)?.signIn?.grant.refreshToken, "waiting")
        try await controller.switchAccount(to: a)
        XCTAssertEqual(connections.activeID, a)
        try await wait { self.revoked == ["scanned"] }
    }

    func testSameServerIsolatedByAccountEvenBeforeProfileAndLogoutLeavesTheOtherOpen() async throws {
        let directory = directory()
        let one = try await signIn("one", on: directory)
        let two = try await signIn("two", on: directory)
        let controller = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: SecureStoreCredentialStore(backend: keychain), storeDirectory: nil, cloudDirectory: directory,
            transport: http, connector: FakeConnector())
        let connections = controller.agentConnections
        connections.tokens = OAuthTokenClient(http: http)
        await connections.setForeground(false)
        func join(_ account: CloudDirectory.Entry?, _ server: String, _ user: String?) async throws -> String {
            let origin = try AgentOrigin(HappyCloud.server(named: server))
            let method = HappyCloud.method(server: origin.value)
            let grant = OAuthGrant(refreshToken: account?.me.id ?? "qr", refreshUrl: method.refreshUrl, clientId: "happy", resource: method.resource, audience: method.resource)
            let record = ServerSignInRecord(method: method, grant: grant, userId: user)
            let access = OAuthAccess(token: jwt("server", aud: origin.value + "/"), expiresAt: .distantFuture)
            let signedIn = ServerSignInFlow.SignedIn(origin: origin, record: record, access: access)
            return try await controller.addServer(signedIn, open: false, waitlisted: user == nil, owner: account?.session,
                                                  serverID: account == nil ? nil : server).id
        }
        let a = try await join(one, "same", nil)
        let b = try await join(two, "same", nil)
        let c = try await join(one, "another", "member")
        let other = try await join(nil, "same", "member")
        let aAgain = try await join(one, "same", "member")
        let bAgain = try await join(two, "same", "member")
        XCTAssertEqual(a, aAgain)
        XCTAssertEqual(b, bAgain)
        XCTAssertEqual(Set([a, b, c, other]).count, 4)
        XCTAssertEqual(connections.credential(for: a)?.signIn?.grant.refreshToken, "one")
        XCTAssertEqual(connections.credential(for: b)?.signIn?.grant.refreshToken, "two")
        try await controller.switchAccount(to: a)
        try await controller.switchAccount(to: b)
        try await controller.signOutCloud(one)
        XCTAssertEqual(connections.activeID, b)
        XCTAssertEqual(Set(connections.accounts.map(\.id)), [other, b])
        XCTAssertEqual(directory.entries.map(\.id), [two.id])
        let restored = self.directory()
        try await restored.restore()
        XCTAssertEqual(restored.entries.map(\.id), [two.id])
    }
}
