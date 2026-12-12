import Foundation
@testable import HappyCore
import HappyStore
import HappyWire
import XCTest

final class ReviewProgressTests: XCTestCase, @unchecked Sendable {
    private func store() throws -> UserDefaults {
        let name = UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        addTeardownBlock { UserDefaults(suiteName: name)?.removePersistentDomain(forName: name) }
        return defaults
    }

    func testFiveOnDayOnePersistsAtTheCapAndStartsOverAfterCooldown() throws {
        let defaults = try store()
        defaults.set(["a", "b", "c"], forKey: "review.sessions")
        defaults.set(Date.distantPast, forKey: "review.first")
        let progress = ReviewProgress(defaults: defaults)
        XCTAssertNil(defaults.object(forKey: "review.sessions"))
        XCTAssertNil(defaults.object(forKey: "review.first"))
        let now = Date()
        for _ in 0..<4 { progress.acceptedSend(now: now) }
        XCTAssertFalse(progress.eligible(now: now))
        let restored = ReviewProgress(defaults: defaults)
        restored.acceptedSend(now: now)
        XCTAssertTrue(restored.eligible(now: now))
        for _ in 0..<8 { restored.acceptedSend(now: now) }
        XCTAssertEqual(defaults.integer(forKey: "review.userSends"), 5)
        restored.recordRequest(now: now)
        let later = now.addingTimeInterval(90 * 86_400)
        for _ in 0..<5 { restored.acceptedSend(now: later.addingTimeInterval(-1)) }
        XCTAssertFalse(restored.eligible(now: later))
        for _ in 0..<5 { restored.acceptedSend(now: later) }
        XCTAssertTrue(restored.eligible(now: later))
    }

    func testFiveNewMessagesInOneAgentChatExcludingDuplicateRetryAndHistory() async throws {
        let defaults = try store()
        let progress = ReviewProgress(defaults: defaults)
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let skill = AgentWire.SlashCommand(name: "review", hasArguments: true, description: "Review", kind: "skill")
        let server = SlashServer(catalog: [skill], invoke: .status(500))
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: directory)
        let chat = Conversation(client: client, store: engine.spaces, agentId: "a", persistence: engine, reviewProgress: progress)
        await chat.start()
        for await snapshot in chat.updates where snapshot.loaded { break }
        XCTAssertEqual(defaults.integer(forKey: "review.userSends"), 0)
        for i in 0..<4 {
            let accepted = await chat.send(id: "id-\(i)", text: "same text")
            XCTAssertTrue(accepted)
        }
        let duplicate = await chat.send(id: "id-3", text: "same text")
        XCTAssertFalse(duplicate)
        await chat.retry("id-3")
        XCTAssertFalse(progress.eligible())
        let outcome = await chat.run(skill, arguments: "changes")
        XCTAssertEqual(outcome, .accepted)
        XCTAssertTrue(progress.eligible())
        await chat.stop()
        await engine.stop()
    }

    func testCLIChatAndVoiceShareTheCountWithOtherChatsButRefusalAndRetryDoNotCount() async throws {
        let defaults = try store()
        let progress = ReviewProgress(defaults: defaults)
        let fixture = ServerFixture()
        let store = try LocalStore.inMemory()
        let decoder = RecordDecoder(keyRing: KeyRing(keys: fixture.keys))
        try store.upsertSessions(["a", "b"].map { decoder.session(fixture.session($0, updatedAt: 1)) })
        let engine = LegacySyncEngine(api: testAPI(FakeHTTP()), store: store, keys: fixture.keys)
        await engine.setBackgrounded(true)
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let sender = OutboxSender(store: store, sync: engine, filesDirectory: directory, reviewProgress: progress)
        do {
            _ = try await sender.send(OutgoingMessage(text: "refused"), sessionId: "a", admitting: { _ in "closed" })
            XCTFail("Accepted a refused message")
        } catch is SessionRefusedSend {}
        let id = try await sender.send(OutgoingMessage(text: "hello"), sessionId: "a")
        try await sender.retry(localId: id)
        _ = try await sender.send(OutgoingMessage(text: "voice", source: .voice), sessionId: "b")
        XCTAssertEqual(defaults.integer(forKey: "review.userSends"), 2)
        await engine.stop()
    }
}
