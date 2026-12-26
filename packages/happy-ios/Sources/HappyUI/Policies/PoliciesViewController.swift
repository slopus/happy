#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// Settings › Policies on a Happy Cloud server, read-only: every access
/// policy by its description, under the server's categories in the
/// server's order, those that deny or are off marked, and last the ones
/// the server ignores with why. A row opens the policy.
final class PoliciesViewController: PolicyCardsViewController<PolicyList>, AnalyticsPlaced {
    var analyticsScreen: AnalyticsEvent.Screen? { .settingsPolicies }

    init(session: Session) {
        let client = session.client
        super.init(session: session, title: Strings.Policies.title, resource: ServerResource(
            engine: session.engine, resource: "policies", prefixes: PolicyList.events, fetch: { try await client.accessPolicies() }, decode: { PolicyAnswer.read($0) }
        ), rows: Self.rows)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "policies"
        navigationItem.rightBarButtonItem = SettingsLinks.shareItem(.policy, title: Strings.Policies.title, session: session, from: self)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        placeAppeared(analyticsScreen)
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        placeWillDisappear()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        placeDisappeared(analyticsScreen)
    }

    nonisolated static func rows(_ input: PolicyCardsInput<PolicyList>) -> [CardItem] {
        var cards = PolicyCards(input)
        guard let list = cards.value(input, missing: input.words.unavailable) else { return cards.items }
        let sections = list.sections
        if sections.isEmpty { cards.page("empty", input.words.empty, scene: .wand) }
        for section in sections {
            cards.heading(section.id, section.title ?? input.words.ignored)
            cards.policies(section.policies)
        }
        return cards.items
    }

    override func open(_ id: String) {
        guard let shown, let policy = (shown.policies + shown.ignored).first(where: { PolicyCards.rowId($0) == id }) else { return }
        openPolicy(policy, categories: shown.categories)
    }
}

/// What applies to one installation of a plugin, from its page: its tools,
/// which the bar's search narrows, then the policies, whatever is typed. A
/// tool opens what happens when it is used. A server that can't check
/// tools lists none: the policies alone, and nothing to search.
final class PluginPoliciesViewController: PolicyCardsViewController<ApplicablePolicies>, UISearchResultsUpdating {
    private let installationId: String
    private let search = UISearchController(searchResultsController: nil)

    init(session: Session, installationId: String, name: String) {
        self.installationId = installationId
        super.init(session: session, title: name, resource: PluginPolicies.resource(session, installation: installationId), rows: Self.rows)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "plugin-policies"
        navigationItem.hidesSearchBarWhenScrolling = false
        navigationItem.preferredSearchBarPlacement = .stacked
        if #available(iOS 26.0, *) { navigationItem.searchBarPlacementAllowsToolbarIntegration = false }
        definesPresentationContext = true
        search.searchResultsUpdater = self
        search.obscuresBackgroundDuringPresentation = false
        // The field stays where it is, and the rows with it.
        search.hidesNavigationBarDuringPresentation = false
        search.searchBar.placeholder = Strings.Policies.searchTools
        search.searchBar.autocapitalizationType = .none
        search.searchBar.searchTextField.accessibilityIdentifier = "plugin-policies-search"
        searchController = search
        navigationItem.searchController = search
    }

    /// The field is there from the start, so nothing moves as the tools
    /// come, and goes where there are none.
    override func showed() {
        let searches = answered ? shown?.tools.isEmpty == false : true
        guard searches != (navigationItem.searchController != nil) else { return }
        navigationItem.searchController = searches ? search : nil
        // The bar keeps the field's room until it is laid out again.
        guard let bar = navigationController?.navigationBar else { return }
        bar.setNeedsLayout()
        navigationController?.view.setNeedsLayout()
        navigationController?.view.layoutIfNeeded()
        view.setNeedsLayout()
    }

    func updateSearchResults(for searchController: UISearchController) { updateInput() }

    nonisolated static func rows(_ input: PolicyCardsInput<ApplicablePolicies>) -> [CardItem] {
        var cards = PolicyCards(input)
        guard let value = cards.value(input, missing: input.words.hidden) else { return cards.items }
        if !value.tools.isEmpty {
            cards.heading("tools", input.words.tools)
            let tools = value.tools(matching: input.query)
            if tools.isEmpty { cards.note("none", input.words.noTools) }
            cards.tools(tools)
        }
        PluginPolicies.applying(value, to: &cards)
        return cards.items
    }

    override func open(_ id: String) {
        guard let shown else { return }
        if let policy = shown.policies.first(where: { PolicyCards.rowId($0.policy) == id })?.policy { return openPolicy(policy, categories: shown.categories) }
        guard let tool = shown.tools.first(where: { PolicyCards.rowId($0) == id }) else { return }
        navigationController?.pushViewController(ToolPoliciesViewController(session: session, installationId: installationId, tool: tool.name), animated: true)
    }
}

/// Whether the reader's agents may use one tool of an installation, as the
/// server decides it, then the policies that apply to it.
final class ToolPoliciesViewController: PolicyCardsViewController<ApplicablePolicies> {
    init(session: Session, installationId: String, tool: String) {
        super.init(session: session, title: tool, resource: PluginPolicies.resource(session, installation: installationId, tool: tool), rows: Self.rows)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "tool-policies"
    }

    nonisolated static func rows(_ input: PolicyCardsInput<ApplicablePolicies>) -> [CardItem] {
        var cards = PolicyCards(input)
        guard let value = cards.value(input, missing: input.words.hidden) else { return cards.items }
        if !value.outcomes.isEmpty {
            cards.heading("outcomes", input.words.outcomes)
            cards.outcomes(value.outcomes)
        }
        PluginPolicies.applying(value, to: &cards)
        return cards.items
    }

    override func open(_ id: String) {
        guard let shown, let policy = shown.policies.first(where: { PolicyCards.rowId($0.policy) == id })?.policy else { return }
        openPolicy(policy, categories: shown.categories)
    }
}

private enum PluginPolicies {
    /// Kept on the phone by installation and tool, and read again when the
    /// policies, the plugins or the person's teams change.
    @MainActor static func resource(_ session: Session, installation: String, tool: String? = nil) -> ServerResource<PolicyAnswer<ApplicablePolicies>> {
        let client = session.client
        return ServerResource(engine: session.engine, resource: "policies:plugin:\(installation)" + (tool.map { ":\($0)" } ?? ""),
                              prefixes: PolicyList.events + PluginCatalog.refreshEvents,
                              fetch: { try await client.applicablePolicies(installation: installation, tool: tool) }, decode: { PolicyAnswer.read($0) })
    }

    nonisolated static func applying(_ value: ApplicablePolicies, to cards: inout PolicyCards) {
        cards.heading("applying", cards.words.applying)
        if value.policies.isEmpty { cards.note("noneApply", cards.words.noneApply) }
        cards.applying(value.policies)
    }
}
#endif
