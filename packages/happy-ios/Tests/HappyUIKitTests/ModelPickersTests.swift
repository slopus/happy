#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
@testable import HappyUI
import XCTest

/// The model control's lists as desktop's ComposerModelControl draws them,
/// and what each pick in them makes the mode.
@MainActor
final class ModelPickersTests: XCTestCase {
    typealias Line = PickerContent.Line
    private let config = """
    {"config": {
        "defaults": {"providerId": "claude", "modelId": "anthropic/sonnet-5", "effort": "low", "permissionMode": "auto"},
        "models": {
            "openai/sol": {"name": "GPT Sol", "efforts": ["low", "medium", "high"], "defaultEffort": "medium", "serviceTiers": []},
            "anthropic/opus-5": {"name": "Opus 5 1M", "efforts": ["low", "medium", "high", "max"], "defaultEffort": "medium", "serviceTiers": []},
            "anthropic/sonnet-5": {"name": "Sonnet 5", "efforts": ["low", "medium", "high"], "defaultEffort": "high", "serviceTiers": []}
        },
        "providers": {
            "codex": {"type": "codex", "enabled": true, "models": [{"id": "openai/sol", "enabled": true}],
                "group": {"id": "subscription:chatgpt", "name": "ChatGPT", "kind": "subscription"}},
            "claude": {"name": "Current CLI", "type": "claude", "enabled": true,
                "models": [{"id": "anthropic/opus-5", "enabled": true}, {"id": "anthropic/sonnet-5", "enabled": true}],
                "group": {"id": "subscription:claude", "name": "Claude", "kind": "subscription"}},
            "claude-work": {"name": "Work", "type": "claude", "enabled": true, "models": [{"id": "anthropic/opus-5", "enabled": true}],
                "group": {"id": "subscription:claude", "name": "Claude", "kind": "subscription"}}
        }
    }}
    """

    private var catalog: ModelCatalog { ModelCatalog(response: Data(config.utf8))! }
    private let mode = AgentWire.Mode(providerId: "claude", modelId: "anthropic/sonnet-5", effort: "high", serviceTier: nil, permissionMode: "auto")
    private var menus: ModelMenus { ModelMenus(catalog: catalog, selection: mode) }

    private func options(_ lines: [Line]) -> [(key: String, label: String, checked: Bool)] {
        lines.compactMap { line in
            if case .option(let key, let label, _, let checked, _, _, _) = line { (key, label, checked) } else { nil }
        }
    }

    /// Each group under its heading, named as the server names it, which
    /// opens its accounts and names the one it lists only when there is a
    /// choice of them; a hairline between; the selected model checked and
    /// opened on; nothing under the list.
    func testTheModelListIsEachServiceUnderItsHeading() {
        let content = ModelPickers.modelContent(menus, usage: [:])
        let headings: [(String, String?, String?)] = content.lines.compactMap { line in
            if case .heading(let service, let account, _, let opens, _, _) = line { (service, account, opens) } else { nil }
        }
        XCTAssertEqual(headings.map(\.0), ["ChatGPT", "Claude"])
        XCTAssertEqual(headings.map(\.1), [nil, "Current CLI"])
        XCTAssertEqual(headings.map(\.2), ["subscription:chatgpt", "subscription:claude"], "a heading opens its group's accounts")
        XCTAssertEqual(content.lines.filter { $0 == .separator }.count, 1)
        XCTAssertEqual(options(content.lines).map(\.label), ["GPT Sol", "Opus 5 1M", "Sonnet 5"])
        XCTAssertEqual(options(content.lines).filter(\.checked).map(\.label), ["Sonnet 5"])
        XCTAssertEqual(content.selected, content.lines.lastIndex { if case .option(_, "Sonnet 5", _, _, _, _, _) = $0 { true } else { false } })
        XCTAssertEqual(content.footer, [], "no benchmarks link under the models")
        XCTAssertEqual(ModelPickers.listedAccounts(menus), ["codex", "claude", "claude-work"])
    }

