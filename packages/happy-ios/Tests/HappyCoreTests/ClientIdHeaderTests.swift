import Foundation
import HappyTestSupport
import XCTest
@testable import HappyCore
import HappyWire

/// Answers what each sender asks for, and keeps every request's client ID.
private actor NamingServer: AgentTransport {
    struct Heard: Sendable { let method: String, path: String, clientId: String?, headers: [String: String], body: JSONValue? }

    let capable: Bool
    /// Every message is answered 503, as by a server restarting.
    private var refuses = false
    private(set) var heard: [Heard] = []
    private var streams: [AsyncThrowingStream<Data, Error>.Continuation] = []

    init(capable: Bool) { self.capable = capable }

    func refuse(_ refuses: Bool) { self.refuses = refuses }
    func last(_ path: String) -> Heard? { heard.last { $0.path == path } }
    private var health: String { #"{"ready":true,"capabilities":{"clientTools":\#(capable),"homeCards":true,"userEnvironment":true}}"# }

    private func hear(_ method: String, _ path: String, _ headers: [String: String], _ body: Data?) {
        heard.append(Heard(method: method, path: path, clientId: headers["X-Happy-Client-Id"], headers: headers, body: body.flatMap { try? JSONValue.decode($0) }))
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        hear(method, path, headers, body)
        func ok(_ text: String) -> HTTP1Response { HTTP1Response(status: 200, body: Data(text.utf8)) }
        switch path {
        case "/v0/health": return ok(health)
        case "/v0/bootstrap/desktop":
            return ok(#"""
            {"cursor":"c1","profile":{"userId":"me"},"userSettings":[],"projects":[],"workspaces":[],"tasks":[],"taskMemberships":[],"surfaces":[],
             "bots":[{"id":"b","name":"Bot","status":"active","agent":{"id":"a1","workspaceId":"w","status":"idle"}}],"health":\#(health)}
            """#)
        case "/v0/home-cards/card/start": return ok(#"{"agentId":"a1"}"#)
        case "/v0/environment", "/v0/forms/f1/answer": return ok("{}")
        case "/v0/agents/a1/tool-calls/t1/form":
            return ok(#"{"form":{"mode":"wait","state":"submitted","expiresAt":null,"submission":{"element":"button","values":{"yes":true},"userId":"me","at":1}}}"#)
        case "/v0/agents/a1/send": return refuses ? HTTP1Response(status: 503, body: Data("{}".utf8)) : ok("{}")
        default: return path.hasPrefix("/v0/agents/a1/") ? ok(#"{"slashCommands":[]}"#) : HTTP1Response(status: 404, body: Data("{}".utf8))
        }
    }

    func stream(path: String, credential: String, headers: [String: String]) throws -> HTTP1Stream {
        hear("GET", path, headers, nil)
        let (body, continuation) = AsyncThrowingStream<Data, Error>.makeStream()
        streams.append(continuation)
        continuation.yield(Data("event: hello\ndata: {\"cursor\":\"c1\",\"streamId\":\"s1\",\"resumed\":false,\"gap\":false,\"daemonId\":\"d1\"}\n\n".utf8))
        return HTTP1Stream(status: 200, body: body)
    }

    func close() { streams.forEach { $0.finish() }; streams = [] }
}

/// `X-Happy-Client-Id`: which running app a request came from, by the ID it
/// registers its client tools with (`ClientIdTransport`).
final class ClientIdHeaderTests: XCTestCase {
    private static let mode = AgentWire.Mode(providerId: "codex", modelId: "gpt", effort: "medium", serviceTier: nil, permissionMode: "auto")
    private static let senders = [
        "/v0/agents/a1/send", "/v0/agents/a1/tool-calls/t1/form", "/v0/forms/f1/answer", "/v0/agents/a1/slash-commands/compact", "/v0/home-cards/card/start",
    ]

    private func eventually(_ what: String, line: UInt = #line, _ check: () async -> Bool) async {
        let deadline = Date().addingTimeInterval(8)
        while Date() < deadline {
            if await check() { return }
            try? await Task.sleep(for: .milliseconds(10))
        }
        XCTFail("never: \(what)", line: line)
    }

    /// Everything a person can do that an agent hears of.
    private func sendEverything(_ client: AgentClient) async throws {
        try await client.sendMessage("a1", id: "m1", text: "Hi", images: [], mode: Self.mode)
        _ = await client.formSubmissions.submit(agentId: "a1", callId: "t1", element: "button", values: ["yes": .bool(true)], via: client)
        let device = FormRequest.Device(deviceId: "form-device", platform: .ios, appVersion: "1.0")
        _ = await ClientFormTransport(client: client).answer(formId: "f1", FormAnswer(action: "ok", values: [:], device: device))
        _ = try await client.invokeSlashCommand("a1", name: "compact", arguments: nil, mode: Self.mode, mutationId: "x1")
        _ = try await client.startHomeCard("card", mode: Self.mode, taskId: "task", mutationId: "x2")
    }

    func testEverySenderNamesTheClient() async throws {
        let server = NamingServer(capable: true)
        let client = AgentClient(transport: server, token: "t", clientId: "client-1")
        try await client.reportEnvironment(.current(kind: .phone), deviceId: "device-1")
        try await sendEverything(client)
        for path in Self.senders {
            let heard = await server.last(path)
            XCTAssertEqual(heard?.clientId, "client-1", path)
        }
        let message = await server.last("/v0/agents/a1/send"), form = await server.last("/v0/forms/f1/answer")
        XCTAssertEqual(message?.body?["deviceId"], .string("device-1"))
        XCTAssertEqual(form?.headers["X-Happy-Device-Id"], "form-device")
    }

    func testASkillsMessageAndOneWithAPictureNameTheClient() async throws {
        let server = NamingServer(capable: true)
        let client = AgentClient(transport: server, token: "t", clientId: "client-1")
        _ = try await client.health()
        try await client.sendMessage("a1", id: "m1", text: "/review", images: [], toolRequest: .readSkill("review"), mode: Self.mode)
        var last = await server.last("/v0/agents/a1/send")
        XCTAssertEqual(last?.clientId, "client-1")
        // The way that tells its progress.
        try await client.sendMessage("a1", id: "m2", text: "", images: [("image/png", Data([1, 2, 3]))], mode: Self.mode, progress: { _ in })
        last = await server.last("/v0/agents/a1/send")
        XCTAssertEqual(last?.body?["id"], .string("m2"))
        XCTAssertEqual(last?.clientId, "client-1")
    }

    func testAWayWithoutHeadersOfItsOwnNamesTheClientToo() async throws {
        let server = NamingServer(capable: true)
        let client = AgentClient(transport: server, token: "t", clientId: "client-1")
        _ = try await client.health()
        _ = try await client.transport.upload(path: "/one", credential: "t", body: Data())
        _ = try await client.transport.send(method: "PUT", path: "/two", credential: "t", body: Data(), upload: true) { _ in }
        _ = try await client.transport.send(method: "POST", path: "/three", credential: "t", body: Data(), category: .query) { _ in }
        for path in ["/one", "/two", "/three"] {
            let heard = await server.last(path)
            XCTAssertEqual(heard?.clientId, "client-1", path)
        }
    }

    func testAServerWithoutClientToolsHearsNoClient() async throws {
        let server = NamingServer(capable: false)
        let client = AgentClient(transport: server, token: "t", clientId: "client-1")
        _ = try await client.health()
        try await sendEverything(client)
        let heard = await server.heard
        for path in Self.senders { XCTAssertTrue(heard.contains { $0.path == path }, path) }
        XCTAssertEqual(heard.compactMap(\.clientId), [])
    }

    /// The share extension's clients are made without one (`ShareSender`).
    func testAClientWithoutAnIdSendsNone() async throws {
        let server = NamingServer(capable: true)
        let client = AgentClient(transport: server, token: "t")
        _ = try await client.health()
        try await sendEverything(client)
        let named = await server.heard.compactMap(\.clientId)
        XCTAssertEqual(named, [])
    }

    func testAMessageKeptAcrossALaunchNamesTheNewProcess() async throws {
        let server = NamingServer(capable: true), directory = TestScratch.directory.appendingPathComponent(UUID().uuidString)
        await server.refuse(true)
        let first = SyncEngine(client: AgentClient(transport: server, token: "t", clientId: "before"), directory: directory, connectionID: "s")
        await first.start()
        try await first.enqueueMessage(QueuedMessage(id: "m1", agentID: "a1", text: "Hi", pictures: [], mode: Self.mode))
        await eventually("tried") { await server.last("/v0/agents/a1/send") != nil }
        let before = await server.last("/v0/agents/a1/send")
        XCTAssertEqual(before?.clientId, "before")
        await first.stop()

        await server.refuse(false)
        let tried = await server.heard.count
        let second = SyncEngine(client: AgentClient(transport: server, token: "t", clientId: "after"), directory: directory, connectionID: "s")
        await second.start()
        await eventually("sent") { await server.heard.dropFirst(tried).contains { $0.path == "/v0/agents/a1/send" } }
        let sent = await server.heard.dropFirst(tried).filter { $0.path == "/v0/agents/a1/send" }
        XCTAssertEqual(sent.map(\.body).first??["id"], .string("m1"))
        XCTAssertEqual(Set(sent.map(\.clientId)), ["after"])
        await second.stop()
    }

    @MainActor
    func testAnAccountsClientHasTheIdItsToolsAreRegisteredWith() async throws {
        let server = NamingServer(capable: true)
        let manager = AgentConnections(credentials: InMemoryAgentConnectionCredentialStore(), directory: nil, makeTransport: { _ in server })
        await manager.setForeground(false)
        manager.environment = UserEnvironmentSource(deviceId: { "device-1" }, current: { .current(kind: .phone) })
        let account = try await manager.add(
            AgentConnectionCredentials(address: "tcAddress", port: 24781, deviceID: "device", deviceToken: CanonicalBase64URL.encode(Data(repeating: 7, count: 32))), name: "Mac")
        let client = try XCTUnwrap(manager.agentClient(for: account.id))
        _ = try await client.health()
        try await client.sendMessage("a1", id: "m1", text: "Hi", images: [], mode: Self.mode)
        let heard = await server.last("/v0/agents/a1/send")
        XCTAssertEqual(heard?.clientId, ClientToolsStore.processClientId)
        // Nothing was reported or registered yet: the device is what the agent finds the app by.
        XCTAssertEqual(heard?.body?["deviceId"], .string("device-1"))
        // Its recorder is still found under the name.
        XCTAssertNotNil(client.metrics)
    }
}
