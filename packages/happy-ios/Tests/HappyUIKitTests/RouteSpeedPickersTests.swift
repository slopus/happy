#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
@testable import HappyUI
import XCTest

/// The effort list's Speed and Harness sections and Ruflo's chip, as the
/// preview approved for the iPhone draws them. Names are made up.
@MainActor
final class RouteSpeedPickersTests: XCTestCase {
    typealias Line = PickerContent.Line

    /// Codex once, with Fast; Claude two ways, without.
    private let config = """
    {"config": {
        "defaults": {"providerId": "claude", "modelId": "anthropic/sonnet-5"},
        "models": {
            "openai/sol": {"name": "GPT Sol", "efforts": ["low", "high"], "defaultEffort": "high", "serviceTiers": ["priority"],
                "serviceTierOptions": [{"id": null, "label": "Regular"}, {"id": "priority", "label": "Fast"}]},
            "anthropic/opus-5": {"name": "Opus 5", "efforts": ["high", "max"], "defaultEffort": "high", "serviceTiers": []},
            "anthropic/sonnet-5": {"name": "Sonnet 5", "efforts": ["medium", "high"], "defaultEffort": "high", "serviceTiers": []}
        },
        "providers": {
            "codex": {"name": "Happy Agent · OpenAI", "type": "codex", "enabled": true, "models": [{"id": "openai/sol", "enabled": true}]},
            "claude": {"name": "Current CLI", "type": "claude", "enabled": true,
                "models": [{"id": "anthropic/opus-5", "enabled": true}, {"id": "anthropic/sonnet-5", "enabled": true}]},
            "claude-work": {"name": "Work", "type": "claude", "enabled": true, "models": [{"id": "anthropic/opus-5", "enabled": true}]}
        }
    }}
    """

    private var catalog: ModelCatalog { ModelCatalog(response: Data(config.utf8))! }

    private func mode(_ provider: String, _ model: String, tier: String? = nil) -> AgentWire.Mode {
        AgentWire.Mode(providerId: provider, modelId: model, effort: "high", serviceTier: tier, permissionMode: "auto")
    }

    private func options(_ lines: [Line]) -> [(key: String, label: String, checked: Bool, disabled: Bool, detail: String?)] {
        lines.compactMap { line in
            if case .option(let key, let label, let checked, let disabled, let gauge) = line { (key, label, checked, disabled, gauge?.text) } else { nil }
        }
    }

    private func headings(_ lines: [Line]) -> [String] {
        lines.compactMap { if case .heading(let title, nil, [], nil, _) = $0 { title } else { nil } }
    }

    /// With Fast offered elsewhere, a model on a route without it says so
    /// in a dimmed line that can't be picked; the chip doesn't change. Its
    /// service's routes follow under Harness, each with its speeds, and a
    /// pick there takes the route, as the accounts list does.
    func testTheEffortListSaysFastIsntHereAndListsTheHarnesses() {
        let catalog = catalog
        let menus = ModelMenus(catalog: catalog, selection: mode("claude", "anthropic/sonnet-5"))
        let content = ModelPickers.effortContent(menus)
        XCTAssertEqual(content.label, "Select effort, speed and harness")
        XCTAssertEqual(headings(content.lines), ["Effort", "Harness"])
        XCTAssertEqual(content.lines.filter { $0 == .separator }.count, 2)
        let lines = options(content.lines)
        XCTAssertEqual(lines.map(\.label), ["Medium", "High", "Speed · Standard", "Current CLI", "Work"])
        let dimmed = lines[2]
        XCTAssertTrue(dimmed.disabled)
        XCTAssertFalse(dimmed.checked)
        XCTAssertEqual(dimmed.detail, "Fast isn't offered here")
        XCTAssertNil(ModelPickers.pick(dimmed.key, menus: menus, catalog: catalog), "the dimmed line is no choice")
        XCTAssertEqual(ModelPickers.chips(menus).effort, "High", "the chip is as it was")
        XCTAssertEqual(lines[3...].map(\.detail), ["Standard", "Standard"])
        XCTAssertEqual(lines[3...].map(\.checked), [true, false])
        XCTAssertEqual(content.selected, 2, "it opens on the effort")
        XCTAssertEqual(content.maxWidth, PickerMetrics.harnessMaxWidth)
        // Work has no Sonnet: it switches onto its own model, the effort kept.
        let work = ModelPickers.pick(lines[4].key, menus: menus, catalog: catalog)
        XCTAssertEqual(work?.providerId, "claude-work")
        XCTAssertEqual(work?.modelId, "anthropic/opus-5")
        XCTAssertEqual(work?.effort, "high")
        // On Sol, with Fast of its own: Speed, and one route is no Harness.
        let sol = ModelPickers.effortContent(ModelMenus(catalog: catalog, selection: mode("codex", "openai/sol", tier: "priority")))
        XCTAssertEqual(headings(sol.lines), ["Effort", "Speed"])
        XCTAssertEqual(options(sol.lines).map(\.label), ["Low", "High", "Standard", "Fast"])
        XCTAssertEqual(options(sol.lines).filter(\.checked).map(\.label), ["High", "Fast"])
    }

