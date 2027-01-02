#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// The ways into a Happy Cloud server's plugins.
@MainActor
enum PluginScreens {
    /// Opens one plugin's page on `session` from `controller`: a Gen UI
    /// `plugin` action, a plugins gate in onboarding, a row of the store.
    /// Pushed on the controller's navigation; presented in one of its own
    /// when it has none. `configure` opens its setup sheet over it once
    /// it shows; `installationId` opens that installation's.
    @discardableResult
    static func open(pluginId: String, session: Session, from controller: UIViewController, configure: Bool = false, installationId: String? = nil) -> PluginViewController {
        let page = PluginViewController(session: session, pluginId: pluginId)
        page.configuresOnAppear = configure || installationId != nil
        page.configureInstallationId = installationId
        if let navigation = controller.navigationController ?? (controller as? UINavigationController) {
            navigation.pushViewController(page, animated: true)
            return page
        }
        page.navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak page] _ in
            Analytics.shared.controlUsed(.close, on: .plugin)
            page?.dismiss(animated: true)
        })
        let navigation = UINavigationController(rootViewController: page)
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        controller.present(navigation, animated: true)
        return page
    }

    /// Whose a new installation is, asked where the plugin leaves it open
    /// and the person may make either: just theirs, or the team's, whose
    /// agents then all act as the account signed in with. `then` hears
    /// what to install as; nothing on Cancel.
    static func askWhose(_ plugin: Plugin, catalog: PluginCatalog, from controller: UIViewController, then: @escaping (Bool?) -> Void) {
        typealias Text = Strings.Plugins
        guard catalog.asksWhose(plugin) else { return then(catalog.installsPrivately(plugin)) }
        let choices = [(Text.justForMe, Text.justForMeSummary, true), (Text.forTheTeam, Text.forTheTeamSummary, false)]
        // The plugin's own default first.
        let ordered = plugin.sharing == .private ? choices : choices.reversed()
        let alert = UIAlertController(title: Text.whoFor, message: ordered.map { "\($0.0): \($0.1)" }.joined(separator: "\n\n"), preferredStyle: .alert)
        for (title, _, own) in ordered { alert.addAction(UIAlertAction(title: title, style: .default) { _ in then(own) }) }
        alert.addAction(UIAlertAction(title: Strings.Common.cancel, style: .cancel))
        controller.present(alert, animated: true)
    }
}

