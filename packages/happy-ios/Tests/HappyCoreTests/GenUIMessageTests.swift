import Foundation
import HappyWire
import XCTest
@testable import HappyCore

final class GenUIMessageTests: XCTestCase {
    func testCanonicalDocumentSurvivesMessageHistoryAndTurnFolding() throws {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "01-stats.render", withExtension: "json", subdirectory: "Fixtures/GenUI"))
        let json = try JSONDecoder().decode(JSONValue.self, from: Data(contentsOf: url))
        let presentation = AgentWire.Presentation(type: "gen_ui", document: json)
        let message = AgentWire.Message(id: "m", role: "agent", createdAt: 0, content: [.toolCall(id: "call", name: "gen_ui", status: "completed", presentation: presentation)], metadata: .init())
        let restored = try JSONDecoder().decode(AgentWire.Message.self, from: JSONEncoder().encode(message))
        guard case .toolCall(_, _, _, let read, _, _, _, _) = restored.content[0] else { return XCTFail("lost tool call") }
        XCTAssertEqual(read?.document, json)
        let document = GenUIMessage.document(read?.document)
        XCTAssertNotNil(document.tree())
        let tool = ChatItem.Tool(name: "gen_ui", status: "completed", presentation: read, callId: "call")
        let item = ChatItem(id: "ui", role: .tool(tool), pieces: [.genUI(toolCallId: "call", document: document)], delivery: .sent, turn: "run")
        let step = ChatItem(id: "step", role: .tool(.init(name: "read", status: "completed")), pieces: [], delivery: .sent, turn: "run")
        let answer = ChatItem(id: "answer", role: .agent, pieces: [.text("Done")], delivery: .sent, turn: "run")
        let end = ChatItem(id: "end", role: .turnEnd(.init(reason: "completed", durationMs: 10, tools: 2, copyText: "Done")), pieces: [], delivery: .sent, turn: "run")
        for grouped in [false, true] {
            var memory = ToolSections.Memory()
            let rows = TurnFold.shown([step, item, answer, end], working: false, queued: 0, grouped: grouped, expanded: [], memory: &memory)
            XCTAssertTrue(rows.contains { $0.id == "ui" })
        }
        XCTAssertFalse(ToolRaw.keeps(name: "gen_ui", presentation: "gen_ui"))
        XCTAssertTrue(ToolRaw.keeps(name: "ui", presentation: "ui"))
    }

    func testMalformedAndUnsupportedDocumentsFallBackAndActionsStayUnprivileged() {
        XCTAssertNil(GenUIMessage.document(.string("broken")).tree())
        XCTAssertEqual(GenUIMessage.document(.object(["genuiRender": .number(1)])).fallback, "Gen UI")
        let future = GenUIMessage.document(.object(["genuiRender": .number(2), "fallback": .string("Future summary")]))
        XCTAssertNil(future.tree())
        XCTAssertEqual(future.fallback, "Future summary")
        XCTAssertTrue(GenUIMessage.enables(.message("Continue")))
        XCTAssertTrue(GenUIMessage.enables(.copy("Copy")))
        XCTAssertTrue(GenUIMessage.enables(.open("https://example.com")))
        XCTAssertFalse(GenUIMessage.enables(.open("javascript:alert(1)")))
        XCTAssertFalse(GenUIMessage.enables(.open("file:///secret")))
        XCTAssertTrue(GenUIMessage.enables(.plugin(id: "p")), "opens the page where the server serves plugins")
        XCTAssertTrue(GenUIMessage.enables(.billing), "opens Billing, or Settings where it isn't offered")
        XCTAssertFalse(GenUIMessage.enables(.tool(name: "delete", input: .object([:]))))
        XCTAssertFalse(GenUIMessage.enables(.secret(.init(variables: [.init(name: "TOKEN")]))))
        XCTAssertFalse(GenUIMessage.enables(.clusterSecret(.init(kind: .environment, name: "secret"))))
        XCTAssertFalse(GenUIMessage.enables(.unsupported))
        for url in ["https:example.com", " https://example.com", "https://user:pass@example.com", "https://example.com\\evil", "https://example.com/\n"] {
            XCTAssertFalse(GenUIMessage.enables(.open(url)), url)
        }
    }

    func testMessageLimitsAndImageRefusal() {
        func document(_ elements: [String: JSONValue], version: Double = 1) -> GenUIRenderDocument {
            GenUIMessage.document(.object(["genuiRender": .number(version), "fallback": .string("Summary"), "root": .string("root"), "elements": .object(elements)]))
        }
        let text: JSONValue = .object(["type": .string("text"), "props": .object(["spans": .array([.object(["text": .string("Hello")])])])])
        XCTAssertNil(document(Dictionary(uniqueKeysWithValues: (0...4000).map { ("e\($0)", text) })).tree())
        let image: JSONValue = .object(["type": .string("image"), "props": .object(["file": .string("https://example.com/private.png")])])
        XCTAssertNil(document(["root": image]).tree())
        XCTAssertNil(document(["root": text], version: 1e100).tree())
        let large: JSONValue = .object(["type": .string("code"), "props": .object(["text": .string(String(repeating: "x", count: 4 * 1024 * 1024))])])
        XCTAssertEqual(document(["root": large]).fallback, "Summary")
        XCTAssertNil(document(["root": large]).tree())
    }

    func testPicturesAreOnlyTheOnesTheCallShowed() throws {
        let presentation = try JSONDecoder().decode(AgentWire.Presentation.self, from: Data("""
        {"type":"gen_ui","document":{},"images":[
          {"file":"media/0","digest":"d","mimeType":"image/png","size":2048,"width":640,"height":480,"thumbhash":"3OcRJYB4d3h/iIeHeEh3eIhw+j3A"},
          {"file":"media/01","mimeType":"image/png"},
          {"file":"https://example.com/a.png","mimeType":"image/png"}
        ]}
        """.utf8))
        let pictures = GenUIPicture.list(presentation.images)
        XCTAssertEqual(Array(pictures.keys), ["media/0"])
        XCTAssertEqual(pictures["media/0"], GenUIPicture(file: "media/0", index: 0, mimeType: "image/png", size: 2048, width: 640, height: 480,
                                                         thumbhash: "3OcRJYB4d3h/iIeHeEh3eIhw+j3A"))
        func card(_ file: String) -> JSONValue {
            .object(["genuiRender": .number(1), "fallback": .string("A picture"), "root": .string("root"), "elements": .object([
                "root": .object(["type": .string("image"), "props": .object([
                    "file": .string(file), "width": .number(640), "height": .number(480), "thumbhash": .string("3OcRJYB4d3h/iIeHeEh3eIhw+j3A"), "alt": .string("Chart"),
                ])]),
            ])])
        }
        XCTAssertNotNil(GenUIMessage.document(card("media/0"), pictures: Set(pictures.keys)).tree())
        XCTAssertNil(GenUIMessage.document(card("media/1"), pictures: Set(pictures.keys)).tree(), "a picture the call didn't show")
        XCTAssertNil(GenUIMessage.document(card("media/0")).tree(), "no pictures, none drawn")
        XCTAssertEqual(GenUIMessage.document(card("media/1"), pictures: Set(pictures.keys)).fallback, "A picture")
    }

    func testHappyLinksOpenByTheirGrammarAndNothingElseUnsafeDoes() {
        for link in [
            "happy://artifacts/a1", "happy://artifacts/a1?version=3", "happy://agents/a1", "happy://workspaces/w1", "happy://projects/p1",
            "happy://surfaces/s1", "happy://users/u1", "happy://workspaces/w1/services/s1", "happy://agents/a1/files/src/main.rs#L3-L9",
            "happy://workspaces/w1/files/README.md", "happy://settings/secrets",
        ] {
            XCTAssertTrue(GenUIMessage.enables(.open(link)), link)
            XCTAssertNotNil(GenUIMessage.happyLink(link), link)
        }
        for link in [
            "happy://", "happy://artifacts/", "happy://artifacts/a1?version=x", "happy://unknown/x", "happy://agents/a1/secrets",
            "happy://xqzrjh5l9kpe8m3vt2wa7ycn/artifacts/a1", "HAPPY://artifacts/a1", "happy-file:/etc/passwd", "happy://artifacts/a 1",
            "javascript:alert(1)", "http://example.com", "file:///secret",
        ] {
            XCTAssertFalse(GenUIMessage.enables(.open(link)), link)
            XCTAssertNil(GenUIMessage.happyLink(link), link)
        }
        XCTAssertTrue(GenUIHost(server: .cluster, origin: true, secretActions: false, plugins: false).enables(.open("happy://artifacts/a1")))
        XCTAssertFalse(GenUIHost(server: .cluster, origin: true, secretActions: false, plugins: false).enables(.open("happy://unknown/x")))
    }

    func testAnInlineCardsResultNamesItsCall() throws {
        let result = try JSONDecoder().decode(GenUIActionResult.self, from: Data("""
        {"toolCall":{"agentId":"a1","callId":"c/1"},"element":"save","kind":"cluster_secret","title":"GitHub","at":5,"messageId":"m1",
         "outcome":{"type":"success","secret":{"id":"s1"}}}
        """.utf8))
        XCTAssertEqual(result.card, .toolCall(agentId: "a1", callId: "c/1"))
        XCTAssertEqual(result.card.actionsPath, "/v0/agents/a1/tool-calls/c%2F1/actions")
        XCTAssertEqual(result.card.answersKey, "message/a1/c/1")
        XCTAssertEqual(try JSONDecoder().decode(GenUIActionResult.self, from: JSONEncoder().encode(result)), result)
        let artifact = try JSONDecoder().decode(GenUIActionResult.self, from: Data("""
        {"artifactId":"art","version":2,"element":"save","kind":"cluster_secret","at":5,"outcome":{"type":"success"}}
        """.utf8))
        XCTAssertEqual(artifact.card, .version(artifactId: "art", version: 2))
        XCTAssertEqual(artifact.card.actionsPath, "/v0/artifacts/art/versions/2/actions")
        XCTAssertThrowsError(try JSONDecoder().decode(GenUIActionResult.self, from: Data("""
        {"toolCall":{"agentId":"","callId":"c"},"element":"save","kind":"cluster_secret","at":5,"outcome":{"type":"success"}}
        """.utf8)))
    }

    func testInlineSecretActionsAreTheirOwnCapability() throws {
        func served(_ json: String) throws -> GenUIServed {
            GenUIServed(try JSONDecoder().decode(AgentWire.Health.Capabilities.self, from: Data(json.utf8)))
        }
        let inline = try served(#"{"inlineSecretActions":true}"#)
        XCTAssertTrue(inline.inlineSecretActions)
        XCTAssertFalse(inline.secretActions)
        let artifact = try served(#"{"artifactSecretActions":true}"#)
        XCTAssertFalse(artifact.inlineSecretActions)
        XCTAssertTrue(artifact.secretActions)
        XCTAssertFalse(try served("{}").inlineSecretActions, "missing is none")
        XCTAssertFalse(GenUIMessage.enables(.clusterSecret(.init(kind: .environment, name: "secret"))), "only a recorded card's host enables it")
    }
}
