import HappyTestSupport
import Foundation
@testable import HappyCore
import HappyWire
import XCTest

/// Compose opens a task that nothing exists of yet: opening it, typing in
/// it and leaving it ask nothing of the computer, and its first message
/// makes the task, once, before it goes into it (`NewTask`).
final class NewTaskTests: XCTestCase {
    private let mode = AgentWire.Mode(providerId: "p", modelId: "m", effort: "medium", serviceTier: nil, permissionMode: "default")

    private func conversation(_ computer: TaskComputer, _ task: NewTask) -> (Conversation, Store) {
        let client = AgentClient(transport: computer, token: "t")
        let store = Store(client: client)
        return (Conversation(client: client, store: store, agentId: task.agentId, newTask: task, mode: mode), store)
    }

    /// Opened, typed in and left: the computer hears nothing. Compose
    /// again opens the same task, with what was typed.
    func testOpeningTypingAndLeavingMakeNothing() async throws {
        let computer = TaskComputer()
        let store = Store(client: AgentClient(transport: computer, token: "t"))
        let task = await store.newTask()
        let drafts = Drafts(offline: nil)
        let (chat, _) = conversation(computer, task)
        await chat.start()
        await chat.useDrafts(drafts)
        await chat.setDraft("Half a thought", at: Date().timeIntervalSince1970 * 1000)
        await chat.flushDraft()
        try await Task.sleep(for: .milliseconds(500))
        await chat.stop()

        let writes = await computer.writes.map(\.path)
        XCTAssertEqual(writes, [], "opening a new task asked the computer for something")
        let made = await task.isMade
        XCTAssertFalse(made)

        let again = await store.newTask()
        XCTAssertTrue(again === task, "compose again opened another task")
        let (reopened, _) = conversation(computer, again)
        var updates = reopened.updates.makeAsyncIterator()
        await reopened.start()
        await reopened.useDrafts(drafts)
        var shown = ""
        while shown.isEmpty, let snapshot = await updates.next() {
            if snapshot.localDraftLoaded { shown = snapshot.draft ?? "" ; break }
        }
        XCTAssertEqual(shown, "Half a thought", "what was typed didn't come back")
        await reopened.stop()
        let after = await computer.writes.map(\.path)
        XCTAssertEqual(after, [])
    }

    /// A conversation kept for a quick way back says nothing as it is typed
    /// in: the next screen that opens it still hears those words arrive.
    func testWhatWasTypedArrivesOnTheNextScreenOfAKeptConversation() async throws {
        let computer = TaskComputer()
        let store = Store(client: AgentClient(transport: computer, token: "t"))
        let task = await store.newTask()
        let drafts = Drafts(offline: nil)
        let (chat, _) = conversation(computer, task)
        var updates = chat.updates.makeAsyncIterator()
        await chat.start()
        await chat.useDrafts(drafts)
        var known = -1
        while known < 0, let snapshot = await updates.next() {
            if snapshot.localDraftLoaded { known = snapshot.draftArrivals }
        }
        await chat.setDraft("Half a thought", at: Date().timeIntervalSince1970 * 1000)
        await chat.flushDraft()
        for _ in 0..<100 where await drafts.draft(task.agentId) == nil { try await Task.sleep(for: .milliseconds(10)) }

        await chat.useDrafts(drafts)
        while let snapshot = await updates.next() {
            guard snapshot.draft == "Half a thought" else { continue }
            XCTAssertGreaterThan(snapshot.draftArrivals, known, "the next screen would not show it")
            break
        }
        await chat.stop()
    }