/// The Plugin Store, as the App Store lists apps: search in the bar, then
/// Discover / Installed / Made by your team, featured cards, and shelves
/// by category, each plugin a row with one pill (Install, Open,
/// Configure) and how many times it is installed. Installed plugins stay
/// on Discover: one may be installed again. Opened from home's Plugins row and Settings, on a Happy
/// Cloud server.
final class PluginsViewController: UIViewController, UISearchResultsUpdating, AnalyticsPlaced {
    var analyticsScreen: AnalyticsEvent.Screen? { .plugins }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        placeWillDisappear()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        placeDisappeared(analyticsScreen)
    }

    private let session: Session
    private var watch: Watch?
    private lazy var art = PluginArt(session: session) { [weak self] in self?.render() }
    private let scroll = UIScrollView()
    private let segments = UISegmentedControl(items: [Strings.Plugins.discover, Strings.Plugins.installed, Strings.Plugins.madeByTeam])
    private let featuredStrip = UIScrollView()
    private var cards: [PluginFeaturedCardView] = []
    private var shelfTitles: [UILabel] = []
    /// One row per shelf and plugin, by "shelf/plugin", kept while shown.
    private var rowViews: [String: PluginRowView] = [:]
    private let message = UILabel.store(StoreFonts.rowTagline, Palette.settingsSecondary, lines: 0)
    private var segment: PluginStoreSegment = .discover
    private var query = ""
    /// Plugins a write runs for: a spinner in their pill.
    private(set) var busy: Set<String> = []
    private(set) var shelves: [PluginShelf] = []
    private var featured: [Plugin] = []

    /// What each shelf shows, by its ID: for the tests.
    var shownShelves: [String: [String]] { Dictionary(uniqueKeysWithValues: shelves.map { ($0.id, $0.plugins.map(\.id)) }) }
    /// The custom plugins shown, by name: for the tests.
    var shownCustom: [String] { shelves.flatMap(\.custom).map(\.name) }
    /// The pill a plugin wears on the current tab, if listed.
    func shownAction(_ pluginId: String) -> PluginStoreAction? {
        guard let catalog = session.plugins.state.catalog, let plugin = catalog.plugin(pluginId),
              shelves.contains(where: { $0.plugins.contains { $0.id == pluginId } }) || featured.contains(where: { $0.id == pluginId }) else { return nil }
        return catalog.action(plugin, busy: busy.contains(pluginId))
    }

    init(session: Session) {
        self.session = session
        super.init(nibName: nil, bundle: nil)
        title = Strings.Plugins.title
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        sidebarVisited(.item("nav:plugins"), session: session)
        view.accessibilityIdentifier = "plugins"
        view.backgroundColor = UIColor(Palette.storeGround)
        navigationItem.largeTitleDisplayMode = .never
        let search = UISearchController(searchResultsController: nil)
        search.searchResultsUpdater = self
        search.obscuresBackgroundDuringPresentation = false
        search.searchBar.placeholder = Strings.Plugins.searchPlaceholder
        navigationItem.searchController = search
        navigationItem.hidesSearchBarWhenScrolling = false
        definesPresentationContext = true
        scroll.alwaysBounceVertical = true
        scroll.keyboardDismissMode = .onDrag
        view.addSubview(scroll)
        segments.selectedSegmentIndex = 0
        // "Made by your team" is longer than the others; equal thirds cut it off.
        segments.apportionsSegmentWidthsByContent = true
        segments.accessibilityIdentifier = "plugins-segments"
        segments.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            segment = PluginStoreSegment.allCases[max(0, segments.selectedSegmentIndex)]
            render()
        }, for: .valueChanged)
        featuredStrip.showsHorizontalScrollIndicator = false
        featuredStrip.decelerationRate = .fast
        message.textAlignment = .center
        message.isUserInteractionEnabled = true
        message.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(retry)))
        for view in [segments, featuredStrip, message] as [UIView] { scroll.addSubview(view) }
        watch = session.plugins.watch { [weak self] in self?.render() }
        render()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        session.plugins.load()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        placeAppeared(analyticsScreen)
    }

    func updateSearchResults(for searchController: UISearchController) {
        let text = searchController.searchBar.text ?? ""
        guard text != query else { return }
        query = text
        render()
    }

    /// Search for `text`, as typing it would: for the harness.
    func search(_ text: String) {
        navigationItem.searchController?.searchBar.text = text
        query = text
        render()
    }

    /// Shows tab `segment`, as a tap on it would.
    func show(_ segment: PluginStoreSegment) {
        self.segment = segment
        segments.selectedSegmentIndex = PluginStoreSegment.allCases.firstIndex(of: segment) ?? 0
        render()
    }

    @objc private func retry() {
        if case .failed = session.plugins.state { session.plugins.load() }
    }

    private func render() {
        guard isViewLoaded else { return }
        typealias Text = Strings.Plugins
        guard let catalog = session.plugins.state.catalog else {
            shelves = []
            featured = []
            message.text = session.plugins.state == .failed ? "\(Text.loadFailed) \(Text.tryAgain)." : Text.loading
            apply(catalog: nil)
            return
        }
        segments.setTitle(Text.discover, forSegmentAt: 0)
        segments.setTitle(Text.segment(Text.installed, count: catalog.installedCount), forSegmentAt: 1)
        segments.setTitle(Text.segment(Text.madeByTeam, count: catalog.teamCount), forSegmentAt: 2)
        shelves = catalog.shelves(segment, query: query)
        featured = segment == .discover && query.trimmingCharacters(in: .whitespaces).isEmpty ? catalog.featured : []
        message.text = !query.trimmingCharacters(in: .whitespaces).isEmpty ? Text.noResults
            : segment == .installed ? Text.nothingInstalledYet
            : segment == .team ? Text.nothingFromTeam
            : Text.noneOffered
        apply(catalog: catalog)
    }

    private func apply(catalog: PluginCatalog?) {
        let scale = traitCollection.displayScale
        // Cards.
        while cards.count < featured.count {
            let card = PluginFeaturedCardView()
            featuredStrip.addSubview(card)
            cards.append(card)
        }
        while cards.count > featured.count { cards.removeLast().removeFromSuperview() }
        if let catalog {
            for (card, plugin) in zip(cards, featured) {
                guard let feature = plugin.store?.featured else { continue }
                let width = PluginFeaturedCardLayout.strip(width: view.bounds.width, count: featured.count).cards.first?.width ?? view.bounds.width
                card.show(plugin, feature: feature, action: catalog.action(plugin, busy: busy.contains(plugin.id)),
                          picture: art.image(feature.image.still, points: max(width, PluginFeaturedCardLayout.Metrics.height * CGFloat(feature.image.aspect)), scale: scale),
                          icon: art.image(plugin.image, points: PluginFeaturedCardLayout.Metrics.barIcon, scale: scale))
                card.opened = { [weak self] in self?.open(plugin.id) }
                card.pill.tapped = { [weak self] in self?.act(plugin.id) }
            }
        }
        featuredStrip.isHidden = featured.isEmpty
        // Shelves.
        while shelfTitles.count < shelves.count {
            let label = UILabel.store(StoreFonts.shelfTitle, Palette.text)
            label.accessibilityTraits = .header
            scroll.addSubview(label)
            shelfTitles.append(label)
        }
        while shelfTitles.count > shelves.count { shelfTitles.removeLast().removeFromSuperview() }
        for (label, shelf) in zip(shelfTitles, shelves) { label.text = shelf.title }
        var kept: Set<String> = []
        if let catalog {
            for shelf in shelves {
                for (index, plugin) in shelf.plugins.enumerated() {
                    let row = row("\(shelf.id)/\(plugin.id)", &kept)
                    row.show(plugin, action: catalog.action(plugin, busy: busy.contains(plugin.id)), count: catalog.installationCount(of: plugin.id),
                             picture: art.image(plugin.image, points: PluginRowLayout.Metrics.icon, scale: scale), separator: index < shelf.rows.count - 1)
                    row.opened = { [weak self] in self?.open(plugin.id) }
                    row.pill.tapped = { [weak self] in self?.act(plugin.id) }
                }
                for (index, plugin) in shelf.custom.enumerated() {
                    let row = row(shelf.key(plugin), &kept)
                    row.show(plugin, picture: art.image(plugin.image, points: PluginRowLayout.Metrics.icon, scale: scale), separator: index < shelf.custom.count - 1)
                    row.opened = { [weak self] in self?.open(plugin) }
                }
            }
        }
        for (key, row) in rowViews where !kept.contains(key) {
            row.removeFromSuperview()
            rowViews.removeValue(forKey: key)
        }
        message.isHidden = !shelves.isEmpty
        segments.isHidden = catalog == nil
        view.setNeedsLayout()
    }

    /// The row kept as `key`, made the first time.
    private func row(_ key: String, _ kept: inout Set<String>) -> PluginRowView {
        kept.insert(key)
        if let row = rowViews[key] { return row }
        let row = PluginRowView()
        scroll.addSubview(row)
        rowViews[key] = row
        return row
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        scroll.frame = view.bounds
        let width = scroll.readableColumn(width: view.bounds.width)
        let rows = shelves.map { shelf in
            shelf.rows.map { rowViews[$0]?.layout(width: width).size.height ?? 0 }
        }
        let layout = PluginStoreListLayout(width: width, featured: !featured.isEmpty,
                                           shelves: zip(shelfTitles, rows).map { .init(title: .label($0.0), rows: $0.1) },
                                           empty: shelves.isEmpty ? .label(message) : nil)
        segments.frame = layout.segments
        if let strip = layout.featured {
            featuredStrip.frame = strip
            let cardsLayout = PluginFeaturedCardLayout.strip(width: strip.width, count: cards.count)
            for (card, frame) in zip(cards, cardsLayout.cards) { card.frame = frame }
            featuredStrip.contentSize = CGSize(width: cardsLayout.contentWidth, height: strip.height)
        }
        for (index, (label, shelf)) in zip(shelfTitles, shelves).enumerated() where index < layout.shelves.count {
            label.frame = layout.shelves[index].title
            for (row, frame) in zip(shelf.rows, layout.shelves[index].rows) { rowViews[row]?.frame = frame }
        }
        message.frame = layout.empty ?? .zero
        scroll.contentSize = CGSize(width: width, height: layout.contentHeight)
    }

    override func traitCollectionDidChange(_ previous: UITraitCollection?) {
        super.traitCollectionDidChange(previous)
        render()
    }

    // MARK: Acts

    private func open(_ pluginId: String, configure: Bool = false, installationId: String? = nil) {
        PluginScreens.open(pluginId: pluginId, session: session, from: self, configure: configure, installationId: installationId)
    }

    /// The page of one made on the server.
    func open(_ plugin: CustomPlugin) {
        navigationController?.pushViewController(CustomPluginViewController(session: session, plugin: plugin), animated: true)
    }

    /// What a pill does: Install installs here (and goes on to setting it
    /// up when it needs that); Configure opens its setup over its page;
    /// Open and View open its page.
    func act(_ pluginId: String) {
        guard let catalog = session.plugins.state.catalog, let plugin = catalog.plugin(pluginId) else { return }
        switch catalog.action(plugin, busy: busy.contains(pluginId)) {
        case .install:
            PluginScreens.askWhose(plugin, catalog: catalog, from: self) { [weak self] own in self?.install(plugin, private: own) }
        // Of several, its page says which one waits.
        case .configure: open(pluginId, configure: catalog.installations(of: pluginId).count < 2)
        case .open, .view: open(pluginId)
        case .working: break
        }
    }

    private func install(_ plugin: Plugin, private own: Bool?) {
        let (pluginId, engine, feature) = (plugin.id, session.engine, plugin.kind == .feature)
        busy.insert(pluginId)
        render()
        Haptics.play(.pick)
        Task { @MainActor [weak self] in
            guard let self else { return }
            do {
                let installation = try await session.plugins.write { try await $0.installPlugin(pluginId, private: own) }
                busy.remove(pluginId)
                render()
                if feature { await engine.refreshFeatures() }
                else if installation.status != .active, !plugin.authMethods.isEmpty { open(pluginId, installationId: installation.id) }
            } catch {
                busy.remove(pluginId)
                render()
                Alerts.show(Strings.Plugins.installFailed, Strings.Plugins.words(error), on: self)
            }
        }
    }
}

private extension PluginShelf {
    func key(_ plugin: CustomPlugin) -> String { "\(id)/custom:\(plugin.id)" }
    /// Its rows' keys, top to bottom.
    var rows: [String] { plugins.map { "\(id)/\($0.id)" } + custom.map(key) }
}

extension FieldsFormViewController.Field {
    /// `endpoints`: what an endpoint field picks from.
    init(_ field: PluginAuthMethod.Field, endpoints: PluginEndpointsModel?) {
        self.init(key: field.key, label: field.label, help: field.help, required: field.required, secret: field.secret,
                  endpoints: field.kind == .endpoint ? endpoints : nil)
    }
}

extension PluginFieldsRefusal: FieldsRefusal {}
#endif
