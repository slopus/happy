import Foundation
import XCTest
@testable import HappyCore
import HappyWire

/// Opt-in, on a Mac: a throwaway Happy Agent daemon with the mobile
/// connector on. `HAPPY_V2_E2E_API` is a script that calls the
/// daemon's own socket (`api.sh METHOD PATH [JSON]`), which the test uses as
/// the desktop side of pairing; `HAPPY_V2_E2E_DIR` keeps the paired
/// credentials between runs. Everything else goes over Tailcat as the phone
/// does.
final class DaemonTests: XCTestCase {
    private func daemon() throws -> (api: String, directory: URL) {
        let environment = ProcessInfo.processInfo.environment
        guard let api = environment["HAPPY_E2E_API"], let directory = environment["HAPPY_E2E_DIR"] else {
            throw XCTSkip("Requires a throwaway mobile-connector daemon")
        }
        return (api, URL(fileURLWithPath: directory))
    }

    private func call(_ api: String, _ arguments: [String]) throws -> JSONValue {
        #if os(iOS)
        throw XCTSkip("Runs a script, which an iOS process can't")
        #else
        let process = Process()
        process.executableURL = URL(fileURLWithPath: api)
        process.arguments = arguments
        let pipe = Pipe()
        process.standardOutput = pipe
        try process.run()
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        return try JSONDecoder().decode(JSONValue.self, from: data)
        #endif
    }

    /// Pairs through the real handshake once, then reuses the device.
    private func credentials() async throws -> AgentConnectionCredentials {
        let (api, directory) = try daemon()
        let saved = directory.appendingPathComponent("credentials.json")
        if let data = try? Data(contentsOf: saved), let credentials = try? JSONDecoder().decode(AgentConnectionCredentials.self, from: data) {
            let transport = TailcatHTTPTransport(address: credentials.address, port: credentials.port)
            let health = try? await transport.request("/v0/spaces/sidebar", credential: credentials.deviceToken)
            await transport.close()
            if health?.status == 200 { return credentials }
        }
        let started = try call(api, ["POST", "/v0/mobile-connector/pairing", "{}"])
        guard let qr = started["mobileConnector"]?["pairing"]?["qr"]?.stringValue,
              let pairingId = started["mobileConnector"]?["pairing"]?["id"]?.stringValue else { throw XCTSkip("No pairing code") }
        let service = PairingService(link: try PairingLink(qr))
        let emoji = try await service.start(deviceName: "V2 e2e")
        let state = try call(api, ["GET", "/v0/mobile-connector"])
        XCTAssertEqual(state["mobileConnector"]?["pairing"]?["emoji"]?.arrayValue?.compactMap(\.stringValue), emoji)
        _ = try call(api, ["POST", "/v0/mobile-connector/pairing/confirm", "{\"pairingId\":\"\(pairingId)\"}"])
        let credentials = try await service.confirm()
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try JSONEncoder().encode(credentials).write(to: saved)
        return credentials
    }

    private func client(_ credentials: AgentConnectionCredentials) -> AgentClient {
        AgentClient(transport: TailcatHTTPTransport(address: credentials.address, port: credentials.port), token: credentials.deviceToken)
    }

    func testSidebarReadsAndStreamsOverTailcat() async throws {
        let client = client(try await credentials())
        defer { Task { await client.close() } }
        let sidebar = try await client.sidebar(widgets: true)
        let document = try SpaceSidebar.parse(sidebar.html)
        XCTAssertTrue(document.items.contains(.search))
        let bots = try await client.bots()
        XCTAssertTrue(bots.contains { $0["systemKey"]?.stringValue == "chief_of_staff" })
        var frames = try await client.events(after: nil).makeAsyncIterator()
        let hello = try await frames.next()
        XCTAssertEqual(hello?.event, "hello")
    }

