import Foundation
import HappyTestSupport
import HappyWire
import XCTest
@testable import HappyCore

/// The share extension's credential: the app's current access token on a
/// Happy Cloud server, there exactly while the app may use it.
@MainActor
final class ShareAccessTests: XCTestCase {
    private let acme = HappyCloud.server(named: "acme")
    private func manager(_ store: KeychainShareAccessStore, credentials: any AgentConnectionCredentialStore = InMemoryAgentConnectionCredentialStore()) async -> AgentConnections {
        let manager = AgentConnections(credentials: credentials, directory: nil, makeTransport: { _ in Uploads() })
        // A removed cloud server's session is revoked at Happy Cloud: never for real from here.
        manager.tokens = OAuthTokenClient(http: FailingHTTP())
        manager.shareAccess = store
        await manager.setForeground(false)
        return manager
    }

    private func record(_ origin: String) -> ServerSignInRecord {
        ServerSignInRecord(method: HappyCloud.method(server: origin), grant: OAuthGrant(refreshToken: "secret-refresh", refreshUrl: HappyCloud.api + "/token", clientId: "happy"), userId: "u1")
    }

    private func has(_ store: KeychainShareAccessStore, _ id: String) async -> Bool { (try? await store.access(for: id)) != nil }

    func testItFollowsTheAppsTokenAndGoesWithTheSignIn() async throws {
        let keychain = AccountsKeychain()
        let store = KeychainShareAccessStore(backend: keychain)
        let manager = await manager(store)
        let access = OAuthAccess(token: "a1", expiresAt: Date().addingTimeInterval(3600))
        let server = try await manager.addServer(try AgentOrigin(acme), signIn: record(acme), access: access, name: "Acme")
        let shared = try await store.access(for: server.id)
        XCTAssertEqual(shared, ShareAccess(origin: acme, token: "a1", expiresAt: access.expiresAt!))
        let query = KeychainItemQuery(service: KeychainShareAccessStore.service, account: Data(server.id.utf8), generic: Data(server.id.utf8))
        let kept = String(decoding: try XCTUnwrap(keychain.copyData(query)), as: UTF8.self)
        XCTAssertFalse(kept.contains("secret-refresh"), "the refresh token was shared")

        // Signed in again, a new token replaces it.
        _ = try await manager.addServer(try AgentOrigin(acme), signIn: record(acme), access: OAuthAccess(token: "a2", expiresAt: access.expiresAt), name: "Acme")
        let next = try await store.access(for: server.id)
        XCTAssertEqual(next.token, "a2")

        try await manager.remove(server.id)
        let left = await has(store, server.id)
        XCTAssertFalse(left)
        XCTAssertNil(try keychain.copyData(query))
    }

    func testAnEndedSessionAndADisconnectTakeItAway() async throws {
        let store = KeychainShareAccessStore(backend: AccountsKeychain())
        let manager = await manager(store)
        let access = OAuthAccess(token: "a", expiresAt: Date().addingTimeInterval(3600))
        let globex = HappyCloud.server(named: "globex")
        let first = try await manager.addServer(try AgentOrigin(acme), signIn: record(acme), access: access, name: "Acme")
        let second = try await manager.addServer(try AgentOrigin(globex), signIn: record(globex), access: access, name: "Globex")
        await manager.sessionEnded(first.id)
        let (ended, other) = (await has(store, first.id), await has(store, second.id))
        XCTAssertFalse(ended)
        XCTAssertTrue(other, "another server's stays")
        _ = manager.forget(second.id)
        let forgotten = await has(store, second.id)
        XCTAssertFalse(forgotten)
    }

