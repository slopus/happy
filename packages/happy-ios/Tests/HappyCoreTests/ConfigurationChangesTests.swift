import HappyTestSupport
import Foundation
import XCTest
import HappyWire
@testable import HappyCore

/// A run's configuration records (`configuration` service messages): a
/// line per setting that changed, as desktop's
/// `happyAgentConfigurationChanges` makes them.
final class ConfigurationChangesTests: XCTestCase {
    typealias Setup = AgentWire.Configuration.Setup

    private static let catalog = ModelCatalog(
        defaultProviderId: "openai", defaultModelId: "openai/gpt-6.2-sol",
        models: [
            .init(id: "openai/gpt-6.2-sol", name: "GPT-6.2 Sol", efforts: ["low", "medium", "high"], defaultEffort: "medium",
                  serviceTiers: ["priority"], speeds: [.init(id: nil, label: "Standard"), .init(id: "priority", label: "Priority")]),
            .init(id: "claude-opus", name: "Claude Opus", efforts: ["medium"], defaultEffort: "medium"),
        ],
        providers: [.init(id: "openai", name: "Work OpenAI", type: "codex", enabled: true, hidden: false, models: [])]
    )

    private static let base = Setup(providerId: "openai", modelId: "openai/gpt-6.2-sol", effort: "medium", serviceTier: nil, permissionMode: "auto")

    private func lines(_ before: Setup?, _ after: Setup, catalog: ModelCatalog? = catalog) -> [String] {
        ConfigurationChange.of(.init(before: before, after: after)).map { $0.text(catalog: catalog) }
    }

    func testPersistentEffortLabel() {
        let before = Setup(providerId: "codex", modelId: "openai/gpt-6.3-astra", effort: "high")
        var after = before
        after.effort = "persistent"
        XCTAssertEqual(lines(before, after), ["Effort High → Persistent"])
    }

    func testTheBaselineShowsNothing() {
        XCTAssertEqual(lines(nil, Self.base), [])
        XCTAssertEqual(lines(Self.base, Self.base), [])
    }

    func testEveryChangedSettingIsALineInDesktopsOrder() {
        var after = Self.base
        after.modelId = "claude-opus"
        after.providerId = "anthropic"
        after.effort = "xhigh"
        after.permissionMode = "full_access"
        after.serviceTier = "fast"
        XCTAssertEqual(lines(Self.base, after), [
            "Model GPT-6.2 Sol → Claude Opus",
            "Provider selection changed: Work OpenAI → anthropic",
            "Effort Medium → Extra high",
            "Permissions Auto → Full access",
            "Speed Standard → Fast",
        ])
        XCTAssertEqual(ConfigurationChange.of(.init(before: Self.base, after: after)).map { $0.id(messageId: "m") },
                       ["m:change:model", "m:change:provider", "m:change:effort", "m:change:permissions", "m:change:speed"])
    }

    func testUnknownNamesShowAsTheirIDs() {
        var after = Self.base
        after.modelId = "mystery"
        after.serviceTier = "priority"
        after.effort = "turbo"
        XCTAssertEqual(lines(Self.base, after, catalog: nil), ["Model openai/gpt-6.2-sol → mystery", "Effort Medium → turbo", "Speed Default → priority"])
    }

    func testAnotherAccountOfTheSameServiceIsAnAccountChange() {
        let before = Setup(providerId: "a", providerType: "codex", account: .init(id: "1", label: "Personal"), modelId: "m")
        var after = Setup(providerId: "b", providerType: "codex", account: .init(id: "2", label: "Work"), modelId: "m")
        XCTAssertEqual(lines(before, after), ["Account Personal → Work"])
        after.account?.label = nil
        XCTAssertEqual(lines(before, after), ["Account changed"])
    }

