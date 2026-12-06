@testable import HappyCore
import HappyWire
import XCTest

/// The effort list's Speed and Harness sections, read off the catalog of
/// protocol 36 (`serviceTierOptions`, `mode.serviceTier`), and Ruflo's
/// settings on the computer. Every name and account here is made up.
final class RouteSpeedTests: XCTestCase {
    /// Codex served three ways, two with Fast; Claude two ways, neither.
    private let config = """
    {"config": {
        "defaults": {"providerId": "agent-openai", "modelId": "openai/sol"},
        "models": {
            "openai/sol": {"name": "GPT Sol", "efforts": ["low", "high"], "defaultEffort": "high", "serviceTiers": ["priority"],
                "serviceTierOptions": [{"id": null, "label": "Regular"}, {"id": "priority", "label": "Priority"}]},
            "openai/astra": {"name": "GPT Astra", "efforts": ["low"], "defaultEffort": "low", "serviceTiers": []},
            "anthropic/opus": {"name": "Opus", "efforts": ["high", "max"], "defaultEffort": "high", "serviceTiers": [],
                "serviceTierOptions": [{"id": null, "label": "Regular"}]}
        },
        "providers": {
            "agent-openai": {"name": "Happy Agent · OpenAI", "type": "codex", "enabled": true, "models": [{"id": "openai/sol", "enabled": true}, {"id": "openai/astra", "enabled": true}]},
            "codex-cli": {"name": "Codex CLI", "type": "codex", "enabled": true, "models": [{"id": "openai/sol", "enabled": true}]},
            "codex-slow": {"name": "Codex Slow", "type": "codex", "enabled": true, "models": [{"id": "openai/sol", "enabled": true, "serviceTiers": [],
                "serviceTierOptions": [{"id": null, "label": "Regular"}]}]},
            "agent-claude": {"name": "Happy Agent · Claude", "type": "claude", "enabled": true, "models": [{"id": "anthropic/opus", "enabled": true}]},
            "gateway": {"name": "Claude Code · Gateway", "type": "claude", "enabled": true, "models": [{"id": "anthropic/opus", "enabled": true}]},
            "solo": {"name": "Solo", "type": "grok", "enabled": true, "models": [{"id": "openai/astra", "enabled": true}]}
        }
    }}
    """

    private var catalog: ModelCatalog { ModelCatalog(response: Data(config.utf8))! }

    private func mode(_ provider: String, _ model: String, tier: String? = nil) -> AgentWire.Mode {
        AgentWire.Mode(providerId: provider, modelId: model, effort: "high", serviceTier: tier, permissionMode: "auto")
    }

    func testSpeedsAreStandardAndFastWhateverTheComputerCallsThem() {
        XCTAssertEqual(ModelMenus.speedName(.init(id: nil, label: "Regular")), "Standard")
        XCTAssertEqual(ModelMenus.speedName(.init(id: "priority", label: "Priority")), "Fast")
        // Any other keeps the computer's name.
        XCTAssertEqual(ModelMenus.speedName(.init(id: "ultrafast", label: "Ultrafast")), "Ultrafast")
    }

    func testHarnessListsTheServicesRoutesWithTheirSpeeds() {
        let menus = ModelMenus(catalog: catalog, selection: mode("agent-openai", "openai/sol", tier: "priority"))
        XCTAssertEqual(menus.routes, [
            .init(id: "agent-openai", label: "Happy Agent · OpenAI", speeds: ["Standard", "Fast"], checked: true, disabled: false),
            .init(id: "codex-cli", label: "Codex CLI", speeds: ["Standard", "Fast"], checked: false, disabled: false),
            .init(id: "codex-slow", label: "Codex Slow", speeds: ["Standard"], checked: false, disabled: false),
        ])
        // A route's speeds are the ones the model it would switch to has.
        let astra = ModelMenus(catalog: catalog, selection: mode("agent-openai", "openai/astra"))
        XCTAssertEqual(astra.routes.map(\.speeds), [["Standard"], ["Standard", "Fast"], ["Standard"]])
        // Without Fast anywhere on the service, each says Standard.
        let opus = ModelMenus(catalog: catalog, selection: mode("gateway", "anthropic/opus"))
        XCTAssertEqual(opus.routes.map(\.label), ["Happy Agent · Claude", "Claude Code · Gateway"])
        XCTAssertEqual(opus.routes.map(\.speeds), [["Standard"], ["Standard"]])
        XCTAssertEqual(opus.routes.map(\.checked), [false, true])
        // One route is no choice: no section.
        XCTAssertEqual(ModelMenus(catalog: catalog, selection: mode("solo", "openai/astra")).routes, [])
    }