    /// The first message makes the task, once, even sent twice at once,
    /// and then goes into it; the next compose opens a new task.
    func testTheFirstSendMakesExactlyOneTaskThenGoesIntoIt() async throws {
        let computer = TaskComputer()
        let store = Store(client: AgentClient(transport: computer, token: "t"))
        let task = await store.newTask()
        let (chat, _) = conversation(computer, task)
        await chat.start()

        await computer.holdCreates()
        async let first = chat.send(id: "m1", text: "Audit the billing exports")
        async let second = chat.send(id: "m2", text: "and the refunds")
        try await Task.sleep(for: .milliseconds(200))
        await computer.releaseCreates()
        let (one, two) = await (first, second)
        XCTAssertTrue(one)
        XCTAssertTrue(two)

        let agentId = task.agentId
        var writes = await computer.writes
        for _ in 0..<100 where writes.filter({ $0.path.hasSuffix("/send") }).count < 2 {
            try await Task.sleep(for: .milliseconds(20))
            writes = await computer.writes
        }
        let creates = writes.filter { $0.path == "/v0/tasks" }
        XCTAssertEqual(creates.count, 1, "the task was made more than once")
        XCTAssertEqual(creates.first?.method, "POST")
        XCTAssertEqual(creates.first?.body?["id"]?.stringValue, task.identity.taskId)
        XCTAssertEqual(creates.first?.body?["agentId"]?.stringValue, agentId)
        XCTAssertEqual(creates.first?.body?["workspaceId"]?.stringValue, task.identity.workspaceId)
        XCTAssertNil(creates.first?.body?["name"], "the task was named here: its first message names it")
        let sends = writes.filter { $0.path.hasSuffix("/send") }
        XCTAssertEqual(sends.map(\.path), ["/v0/agents/\(agentId)/send", "/v0/agents/\(agentId)/send"])
        XCTAssertEqual(Set(sends.compactMap { $0.body?["id"]?.stringValue }), ["m1", "m2"])
        XCTAssertEqual(writes.first?.path, "/v0/tasks", "a message went before its task was made")

        let made = try await task.make()
        XCTAssertEqual(made, agentId)
        let creates2 = await computer.writes.filter { $0.path == "/v0/tasks" }.count
        XCTAssertEqual(creates2, 1, "asking again after it was made made it again")
        let next = await store.newTask()
        XCTAssertFalse(next === task, "compose after the first message opened the made task")
        await chat.stop()
    }

    /// Bot, named: the first message makes a bot under that name, then
    /// goes into it. A task given only spaces is made unnamed.
    func testTheChoiceMakesABotOrATaskAsNamed() async throws {
        let computer = TaskComputer()
        let store = Store(client: AgentClient(transport: computer, token: "t"))
        let bot = await store.newTask()
        bot.choice = NewTask.Choice(kind: .bot, name: "Newsletter")
        let (chat, _) = conversation(computer, bot)
        await chat.start()
        let sent = await chat.send(id: "m1", text: "Draft the newsletter")
        XCTAssertTrue(sent)
        var writes = await computer.writes
        for _ in 0..<100 where !writes.contains(where: { $0.path.hasSuffix("/send") }) {
            try await Task.sleep(for: .milliseconds(20))
            writes = await computer.writes
        }
        XCTAssertEqual(writes.map(\.path), ["/v0/bots", "/v0/agents/\(bot.agentId)/send"])
        XCTAssertEqual(writes.first?.body?["name"]?.stringValue, "Newsletter")
        XCTAssertEqual(writes.first?.body?["agentId"]?.stringValue, bot.agentId)
        XCTAssertEqual(writes.first?.body?["workspaceId"]?.stringValue, bot.identity.workspaceId)
        await chat.stop()

        let task = await store.newTask()
        XCTAssertFalse(task === bot)
        XCTAssertEqual(task.choice.kind, .task, "the next new work kept the last one's kind")
        task.choice = NewTask.Choice(kind: .task, name: "   ")
        _ = try await task.make()
        let creates = await computer.writes.filter { $0.path == "/v0/tasks" }
        XCTAssertEqual(creates.count, 1)
        XCTAssertNil(creates.first?.body?["name"], "a blank name was sent")
    }

