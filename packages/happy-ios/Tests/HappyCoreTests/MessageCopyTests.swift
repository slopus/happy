import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// What copying gives in the agent chat: an agent's words and the person's
/// own exactly as they came, spaces and line breaks kept and no line added,
/// and a terminal call's command exactly as it ran.
final class MessageCopyTests: XCTestCase {
    private func answered(_ answer: String) async throws -> ChatSnapshot {
        try await opened(TurnServer(runs: [TurnServer.run("r", ended: true, content: [answer])]))
    }

    /// A run that `prompt` asked, as the computer keeps it.
    private func asked(_ prompt: String) async throws -> ChatSnapshot {
        let run: JSONValue = .object([
            "id": .string("r"), "status": .string("completed"), "startedAt": .number(1_000), "endedAt": .number(13_000), "reason": .string("completed"),
            "messages": .array([
                TurnServer.message("u-r", role: "user", content: [.object(["type": .string("text"), "text": .string(prompt)])]),
                TurnServer.message("m-r", role: "agent", content: [.object(["type": .string("text"), "text": .string("Done.")])]),
            ]),
        ])
        return try await opened(TurnServer(runs: [run]))
    }

    private func opened(_ server: TurnServer) async throws -> ChatSnapshot {
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString))
        let conversation = Conversation(client: client, store: engine.spaces, agentId: "a")
        var updates = conversation.updates.makeAsyncIterator()
        await conversation.start()
        defer { Task { await conversation.stop() } }
        while let snapshot = await updates.next() {
            if snapshot.loaded, snapshot.items.contains(where: { $0.id == "r:status" }) { return snapshot }
        }
        return try XCTUnwrap(nil as ChatSnapshot?, "the conversation ended first")
    }

    func testAnAgentsWordsAreCopiedAsTheyCame() async throws {
        let answer = "  Execute o teste:\n\n```\npython3 -m unittest discover\n```\n"
        let snapshot = try await answered(answer)
        let item = try XCTUnwrap(snapshot.items.first { $0.role == .agent })
        XCTAssertEqual(item.text, "Execute o teste:\n\n```\npython3 -m unittest discover\n```", "drawn trimmed, as before")
        XCTAssertEqual(item.source, answer, "copied with its own spaces and its last line break")
        guard case .turnEnd(let end)? = snapshot.items.last?.role else { return XCTFail("no status") }
        XCTAssertEqual(end.copyText, answer, "the turn's copy too")
    }

    func testNoLineIsAddedWhereThereWasNone() async throws {
        let answer = "pip install -r requirements.txt"
        let snapshot = try await answered(answer)
        let item = try XCTUnwrap(snapshot.items.first { $0.role == .agent })
        XCTAssertEqual(item.source ?? item.text, answer)
        XCTAssertNil(item.source, "kept apart only where it isn't what's drawn")
    }

    func testAPersonsPromptCopiesAsTheComputerHasItIndentationAndLastLineBreakToo() async throws {
        let prompt = "    def f():\n        return 1\n"
        let snapshot = try await asked(prompt)
        let item = try XCTUnwrap(snapshot.items.first { $0.role == .user })
        XCTAssertEqual(item.text, "def f():\n        return 1", "drawn as before")
        XCTAssertEqual(item.source, prompt, "copied with its indentation and its last line break")
    }

    func testAPromptWithNoSpacesAroundCopiesAsItIsWithNoLineAdded() async throws {
        let prompt = "Question 39: why does the cache test fail?"
        let snapshot = try await asked(prompt)
        let item = try XCTUnwrap(snapshot.items.first { $0.role == .user })
        XCTAssertEqual(item.source ?? item.text, prompt)
        XCTAssertNil(item.source)
    }

    func testATerminalCallsCommandIsCopiedAsItRan() {
        let command = "cd  /tmp &&\n  ls -la  "
        XCTAssertEqual(ToolDetail.command(ChatItem.Tool(name: "Bash", status: "completed", arguments: .object(["command": .string(command)]))), command)
        XCTAssertEqual(ToolDetail.command(ChatItem.Tool(name: "exec_command", status: "completed", arguments: .object(["cmd": .string(command)]))), command)
        let shown = ChatItem.Tool(name: "exec_command", status: "completed", presentation: AgentWire.Presentation(type: "exec_command", command: command))
        XCTAssertEqual(ToolDetail.command(shown), command)
        let cut = String(repeating: "x", count: ToolRaw.maxString) + ToolRaw.cutMark
        XCTAssertNil(ToolDetail.command(ChatItem.Tool(name: "Bash", status: "completed", arguments: .object(["command": .string(cut)]))), "a command cut on its way isn't the command")
        XCTAssertNil(ToolDetail.command(ChatItem.Tool(name: "Read", status: "completed", arguments: .object(["command": .string("ls")]))))
        XCTAssertNil(ToolDetail.command(ChatItem.Tool(name: "Bash", status: "running")))
    }
}
