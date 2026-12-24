import Foundation
import XCTest
@testable import HappyCore
import HappyWire

/// A computer's todo routes as API.md has them: versions on every change,
/// `If-Match` checked, a repeated creation ID answered with the first
/// todo, new todos first. It can be taken away, and every write is heard.
actor FakeTodoServer: TodoRoutes {
    struct Write: Equatable { var method: String; var todoId: String; var mutationId: String; var body: String }
    private(set) var todos: [String: TodoItem] = [:]
    private(set) var writes: [Write] = []
    private(set) var reads = 0
    var away = false
    var refuseText: String?
    private var counter = 0
    let artifactId: String

    init(artifactId: String) { self.artifactId = artifactId }

    func setAway(_ away: Bool) { self.away = away }
    func refuse(text: String?) { refuseText = text }

    private func version() -> String { counter += 1; return String(format: "v%06d", counter) }
    private func reachable() throws { if away { throw URLError(.cannotConnectToHost) } }
    private func active() -> [TodoItem] { todos.values.filter { $0.status == .active }.sorted(by: TodoOrder.active) }

    /// A change someone else made, as the computer records it.
    @discardableResult
    func elsewhere(_ id: String, _ change: (inout TodoItem) -> Void) -> TodoItem {
        var todo = todos[id]!
        change(&todo)
        todo.version = version()
        todos[id] = todo
        return todo
    }

    @discardableResult
    func seed(_ id: String, _ text: String, status: TodoItem.Status = .active, author: String? = nil) -> TodoItem {
        let key = status == .active ? TodoOrder.key(between: active().last?.orderKey, and: nil) : nil
        let todo = TodoItem(id: id, artifactId: artifactId, authorUserId: author, text: text, status: status, orderKey: key, createdAt: 1, updatedAt: 1,
                            completedAt: status == .completed ? 5 : nil, deletedAt: status == .deleted ? 6 : nil, version: version())
        todos[id] = todo
        return todo
    }

    func todos(_ artifactId: String, scope: TodoItem.Status) async throws -> [TodoItem] {
        try reachable()
        reads += 1
        return todos.values.filter { $0.status == scope }
    }

    func todo(_ artifactId: String, _ todoId: String) async throws -> TodoItem {
        try reachable()
        guard let todo = todos[todoId] else { throw AgentClientError.status(404, code: "not_found", message: nil) }
        return todo
    }

    func createTodo(_ artifactId: String, id: String, text: String, mutationId: String) async throws -> TodoItem {
        try reachable()
        writes.append(Write(method: "POST", todoId: id, mutationId: mutationId, body: text))
        if let held = todos[id] { return held }
        let todo = TodoItem(id: id, artifactId: artifactId, text: text, orderKey: TodoOrder.key(between: nil, and: active().first?.orderKey), createdAt: 2, updatedAt: 2, version: version())
        todos[id] = todo
        return todo
    }

    private func check(_ todoId: String, _ ifMatch: String) throws -> TodoItem {
        guard let todo = todos[todoId] else { throw AgentClientError.status(404, code: "not_found", message: nil) }
        guard todo.version == ifMatch else { throw AgentClientError.status(409, code: "conflict", message: "Stale version") }
        return todo
    }

    func updateTodo(_ artifactId: String, _ todoId: String, text: String?, status: TodoItem.Status?, ifMatch: String, mutationId: String) async throws -> TodoItem {
        try reachable()
        writes.append(Write(method: "PATCH", todoId: todoId, mutationId: mutationId, body: text ?? status?.rawValue ?? ""))
        if let refuseText, text == refuseText { throw AgentClientError.status(400, code: "invalid_request", message: "That text isn't allowed") }
        var todo = try check(todoId, ifMatch)
        if let text { todo.text = text }
        if let status, status != todo.status {
            switch status {
            case .active: todo.status = .active; todo.completedAt = nil; todo.deletedAt = nil; todo.orderKey = TodoOrder.key(between: active().last?.orderKey, and: nil)
            case .completed: todo.status = .completed; todo.completedAt = 9; todo.deletedAt = nil; todo.orderKey = nil
            case .deleted: todo.status = .deleted; todo.deletedAt = 9; todo.orderKey = nil
            }
        }
        todo.version = version()
        todos[todoId] = todo
        return todo
    }

    func deleteTodo(_ artifactId: String, _ todoId: String, ifMatch: String, mutationId: String) async throws -> TodoItem {
        try reachable()
        writes.append(Write(method: "DELETE", todoId: todoId, mutationId: mutationId, body: ""))
        var todo = try check(todoId, ifMatch)
        guard todo.status != .deleted else { return todo }
        todo.status = .deleted; todo.deletedAt = 9; todo.orderKey = nil
        todo.version = version()
        todos[todoId] = todo
        return todo
    }

    func reorderTodo(_ artifactId: String, _ todoId: String, afterId: String?, ifMatch: String, mutationId: String) async throws -> TodoItem {
        try reachable()
        writes.append(Write(method: "REORDER", todoId: todoId, mutationId: mutationId, body: afterId ?? "first"))
        var todo = try check(todoId, ifMatch)
        let rest = active().filter { $0.id != todoId }
        let index = afterId.flatMap { id in rest.firstIndex { $0.id == id }.map { $0 + 1 } } ?? 0
        todo.orderKey = TodoOrder.key(between: index > 0 ? rest[index - 1].orderKey : nil, and: index < rest.count ? rest[index].orderKey : nil)
        todo.version = version()
        todos[todoId] = todo
        return todo
    }

    func todoVersions(_ artifactId: String, _ todoId: String) async throws -> [TodoRevision] { [] }

    func teamUsers(_ ids: [String]) async throws -> [TeamUser] { ids.map { TeamUser(id: $0, name: "Person \($0)") } }
}