    /// Lazy: the first message is drawn the moment it is sent, while the
    /// computer is still making the task, and goes into it once it is made.
    func testTheFirstMessageIsDrawnBeforeTheTaskIsMade() async throws {
        let computer = TaskComputer()
        let store = Store(client: AgentClient(transport: computer, token: "t"))
        let task = await store.newTask()
        let (chat, _) = conversation(computer, task)
        var updates = chat.updates.makeAsyncIterator()
        await chat.start()

        await computer.holdCreates()
        let sent = await chat.send(id: "m1", text: "Audit the billing exports")
        XCTAssertTrue(sent, "the send waited for the task")
        var drawn: ChatItem?
        while drawn == nil, let snapshot = await updates.next() {
            drawn = snapshot.items.first { $0.id == "m1" }
        }
        XCTAssertEqual(drawn?.delivery, .sending)
        XCTAssertEqual(drawn?.text, "Audit the billing exports")
        let made = await task.isMade
        XCTAssertFalse(made, "drawn only after the task was made")
        var writes = await computer.writes
        XCTAssertFalse(writes.contains { $0.path.hasSuffix("/send") }, "a message went before its task was made")

        await computer.releaseCreates()
        for _ in 0..<100 where !writes.contains(where: { $0.path.hasSuffix("/send") }) {
            try await Task.sleep(for: .milliseconds(20))
            writes = await computer.writes
        }
        XCTAssertEqual(writes.map(\.path), ["/v0/tasks", "/v0/agents/\(task.agentId)/send"])
        await chat.stop()
    }

    /// A refused make leaves the message drawn, failed and unsent; its
    /// retry asks again under the same names, then sends it, once.
    func testARefusedMakeFailsTheMessageAndItsRetryMakesTheSameTask() async throws {
        let computer = TaskComputer()
        let store = Store(client: AgentClient(transport: computer, token: "t"))
        let task = await store.newTask()
        let (chat, _) = conversation(computer, task)
        var updates = chat.updates.makeAsyncIterator()
        await chat.start()

        await computer.refuseCreates(409, "No room for another task")
        let sent = await chat.send(id: "m1", text: "Audit the billing exports")
        XCTAssertTrue(sent, "a refused make took the message back")
        var failure: String?
        while failure == nil, let snapshot = await updates.next() {
            if case .failed(let reason) = snapshot.items.first(where: { $0.id == "m1" })?.delivery { failure = reason }
        }
        XCTAssertEqual(failure, "No room for another task")
        var writes = await computer.writes
        XCTAssertEqual(writes.map(\.path), ["/v0/tasks"])
        let made = await task.isMade
        XCTAssertFalse(made)
        let again = await store.newTask()
        XCTAssertTrue(again === task, "the unsent work was let go of")

        await computer.refuseCreates(nil, nil)
        await chat.retry("m1")
        for _ in 0..<100 where !writes.contains(where: { $0.path.hasSuffix("/send") }) {
            try await Task.sleep(for: .milliseconds(20))
            writes = await computer.writes
        }
        let creates = writes.filter { $0.path == "/v0/tasks" }
        XCTAssertEqual(creates.count, 2)
        XCTAssertEqual(creates[0].body, creates[1].body, "the retry named another task")
        XCTAssertEqual(writes.filter { $0.path.hasSuffix("/send") }.compactMap { $0.body?["id"]?.stringValue }, ["m1"])
        await chat.stop()
    }

    /// A picture still being read when the message is sent: the message is
    /// drawn with its thumbnail and waits; once the picture is in, it goes
    /// with it. One taken out meanwhile is left out.
    func testASendWaitsForPicturesStillBeingRead() async throws {
        let computer = TaskComputer()
        let store = Store(client: AgentClient(transport: computer, token: "t"))
        let task = await store.newTask()
        let (chat, _) = conversation(computer, task)
        var updates = chat.updates.makeAsyncIterator()
        await chat.start()

        let folder = TestScratch.directory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let thumb = folder.appendingPathComponent("thumb.jpg")
        try Data([0xFF, 0xD8, 0xFF]).write(to: thumb)
        let previews = [PreviewAttachment(id: "a", thumbnail: thumb, width: 4032, height: 3024), PreviewAttachment(id: "b", thumbnail: thumb, width: 10, height: 10)]
        let sent = await chat.send(id: "m1", text: "Look", previews: previews)
        XCTAssertTrue(sent)
        var drawn: ChatItem?
        while drawn == nil, let snapshot = await updates.next() {
            drawn = snapshot.items.first { $0.id == "m1" }
        }
        let tiles = drawn?.pieces.compactMap { piece -> ChatItem.SentFile? in if case .sentFile(let file) = piece { file } else { nil } }
        XCTAssertEqual(tiles?.map(\.id), ["m1:p1", "m1:p2"])
        XCTAssertEqual(tiles?.first?.width, 4032)
        try await Task.sleep(for: .milliseconds(300))
        var writes = await computer.writes
        XCTAssertFalse(writes.contains { $0.path.hasSuffix("/send") }, "it went before its pictures were read")

        await chat.removeAttachment("m1", key: "m1:p2")
        let full = folder.appendingPathComponent("full.png")
        try Data(repeating: 7, count: 64).write(to: full)
        await chat.prepared("m1", [
            "a": OutgoingAttachment(fileURL: full, name: "full.png", mimeType: "image/png", size: 64, width: 4032, height: 3024),
            "b": OutgoingAttachment(fileURL: full, name: "other.png", mimeType: "image/png", size: 64),
        ])
        for _ in 0..<100 where !writes.contains(where: { $0.path.hasSuffix("/send") }) {
            try await Task.sleep(for: .milliseconds(20))
            writes = await computer.writes
        }
        let send = try XCTUnwrap(writes.first { $0.path.hasSuffix("/send") })
        let images = send.body?["images"]?.arrayValue ?? send.body?["content"]?.arrayValue?.filter { $0["type"]?.stringValue == "image" } ?? []
        XCTAssertEqual(images.count, 1, "\(String(describing: send.body))")
        await chat.stop()
    }