    /// A team endpoint's model says the exact name it is sent as, on a
    /// taller line; every other model is one line as before.
    func testATeamEndpointsModelSaysTheNameItIsSentAs() throws {
        let river = """
        {"config": {
            "defaults": {"providerId": "river-ai", "modelId": "river-ai/moonshotai/Kimi-K3.1-Pro", "permissionMode": "auto"},
            "models": {
                "river-ai/moonshotai/Kimi-K3.1-Pro": {"name": "Kimi K3.1 Pro", "efforts": ["medium"], "wire": "moonshotai/Kimi-K3.1-Pro"},
                "anthropic/opus-5": {"name": "Opus 5 1M", "efforts": ["medium"]}
            },
            "providers": {
                "river-ai": {"name": "River AI", "type": "openai_compatible", "enabled": true,
                    "models": [{"id": "river-ai/moonshotai/Kimi-K3.1-Pro", "enabled": true, "wire": "moonshotai/Kimi-K3.1-Pro"}]},
                "claude": {"type": "claude", "enabled": true, "models": [{"id": "anthropic/opus-5", "enabled": true}]}
            }
        }}
        """
        let catalog = try XCTUnwrap(ModelCatalog(response: Data(river.utf8)))
        let content = ModelPickers.modelContent(ModelMenus(catalog: catalog, selection: catalog.defaultMode()), usage: [:])
        let details: [String: String?] = Dictionary(uniqueKeysWithValues: content.lines.compactMap { line in
            if case .option(_, let label, let detail, _, _, _, _) = line { (label, detail) } else { nil }
        })
        XCTAssertEqual(details["Kimi K3.1 Pro"], .some("Sent as moonshotai/Kimi-K3.1-Pro"))
        XCTAssertEqual(details["Opus 5 1M"], .some(nil))
        let kimi = try XCTUnwrap(content.lines.first { if case .option(_, "Kimi K3.1 Pro", _, _, _, _, _) = $0 { true } else { false } })
        XCTAssertEqual(PickerType.item(kimi, width: 250), .detailedRow)
        let view = PickerLineView(kimi)
        XCTAssertTrue(view.accessibilityLabel?.contains("Sent as moonshotai/Kimi-K3.1-Pro") == true)
    }