/// What a library keeps between launches, as the account's checkpoints do.
actor MemoryTodoKeep: TodoKeep {
    private(set) var values: [String: JSONValue] = [:]
    func read(_ key: String) async -> JSONValue? { values[key] }
    func write(_ key: String, _ value: JSONValue) async { values[key] = value }
}

final class TodoLibraryTests: XCTestCase {
    private let artifactId = "s0000000000000000000000a"

    private final class Clock: @unchecked Sendable {
        private let lock = NSLock()
        private var ms: Int64 = 1_000_000
        func now() -> Int64 { lock.lock(); defer { lock.unlock() }; return ms }
        func advance(_ duration: Duration) {
            lock.lock(); defer { lock.unlock() }
            ms += Int64(duration.components.seconds * 1000) + Int64(duration.components.attoseconds / 1_000_000_000_000_000)
        }
    }

    private struct Account {
        let library: TodoLibrary
        let outbox: IntentOutbox
        let events: AsyncStream<Store.ConversationEvent>.Continuation
    }

    /// One launch of an account: its outbox over `storage`, its library over `keep`.
    private func launch(_ server: FakeTodoServer, storage: MemoryIntentStorage, keep: MemoryTodoKeep, online: Bool = true) async -> Account {
        let clock = Clock()
        let delivery = TodoDelivery()
        let outbox = IntentOutbox(storage: storage, deliver: { try await delivery.deliver($0) }, now: { clock.now() }, sleep: { clock.advance($0); await Task.yield() })
        let (stream, continuation) = AsyncStream.makeStream(of: Store.ConversationEvent.self)
        let box = StreamBox(stream)
        let library = TodoLibrary(routes: server, outbox: outbox, keep: keep, events: { box.take() }, now: { Double(clock.now()) })
        delivery.library = library
        await outbox.setOnline(online)
        return Account(library: library, outbox: outbox, events: continuation)
    }

    private final class StreamBox: @unchecked Sendable {
        let stream: AsyncStream<Store.ConversationEvent>
        init(_ stream: AsyncStream<Store.ConversationEvent>) { self.stream = stream }
        func take() -> AsyncStream<Store.ConversationEvent> { stream }
    }

    private func eventually(_ seconds: Double = 3, _ condition: @escaping () async -> Bool, file: StaticString = #filePath, line: UInt = #line) async throws {
        let deadline = ContinuousClock.now + .seconds(seconds)
        while !(await condition()) {
            guard ContinuousClock.now < deadline else { return XCTFail("timed out", file: file, line: line) }
            try await Task.sleep(for: .milliseconds(10))
        }
    }

    /// The latest state of `artifactId`, following it.
    private final class Watcher: @unchecked Sendable {
        private let lock = NSLock()
        private var latest = TodoListState()
        var state: TodoListState { lock.lock(); defer { lock.unlock() }; return latest }
        func set(_ state: TodoListState) { lock.lock(); latest = state; lock.unlock() }
    }