    // MARK: Draft tasks

    /// Where the server keeps task drafts, compose makes one at once, as a
    /// draft, and nothing else; compose again while nothing is typed opens
    /// the same one.
    func testComposeMakesADraftTaskAtOnce() async throws {
        let computer = TaskComputer(makesDrafts: true)
        let store = Store(client: AgentClient(transport: computer, token: "t"))
        let drafts = Drafts(offline: nil)
        let task = await store.newTask(drafts: drafts)
        XCTAssertTrue(task.isDraft)
        let made = try await task.made()
        XCTAssertEqual(made, task.agentId)
        let creates = await computer.writes.filter { $0.path == "/v0/tasks" }
        XCTAssertEqual(creates.count, 1)
        XCTAssertEqual(creates.first?.body?["draft"], .bool(true))
        XCTAssertEqual(creates.first?.body?["id"], .string(task.identity.taskId))

        let again = await store.newTask(drafts: drafts)
        XCTAssertTrue(again === task, "an empty draft was not opened again")
        let after = await computer.writes.filter { $0.path == "/v0/tasks" }
        XCTAssertEqual(after.count, 1)
    }

    /// A draft with words in it stays in Recent with them: compose opens
    /// another. So does one whose first message went.
    func testATypedOrSentDraftIsLeftForANewOne() async throws {
        let computer = TaskComputer(makesDrafts: true)
        let client = AgentClient(transport: computer, token: "t")
        let store = Store(client: client)
        let drafts = Drafts(offline: nil)
        let task = await store.newTask(drafts: drafts)
        let agentId = try await task.made()
        await drafts.keep(agentId, Draft(text: "Half a thought", updatedAt: 1, synced: true))
        let typedOver = await store.newTask(drafts: drafts)
        XCTAssertFalse(typedOver === task, "a draft with words in it was opened as new work")

        let chat = Conversation(client: client, store: store, agentId: typedOver.agentId, newTask: typedOver, mode: mode)
        await chat.start()
        _ = try await typedOver.made()
        let accepted = await chat.send(id: "m1", text: "Audit the billing exports")
        XCTAssertTrue(accepted)
        let sent = await typedOver.isSent
        XCTAssertTrue(sent)
        await chat.stop()
        let next = await store.newTask(drafts: drafts)
        XCTAssertFalse(next === typedOver, "a published draft was opened as new work")
    }

    /// The draft an empty new work left in Recent, its row opened: the same
    /// new work, which opens on the New Tab page, not a plain conversation.
    /// A draft this store doesn't know is none to open as new work.
    func testADraftsRowOpensTheSameNewWork() async throws {
        let computer = TaskComputer(makesDrafts: true)
        let store = Store(client: AgentClient(transport: computer, token: "t"))
        let drafts = Drafts(offline: nil)
        let task = await store.newTask(drafts: drafts)
        _ = try await task.made()
        let opened = await store.newTask(openingDraft: task.identity.taskId)
        XCTAssertTrue(opened === task, "the draft's row didn't open its new work")
        let unknown = await store.newTask(openingDraft: "not-a-draft")
        XCTAssertNil(unknown)
        let again = await store.newTask(drafts: drafts)
        XCTAssertTrue(again === task)
        let creates = await computer.writes.filter { $0.path == "/v0/tasks" }
        XCTAssertEqual(creates.count, 1, "opening the draft made another task")
    }