    func testTeamServersAndOptionalServerExpiry() async throws {
        let store = KeychainShareAccessStore(backend: AccountsKeychain())
        let manager = await manager(store)
        let team = try await manager.addServer(try AgentOrigin("https://happy.acme.example"), signIn: record("https://happy.acme.example"),
                                               access: OAuthAccess(token: "a", expiresAt: Date().addingTimeInterval(3600)), name: "Team")
        let endless = try await manager.addServer(try AgentOrigin(acme), signIn: record(acme), access: OAuthAccess(token: "a", expiresAt: nil), name: "Acme")
        let (one, two) = (await has(store, team.id), await has(store, endless.id))
        XCTAssertTrue(one)
        XCTAssertTrue(two)
        // Even one written there by hand goes nowhere else.
        store.save(ShareAccess(origin: "http://evil.example", token: "a", expiresAt: .distantFuture), for: "x")
        let evil = await has(store, "x")
        XCTAssertFalse(evil)
    }

    func testALaunchForgetsWhatNoConnectionHolds() async throws {
        let store = KeychainShareAccessStore(backend: AccountsKeychain())
        store.save(ShareAccess(origin: acme, token: "old", expiresAt: .distantFuture), for: "server-gone")
        let manager = await manager(store)
        try await manager.restore()
        let left = await has(store, "server-gone")
        XCTAssertFalse(left)
    }

    func testARefusedTokenIsTakenAwayAndARenewedOneShared() async throws {
        let heard = Heard()
        let http = FailingHTTP()
        let authorization = ServerAuthorization(grant: OAuthGrant(refreshToken: "r", refreshUrl: HappyCloud.api + "/token", clientId: "happy", audience: acme + "/"),
                                                access: OAuthAccess(token: "a1", expiresAt: nil), tokens: OAuthTokenClient(http: http), accessChanged: { heard.add($0?.token) }) { _ in }
        // No network: the refused one goes, and nothing takes its place.
        _ = await authorization.renew(after: "a1")
        XCTAssertEqual(heard.all, ["a1", nil])
        await authorization.replace(access: OAuthAccess(token: "a2", expiresAt: nil), grant: OAuthGrant(clientId: "happy"))
        await authorization.signInRequired()
        XCTAssertEqual(heard.all, ["a1", nil, "a2", nil])
    }

    func testOneAboutToEndIsNotUsed() async throws {
        let now = Date(timeIntervalSince1970: 1_000_000)
        let store = KeychainShareAccessStore(backend: AccountsKeychain(), now: { now })
        for (left, works) in [(3600.0, true), (61, true), (60, false), (0, false), (-5, false)] {
            store.save(ShareAccess(origin: acme, token: "a", expiresAt: now.addingTimeInterval(left)), for: "s")
            let usable = await has(store, "s")
            XCTAssertEqual(usable, works, "\(left) s left")
        }
    }

    #if canImport(AVFoundation) && canImport(ImageIO)
    // MARK: Sending

    private func file(_ name: String, _ bytes: Int) throws -> OutgoingAttachment {
        let url = TestScratch.directory.appendingPathComponent(UUID().uuidString).appendingPathExtension("pdf")
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data(repeating: 7, count: bytes).write(to: url)
        return OutgoingAttachment(fileURL: url, name: name, mimeType: "application/pdf", size: bytes)
    }

    private func sender(_ server: Uploads, _ source: any ShareAccessSource) -> ShareSender {
        ShareSender(server: "s", source: source, directory: TestScratch.directory.appendingPathComponent(UUID().uuidString), makeTransport: { _ in server })
    }

    private func failure(_ sender: ShareSender, _ files: [OutgoingAttachment], to destination: ChatPicker.Destination) async -> (any Error)? {
        do { try await sender.send(files, text: "Hi", to: destination); return nil } catch { return error }
    }