    /// A harness that can't keep Fast takes the conversation back to
    /// Standard, and the list says so at its top.
    func testAHarnessWithoutFastGoesBackToStandardWithANotice() throws {
        let config = """
        {"config": {
            "defaults": {"providerId": "agent", "modelId": "openai/sol"},
            "models": {"openai/sol": {"name": "GPT Sol", "efforts": ["high"], "defaultEffort": "high", "serviceTiers": ["priority"],
                "serviceTierOptions": [{"id": null, "label": "Regular"}, {"id": "priority", "label": "Fast"}]}},
            "providers": {
                "agent": {"name": "Happy Agent · OpenAI", "type": "codex", "enabled": true, "models": [{"id": "openai/sol", "enabled": true}]},
                "slow": {"name": "Codex Slow", "type": "codex", "enabled": true, "models": [{"id": "openai/sol", "enabled": true, "serviceTiers": [],
                    "serviceTierOptions": [{"id": null, "label": "Regular"}]}]}
            }
        }}
        """
        let catalog = try XCTUnwrap(ModelCatalog(response: Data(config.utf8)))
        let fast = ModelMenus(catalog: catalog, selection: mode("agent", "openai/sol", tier: "priority"))
        let routes = options(ModelPickers.effortContent(fast).lines).filter { $0.key.hasPrefix("provider\t") }
        XCTAssertEqual(routes.map(\.label), ["Happy Agent · OpenAI", "Codex Slow"])
        XCTAssertEqual(routes.map(\.detail), ["Standard · Fast", "Standard"])
        let next = try XCTUnwrap(ModelPickers.pick(ModelPickers.key(.provider, "slow"), menus: fast, catalog: catalog))
        XCTAssertNil(next.serviceTier)
        let notice = ModelPickers.lostSpeed(fast, route: "Codex Slow", next: next)
        XCTAssertEqual(notice, "Fast isn't offered on Codex Slow. Using Standard.")
        let content = ModelPickers.effortContent(ModelMenus(catalog: catalog, selection: next), notice: notice)
        XCTAssertEqual(content.lines.first, .notice("Fast isn't offered on Codex Slow. Using Standard.", warning: true))
        XCTAssertEqual(ModelPickers.chips(ModelMenus(catalog: catalog, selection: next)).effort, "High")
        // A route that keeps the speed, or one taken from Standard, says nothing.
        XCTAssertNil(ModelPickers.lostSpeed(fast, route: "Happy Agent · OpenAI", next: fast.selection))
        let standard = ModelMenus(catalog: catalog, selection: mode("agent", "openai/sol"))
        XCTAssertNil(ModelPickers.lostSpeed(standard, route: "Codex Slow", next: next))
    }

    /// Ruflo's list: Off, checked, and an On that can't be picked, saying
    /// why; the main switch wins. No pick of it touches the mode.
    func testRufloIsOffAndSaysWhyOnCantBePicked() {
        let menus = ModelMenus(catalog: catalog, selection: mode("claude", "anthropic/sonnet-5"))
        let off = ModelPickers.rufloContent(RufloSettings())
        XCTAssertEqual(off.id, "picker-ruflo")
        XCTAssertEqual(off.lines.first, .heading(service: "Ruflo for this conversation", account: nil, gauges: [], opens: nil, label: "Ruflo for this conversation"))
        let lines = options(off.lines)
        XCTAssertEqual(lines.map(\.label), ["Off", "On"])
        XCTAssertEqual(lines.map(\.checked), [true, false])
        XCTAssertEqual(lines.map(\.disabled), [false, true])
        XCTAssertEqual(lines[1].detail, "turned off in Settings")
        XCTAssertEqual(off.lines.last, .notice("Ruflo is an optional orchestration engine, not a model. It never changes model, effort, speed, or account.", warning: false))
        XCTAssertEqual(off.selected, 1)
        var enabled = RufloSettings()
        enabled.enabled = true
        let on = options(ModelPickers.rufloContent(enabled).lines)[1]
        XCTAssertTrue(on.disabled, "there is no Ruflo to run: On is never offered")
        XCTAssertEqual(on.detail, "not available on this computer")
        XCTAssertNil(ModelPickers.pick(lines[0].key, menus: menus, catalog: catalog))
        XCTAssertNil(ModelPickers.pick(on.key, menus: menus, catalog: catalog))
    }

    /// The chip: "Ruflo · Off", quiet in its capsule, opening its list;
    /// none where the owner gives no settings.
    func testRufloChip() {
        let menus = ModelMenus(catalog: catalog, selection: mode("claude", "anthropic/sonnet-5"))
        let card = AgentInputCardView(configuration: AgentInputCardConfiguration(placeholder: "Message"))
        ModelPickers.configure(card, menus: menus, ruflo: RufloSettings())
        XCTAssertEqual(card.configuration.ruflo?.content, .label("Ruflo · Off"))
        XCTAssertEqual(card.configuration.ruflo?.accessibilityLabel, "Ruflo: Off")
        XCTAssertEqual(card.configuration.ruflo?.capsule, true)
        XCTAssertEqual(card.configuration.ruflo?.opensPicker, true)
        // The model chip says what it said.
        XCTAssertEqual(card.configuration.model?.content, .label("Sonnet 5"))
        card.frame = CGRect(x: 0, y: 0, width: 377, height: 200)
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 393, height: 852))
        window.addSubview(card)
        card.layoutIfNeeded()
        let ruflo = card.chipFrame(.ruflo, in: card)
        let model = card.chipFrame(.model, in: card)
        XCTAssertNotNil(ruflo)
        if let ruflo, let model { XCTAssertLessThanOrEqual(ruflo.maxX, model.minX, "Ruflo stands before the model") }
        ModelPickers.configure(card, menus: menus)
        XCTAssertNil(card.configuration.ruflo)
    }
}
#endif
