import Foundation
import HappyCrypto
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

    private func offer(_ id: String, anonymous: Bool = false, token: String = "refresh") {
        let identity = #"{"id_token":"\#(jwt(id, aud: "happy"))","expires_in":300}"#
        http.onRaw("POST /v2/auth/anonymous", identity)
        http.onRaw("POST /v2/auth/password", identity)
        http.onRaw("POST /v1/session", tokens(token))
        http.onRaw("GET /v1/me", #"{"account":{"id":"\#(id)","anonymous":\#(anonymous),"username":null}}"#)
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

    func testAnonymousInteroperabilityVector() async throws {
        let store = CloudAccountStore(backend: keychain, issuer: "https://auth.example.test", random: FixedRandom(Data(0..<64)),
                                      now: { Date(timeIntervalSince1970: 1_800_000_000) })
        let (proof, _) = try await store.proof(for: nil)
        XCTAssertEqual(proof.publicKey, "A6EHv_POEL4dcN0Y50vAmWfk1jCbpQ1fHdyGZBJVMbg")
        XCTAssertEqual(proof.nonce, "ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8")
        let expected = "happy-anonymous-auth:v1\nhttps://auth.example.test\n\(proof.publicKey)\n1800000000\n\(proof.nonce)"
        // CryptoKit may randomize signatures. Both must verify over exactly the same bytes.
        for signature in [proof.signature, "C7rFu4-CtIz4x7uwQrcazRqDkhRnNCzhCxF0RAYHXcnHKJajVxQ98nrIvTySsG-9VuFHowokwQ6gRyJ_Xr0ZBw"] {
            XCTAssertTrue(try SigningKeyPair.verify(signature: XCTUnwrap(Base64.decodeURL(signature)), message: Data(expected.utf8),
                                                    publicKey: XCTUnwrap(Base64.decodeURL(proof.publicKey))))
        }
    }

    func testAnonymousProofAndManualReuseAfterLogout() async throws {
        let first = directory()
        offer("one", anonymous: true)
        let session = try await first.anonymous()
        let entry = try await first.keep(session)
        XCTAssertTrue(entry.hasKey)
        let item = try saved(entry)
        XCTAssertEqual(item.accessibility, .afterFirstUnlockThisDeviceOnly)
        let record = try XCTUnwrap(JSONSerialization.jsonObject(with: item.data) as? [String: Any])
        XCTAssertNotNil(record["seed"])
        XCTAssertNil(record["access_token"])
        XCTAssertFalse(String(decoding: item.data, as: UTF8.self).contains("eyJ"))
        try await first.remove(entry, includingKey: false)
        let second = directory()
        try await second.restore()
        let kept = try XCTUnwrap(second.entries.first)
        XCTAssertNil(kept.session)
        XCTAssertTrue(kept.hasKey)
        XCTAssertEqual(http.requests("POST /v2/auth/anonymous").count, 1)
        let again = try await second.anonymous(existing: kept)
        let renewed = try await second.keep(again)
        XCTAssertEqual(renewed.id, entry.id)
        let proofs = try http.requests("POST /v2/auth/anonymous").map { request in
            XCTAssertEqual(request.url.absoluteString, HappyCloud.accounts + "/v2/auth/anonymous")
            let body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(request.body)) as? [String: Any])
            XCTAssertEqual(Set(body.keys), ["timestamp", "publicKey", "nonce", "signature"])
            let pub = try XCTUnwrap(body["publicKey"] as? String)
            let nonce = try XCTUnwrap(body["nonce"] as? String)
            let signature = try XCTUnwrap(body["signature"] as? String)
            let timestamp = try XCTUnwrap(body["timestamp"] as? Int)
            XCTAssertEqual(Double(timestamp), Date().timeIntervalSince1970, accuracy: 10)
            XCTAssertEqual(Base64.decodeURL(nonce)?.count, 32)
            XCTAssertEqual(pub.count, 43)
            XCTAssertEqual(nonce.count, 43)
            XCTAssertEqual(signature.count, 86)
            let message = "happy-anonymous-auth:v1\n\(HappyCloud.accounts)\n\(pub)\n\(timestamp)\n\(nonce)"
            XCTAssertTrue(try SigningKeyPair.verify(signature: XCTUnwrap(Base64.decodeURL(signature)), message: Data(message.utf8),
                                                    publicKey: XCTUnwrap(Base64.decodeURL(pub))))
            return (pub, nonce)
        }
        XCTAssertEqual(proofs.count, 2)
        XCTAssertEqual(proofs.first?.0, proofs.last?.0)
        XCTAssertNotEqual(proofs.first?.1, proofs.last?.1)
        try await second.remove(renewed, includingKey: true)
        let empty = directory()
        try await empty.restore()
        XCTAssertTrue(empty.entries.isEmpty)
        do { _ = try await second.anonymous(existing: kept); XCTFail("Removed key was silently replaced") } catch {}
        XCTAssertEqual(http.requests("POST /v2/auth/anonymous").count, 2)
    }

    func testSessionRotationIsSingleFlightDurableAndFenced() async throws {
        let first = directory()
        let original = try await signIn("one", on: first)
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
        http.onRaw("POST /token", "", status: 503)
        do { _ = try await restored.home(); XCTFail("Transient failure expected") } catch OAuthError.network {}
        XCTAssertEqual(try saved(original).data, data)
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
        try await restored.remove(XCTUnwrap(restored.entries.first), includingKey: false)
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
        try await restored.remove(entry, includingKey: false)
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