    func testAModelOnAnotherServiceSaysTheProviderChangedAlready() {
        let before = Setup(providerId: "openai", providerType: "codex", modelId: "openai/gpt-6.2-sol")
        let after = Setup(providerId: "anthropic", providerType: "claude", modelId: "claude-opus")
        XCTAssertEqual(lines(before, after), ["Model GPT-6.2 Sol → Claude Opus"])
    }

    func testPermissionsOtherThanFullAccessReadAsAuto() {
        var after = Self.base
        after.permissionMode = "read_only"
        XCTAssertEqual(lines(Self.base, after), [])
    }

    func testTheRecordDecodesAndSurvivesBeingKept() throws {
        let json = #"""
        {"type":"configuration","before":{"providerId":"openai","modelId":"openai/gpt-6.2-sol","effort":"medium","serviceTier":null,"permissionMode":"auto"},
         "after":{"providerId":"openai","providerType":"codex","account":{"id":"x","label":"Work"},"modelId":"openai/gpt-6.2-sol","effort":"high","serviceTier":null,"permissionMode":"auto"},
         "beforeMessageId":"u1"}
        """#
        let block = try JSONDecoder().decode(AgentWire.Block.self, from: Data(json.utf8))
        guard case .configuration(let configuration) = block else { return XCTFail("\(block)") }
        XCTAssertEqual(configuration.after?.account, .init(id: "x", label: "Work"))
        XCTAssertEqual(ConfigurationChange.of(configuration).map(\.field), [.effort])
        XCTAssertEqual(try JSONDecoder().decode(AgentWire.Block.self, from: JSONEncoder().encode(block)), block)
    }

    /// The record is a service message in its run: its lines stand where it
    /// was written, and stay when the run folds.
    func testAChangeShowsWhereItWasWrittenAndIsNotFolded() async throws {
        func setup(_ effort: String) -> JSONValue {
            .object(["providerId": .string("openai"), "modelId": .string("openai/gpt-6.2-sol"), "effort": .string(effort), "serviceTier": .null, "permissionMode": .string("auto")])
        }
        let change: JSONValue = .object(["type": .string("configuration"), "before": setup("medium"), "after": setup("high"), "beforeMessageId": .null])
        let baseline: JSONValue = .object(["type": .string("configuration"), "before": .null, "after": setup("medium"), "beforeMessageId": .null])
        func message(_ id: String, _ role: String, _ at: Double, _ content: [JSONValue]) -> JSONValue {
            .object(["id": .string(id), "role": .string(role), "createdAt": .number(at), "metadata": .object([:]), "content": .array(content)])
        }
        let text: (String) -> JSONValue = { .object(["type": .string("text"), "text": .string($0)]) }
        let run: JSONValue = .object([
            "id": .string("r"), "status": .string("completed"), "startedAt": .number(1_000), "endedAt": .number(2_200),
            "messages": .array([
                message("b", "service", 1_000, [baseline]),
                message("u", "user", 1_001, [text("Hi")]),
                message("c", "service", 1_002, [change]),
                message("a", "agent", 1_003, [text("Hello")]),
            ]),
        ])
        let server = SlashServer(catalog: [], invoke: .status(500), runs: [run])
        let client = AgentClient(transport: server, token: "t")
        let engine = SyncEngine(client: client, directory: TestScratch.directory.appendingPathComponent(UUID().uuidString))
        let conversation = Conversation(client: client, store: engine.spaces, agentId: "a")
        let updates = Updates(conversation.updates)
        await conversation.start()
        let shown = await updates.next { $0.loaded && $0.mode != nil }
        XCTAssertEqual(shown?.items.map(\.id), ["u", "c:change:effort", "a", "r:status"])
        guard case .configuration(let line)? = shown?.items.first(where: { $0.id == "c:change:effort" })?.role else { return XCTFail("no change line") }
        XCTAssertEqual(line.text(catalog: nil), "Effort Medium → High")
        XCTAssertEqual(TurnFold.fold(shown?.items ?? [], expanded: []).map(\.id), ["u", "c:change:effort", "a", "r:status"])
        await conversation.stop()
    }
}
