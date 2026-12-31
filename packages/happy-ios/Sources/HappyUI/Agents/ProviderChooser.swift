#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// Adding an inference provider on a Happy Cloud server, from any screen
/// (`host`): the chooser of the ways the server runs (`offer`) and the
/// role allows, where it goes when the role leaves a choice, then the way
/// itself (`ProviderFlows`). Settings › Inference and onboarding's
/// inference step share it.
@MainActor
final class ProviderChooser {
    private let session: Session
    private weak var host: UIViewController?
    private let added: () -> Void
    private let changed: () -> Void
    /// The sign-ins the server runs (`codex`, `claude`); empty until read,
    /// and when it has none yet.
    var offer = CloudAddOffer()
    /// The plugins' providers (`pluginProviders`): those not yet added that
    /// the person may manage are offered, each by its name and logo.
    var plugins: [PluginProvider] = []
    private weak var page: SettingsPageViewController?
    /// Their logos: one read redraws the chooser and the screen it is over.
    private lazy var art = PluginArt(session: session) { [weak self] in
        self?.page?.reload()
        self?.changed()
    }

    init(session: Session, host: UIViewController, added: @escaping () -> Void, changed: @escaping () -> Void = {}) {
        self.session = session
        self.host = host
        self.added = added
        self.changed = changed
    }

    /// The families the chooser lists: what the server runs, and Custom
    /// where the role may add for the team.
    var families: [ProviderFamily] {
        ProviderFamily.offered(offer, custom: CloudProvider.destinations(session.gate).contains(.team))
    }

    func choose(destination: CloudProvider.Destination? = nil) {
        let navigation = UINavigationController(rootViewController: chooser(destination: destination))
        if let sheet = navigation.sheetPresentationController {
            sheet.detents = [.medium(), .large()]
            sheet.prefersGrabberVisible = true
        }
        host?.present(navigation, animated: true)
    }

    /// The plugins' providers the chooser offers.
    var addablePlugins: [PluginProvider] { plugins.filter { $0.canManage && !$0.added } }