    /// As the app makes it, the endpoint over the shared and file clients:
    /// the event stream stays open while a query and a file go, and while
    /// the file clients are let go and made again.
    func testEachCategoryGoesOverItsOwnClient() async throws {
        let credentials = try await credentials()
        let endpoint = AgentEndpoint(credentials) { _ in }
        let transport = AgentEndpointTransport(endpoint: endpoint) { AgentHTTPTransport(address: $0.address, port: $0.port, publicUrl: $0.publicUrl, tailcatAvailable: $0.tailcatAvailable != false) }
        let client = AgentClient(transport: transport, token: credentials.deviceToken)
        let health = try await client.health()
        XCTAssertTrue(health.ready)
        var frames = try await client.events(after: nil).makeAsyncIterator()
        let hello = try await frames.next()
        XCTAssertEqual(hello?.event, "hello")
        let bots = try await client.bots()
        XCTAssertFalse(bots.isEmpty)
        let avatar = try await transport.request(method: "GET", path: "/v0/node/avatar", credential: credentials.deviceToken, body: nil, headers: ["Accept": "image/*"], category: .file)
        XCTAssertTrue([200, 404].contains(avatar.status), "\(avatar.status)")
        await transport.reset(.file)
        let again = try await transport.request(method: "GET", path: "/v0/node/avatar", credential: credentials.deviceToken, body: nil, headers: ["Accept": "image/*"], category: .file)
        XCTAssertEqual(again.status, avatar.status)
        let botsAgain = try await client.bots()
        XCTAssertEqual(botsAgain.count, bots.count)
        await transport.close()
    }

    func testStoreFoldsAndHearsItsOwnEcho() async throws {
        let credentials = try await credentials()
        let (api, _) = try daemon()
        let before = try call(api, ["GET", "/v0/spaces/sidebar?widgets=true"])
        let store = Store(client: client(credentials))
        await store.start()
        var updates = store.updates.makeAsyncIterator()
        func next(_ where: (Snapshot) -> Bool) async -> Snapshot? {
            let deadline = ContinuousClock.now + .seconds(20)
            while ContinuousClock.now < deadline {
                guard let snapshot = await updates.next() else { return nil }
                if `where`(snapshot) { return snapshot }
            }
            return nil
        }
        let ready = await next { $0.live && $0.availability == .available && $0.rows.contains { $0.isHappy } }
        let rows = try XCTUnwrap(ready?.rows)
        XCTAssertEqual(rows.first?.kind, .search)
        XCTAssertEqual(rows.dropFirst().first?.kind, .create)
        let section = try XCTUnwrap(rows.first { $0.kind == .section })
        let folded = section.collapsed == true
        await store.fold(section.nodeId)
        let after = await next { $0.rows.first { $0.id == section.id }?.collapsed == !folded }
        XCTAssertNotNil(after)
        // Back as it was, so the next run starts from the same document.
        await store.fold(section.nodeId)
        _ = await next { $0.rows.first { $0.id == section.id }?.collapsed == folded }
        await store.flush()
        await store.stop()
        let written = try call(api, ["GET", "/v0/spaces/sidebar?widgets=true"])
        XCTAssertEqual(written["html"], before["html"])
        XCTAssertEqual(written["version"]?.numberValue, (before["version"]?.numberValue ?? 0) + 2)
    }

    /// A new task is made by its first message, and the agent's answer
    /// streams back, with no tool call shown.
    func testANewTaskTalksBack() async throws {
        let credentials = try await credentials()
        let client = client(credentials)
        let store = Store(client: client)
        await store.start()
        let task = await store.newTask()
        let conversation = Conversation(client: client, store: store, agentId: task.agentId, newTask: task)
        await conversation.start()
        let sent = await conversation.send(text: "Reply with exactly the word: pineapple")
        XCTAssertTrue(sent)
        var chat = conversation.updates.makeAsyncIterator()
        var answered: ChatSnapshot?
        let until = ContinuousClock.now + .seconds(120)
        while ContinuousClock.now < until, let snapshot = await chat.next() {
            if !snapshot.working, snapshot.items.contains(where: { $0.role == .agent && $0.text.lowercased().contains("pineapple") }) {
                answered = snapshot
                break
            }
        }
        let items = try XCTUnwrap(answered?.items)
        XCTAssertEqual(items.first?.role, .user)
        XCTAssertEqual(items.first?.text, "Reply with exactly the word: pineapple")
        XCTAssertEqual(items.first?.delivery, .sent)
        let agentId = try await task.make()
        XCTAssertEqual(agentId, task.agentId)
        await conversation.stop()
        await store.stop()
    }