    func testSignOutOrExpiryBetweenOpeningAndSending() async throws {
        let server = Uploads(), store = KeychainShareAccessStore(backend: AccountsKeychain())
        let sender = sender(server, store)
        store.save(.init(origin: "https://team.example", token: "one", expiresAt: .distantFuture), for: "s")
        _ = try await store.access(for: "s")
        store.remove("s")
        let removed = await failure(sender, [], to: .channel("c"))
        XCTAssertEqual(removed as? ShareError, .openHappy)
        store.save(.init(origin: "https://team.example", token: "two", expiresAt: .distantPast), for: "s")
        let expired = await failure(sender, [], to: .channel("c"))
        XCTAssertEqual(expired as? ShareError, .openHappy)
        let asked = await server.asked
        XCTAssertTrue(asked.isEmpty)
        store.save(.init(origin: "https://team.example", token: "three", expiresAt: nil), for: "s")
        try await sender.send([], text: "Hi", to: .channel("c"))
        let posts = await server.posts
        XCTAssertEqual(posts.count, 1)
    }

    func testPairedTokenAndTunnelStayOutOfSnapshotAndUnpairingStopsSend() async throws {
        let http = Uploads(), store = KeychainShareAccessStore(backend: AccountsKeychain())
        let value = AgentConnectionCredentials(address: "private-route", port: 8123, deviceID: "dev", deviceToken: "device-fixture")
        let paired = ShareAccess(paired: value)
        store.save(paired, for: "direct-test")
        let server = ShareSnapshot.Server(id: "direct-test", name: "Desk", origin: "", userId: nil, picker: ChatPicker())
        let data = String(decoding: try JSONEncoder().encode(server), as: UTF8.self)
        XCTAssertTrue(server.takesShares)
        XCTAssertFalse(data.contains("private-route"))
        XCTAssertFalse(data.contains("device-fixture"))
        let sender = ShareSender(server: server.id, source: store, directory: TestScratch.directory, makeTransport: { access in
            XCTAssertEqual(access.device?.tunnel, true)
            XCTAssertEqual(access.device?.port, 8123)
            return http
        })
        try await sender.send([], text: "Hi", to: .agent("bot"))
        let posts = await http.posts
        XCTAssertEqual(posts.count, 1)
        store.remove(server.id)
        let error = await failure(sender, [], to: .agent("bot"))
        XCTAssertEqual(error as? ShareError, .openHappy)
    }

    func testNothingIsSentWithoutAnAccessThatWorks() async throws {
        let server = Uploads()
        let sender = sender(server, KeychainShareAccessStore(backend: AccountsKeychain()))
        let error = await failure(sender, [try file("a.pdf", 10)], to: .channel("c"))
        XCTAssertEqual(error as? ShareError, .openHappy)
        let asked = await server.asked
        XCTAssertEqual(asked, [])
    }

    /// Refused between two files: it says to open Happy, and the next try
    /// sends only what is left, as the same message.
    func testATokenRefusedPartWayGoesOnFromThereWithTheNext() async throws {
        let server = Uploads()
        let source = Tokens(["old", "new"])
        await server.refuse("old", after: 1)
        let sender = sender(server, source)
        let files = [try file("a.pdf", 10), try file("b.pdf", 11)]
        let error = await failure(sender, files, to: .channel("c"))
        XCTAssertEqual(error as? ShareError, .openHappy)
        var posts = await server.posts
        XCTAssertEqual(posts.count, 0)
        try await sender.send(files, text: "Hi", to: .channel("c"))
        posts = await server.posts
        XCTAssertEqual(posts.count, 1)
        XCTAssertEqual(posts[0]["text"], .string("Hi"))
        XCTAssertEqual(posts[0]["attachments"]?.arrayValue?.compactMap { $0["name"]?.stringValue }, ["a.pdf", "b.pdf"])
        let uploads = await server.asked.filter { $0.contains("/uploads/") }
        XCTAssertEqual(uploads.filter { $0.contains("a.pdf") && $0.hasPrefix("new") }.count, 0, "the first file went twice")
    }