    func testFastNotOfferedHereOnlyWhereFastIsOfferedElsewhere() {
        let opus = ModelMenus(catalog: catalog, selection: mode("gateway", "anthropic/opus"))
        XCTAssertTrue(opus.speedElsewhere)
        XCTAssertTrue(opus.speedUnavailable)
        // With a choice of its own, there is nothing to say.
        XCTAssertFalse(ModelMenus(catalog: catalog, selection: mode("agent-openai", "openai/sol")).speedUnavailable)
        // On a computer without Fast anywhere, nothing changes.
        var plain = catalog
        plain.providers.removeAll { $0.type == "codex" }
        XCTAssertFalse(ModelMenus(catalog: plain, selection: mode("gateway", "anthropic/opus")).speedUnavailable)
    }

    func testTakingARouteWithoutTheSpeedGoesBackToStandard() {
        let catalog = catalog
        let fast = mode("agent-openai", "openai/sol", tier: "priority")
        // Another route with Fast keeps it; one without goes back to Standard.
        XCTAssertEqual(catalog.select(providerId: "codex-cli", modelId: "openai/sol", effort: fast.effort, from: fast).serviceTier, "priority")
        let slow = catalog.select(providerId: "codex-slow", modelId: "openai/sol", effort: fast.effort, from: fast)
        XCTAssertNil(slow.serviceTier)
        XCTAssertEqual(slow.effort, "high")
        // A route whose menu is Standard alone drops Fast even where its
        // tiers, inherited from the model, still list it: what the list
        // says is what is sent.
        let inherited = """
        {"config": {
            "defaults": {"providerId": "fast", "modelId": "openai/sol"},
            "models": {"openai/sol": {"name": "GPT Sol", "efforts": ["high"], "defaultEffort": "high", "serviceTiers": ["priority"],
                "serviceTierOptions": [{"id": null, "label": "Regular"}, {"id": "priority", "label": "Fast"}]}},
            "providers": {
                "fast": {"name": "Fast", "type": "codex", "enabled": true, "models": [{"id": "openai/sol", "enabled": true}]},
                "plain": {"name": "Plain", "type": "codex", "enabled": true, "models": [{"id": "openai/sol", "enabled": true, "serviceTierOptions": [{"id": null, "label": "Regular"}]}]}
            }
        }}
        """
        let mixed = ModelCatalog(response: Data(inherited.utf8))!
        let onFast = mode("fast", "openai/sol", tier: "priority")
        XCTAssertEqual(ModelMenus(catalog: mixed, selection: onFast).routes.map(\.speeds), [["Standard", "Fast"], ["Standard"]])
        XCTAssertNil(mixed.select(providerId: "plain", modelId: "openai/sol", effort: "high", from: onFast).serviceTier)
        XCTAssertNil(mixed.reconcileSpeed(mode("plain", "openai/sol", tier: "priority")).serviceTier)
    }

    func testRufloIsOffUnlessTheComputerSaysOtherwise() {
        XCTAssertEqual(RufloSettings([:]), RufloSettings())
        XCTAssertEqual(RufloSettings([RufloSettings.key: .null]), RufloSettings())
        let off = RufloSettings()
        XCTAssertFalse(off.enabled)
        XCTAssertEqual(off.maxAgents, 4)
        XCTAssertEqual(off.usageLimit, "standard-stop")
        XCTAssertEqual(off.projects, [])
        XCTAssertEqual(off.onDisable, "keep-resume")
        XCTAssertEqual(off.unavailable, .turnedOff)
        XCTAssertEqual(off.value, .object([
            "enabled": .bool(false), "maxAgents": .number(4), "usageLimit": .string("standard-stop"),
            "projects": .array([]), "onDisable": .string("keep-resume"),
        ]))
    }

    func testRufloReadsDesktopsValueAndKeepsWhatItDoesntKnow() {
        let settings = RufloSettings([RufloSettings.key: .object([
            "enabled": .bool(true), "maxAgents": .number(6), "projects": .array([.string("p1"), .number(3)]),
            "future": .string("kept"),
        ])])
        XCTAssertTrue(settings.enabled)
        XCTAssertEqual(settings.maxAgents, 6)
        XCTAssertEqual(settings.projects, ["p1"])
        // On, there is still no Ruflo on this computer to run.
        XCTAssertEqual(settings.unavailable, .noRuntime)
        var next = settings
        next.enabled = false
        XCTAssertEqual(next.value["future"], .string("kept"))
        XCTAssertEqual(next.value["enabled"], .bool(false))
        // What can't be read is the default.
        let odd = RufloSettings([RufloSettings.key: .object(["enabled": .string("yes"), "maxAgents": .number(2.5)])])
        XCTAssertFalse(odd.enabled)
        XCTAssertEqual(odd.maxAgents, 4)
        // Past the phone's choices it is kept; past reason, however large, it is the default.
        XCTAssertEqual(RufloSettings([RufloSettings.key: .object(["maxAgents": .number(12)])]).maxAgents, 12)
        XCTAssertEqual(RufloSettings([RufloSettings.key: .object(["maxAgents": .number(1e300)])]).maxAgents, 4)
        XCTAssertEqual(RufloSettings([RufloSettings.key: .object(["maxAgents": .number(-3)])]).maxAgents, 4)
    }
}