    private func watch(_ library: TodoLibrary) async -> Watcher {
        let watcher = Watcher()
        let stream = await library.states(artifactId)
        Task { for await state in stream { watcher.set(state) } }
        return watcher
    }

    func testAChangeShowsAtOnceAndReachesTheComputerUnderItsIDs() async throws {
        let server = FakeTodoServer(artifactId: artifactId)
        await server.seed("t000000000000000000000a1", "Milk")
        let account = await launch(server, storage: MemoryIntentStorage(), keep: MemoryTodoKeep())
        let watcher = await watch(account.library)
        try await eventually { watcher.state.active.map(\.text) == ["Milk"] && !watcher.state.kept }
        await account.outbox.setOnline(false)
        let added = await account.library.add(artifactId, text: "  Bread ")
        let id = try XCTUnwrap(added)
        try await eventually { watcher.state.active.map(\.text) == ["Bread", "Milk"] && watcher.state.waiting == [id] }
        let pending = await account.outbox.pending()
        await account.outbox.setOnline(true)
        try await eventually { await server.todos[id] != nil && watcher.state.waiting.isEmpty }
        let writes = await server.writes
        XCTAssertEqual(writes.first?.todoId, id, "the todo's ID is the creation's retry key")
        XCTAssertEqual(writes.first?.mutationId, pending.first?.id, "the intent's ID is the mutation ID")
        XCTAssertEqual(watcher.state.active.map(\.text), ["Bread", "Milk"])
        XCTAssertFalse(watcher.state.active[0].version.isEmpty, "the computer's todo replaced the local one")
    }

    func testChangesWaitThroughARelaunchAndGoInTheOrderTheyWereMade() async throws {
        let server = FakeTodoServer(artifactId: artifactId)
        await server.seed("t000000000000000000000a1", "Milk")
        let storage = MemoryIntentStorage(), keep = MemoryTodoKeep()
        let first = await launch(server, storage: storage, keep: keep)
        let watcher = await watch(first.library)
        try await eventually { watcher.state.active.count == 1 && !watcher.state.kept }
        await first.outbox.setOnline(false)
        let added = await first.library.add(artifactId, text: "Bread")
        let id = try XCTUnwrap(added)
        await first.library.setText(artifactId, id, text: "Rye bread")
        await first.library.setDone(artifactId, "t000000000000000000000a1", true)
        await first.library.stop()
        await first.outbox.close()

        // Killed and opened again, offline: what was kept and what waits show.
        await server.setAway(true)
        let second = await launch(server, storage: storage, keep: keep)
        let again = await watch(second.library)
        try await eventually { again.state.active.map(\.text) == ["Rye bread"] && again.state.completed.map(\.text) == ["Milk"] }
        await server.setAway(false)
        try await eventually { await storage.intents().isEmpty }
        // Each todo's changes in order; different todos' as each is due.
        let writes = await server.writes.map { "\($0.method) \($0.body)" }
        XCTAssertEqual(writes.filter { $0 != "PATCH completed" }, ["POST Bread", "PATCH Rye bread"])
        XCTAssertEqual(Set(writes), ["POST Bread", "PATCH Rye bread", "PATCH completed"])
        let held = await server.todos
        XCTAssertEqual(held[id]?.text, "Rye bread")
        XCTAssertEqual(held["t000000000000000000000a1"]?.status, .completed)
    }

    /// Someone changed the todo first: the computer's version is taken and
    /// the change made again on top of it, as desktop does.
    func testAConflictTakesTheComputersTodoAndAppliesTheChangeAgain() async throws {
        let server = FakeTodoServer(artifactId: artifactId)
        await server.seed("t000000000000000000000a1", "Milk")
        let account = await launch(server, storage: MemoryIntentStorage(), keep: MemoryTodoKeep())
        let watcher = await watch(account.library)
        try await eventually { !watcher.state.kept }
        await account.outbox.setOnline(false)
        await server.elsewhere("t000000000000000000000a1") { $0.text = "Milk (2 l)" }
        await account.library.setDone(artifactId, "t000000000000000000000a1", true)
        await account.outbox.setOnline(true)
        try await eventually { await server.todos["t000000000000000000000a1"]?.status == .completed }
        try await eventually { watcher.state.completed.first?.text == "Milk (2 l)" }
        let writes = await server.writes.map(\.method)
        XCTAssertEqual(writes, ["PATCH", "PATCH"], "refused once as stale, then sent again")
        XCTAssertNil(watcher.state.failure)
    }

