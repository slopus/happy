import Foundation
import HappyTestSupport
import HappyWire
import HappyStore
import XCTest
@testable import HappyCore

@MainActor
final class ShareLegacyTests: XCTestCase {
    private func connection(_ http: Relay, _ store: KeychainShareAccessStore) -> LegacyShare {
        var access = ShareAccess(origin: "https://relay.example", token: "fixture", expiresAt: nil)
        access.sessions = ["session": Relay.dataKey]
        store.save(access, for: "cli:test")
        store.keep([])
        return LegacyShare(account: "cli:test", source: store, transport: http)
    }

    private func draft() throws -> ShareDraft {
        var draft = ShareDraft()
        draft.text = "Read this"
        let file = TestScratch.directory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data([1,2,3]).write(to: file)
        draft.add(.init(fileURL: file, name: "notes.pdf", mimeType: "application/pdf", size: 3))
        return draft
    }

    func testOnlyTheLatestTwoHundredChatsKeepTheirKeys() async throws {
        let store = KeychainShareAccessStore(backend: AccountsKeychain())
        let relay = connection(Relay(), store)
        var row = try await relay.open("session").session
        var rows: [SessionRecord] = []
        for i in 1...201 {
            row.id = String(i)
            row.lastMessageSentAt = Int64(i)
            rows.append(row)
        }
        for count in [200, 201] {
            let (chats, keys) = LegacyShare.recent(Array(rows.prefix(count)), unnamed: "Chat") { _ in Relay.dataKey }
            var access = try await store.access(for: relay.account)
            access.sessions = keys
            store.save(access, for: relay.account)
            let saved = try await store.access(for: relay.account)
            XCTAssertEqual(chats.count, 200)
            XCTAssertEqual(chats.first?.id, .agent(String(count)))
            XCTAssertEqual(saved.sessions?.count, 200)
            XCTAssertEqual(saved.sessions?["1"] != nil, count == 200)
        }
    }

    func testRelayCountsTheEncryptedFileAndKeepsTheText() async throws {
        let http = Relay(), store = KeychainShareAccessStore(backend: AccountsKeychain())
        let relay = connection(http, store)
        let rules = try await relay.rules(for: "session")
        var message = ShareDraft()
        message.text = "Check this"
        let limit = 10 * 1024 * 1024 - 40
        let file = TestScratch.directory.appendingPathComponent("missing.mov")
        message.add(.init(fileURL: file, name: "large.mov", mimeType: "video/quicktime", size: limit + 1))
        message.add(.init(fileURL: file, name: "fits.mov", mimeType: "video/quicktime", size: limit))
        let plan = rules.plan(message)
        XCTAssertEqual(plan.accepted.map(\.name), ["fits.mov"])
        XCTAssertEqual(plan.rejected.map(\.name), ["large.mov"])
        XCTAssertTrue(plan.shouldSendText)
        do { try await LegacyShare.Sender(relay).send(message, to: "session"); XCTFail("oversized send") }
        catch SendingError.unsupportedAttachments {}
        var visible = plan.accepted
        let tile = try XCTUnwrap(visible.first)
        XCTAssertEqual(message.takeOut(tile, from: &visible, attachment: { $0 }), tile)
        XCTAssertTrue(visible.isEmpty)
        XCTAssertEqual(message.attachments, plan.rejected)
        XCTAssertEqual(message.text, "Check this")
    }

    func testUnsupportedFileKeepsTextAndAnArchivedSessionCannotReceiveIt() async throws {
        let http = Relay(), store = KeychainShareAccessStore(backend: AccountsKeychain())
        let relay = connection(http, store)
        await http.configure(active: true, flavor: "gemini")
        let rules = try await relay.rules(for: "session")
        var draft = try draft()
        let plan = rules.plan(draft)
        XCTAssertEqual(plan.rejected.map(\.name), ["notes.pdf"])
        XCTAssertTrue(plan.shouldSendText)
        _ = draft.remove(at: 0)
        XCTAssertEqual(draft.text, "Read this")
        await http.configure(active: false, flavor: "gemini")
        do { try await LegacyShare.Sender(relay).send(draft, to: "session"); XCTFail("archived send") }
        catch SendingError.unknownSession {}
        store.keepCLI([])
        do { _ = try await relay.rules(for: "session"); XCTFail("signed out") }
        catch ShareError.openHappy {}
        let posts = await http.posts
        XCTAssertTrue(posts.isEmpty)
    }

    func testFileThenTextAndLostAnswerRepeatTheSameIDsAndEncryptedRecords() async throws {
        let http = Relay(), store = KeychainShareAccessStore(backend: AccountsKeychain())
        let sender = LegacyShare.Sender(connection(http, store)), draft = try draft()
        do { try await sender.send(draft, to: "session"); XCTFail("answer lost") }
        catch let error as URLError { XCTAssertEqual(error.code, .networkConnectionLost) }
        try await sender.send(draft, to: "session")
        let posts = await http.posts, uploads = await http.uploads
        XCTAssertEqual(uploads, 1)
        XCTAssertEqual(posts.count, 2)
        let first = try XCTUnwrap(posts.first)
        XCTAssertEqual(first, posts.last)
        XCTAssertEqual(Set(first.map(\.localId)).count, 2)
        let cipher = RecordCipher(key: Relay.dataKey)
        let records = first.compactMap { cipher.decrypt(base64: $0.content) }
        XCTAssertEqual(records.first?["content"]?["data"]?["ev"]?["name"], .string("notes.pdf"))
        XCTAssertEqual(records.last?["content"]?["text"], .string("Read this"))
    }
}

private actor Relay: HTTPTransport {
    static let dataKey = Data(repeating: 1, count: 32)
    var active = true, flavor = "claude"
    var posts: [[SendMessagesRequest.Message]] = []
    var uploads = 0
    func configure(active: Bool, flavor: String) { self.active = active; self.flavor = flavor }
    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        switch request.url.path {
        case "/v2/sessions":
            let metadata = try RecordCipher(key: Self.dataKey).encrypt(.object(["flavor": .string(flavor)]))
            let row = APISession(id: "session", seq: 1, createdAt: 1, updatedAt: 1, active: active, activeAt: 1, metadata: metadata, metadataVersion: 1,
                                 agentState: nil, agentStateVersion: 0, dataEncryptionKey: nil, projectId: nil)
            return .init(status: 200, body: try JSONEncoder().encode(SessionsPage(sessions: [row], nextCursor: nil, hasNext: false)))
        case "/v1/sessions/session/attachments/request-upload":
            return .init(status: 200, body: Data(#"{"ref":"stored","method":"PUT","uploadUrl":"https://relay.example/upload"}"#.utf8))
        case "/upload":
            uploads += 1
            return .init(status: 200, body: Data())
        case "/v3/sessions/session/messages":
            let sent = try JSONDecoder().decode(SendMessagesRequest.self, from: request.body ?? Data())
            posts.append(sent.messages)
            if posts.count == 1 { throw URLError(.networkConnectionLost) }
            let result = sent.messages.map { ["id": $0.localId, "localId": $0.localId, "seq": 1, "createdAt": 1, "updatedAt": 1] as [String: Any] }
            return .init(status: 200, body: try JSONSerialization.data(withJSONObject: ["messages": result]))
        default: throw URLError(.badURL)
        }
    }
}
