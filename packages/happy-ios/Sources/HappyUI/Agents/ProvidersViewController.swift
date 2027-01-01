#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyWire
import UIKit

/// Settings › Inference on a Happy Cloud server (ONBOARDING-API §1): the
/// accounts its chats run on, as desktop groups them, Team and Personal,
/// one card per vendor, each account with what its quota windows have left
/// and when they start over (`GET /v0/account-usage/{connection}`). Read
/// only: accounts are managed on desktop; the ways to add one the role
/// allows stay first. Read again on `config.updated`, usage events and
/// whenever it shows.
final class ProvidersViewController: SettingsPageViewController {
    override var analyticsScreen: AnalyticsEvent.Screen? { .modelProviders }

    private let session: Session
    private var providers: [CloudProvider]?
    private var usage: [String: CloudAccountUsage] = [:]
    private var failed = false
    private let now: @MainActor () -> Date
    /// The ways to add one, offering what the server runs.
    private(set) lazy var adding = ProviderChooser(session: session, host: self, added: { [weak self] in self?.load() },
                                              changed: { [weak self] in self?.reload() })
    private var offer: CloudAddOffer { adding.offer }
    private var watch: Task<Void, Never>?
    /// The role decides what can be added: shown again when it is read.
    private var accessWatch: Watch?

    init(session: Session, now: @escaping @MainActor () -> Date = { Date() }) {
        self.session = session
        self.now = now
        super.init(title: Strings.Providers.title)
    }

    deinit { watch?.cancel() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "providers"
        if navigationItem.rightBarButtonItem == nil {
            navigationItem.rightBarButtonItem = SettingsLinks.shareItem(.providers, title: title ?? "", session: session, from: self)
        }
        accessWatch = session.watchAccess { [weak self] in self?.reload() }
        watch = Task { @MainActor [weak self] in
            guard let store = self?.session.store else { return }
            for await _ in await store.events(matching: ["config.updated", "provider.usage.", "plugins.changed"]) { self?.load() }
        }
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        load()
    }

    /// Reads the connections, their accounts' usage and what the server
    /// lets people add.
    func load() {
        let client = session.client
        Task { @MainActor [weak self] in
            do {
                let listing = try await client.cloudProviderListing()
                self?.providers = listing.providers
                self?.failed = false
                self?.adding.plugins = listing.plugins
                self?.adding.offer = await Self.offer(listing.offer, client)
                self?.reload()
                self?.usage = await client.cloudAccountUsage(of: listing.providers)
            } catch {
                self?.failed = self?.providers == nil
            }
            self?.reload()
        }
    }

    /// The server's own `capabilities`; without them, API keys and the
    /// sign-ins `GET /v0/provider-clis` lists (none where it isn't
    /// mounted), and no setup token.
    static func offer(_ said: CloudAddOffer?, _ client: AgentClient) async -> CloudAddOffer {
        if let said { return said }
        guard let value = try? await client.providerCLIs() else { return CloudAddOffer() }
        return CloudAddOffer(signIns: Set(value.compactMap(CloudSignIn.CLI.init(rawValue:))))
    }

    /// Whether the chooser has anything to offer.
    private static func offers(_ offer: CloudAddOffer) -> Bool {
        offer.apiKeys || offer.setupToken || !offer.signIns.isEmpty
    }

    override func makeRows() -> [[SettingsRow]] {
        typealias Text = Strings.Providers
        var cards: [[SettingsRow]] = []
        let destinations = CloudProvider.destinations(session.gate)
        if !destinations.isEmpty, Self.offers(offer) || destinations.contains(.team) || !adding.addablePlugins.isEmpty {
            cards.append([SettingsRow(id: "providers-add", title: Text.add, icon: ("add", .action), action: { [weak self] in self?.choose() }, footer: Text.footer)])
        }
        // The plugins' providers added for everyone, each opening its models.
        var plugins = adding.plugins.filter { $0.canManage && $0.added }.map { provider in
            var row = adding.pluginRow(provider, scale: traitCollection.displayScale)
            row.subtitle = Text.modelCount(provider.modelIds.count)
            row.action = { [weak self] in self?.manage(provider) }
            return row
        }
        if !plugins.isEmpty {
            plugins[0].header = Text.plugins
            cards.append(plugins)
        }
        guard let providers else {
            if failed { cards.append([SettingsRow(id: "providers-failed", title: Text.loadFailed, accessory: .none, dimmed: true)]) }
            return cards
        }
        let groups = CloudAccountGroup.build(providers, usage: usage, team: destinations.contains(.team), personal: destinations.contains(.mine))
        for group in groups { cards += Self.cards(group, now: now()) }
        return cards
    }