    /// Without the capability, compose still makes nothing until the first message.
    func testWithoutTheCapabilityNothingIsMadeOnCompose() async throws {
        let computer = TaskComputer()
        let store = Store(client: AgentClient(transport: computer, token: "t"))
        let task = await store.newTask(drafts: Drafts(offline: nil))
        XCTAssertFalse(task.isDraft)
        try await Task.sleep(for: .milliseconds(100))
        let writes = await computer.writes
        XCTAssertEqual(writes.count, 0)
    }
}

/// A computer that makes tasks under the names it is given and takes
/// messages; `holdCreates` keeps a make waiting, `refuseCreates` refuses it.
private actor TaskComputer: AgentTransport {
    struct Write: Sendable { let method: String; let path: String; let body: JSONValue? }
    private(set) var writes: [Write] = []
    private var holding = false
    private var held: [CheckedContinuation<Void, Never>] = []
    private var refusal: (status: Int, error: String?)?
    /// Says `capabilities.taskDrafts` in its health.
    private let makesDrafts: Bool

    init(makesDrafts: Bool = false) { self.makesDrafts = makesDrafts }

    func holdCreates() { holding = true }

    func releaseCreates() {
        holding = false
        for waiter in held { waiter.resume() }
        held = []
    }

    func refuseCreates(_ status: Int?, _ error: String?) {
        refusal = status.map { ($0, error) }
    }

    nonisolated func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        try await respond(method, path, body.flatMap { try? JSONDecoder().decode(JSONValue.self, from: $0) })
    }

    private func respond(_ method: String, _ path: String, _ body: JSONValue?) async throws -> HTTP1Response {
        func json(_ value: JSONValue, status: Int = 200) throws -> HTTP1Response {
            HTTP1Response(status: status, body: try JSONEncoder().encode(value))
        }
        if method != "GET" { writes.append(Write(method: method, path: path, body: body)) }
        switch (method, path.split(separator: "?").first.map(String.init) ?? path) {
        case ("GET", "/v0/health"):
            return try json(.object(["ready": .bool(true), "capabilities": .object(makesDrafts ? ["taskDrafts": .bool(true)] : [:])]))
        case ("PUT", let route) where route.hasSuffix("/draft"):
            return try json(.object(["draft": .object(["value": body?["draft"] ?? .null, "updatedAt": body?["updatedAt"] ?? .null])]))
        case ("POST", "/v0/tasks"):
            if holding { await withCheckedContinuation { held.append($0) } }
            if let refusal { return try json(.object(["error": refusal.error.map(JSONValue.string) ?? .null]), status: refusal.status) }
            let agentId = body?["agentId"] ?? .string("given")
            return try json(.object([
                "task": .object(["id": body?["id"] ?? .null, "name": .string("New Task"), "agent": .object(["id": agentId, "workspaceId": body?["workspaceId"] ?? .null])]),
                "membership": .object(["taskId": body?["id"] ?? .null]),
            ]))
        case ("POST", "/v0/bots"):
            let agentId = body?["agentId"] ?? .string("given")
            return try json(.object(["bot": .object(["name": body?["name"] ?? .string("New Bot"), "agent": .object(["id": agentId, "workspaceId": body?["workspaceId"] ?? .null])])]), status: 201)
        case (_, let route) where route.hasSuffix("/messages"):
            return try json(.object(["runs": .array([]), "hasMore": .bool(false)]))
        case (_, let route) where route.hasSuffix("/bootstrap"):
            return try json(.object(["agent": .object(["id": .string("a"), "workspaceId": .string("w"), "status": .string("idle")]), "pending": .array([])]))
        case ("POST", let route) where route.hasSuffix("/send"):
            return try json(.object([:]))
        default:
            return try json(.object(["error": .string("Not here.")]), status: 404)
        }
    }

    nonisolated func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw AgentClientError.invalidResponse }
    nonisolated func reset() async {}
    nonisolated func close() async {}
}