    /// The setting the banner follows reads as the daemon holds it.
    func testTheSettingReadsAsTheDaemonHoldsIt() async throws {
        let credentials = try await credentials()
        let client = client(credentials)
        let store = Store(client: client)
        await store.start()
        var updates = store.updates.makeAsyncIterator()
        let deadline = ContinuousClock.now + .seconds(20)
        var ready: Snapshot?
        while ContinuousClock.now < deadline, let snapshot = await updates.next() {
            if snapshot.live, snapshot.availability == .available { ready = snapshot; break }
        }
        let (api, _) = try daemon()
        let held = try call(api, ["GET", "/v0/user-settings/" + Store.settingKey])["setting"]?["value"]
        let read = try await client.userSetting(Store.settingKey)
        XCTAssertEqual(read, held == .null ? nil : held)
        XCTAssertEqual(ready?.prioritizing, held == .bool(true))
        await store.stop()
    }

    /// A todo list or document made elsewhere (desktop, an agent) reads
    /// here through its artifact: a todo list takes a todo, a document
    /// reads as its Markdown.
    func testCollaborativeArtifactsMadeElsewhereRead() async throws {
        let credentials = try await credentials()
        let client = client(credentials)
        let (api, _) = try daemon()
        guard let list = try call(api, ["POST", "/v0/artifacts", #"{"type":"todo","title":"Read list"}"#])["artifact"]?["id"]?.stringValue else {
            throw XCTSkip("This daemon keeps no collaborative artifacts")
        }
        _ = try await client.createTodo(list, id: TodoID.make(), text: "Buy oranges", mutationId: ClientID.make())
        let todos = try await client.todos(list, scope: .active)
        XCTAssertEqual(todos.map(\.text), ["Buy oranges"])
        let made = try call(api, ["POST", "/v0/artifacts", ##"{"type":"rich_document","title":"Read notes","text":"# Read notes\n"}"##])
        let document = try XCTUnwrap(made["artifact"]?["id"]?.stringValue)
        let text = try await client.documentMarkdown(document).text
        XCTAssertTrue(text.contains("Read notes"), text)
    }

    /// Every task row whose conversation has subtasks offers to show them,
    /// or already shows them.
    func testTaskRowsOfferTheirSubtasks() async throws {
        let credentials = try await credentials()
        let (api, _) = try daemon()
        let tasks = try call(api, ["GET", "/v0/tasks?scope=joined"])["tasks"]?.arrayValue ?? []
        let withSubtasks = Set(tasks.compactMap { task -> String? in
            let live = task["agent"]?["subtasks"]?.arrayValue?.filter { $0["archivedAt"] == nil || $0["archivedAt"] == .null } ?? []
            return live.isEmpty || task["archivedAt"].map({ $0 != .null }) == true ? nil : task["id"]?.stringValue
        })
        let store = Store(client: client(credentials))
        await store.start()
        var updates = store.updates.makeAsyncIterator()
        let deadline = ContinuousClock.now + .seconds(20)
        var ready: Snapshot?
        while ContinuousClock.now < deadline, let snapshot = await updates.next() {
            if snapshot.live, snapshot.availability == .available, !snapshot.allRows.isEmpty { ready = snapshot; break }
        }
        let rows = try XCTUnwrap(ready?.allRows).filter { $0.targetKind == "task" && withSubtasks.contains($0.targetId ?? "") }
        for row in rows {
            XCTAssertTrue(row.hasHiddenSessions || row.hasShownSessions, "\(row.label) offers none of its subtasks")
            XCTAssertFalse(row.sessions.isEmpty, "\(row.label) has no sessions")
        }
        await store.stop()
    }
}