    /// A change made to a todo someone since deleted is dropped unsent.
    func testAChangeToATodoDeletedElsewhereIsDropped() async throws {
        let server = FakeTodoServer(artifactId: artifactId)
        await server.seed("t000000000000000000000a1", "Milk")
        let account = await launch(server, storage: MemoryIntentStorage(), keep: MemoryTodoKeep())
        let watcher = await watch(account.library)
        try await eventually { !watcher.state.kept }
        await account.outbox.setOnline(false)
        await server.elsewhere("t000000000000000000000a1") { $0.status = .deleted; $0.orderKey = nil; $0.deletedAt = 7 }
        await account.library.setText(artifactId, "t000000000000000000000a1", text: "Oat milk")
        await account.outbox.setOnline(true)
        try await eventually { await account.outbox.pending().isEmpty }
        let writes = await server.writes.map(\.method)
        XCTAssertEqual(writes, ["PATCH"], "tried once, refused as stale")
        try await eventually { watcher.state.active.isEmpty }
    }

    func testARefusalUndoesTheChangeAndSaysWhy() async throws {
        let server = FakeTodoServer(artifactId: artifactId)
        await server.seed("t000000000000000000000a1", "Milk")
        await server.refuse(text: "Forbidden")
        let account = await launch(server, storage: MemoryIntentStorage(), keep: MemoryTodoKeep())
        let watcher = await watch(account.library)
        try await eventually { !watcher.state.kept }
        await account.library.setText(artifactId, "t000000000000000000000a1", text: "Forbidden")
        try await eventually { watcher.state.failure != nil }
        XCTAssertEqual(watcher.state.active.map(\.text), ["Milk"], "rolled back")
        await account.library.dismissFailure(artifactId)
        try await eventually { watcher.state.failure == nil }
    }

    func testAnUndoneDeleteComesBackWhereItWas() async throws {
        let server = FakeTodoServer(artifactId: artifactId)
        for (id, text) in [("t000000000000000000000a1", "Milk"), ("t000000000000000000000a2", "Eggs"), ("t000000000000000000000a3", "Bread")] { await server.seed(id, text) }
        let account = await launch(server, storage: MemoryIntentStorage(), keep: MemoryTodoKeep())
        let watcher = await watch(account.library)
        try await eventually { watcher.state.active.count == 3 && !watcher.state.kept }
        // The watcher runs on its own task. Hold delivery until it sees each
        // optimistic update, so a server reply cannot mask a missing update.
        await account.outbox.setOnline(false)
        await account.library.delete(artifactId, "t000000000000000000000a2")
        try await eventually { watcher.state.active.map(\.text) == ["Milk", "Bread"] }
        await account.outbox.setOnline(true)
        try await eventually { await server.todos["t000000000000000000000a2"]?.status == .deleted }
        try await eventually { await account.outbox.pending().isEmpty }
        await account.outbox.setOnline(false)
        await account.library.restore(artifactId, "t000000000000000000000a2", to: .after("t000000000000000000000a1"))
        try await eventually { watcher.state.active.map(\.text) == ["Milk", "Eggs", "Bread"] }
        await account.outbox.setOnline(true)
        try await eventually { await account.outbox.pending().isEmpty }
        let order = await server.todos.values.filter { $0.status == .active }.sorted(by: TodoOrder.active).map(\.text)
        XCTAssertEqual(order, ["Milk", "Eggs", "Bread"], "the computer has it in its place too")
        let writes = await server.writes.map(\.method)
        XCTAssertEqual(writes, ["DELETE", "PATCH", "REORDER"])
    }

    func testAnUndoBeforeTheDeleteIsSentSendsNothing() async throws {
        let server = FakeTodoServer(artifactId: artifactId)
        await server.seed("t000000000000000000000a1", "Milk")
        let account = await launch(server, storage: MemoryIntentStorage(), keep: MemoryTodoKeep())
        let watcher = await watch(account.library)
        try await eventually { !watcher.state.kept }
        await account.outbox.setOnline(false)
        await account.library.delete(artifactId, "t000000000000000000000a1")
        await account.library.restore(artifactId, "t000000000000000000000a1", to: .after(nil))
        await account.outbox.setOnline(true)
        try await eventually { await account.outbox.pending().isEmpty }
        let writes = await server.writes
        XCTAssertEqual(writes, [])
        XCTAssertEqual(watcher.state.active.map(\.text), ["Milk"])
    }