    /// One group: a card per vendor, the group's name over the first and
    /// whose it is under the last.
    static func cards(_ group: CloudAccountGroup, now: Date) -> [[SettingsRow]] {
        typealias Text = Strings.CloudAccounts
        let name = group.kind == .team ? Text.team : Text.personal
        var cards: [[SettingsRow]] = group.sections.map { section in
            var head = SettingsRow(id: "cloud-section-\(section.id)", title: section.name, value: section.pool?.left.map(Text.left), accessory: .none)
            head.subtitle = section.pool.map(Text.pool)
            guard !section.hidden else {
                return [head, SettingsRow(id: "cloud-hidden-\(section.id)", title: Text.hidden, accessory: .none, dimmed: true)]
            }
            return [head] + section.rows.map { row($0, now: now) }
        }
        if cards.isEmpty {
            cards = [[SettingsRow(id: "cloud-\(group.kind.rawValue)-empty", title: group.kind == .team ? Text.emptyTeam : Text.emptyPersonal, accessory: .none, dimmed: true)]]
        }
        cards[0][0].header = name
        cards[cards.count - 1][cards[cards.count - 1].count - 1].footer = Text.meta(group)
        return cards
    }

    /// An account: its own name, then its plan and how it signs in, then
    /// each window's share left and when it starts over, or why there are none.
    private static func row(_ row: CloudAccountGroup.Row, now: Date) -> SettingsRow {
        typealias Text = Strings.CloudAccounts
        let status = row.keyHealth?.status
        var line = SettingsRow(id: "cloud-account-\(row.id)", title: row.name ?? Text.unlabeled, value: status.map(Strings.KeyHealth.status) ?? row.note.map(Text.note), accessory: .none,
                               destructive: row.note == .signedOut || status == .invalid, dimmed: row.note == .paused)
        var details = [Text.detail(row, now: now)]
        if let key = row.keyHealth, let error = Strings.KeyHealth.latestError(key, now: now) { details.append(error) }
        details += row.windows.map { Text.window($0, now: now) }
        line.subtitle = details.joined(separator: "\n")
        line.subtitleLines = 0
        return line
    }

    /// A plugin's provider's models: saved or removed, back here, read again.
    func manage(_ provider: PluginProvider) {
        let page = PluginProviderModelsViewController(session: session, provider: provider) { [weak self] _ in
            guard let self else { return }
            navigationController?.popToViewController(self, animated: true)
            load()
        }
        navigationController?.pushViewController(page, animated: true)
    }

    /// The chooser: the sign-ins the server offers, then an API key.
    func choose(destination: CloudProvider.Destination? = nil) { adding.choose(destination: destination) }

    /// The team's own provider: owners with `providers.manage` only.
    func addCustom() { adding.addCustom() }

    func open(_ page: HappyLink.SettingsPage, vendor: String? = nil, destination: CloudProvider.Destination? = nil) {
        adding.open(page, vendor: vendor, destination: destination)
    }

    /// Opens a providers link (`happy://settings/providers…`) on `session`.
    static func open(_ page: HappyLink.SettingsPage, options: HappyLink.ProviderOptions = .init(), session: Session, from controller: UIViewController) {
        guard let navigation = controller.navigationController ?? (controller as? UINavigationController) else { return }
        let list = navigation.viewControllers.last as? ProvidersViewController ?? ProvidersViewController(session: session)
        if navigation.viewControllers.last !== list { navigation.pushViewController(list, animated: true) }
        guard page != .providers else { return }
        // Add links default to private (§9); nil is reserved for the manual chooser.
        let destination = options.destination.flatMap(CloudProvider.Destination.init(rawValue:)) ?? .mine
        Task { @MainActor in
            // The chooser offers only what the server runs: read that first.
            list.adding.offer = await offer((try? await session.client.cloudProviderListing())?.offer, session.client)
            let allowed = CloudProvider.destinations(session.gate)
            if options.destination == nil, !allowed.contains(.mine), !allowed.isEmpty {
                // A private default never silently becomes a shared credential.
                return list.adding.chooseDestination(page, vendor: options.vendor)
            }
            list.open(page, vendor: options.vendor, destination: destination)
        }
    }
}

#endif