    func testPersistentFollowsTheAccountsEffortMenu() throws {
        let config = """
        {"config": {
            "defaults": {"providerId":"codex","modelId":"openai/gpt-6.3-astra"},
            "models": {"openai/gpt-6.3-astra":{"name":"GPT-6.3 Astra","efforts":["medium","high","persistent"],"defaultEffort":"high"}},
            "providers": {
                "codex":{"type":"codex","enabled":true,"models":[{"id":"openai/gpt-6.3-astra","enabled":true}]},
                "work":{"type":"codex","enabled":true,"models":[{"id":"openai/gpt-6.3-astra","enabled":true,"efforts":["high"]}]}
            }
        }}
        """
        let catalog = try XCTUnwrap(ModelCatalog(response: Data(config.utf8)))
        let menus = ModelMenus(catalog: catalog, selection: catalog.defaultMode())
        let choices = options(ModelPickers.effortContent(menus).lines)
        XCTAssertEqual(choices.filter(\.checked).map(\.label), ["High"])
        let key = try XCTUnwrap(choices.first { $0.label == "Persistent" }?.key)
        let picked = try XCTUnwrap(ModelPickers.pick(key, menus: menus, catalog: catalog))
        let wire = try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(picked))
        XCTAssertEqual(wire["effort"], .string("persistent"))
        let restored = ModelPreferences(ModelPreferences().started(picked).values)
        XCTAssertEqual(restored.memory.first?.effort, "persistent")
        XCTAssertEqual(catalog.startMode(restored), picked)
        let active = ModelMenus(catalog: catalog, selection: picked)
        XCTAssertEqual(ModelPickers.chips(active).effort, "Persistent")
        let switched = try XCTUnwrap(ModelPickers.pick("provider\twork", menus: active, catalog: catalog))
        XCTAssertEqual(switched.effort, "high")
        var stale = picked
        stale.providerId = "work"
        XCTAssertEqual(catalog.reconcileEffort(stale), switched)
        let restricted = ModelMenus(catalog: catalog, selection: stale)
        XCTAssertEqual(options(ModelPickers.effortContent(restricted).lines).map(\.label), ["High"])
        XCTAssertNil(ModelPickers.pick(key, menus: restricted, catalog: catalog))
    }

    /// The effort chip's own list: the model's efforts, the current one checked.
    func testTheEffortListIsTheModelsOwn() {
        let content = ModelPickers.effortContent(menus)
        XCTAssertEqual(options(content.lines).map(\.label), ["Low", "Medium", "High"])
        XCTAssertEqual(options(content.lines).filter(\.checked).map(\.label), ["High"])
        XCTAssertEqual(content.selected, 2)
    }

    /// A model with a choice of speed lists its speeds under the efforts,
    /// each under its heading; a pick sets the tier, the default as null.
    /// A speed other than the default follows the effort on its chip.
    func testTheEffortListOffersTheModelsSpeeds() {
        let config = self.config.replacingOccurrences(
            of: #""GPT Sol", "efforts": ["low", "medium", "high"], "defaultEffort": "medium", "serviceTiers": []"#,
            with: #""GPT Sol", "efforts": ["low", "medium", "high"], "defaultEffort": "medium", "serviceTiers": ["priority", "ultrafast"], "serviceTierOptions": [{"id": null, "label": "Regular"}, {"id": "priority", "label": "Fast"}, {"id": "ultrafast", "label": "Ultrafast"}]"#
        )
        let catalog = ModelCatalog(response: Data(config.utf8))!
        var sol = AgentWire.Mode(providerId: "codex", modelId: "openai/sol", effort: "high", serviceTier: nil, permissionMode: "auto")
        let menus = ModelMenus(catalog: catalog, selection: sol)
        let content = ModelPickers.effortContent(menus)
        XCTAssertEqual(content.label, "Select effort and speed")
        let headings: [String] = content.lines.compactMap { if case .heading(let title, nil, [], nil, _, nil) = $0 { title } else { nil } }
        XCTAssertEqual(headings, ["Effort", "Speed"])
        XCTAssertEqual(content.lines.filter { $0 == .separator }.count, 1)
        XCTAssertEqual(options(content.lines).map(\.label), ["Low", "Medium", "High", "Regular", "Fast", "Ultrafast"])
        XCTAssertEqual(options(content.lines).filter(\.checked).map(\.label), ["High", "Regular"])
        XCTAssertEqual(content.selected, 3, "it opens on the effort")
        XCTAssertEqual(ModelPickers.chips(menus).effort, "High")
        let fast = options(content.lines).first { $0.label == "Fast" }!
        let picked = ModelPickers.pick(fast.key, menus: menus, catalog: catalog)
        XCTAssertEqual(picked?.serviceTier, "priority")
        XCTAssertEqual(picked?.effort, "high")
        sol.serviceTier = "priority"
        let onFast = ModelMenus(catalog: catalog, selection: sol)
        XCTAssertEqual(ModelPickers.chips(onFast).effort, "High · Fast")
        let regular = options(ModelPickers.effortContent(onFast).lines).first { $0.label == "Regular" }!
        XCTAssertEqual(ModelPickers.pick(regular.key, menus: onFast, catalog: catalog)?.serviceTier, .some(nil))
        // Ultrafast is its own choice, sent as the computer names it.
        let ultrafast = options(ModelPickers.effortContent(onFast).lines).first { $0.label == "Ultrafast" }!
        XCTAssertEqual(ModelPickers.pick(ultrafast.key, menus: onFast, catalog: catalog)?.serviceTier, "ultrafast")
        XCTAssertNil(ModelPickers.pick("speed\tturbo", menus: onFast, catalog: catalog), "a speed the model doesn't offer")
        // A model without one lists its efforts alone, as before.
        let sonnet = ModelPickers.effortContent(self.menus)
        XCTAssertEqual(sonnet.label, "Select effort")
        XCTAssertFalse(sonnet.lines.contains { if case .heading = $0 { true } else { false } })
        XCTAssertNil(ModelPickers.pick("speed\t", menus: self.menus, catalog: catalog))
    }

    /// A service's accounts, the one it lists checked, with what is left of
    /// its week; that account's windows under them.
    func testAServicesAccountsWithTheirUsage() {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let usage = AccountUsage.project(.object(["providers": .array([.object([
            "providerId": .string("claude-work"),
            "refreshedAt": .number((now.timeIntervalSince1970 - 120) * 1000),
            "usage": .object(["windows": .object(["weekly": .object(["usedPercent": .number(37)])])]),
        ])])]))
        let claude = menus.services.first { $0.id == "subscription:claude" }!
        let content = ModelPickers.accountsContent(claude, menus: menus, usage: usage, now: now)
        XCTAssertEqual(options(content.lines).map(\.label), ["Current CLI", "Work"])
        XCTAssertEqual(options(content.lines).filter(\.checked).map(\.label), ["Current CLI"])
        guard case .option(_, _, _, _, _, let gauge, _) = content.lines[1] else { return XCTFail() }
        XCTAssertEqual(gauge?.text, "63%")
        XCTAssertEqual(content.lines[2], .separator)
        // The checked account has no reading: its usage is unknown.
        XCTAssertEqual(content.lines[3], .windows([.init(label: "Usage unknown")]))
        XCTAssertEqual(ModelPickers.details(usage["claude-work"], now: now).map(\.label), ["Week", "Updated 2 min ago"])
    }

    /// On Happy Cloud, as desktop: a connection alone in its section is
    /// headed "Any account" or its pinned account, never its own name again,
    /// and lists "Any account" with its accounts a step in under it, each a
    /// choice, under the fallback note. Without a group from the server, a
    /// connection is a section of its own, under its own name.
    func testACloudConnectionsAccountsSitUnderIt() {
        let cloud = catalog.connections([
            CloudProvider(id: "claude-code", name: "Claude Code", scope: .team, source: .tenant, vendors: ["claude-code"], models: ["anthropic/opus-5"]),
            CloudProvider(id: "codex", name: "ChatGPT", scope: .team, source: .tenant, vendors: ["codex"], models: ["openai/sol"]),
        ])
        let selection = AgentWire.Mode(providerId: "claude-code", modelId: "anthropic/opus-5", effort: "high", serviceTier: nil, permissionMode: "auto")
        let menus = ModelMenus(catalog: cloud, selection: selection)
        let pools = ["claude-code": [CloudProvider.Credential(id: "s", vendor: "claude-code", kind: "oauth", label: "Claude Code Steve"),
                                     CloudProvider.Credential(id: "a", vendor: "claude-code", kind: "oauth_token", label: "Claude Code Ada")]]
        let headings = ModelPickers.modelContent(menus, usage: [:], pools: pools, pinned: nil).lines.compactMap { line -> String? in
            if case .heading(let service, let account, _, _, _, _) = line { [service, account].compactMap { $0 }.joined(separator: " · ") } else { nil }
        }
        XCTAssertEqual(headings, ["Claude Code · Any account", "ChatGPT"], "a connection's own name is never said twice")
        let pinnedHeading = ModelPickers.modelContent(menus, usage: [:], pools: pools, pinned: "a").lines.first { if case .heading("Claude Code", _, _, _, _, _) = $0 { true } else { false } }
        guard case .heading(_, let named, _, _, _, _)? = pinnedHeading else { return XCTFail() }
        XCTAssertEqual(named, "Ada")

        let claude = menus.services.first { $0.id == "claude-code" }!
        let content = ModelPickers.accountsContent(claude, menus: menus, usage: [:], pools: pools, pinned: "a", pickable: true)
        XCTAssertEqual(content.lines[0], .note("Falls back to another account if refused"))
        guard case .option(let key, let label, _, let checked, _, _, _) = content.lines[1] else { return XCTFail() }
        XCTAssertEqual(key, ModelPickers.key(.provider, "claude-code"))
        XCTAssertEqual(label, "Any account")
        XCTAssertFalse(checked)
        let members = content.lines.compactMap { line -> (key: String, label: String, checked: Bool, pickable: Bool)? in
            if case .member(let key, let label, let checked, _, let pickable, _) = line { (key, label, checked, pickable) } else { nil }
        }
        XCTAssertEqual(members.map { $0.label }, ["Steve", "Ada · Setup token"])
        XCTAssertEqual(members.map { $0.checked }, [false, true])
        XCTAssertEqual(members.map { $0.pickable }, [true, true])
        XCTAssertEqual(ModelPickers.member(key: members[1].key)?.pool, "claude-code")
        XCTAssertEqual(ModelPickers.member(key: members[1].key)?.credential, "a")
        XCTAssertEqual(content.selected, 3, "the list opens on the pinned account")
        // Not pinned, "Any account" is checked; without a way to pin, there is no choice and no note.
        let any = ModelPickers.accountsContent(claude, menus: menus, usage: [:], pools: pools)
        XCTAssertEqual(any.selected, 0)
        XCTAssertFalse(any.lines.contains { if case .member(_, _, _, _, true, _) = $0 { true } else { false } })
        XCTAssertFalse(any.lines.contains { if case .note = $0 { true } else { false } })
    }

    func testEachPickIsTheModeItNames() {
        let models = options(ModelPickers.modelContent(menus, usage: [:]).lines)
        let opus = models.first { $0.label == "Opus 5 1M" }!
        let picked = ModelPickers.pick(opus.key, menus: menus, catalog: catalog)
        XCTAssertEqual(picked?.modelId, "anthropic/opus-5")
        XCTAssertEqual(picked?.effort, "medium", "a new model starts on its own default effort")
        let claude = menus.services.first { $0.id == "subscription:claude" }!
        let work = options(ModelPickers.accountsContent(claude, menus: menus, usage: [:]).lines).first { $0.label == "Work" }!
        XCTAssertEqual(ModelPickers.pick(work.key, menus: menus, catalog: catalog)?.providerId, "claude-work")
        let low = options(ModelPickers.effortContent(menus).lines)[0]
        XCTAssertEqual(ModelPickers.pick(low.key, menus: menus, catalog: catalog)?.effort, "low")
        XCTAssertEqual(ModelPickers.permissionMenu(menus).sections[0].options.map(\.label), ["Auto", "Full access"])
        let full = ModelPickers.permissionMenu(menus).sections[0].options.first { $0.label == "Full access" }!
        XCTAssertEqual(ModelPickers.pick(full.key, menus: menus, catalog: catalog)?.permissionMode, "full_access")
        for key in ["benchmarks", "model\tnot-a-pair", "permission\tanything", "permission\tread_only", "permission\tworkspace_write", "nonsense"] {
            XCTAssertNil(ModelPickers.pick(key, menus: menus, catalog: catalog), key)
        }
    }

    func testTheNoticeComesBeforeAModelTheListsDontOffer() {
        let hidden = AgentWire.Mode(providerId: "gone", modelId: "anthropic/sonnet-5", effort: "high", serviceTier: nil, permissionMode: "auto")
        let menus = ModelMenus(catalog: catalog, selection: hidden)
        let lines = ModelPickers.modelContent(menus, usage: [:]).lines
        guard case .notice = lines[0] else { return XCTFail("the notice isn't first") }
        XCTAssertEqual(lines[1], .separator)
        guard case .heading(_, _, _, nil, _, _) = lines[2], case .option(_, "Sonnet 5", _, true, true, _, _) = lines[3] else {
            return XCTFail("the model the lists don't offer isn't right under it")
        }
    }

    /// Opened, a long list's picked line is in view from the first frame.
    func testThePanelOpensOnThePickedLine() {
        let card = AgentInputCardView(configuration: AgentInputCardConfiguration(placeholder: ""))
        let host = UIView(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        let window = UIWindow(frame: host.frame)
        window.addSubview(host)
        card.frame = CGRect(x: 8, y: 300, width: 386, height: 100)
        host.addSubview(card)
        let ids = (0..<30).map { "m\($0)" }
        let models = ids.map { "\"\($0)\": {\"name\": \"Model \($0)\", \"efforts\": [\"low\"], \"defaultEffort\": \"low\", \"serviceTiers\": []}" }.joined(separator: ",")
        let enabled = ids.map { "{\"id\": \"\($0)\", \"enabled\": true}" }.joined(separator: ",")
        let long = "{\"config\": {\"defaults\": {\"providerId\": \"claude\", \"modelId\": \"m0\", \"effort\": \"low\", \"permissionMode\": \"auto\"}, \"models\": {\(models)}, \"providers\": {\"claude\": {\"name\": \"Current CLI\", \"type\": \"claude\", \"enabled\": true, \"models\": [\(enabled)]}}}}"
        let many = ModelMenus(
            catalog: ModelCatalog(response: Data(long.utf8))!,
            selection: AgentWire.Mode(providerId: "claude", modelId: "m24", effort: "low", serviceTier: nil, permissionMode: "auto")
        )
        let presenter = PickerPresenter(list: .model, card: card, menus: many, usage: [:]) { _ in }
        presenter.show(in: host)
        let panel = host.subviews.compactMap { $0 as? PickerOverlay }.first!.panels[0]
        let picked = panel.scrollView.subviews.compactMap { $0 as? PickerLineView }.first { $0.accessibilityIdentifier == "picker-row:model\tclaude\nm24" }!
        let shown = CGRect(origin: panel.scrollView.contentOffset, size: panel.scrollView.bounds.size)
        XCTAssertGreaterThan(panel.scrollView.contentOffset.y, 0)
        XCTAssertTrue(shown.contains(picked.frame), "\(picked.frame) not in \(shown)")
        XCTAssertEqual(panel.scrollView.contentOffset.y, panel.layout?.initialOffset)
        // Redrawn the same, its lines stay the ones a finger may be on.
        presenter.follow()
        presenter.update(menus: many, usage: [:])
        XCTAssertTrue(picked.superview === panel.scrollView, "a redraw made the lines again")
        presenter.close(animated: false)
    }

    /// A heading stacks its service's accounts over the list in place; an
    /// account picked switches and leaves the list up; a model picked closes.
    func testAHeadingStacksItsAccounts() {
        let card = AgentInputCardView(configuration: AgentInputCardConfiguration(placeholder: ""))
        let host = UIView(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        let window = UIWindow(frame: host.frame)
        window.addSubview(host)
        card.frame = CGRect(x: 8, y: 700, width: 386, height: 100)
        host.addSubview(card)
        ModelPickers.configure(card, menus: menus)
        card.layoutIfNeeded()
        var picks: [String] = []
        let presenter = PickerPresenter(list: .model, card: card, menus: menus, usage: [:]) { picks.append($0) }
        presenter.show(in: host)
        let overlay = host.subviews.compactMap { $0 as? PickerOverlay }.first!
        func line(_ id: String, in panel: Int) -> PickerLineView? {
            overlay.panels[panel].scrollView.subviews.compactMap { $0 as? PickerLineView }.first { $0.accessibilityIdentifier == id }
        }
        line("picker-heading:claude", in: 0)!.sendActions(for: .touchUpInside)
        XCTAssertEqual(overlay.panels.count, 2)
        // Bottoms level; wider than the room left of the list's trailing
        // edge, the accounts keep the screen's margin.
        let (list, stacked) = (overlay.panels[0].frame, overlay.panels[1].frame)
        XCTAssertEqual(stacked.maxY, list.maxY, accuracy: 0.5)
        XCTAssertEqual(stacked.minX, max(PickerMetrics.margin, list.maxX - stacked.width), accuracy: 0.5)
        line("picker-row:provider\tclaude-work", in: 1)!.sendActions(for: .touchUpInside)
        XCTAssertEqual(picks, ["provider\tclaude-work"])
        XCTAssertEqual(overlay.panels.count, 1, "an account left the accounts up")
        XCTAssertTrue(presenter.isOpen, "an account closed the list")
        line("picker-row:model\tclaude\nanthropic/opus-5", in: 0)!.sendActions(for: .touchUpInside)
        XCTAssertEqual(picks.last, "model\tclaude\nanthropic/opus-5")
        XCTAssertTrue(overlay.panels.isEmpty, "a model left the list up")
    }
}
#endif
