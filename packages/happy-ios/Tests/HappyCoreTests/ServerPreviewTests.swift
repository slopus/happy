import HappyTestSupport
import Foundation
import HappyWire
import XCTest
@testable import HappyCore

private actor PreviewTransport: AgentTransport {
    var responses: [String]
    var requests: [String] = []

    init(_ responses: [String]) { self.responses = responses }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) throws -> HTTP1Response {
        XCTAssertEqual(credential, "test-account")
        XCTAssertNil(body)
        requests.append("\(method) \(path)")
        guard !responses.isEmpty else { throw AgentClientError.invalidResponse }
        return HTTP1Response(status: 200, body: Data(responses.removeFirst().utf8))
    }

    func close() {}
}

final class ServerPreviewTests: XCTestCase {
    private let id = "cac5a217-0c1b-43af-b708-447dfac33faa"
    private let origin = "https://" + String(repeating: "b", count: 63) + ".happy.glass/"
    private let token = String(repeating: "z", count: 41) + "-_"
    private var result: JSONValue {
        .object(["type": .string("preview"), "previewId": .string(id), "agentId": .string("a"), "port": .number(5173),
                 "url": .string(origin), "launchUrl": .string(origin + "_happy/launch#expired"), "extra": .string("expired")])
    }

    private func status(_ status: String = "ready") -> String {
        #"{"previewId":"\#(id)","status":"\#(status)"}"#
    }

    private func launch(_ token: String, url: String? = nil) -> String {
        #"{"id":"\#(id)","url":"\#(url ?? origin)","launchToken":"\#(token)"}"#
    }

    func testHistoryThroughConversationStaysOpenableWithoutTheOldLaunch() async throws {
        let block: JSONValue = .object(["type": .string("tool_call"), "id": .string("call"), "name": .string("open_preview"),
                                        "status": .string("completed"), "arguments": .object(["port": .number(5173)]), "result": result])
        let run = TurnServer.run("r", ended: true, content: [TurnServer.call("one", "exec_command"), block, TurnServer.call("two", "exec_command"), "Ready."])
        let client = AgentClient(transport: TurnServer(runs: [run]), token: "test-account", signsIn: true)
        let page = try await client.messages("a")
        let data = try JSONEncoder().encode(page)
        XCTAssertFalse(String(decoding: data, as: UTF8.self).contains("expired"))
        let decoder = JSONDecoder()
        decoder.userInfo[AgentWire.Message.stored] = true
        XCTAssertEqual(try decoder.decode(AgentWire.MessagesResponse.self, from: data), page)
        let full = try await client.toolCall("a", id: "call", before: nil)
        XCTAssertNil(full?["result"]?["launchUrl"])
        let engine = SyncEngine(client: client, directory: TestScratch.directory.appendingPathComponent(UUID().uuidString))
        let chat = Conversation(client: client, store: engine.spaces, agentId: "a")
        var updates = chat.updates.makeAsyncIterator()
        await chat.start()
        var items: [ChatItem] = []
        while let snapshot = await updates.next() {
            if snapshot.loaded { items = snapshot.items; break }
        }
        await chat.stop()
        for grouped in [false, true] {
            var memory = ToolSections.Memory()
            let rows = TurnFold.shown(items, working: false, queued: 0, grouped: grouped, expanded: [], memory: &memory)
            let previews = rows.compactMap { item -> ServerPreview? in
                guard case .tool(let tool) = item.role else { return nil }
                return tool.serverPreview
            }
            XCTAssertEqual(previews, [try XCTUnwrap(ServerPreview(result))])
        }
    }

    func testEveryTapGetsAFreshLaunch() async throws {
        let next = String(repeating: "x", count: 43)
        let transport = PreviewTransport([status(), launch(token), status(), launch(next)])
        let client = AgentClient(transport: transport, token: "test-account", signsIn: true)
        let preview = try XCTUnwrap(ServerPreview(result))
        for expected in [token, next] {
            let url = try await client.launchPreview(preview)
            XCTAssertEqual(url.absoluteString, origin + "_happy/launch#" + expected)
        }
        let requests = await transport.requests
        let pair = ["GET /v0/previews/\(id)/status", "POST /v0/previews/\(id)/launch"]
        XCTAssertEqual(requests, pair + pair)
    }

    func testRejectsWrongIDsOriginsTokensAndNonReadyStates() async throws {
        let other = UUID().uuidString
        let preview = try XCTUnwrap(ServerPreview(result))
        var cases = ["node_offline", "node_upgrade_required", "no_compute", "unknown"].map { [status($0)] }
        cases.append([status().replacingOccurrences(of: id, with: other)])
        cases.append([status(), launch(token).replacingOccurrences(of: id, with: other)])
        cases.append([status(), launch(token, url: "https://other.happy.glass/")])
        for bad in [String(token.dropLast()), token + "a", String(token.dropLast()) + "+"] {
            cases.append([status(), launch(bad)])
        }
        for replies in cases {
            let transport = PreviewTransport(replies)
            let client = AgentClient(transport: transport, token: "test-account", signsIn: true)
            do { _ = try await client.launchPreview(preview); XCTFail("Invalid response opened") }
            catch is ServerPreview.Failure {}
            let count = await transport.requests.count
            XCTAssertEqual(count, replies.count)
        }
    }

    func testOnlySuccessfulCallsWithCanonicalPreviewOrigins() throws {
        XCTAssertNil(ChatItem.Tool(name: "open_preview", status: "failed", result: result).serverPreview)
        XCTAssertNil(ChatItem.Tool(name: "open_preview", status: "running", result: result).serverPreview)
        XCTAssertNil(ChatItem.Tool(name: "web_fetch", status: "completed", result: result).serverPreview)
        var object = try XCTUnwrap(result.objectValue)
        for url in ["http://a.happy.glass/", "https://me@a.happy.glass/", "https://a.happy.glass:443/", "https://a.b.happy.glass/",
                    "https://a.happy.glass.evil/", "https://a%2eb.happy.glass/", origin + "?", origin + "#", origin + "more"] {
            object["url"] = .string(url)
            XCTAssertNil(ServerPreview(.object(object)))
        }
    }
}