    func testTryingAgainIsTheSameMessage() async throws {
        let server = Uploads()
        await server.loseFirstPost()
        let sender = sender(server, Tokens(["a", "a"]))
        let error = await failure(sender, [], to: .person("olga"))
        XCTAssertNotNil(error)
        try await sender.send([], text: "Hi", to: .person("olga"))
        let posts = await server.posts
        XCTAssertEqual(posts.count, 2)
        XCTAssertEqual(posts[0]["id"], posts[1]["id"])
        XCTAssertEqual(posts[0]["mutationId"], posts[1]["mutationId"])
        let opened = await server.asked.filter { $0.hasSuffix("/dms") }
        XCTAssertEqual(opened.count, 1)
    }

    func testAutomationReceivesTextAndFileWithoutChoosingAModel() async throws {
        let server = Uploads()
        let sender = sender(server, Tokens(["a"]))
        try await sender.send([try file("a.pdf", 10)], text: "Read this", to: .agent("auto"), kind: .automaton)
        let posts = await server.posts
        let sent = try XCTUnwrap(posts.first)
        XCTAssertEqual(posts.count, 1)
        XCTAssertEqual(sent["text"], .string("Read this"))
        XCTAssertNil(sent["mode"])
        XCTAssertEqual(sent["content"]?.arrayValue?.first?["name"], .string("a.pdf"))
    }

    /// An agent hears it in the mode its own chat would send in.
    func testAnAgentIsSentToInItsOwnMode() async throws {
        let server = Uploads()
        let sender = sender(server, Tokens(["a"]))
        try await sender.send([try file("a.pdf", 10)], text: "Read this", to: .agent("bot"))
        let posts = await server.posts
        XCTAssertEqual(posts.count, 1)
        XCTAssertEqual(posts[0]["text"], .string("Read this"))
        XCTAssertEqual(posts[0]["mode"]?["permissionMode"], .string("full_access"))
        XCTAssertEqual(posts[0]["content"]?.arrayValue?.first?["name"], .string("a.pdf"))
    }

    // MARK: The list

    func testTheListIsReadAgainWithoutMoving() async throws {
        func joined(_ id: String, _ last: String) throws -> MessagingWire.JoinedChannel {
            let json = #"{"channel":{"id":"\#(id)","kind":"channel","name":"\#(id)","topic":"","visibility":"public","createdBy":"olga","createdAt":1,"version":"v","lastSeq":1,"lastMessageAt":5},"membership":{"channelId":"\#(id)","userId":"u1","role":"member","notify":"default","joinedAt":1},"read":{"channelId":"\#(id)","lastReadSeq":1,"unread":0,"mentions":0},"lastMessage":{"id":"m-\#(id)","channelId":"\#(id)","seq":1,"authorUserId":"olga","text":"\#(last)","createdAt":5,"version":"v"}}"#
            return try JSONDecoder().decode(MessagingWire.JoinedChannel.self, from: Data(json.utf8))
        }
        func chat(_ destination: ChatPicker.Destination, _ kind: ChatPicker.Kind) -> ChatPicker.Chat { .init(destination: destination, kind: kind, title: "old", mark: .placeholder(seed: "s"), line: "old") }
        let kept = ChatPicker(pinned: [chat(.channel("b"), .channel), chat(.agent("bot"), .bot)], recent: [chat(.channel("gone"), .channel), chat(.channel("a"), .channel)])
        let now = kept.updated(channels: [try joined("a", "one"), try joined("b", "two"), try joined("new", "three")], members: [TeamUser(id: "olga", name: "Olga")], me: "u1")
        XCTAssertEqual(now.pinned.map(\.id), [.channel("b"), .agent("bot")])
        XCTAssertEqual(now.pinned[0].line, "Olga: two")
        XCTAssertEqual(now.pinned[1].line, "old")
        XCTAssertEqual(now.recent.map(\.id), [.channel("a")])
        XCTAssertEqual(now.others.map(\.id), [.channel("new")])
        XCTAssertEqual(now.people.map(\.id), [.person("olga")])
        // The members' list has no photos: the one the app knew stays.
        var known = kept
        known.people = [.init(destination: .person("olga"), kind: .person, title: "Olga", mark: .image(path: "/olga", thumbhash: nil))]
        XCTAssertEqual(known.updated(channels: [], members: [TeamUser(id: "olga", name: "Olga")], me: "u1").people.map(\.mark), [.image(path: "/olga", thumbhash: nil)])
        // A server never opened here yet has its list from the server.
        XCTAssertEqual(ChatPicker().updated(channels: [try joined("a", "one")], members: [], me: "u1").recent.map(\.id), [.channel("a")])
    }
    #endif
}