    func testAMoveSendsWhatComesBeforeIt() async throws {
        let server = FakeTodoServer(artifactId: artifactId)
        for (id, text) in [("t000000000000000000000a1", "Milk"), ("t000000000000000000000a2", "Eggs"), ("t000000000000000000000a3", "Bread")] { await server.seed(id, text) }
        let account = await launch(server, storage: MemoryIntentStorage(), keep: MemoryTodoKeep())
        let watcher = await watch(account.library)
        try await eventually { watcher.state.active.count == 3 && !watcher.state.kept }
        await account.library.move(artifactId, "t000000000000000000000a1", to: 2)
        XCTAssertEqual(watcher.state.active.map(\.text), ["Eggs", "Bread", "Milk"])
        try await eventually { await account.outbox.pending().isEmpty }
        let writes = await server.writes.map(\.body)
        XCTAssertEqual(writes, ["t000000000000000000000a3"])
        let order = await server.todos.values.filter { $0.status == .active }.sorted(by: TodoOrder.active).map(\.text)
        XCTAssertEqual(order, ["Eggs", "Bread", "Milk"])
    }

    func testEventsFromElsewhereShowAndANewTodoIsRead() async throws {
        let server = FakeTodoServer(artifactId: artifactId)
        let before = await server.seed("t000000000000000000000a1", "Milk", author: "u1")
        let account = await launch(server, storage: MemoryIntentStorage(), keep: MemoryTodoKeep())
        let watcher = await watch(account.library)
        try await eventually { watcher.state.names == ["u1": "Person u1"] }
        let after = await server.elsewhere("t000000000000000000000a1") { $0.text = "Oat milk" }
        account.events.yield(.event(.object(["type": "todo.updated", "payload": .object([
            "artifactId": .string(artifactId), "todoId": "t000000000000000000000a1", "previousVersion": .string(before.version),
            "version": .string(after.version), "changes": .object(["text": "Oat milk", "updatedAt": 3]),
        ])])))
        try await eventually { watcher.state.active.map(\.text) == ["Oat milk"] }
        // One it never saw: read whole.
        let new = await server.seed("t000000000000000000000a2", "Eggs")
        account.events.yield(.event(.object(["type": "todo.updated", "payload": .object([
            "artifactId": .string(artifactId), "todoId": "t000000000000000000000a2", "previousVersion": "v000000", "version": .string(new.version), "changes": .object([:]),
        ])])))
        try await eventually { watcher.state.active.map(\.text) == ["Oat milk", "Eggs"] }
    }

    func testTheDeletedListIsReadWhenAskedFor() async throws {
        let server = FakeTodoServer(artifactId: artifactId)
        await server.seed("t000000000000000000000a1", "Milk")
        await server.seed("t000000000000000000000a2", "Old", status: .deleted)
        let keep = MemoryTodoKeep()
        let account = await launch(server, storage: MemoryIntentStorage(), keep: keep)
        let watcher = await watch(account.library)
        try await eventually { !watcher.state.kept }
        XCTAssertEqual(watcher.state.deleted, [])
        await account.library.showDeleted(artifactId)
        try await eventually { watcher.state.deleted.map(\.text) == ["Old"] && watcher.state.deletedRead }
        await account.library.restore(artifactId, "t000000000000000000000a2")
        XCTAssertEqual(watcher.state.active.map(\.text), ["Milk", "Old"])
        let counts = await account.library.outstanding([artifactId])
        XCTAssertEqual(counts, [artifactId: 2])
    }

    /// The TODOs list counts every list, as desktop's: one never opened
    /// here is read from the computer, headings left out; with the
    /// computer away it shows none.
    func testAListNeverOpenedIsCountedFromTheComputer() async throws {
        let server = FakeTodoServer(artifactId: artifactId)
        await server.seed("t000000000000000000000a1", "Milk")
        await server.seed("t000000000000000000000a2", "# Saturday")
        await server.seed("t000000000000000000000a3", "Bread")
        await server.seed("t000000000000000000000a4", "Eggs", status: .completed)
        let account = await launch(server, storage: MemoryIntentStorage(), keep: MemoryTodoKeep())
        let kept = await account.library.outstanding([artifactId])
        XCTAssertEqual(kept, [:])
        let read = await account.library.outstandingRead([artifactId])
        XCTAssertEqual(read, [artifactId: 2])
        await server.setAway(true)
        let away = await account.library.outstandingRead([artifactId])
        XCTAssertEqual(away, [:])
    }
}