    /// The families, each with a line for its ways; one with two ways
    /// asks which next, in the same sheet. Under them, each plugin's
    /// provider not yet added, which opens its models.
    func chooser(destination: CloudProvider.Destination? = nil) -> SettingsPageViewController {
        typealias Text = Strings.Providers
        let families = families
        let page = SettingsPageViewController(title: Text.add, screen: .providerAdd) { [weak self] in
            let ways = families.map { family in
                var row = SettingsRow(id: "provider-family-\(family.kind.rawValue)", title: Text.family(family.kind))
                row.subtitle = Text.ways(family)
                Self.mark(family.kind, on: &row)
                row.accessory = family.methods.count > 1 ? .chevron : .none
                row.action = { self?.pick(family, destination: destination) }
                return row
            }
            var plugins = self?.pluginRows() ?? []
            if !plugins.isEmpty { plugins[0].header = Text.plugins }
            return [ways, plugins].filter { !$0.isEmpty }
        }
        page.navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .cancel, primaryAction: UIAction { [weak page] _ in
            page?.dismiss(animated: true)
        })
        self.page = page
        return page
    }

    /// A plugin's provider: its name and logo, the plugin's glyph until it has one.
    func pluginRow(_ provider: PluginProvider, scale: CGFloat) -> SettingsRow {
        var row = SettingsRow(id: "provider-plugin-\(provider.id)", title: provider.name, icon: ("plugin", .blue))
        if let image = art.image(provider.image, points: SettingsLayout.Metrics.tile, scale: scale) {
            row.image = image
            row.squareImage = true
        }
        return row
    }

    private func pluginRows() -> [SettingsRow] {
        let scale = page?.traitCollection.displayScale ?? 3
        return addablePlugins.map { provider in
            var row = pluginRow(provider, scale: scale)
            row.action = { [weak self] in self?.choose(provider) }
            return row
        }
    }

    /// Its models, in the chooser's sheet; added, the sheet goes.
    private func choose(_ provider: PluginProvider) {
        let models = PluginProviderModelsViewController(session: session, provider: provider) { [weak self] saved in
            guard let self else { return }
            if let index = plugins.firstIndex(where: { $0.id == saved.id }) { plugins[index] = saved }
            host?.presentedViewController?.dismiss(animated: true)
            added()
        }
        (host?.presentedViewController as? UINavigationController)?.pushViewController(models, animated: true)
    }

    private func pick(_ family: ProviderFamily, destination: CloudProvider.Destination?) {
        // ChatGPT's sheet holds both of its ways, the plan's button inline.
        if family.kind == .chatGPT { return add(.signIn, destination: destination) }
        if family.methods.count == 1, let method = family.methods.first { return add(method, destination: destination) }
        typealias Text = Strings.Providers
        let ways = SettingsPageViewController(title: Text.family(family.kind)) { [weak self] in
            [family.methods.map { method in
                var row = SettingsRow(id: "provider-method-\(Self.id(method))", title: Text.method(method).title, accessory: .none)
                row.subtitle = Text.method(method).detail
                row.subtitleLines = 2
                row.action = { self?.add(method, destination: destination) }
                return row
            }]
        }
        (host?.presentedViewController as? UINavigationController)?.pushViewController(ways, animated: true)
    }

    /// The sheet goes first: each way opens over the screen it came from.
    private func add(_ method: ProviderFamily.Method, destination: CloudProvider.Destination?) {
        let go = { [weak self] in
            guard let self else { return }
            switch method {
            case .signIn: open(.providersAddOpenAI, destination: destination)
            case .setupToken: open(.providersAddAnthropic, destination: destination)
            case .apiKey(let vendor): open(.providersAddAPIKey, vendor: vendor, destination: destination)
            case .custom: addCustom()
            }
        }
        guard let sheet = host?.presentedViewController else { return go() }
        sheet.dismiss(animated: true, completion: go)
    }

    private static func id(_ method: ProviderFamily.Method) -> String {
        switch method {
        case .signIn: "sign-in"
        case .setupToken: "setup-token"
        case .apiKey(let vendor): "api-key-\(vendor)"
        case .custom: "custom"
        }
    }

    /// ChatGPT's, Claude's and Grok's own marks on a tile
    /// (`ProviderAccountMark`); Gemini and Custom a glyph.
    private static func mark(_ kind: ProviderFamily.Kind, on row: inout SettingsRow) {
        switch kind {
        case .chatGPT: row.icon = ("sparkles-outline", .green); row.image = ProviderAccountMark.codex
        case .claude: row.icon = ("sparkles-outline", .orange); row.image = ProviderAccountMark.claude
        case .grok: row.icon = ("sparkles-outline", .gray); row.image = ProviderAccountMark.grok
        case .gemini: row.icon = ("sparkles-outline", .indigo)
        case .custom: row.icon = ("code-slash-outline", .blue)
        }
        row.squareImage = row.image != nil
    }

    /// The team's own provider: owners with `providers.manage` only.
    func addCustom() {
        guard let host else { return }
        ProviderFlows(client: session.client, destination: .team, host: host) { [weak self] in self?.added() }.addCustom()
    }

    /// One way of adding, after asking where it goes when the role leaves
    /// a choice and the link didn't make it.
    func open(_ page: HappyLink.SettingsPage, vendor: String? = nil, destination: CloudProvider.Destination? = nil) {
        let allowed = CloudProvider.destinations(session.gate)
        if let destination, !allowed.contains(destination) {
            if let host { Alerts.show(Strings.Providers.destinationRefused, Strings.Providers.destinationRefusedHint, on: host) }
            return
        }
        guard !allowed.isEmpty, let host else { return }
        if page == .providersAdd || page == .providers { return page == .providers ? () : choose(destination: destination) }
        // A way this server doesn't offer (a link from elsewhere): the chooser.
        let offered = switch page {
        case .providersAddOpenAI: offer.signIns.contains(.codex) || offer.apiKeys
        case .providersAddAnthropic: offer.setupToken
        // Without its vendor there is no saying whose key it is: the chooser asks.
        case .providersAddAPIKey: vendor.map(offer.takesKey) ?? false
        default: false
        }
        guard offered else { return choose(destination: destination) }
        let picked = destination ?? (allowed.count == 1 ? allowed[0] : nil)
        guard let picked else { return chooseDestination(page, vendor: vendor) }
        let flows = ProviderFlows(client: session.client, destination: picked, host: host, unavailable: { [weak self] cli in
            self?.offer.signIns.remove(cli)
            self?.changed()
        }) { [weak self] in self?.added() }
        switch page {
        case .providersAddOpenAI:
            openChatGPT(destination: picked, on: host)
        case .providersAddAnthropic:
            host.navigationController?.pushViewController(ClaudeSignInViewController(flows: flows), animated: true)
        case .providersAddAPIKey:
            if let vendor { flows.addKey(vendor: vendor) }
        default:
            break
        }
    }

    /// ChatGPT's sheet, as onboarding shows it: where it is kept, its plan
    /// or an API key, and the plan's one button, which opens OpenAI's page
    /// over the app right there.
    private func openChatGPT(destination: CloudProvider.Destination, on host: UIViewController) {
        let listed = ProviderRow(provider: .chatGPT, accounts: 0, ways: (offer.signIns.contains(.codex) ? [.plan] : []) + (offer.apiKeys ? [.key] : []))
        let client = session.client
        Task { @MainActor [weak self, weak host] in
            let row = await ChatGPTSignIn.offered(listed, client: client)
            guard let self, let host, host.presentedViewController == nil else { return }
            guard !row.ways.isEmpty else { return Alerts.show(Strings.Providers.notAvailable, nil, on: host) }
            presentChatGPT(row, destination: destination, on: host)
        }
    }

    private func presentChatGPT(_ row: ProviderRow, destination: CloudProvider.Destination, on host: UIViewController) {
        let server = OnboardingCache.title(session.accountID) ?? session.server.flatMap(OnboardingCache.title) ?? HappyCloud.serverName(session.server)
            ?? (session.computerName.isEmpty ? Strings.CloudOnboarding.yourServer : session.computerName)
        let sheet = OnboardingProviderSheetViewController(client: session.client, row: row, destinations: [destination], server: server) { [weak self] _ in
            self?.added()
        }
        sheet.unavailable = { [weak self] cli in
            self?.offer.signIns.remove(cli)
            self?.changed()
        }
        host.present(sheet.inSheet(), animated: true)
    }

    func chooseDestination(_ page: HappyLink.SettingsPage, vendor: String?) {
        let sheet = UIAlertController(title: Strings.Providers.saveTo, message: nil, preferredStyle: .actionSheet)
        for option in CloudProvider.destinations(session.gate) {
            sheet.addAction(UIAlertAction(title: option == .mine ? Strings.Providers.mine : Strings.Providers.team, style: .default) { [weak self] _ in
                self?.open(page, vendor: vendor, destination: option)
            })
        }
        sheet.addAction(UIAlertAction(title: Strings.Common.cancel, style: .cancel))
        if let popover = sheet.popoverPresentationController, let view = host?.view {
            popover.sourceView = view
            popover.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
        }
        host?.present(sheet, animated: true)
    }
}
#endif