private final class Heard: @unchecked Sendable {
    private let lock = NSLock()
    private var values: [String?] = []
    func add(_ value: String?) { lock.withLock { values.append(value) } }
    var all: [String?] { lock.withLock { values } }
}

private struct FailingHTTP: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse { throw URLError(.notConnectedToInternet) }
}

private actor Tokens: ShareAccessSource {
    private var left: [String]
    init(_ tokens: [String]) { left = tokens }
    func access(for id: String) async throws -> ShareAccess { ShareAccess(origin: "https://acme.happy-clusters.com", token: left.removeFirst(), expiresAt: .distantFuture) }
}

/// A messaging server that takes files and messages.
private actor Uploads: AgentTransport {
    /// "<token> <method> <path>".
    private(set) var asked: [String] = []
    private(set) var posts: [JSONValue] = []
    private var refused: (token: String, after: Int)?
    private var stored = 0
    private var loses = false

    func refuse(_ token: String, after count: Int) { refused = (token, count) }
    func loseFirstPost() { loses = true }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        asked.append("\(credential) \(method) \(path)")
        if let refused, refused.token == credential, stored >= refused.after { return HTTP1Response(status: 401, body: Data("{}".utf8)) }
        func ok(_ json: String) -> HTTP1Response { HTTP1Response(status: 200, body: Data(json.utf8)) }
        if path.contains("/uploads/") {
            guard let range = headers["Content-Range"] else { return HTTP1Response(status: 400, body: Data()) }
            let digest = path.components(separatedBy: "/uploads/")[1].components(separatedBy: "?")[0].removingPercentEncoding!
            let total = Int(range.components(separatedBy: "/")[1])!
            if range.contains("*") { return HTTP1Response(status: 202, body: Data(#"{"upload":{"digest":"\#(digest)","total":\#(total),"received":[]}}"#.utf8)) }
            stored += 1
            return ok(#"{"file":{"digest":"\#(digest)","name":"f","mime":"application/pdf","size":\#(total),"kind":"document"}}"#)
        }
        if path.contains("/attachments/") { return ok(#"{"attachment":{"id":"\#(path.components(separatedBy: "/attachments/")[1].components(separatedBy: "?")[0])"}}"#) }
        if path.hasSuffix("/auto/bootstrap") { throw URLError(.unsupportedURL) }
        if path.hasSuffix("/bootstrap") { return ok(#"{"agent":{"id":"bot","status":"idle"},"mode":{"providerId":"p","modelId":"m","effort":"high","permissionMode":"full_access"}}"#) }
        if path.hasSuffix("/dms") {
            return ok(#"{"channel":{"id":"dm","kind":"dm","createdBy":"u1","createdAt":1,"version":"v","lastSeq":0},"membership":{"channelId":"dm","userId":"u1","role":"member","notify":"default","joinedAt":1},"read":{"channelId":"dm","lastReadSeq":0,"unread":0,"mentions":0}}"#)
        }
        if method == "POST", let body {
            posts.append(try JSONValue.decode(body))
            if loses { loses = false; throw URLError(.networkConnectionLost) }
            let sent = posts.last!
            return ok(#"{"message":{"id":"\#(sent["id"]?.stringValue ?? "")","channelId":"c","seq":1,"authorUserId":"u1","text":"","createdAt":1,"version":"v"}}"#)
        }
        return HTTP1Response(status: 404, body: Data("{}".utf8))
    }

    func close() async {}
}
