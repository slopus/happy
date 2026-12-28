#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// A plugin's page head: big squircle icon, name, tagline, maker, the
/// main button with "…" beside it, and the note under it all.
final class PluginHeaderView: UIView {
    let icon = PluginIconView()
    let title = UILabel.store(StoreFonts.pageTitle, Palette.text, lines: 2)
    let tagline = UILabel.store(StoreFonts.pageTagline, Palette.settingsSecondary, lines: 2)
    let maker = UILabel.store(StoreFonts.pageMaker, Palette.textLink)
    let button = PluginPillButton(style: .page)
    let more = UIButton(type: .system)
    let note = UILabel.store(StoreFonts.note, Palette.settingsSecondary, lines: 0)

    override init(frame: CGRect) {
        super.init(frame: frame)
        title.accessibilityTraits = .header
        more.setImage(Glyphs.image("more", size: 20), for: .normal)
        more.tintColor = UIColor(Palette.storePillInk)
        more.backgroundColor = UIColor(Palette.storePill)
        more.layer.cornerRadius = PluginHeaderLayout.Metrics.more / 2
        more.showsMenuAsPrimaryAction = true
        more.accessibilityLabel = Strings.Plugins.more
        more.accessibilityIdentifier = "plugin-more"
        button.accessibilityIdentifier = "plugin-button"
        for view in [icon, title, tagline, maker, button, more, note] as [UIView] { addSubview(view) }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func layout(width: CGFloat) -> PluginHeaderLayout {
        PluginHeaderLayout(width: width, title: .label(title), tagline: tagline.text?.isEmpty == false ? .label(tagline) : nil, maker: .label(maker),
                           button: button.sizeThatFits(.zero), more: more.menu != nil, note: note.text?.isEmpty == false ? .label(note) : nil)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = layout(width: bounds.width)
        icon.frame = layout.icon
        title.frame = layout.title
        tagline.isHidden = layout.tagline == nil
        tagline.frame = layout.tagline ?? .zero
        maker.frame = layout.maker
        button.frame = layout.button
        more.isHidden = layout.more == nil
        more.frame = layout.more ?? .zero
        note.isHidden = layout.note == nil
        note.frame = layout.note ?? .zero
    }
}

/// A plugin's page, after an app's page in the App Store: the head with
/// one main button (Install, Open, Configure) and a note; "One step left"
/// while it needs setting up; every installation, the team's then
/// people's own (`PluginInstallationsView`); its facts; its phone previews; what agents
/// can do with it; the policies of its installations; about; information. Setting it up is a sheet
/// (`PluginConfigureViewController`). Removing an installation, signing it
/// out, installing again or uninstalling a feature sit under "…".
final class PluginViewController: UIViewController, AnalyticsPlaced {
    var analyticsScreen: AnalyticsEvent.Screen? { .plugin }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        placeWillDisappear()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        placeDisappeared(analyticsScreen)
    }

    let pluginId: String
    let session: Session
    private var watch: Watch?
    private lazy var art = PluginArt(session: session) { [weak self] in self?.render() }
    /// Writes running, by their names: a spinner in the button.
    private(set) var busy: Set<String> = []
    /// Opens the setup sheet once the page shows (a store pill's Configure).
    var configuresOnAppear = false
    /// The installation whose setup it opens then; nil: the one the server names.
    var configureInstallationId: String?
    /// Hears every catalog the page reads while it lives, the one it
    /// opens on first: a Gen UI `plugin` element that opened it watches
    /// for an active installation.
    var onCatalog: ((PluginCatalog) -> Void)? {
        didSet { session.plugins.state.catalog.map { onCatalog?($0) } }
    }

    private let scroll = UIScrollView()
    private let header = PluginHeaderView()
    private let banner = PluginBannerView()
    private let installed = PluginInstallationsView()
    private let facts = PluginFactsView()
    private let previews = PluginPreviewStripView()
    private let groups = PluginToolGroupsView()
    private let policies = PluginLinksView()
    private let about = UILabel.store(StoreFonts.body, Palette.text, lines: 0)
    private let info = PluginInfoView()
    private let message = UILabel.store(StoreFonts.rowTagline, Palette.settingsSecondary, lines: 0)
    private lazy var titles: [Section: UILabel] = ([.installed: Strings.Plugins.installed, .previews: Strings.Plugins.preview, .groups: Strings.Plugins.whatAgentsCanDo, .policies: Strings.Policies.title,
                                                     .about: Strings.Plugins.about, .info: Strings.Plugins.information] as [Section: String]).mapValues { text in
        let label = UILabel.store(StoreFonts.sectionTitle, Palette.text)
        label.text = text
        label.accessibilityTraits = .header
        return label
    }

    enum Section: Hashable { case header, banner, installed, facts, previews, groups, policies, about, info, message }
    /// The sections shown, in order.
    private(set) var sections: [Section] = []

    /// The main button's action as shown: for the tests.
    var shownAction: PluginStoreAction? { sections.contains(.header) ? header.button.action : nil }
    /// The installations as shown, each group's heading with its names: for the tests.
    var shownInstallations: [(heading: String, names: [String], details: [String])] { sections.contains(.installed) ? installed.shown : [] }
    /// The policies' rows as shown, one an installation: for the tests.
    var shownPolicyLinks: [PluginLinksView.Item] { sections.contains(.policies) ? policies.items : [] }
    /// The "…" menu's items as shown: for the tests.
    var shownMoreItems: [String] { header.more.menu?.children.compactMap { ($0 as? UIAction)?.title ?? ($0 as? UIMenu)?.title } ?? [] }

    init(session: Session, pluginId: String) {
        self.session = session
        self.pluginId = pluginId
        super.init(nibName: nil, bundle: nil)
        title = session.plugins.state.catalog?.name(of: pluginId) ?? Strings.Plugins.title
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "plugin"
        view.backgroundColor = UIColor(Palette.storeGround)
        navigationItem.largeTitleDisplayMode = .never
        scroll.alwaysBounceVertical = true
        view.addSubview(scroll)
        message.textAlignment = .center
        message.isUserInteractionEnabled = true
        message.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(retry)))
        for view in ([header, banner, installed, facts, previews, groups, policies, about, info, message] as [UIView]) + Array(titles.values) { scroll.addSubview(view) }
        header.button.tapped = { [weak self] in self?.mainAction() }
        groups.resized = { [weak self] in
            UIView.animate(withDuration: 0.25) {
                self?.view.setNeedsLayout()
                self?.view.layoutIfNeeded()
            }
        }
        watch = session.plugins.watch { [weak self] in self?.changed() }
        session.viewerPeople.watch(self) { [weak self] in self?.render() }
        render()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        placeAppeared(analyticsScreen)
        appeared = true
        configureIfAsked()
    }

    private var appeared = false

    /// Opens the setup it was opened for, once it shows and the catalog is read.
    private func configureIfAsked() {
        guard configuresOnAppear, appeared, let catalog = session.plugins.state.catalog, let plugin = catalog.plugin(pluginId) else { return }
        if let id = configureInstallationId {
            // One made a moment ago may not be read yet: the next read has it.
            guard let named = catalog.installations(of: pluginId).first(where: { $0.id == id }) else { return }
            configuresOnAppear = false
            if named.available, catalog.mayChange(named) { presentConfigure(installationId: id) }
            return
        }
        configuresOnAppear = false
        if catalog.action(plugin) == .configure || catalog.action(plugin) == .open { presentConfigure() }
    }

    private func changed() {
        guard let catalog = session.plugins.state.catalog else { return render() }
        onCatalog?(catalog)
        title = catalog.name(of: pluginId)
        render()
        configureIfAsked()
    }

    @objc private func retry() {
        if case .failed = session.plugins.state { session.plugins.load() }
    }

    // MARK: Drawing

    private func render() {
        guard isViewLoaded else { return }
        typealias Text = Strings.Plugins
        guard let catalog = session.plugins.state.catalog else {
            message.text = session.plugins.state == .failed ? "\(Text.loadFailed) \(Text.tryAgain)." : Text.loading
            return show([.message])
        }
        let installations = catalog.installations(of: pluginId)
        guard let plugin = catalog.plugin(pluginId) else {
            message.text = installations.isEmpty ? Text.notOffered : Text.noLongerOffered
            return show([.message])
        }
        let scale = traitCollection.displayScale
        let busy = !self.busy.isEmpty
        let action = catalog.action(plugin, busy: busy)
        var shown: [Section] = [.header]

        header.icon.show(art.image(plugin.image, points: PluginHeaderLayout.Metrics.icon, scale: scale), radius: PluginHeaderLayout.Metrics.iconRadius)
        header.title.text = plugin.name
        header.tagline.text = plugin.tagline
        header.maker.text = plugin.publisher.name
        // Several each have their own row; one button could only guess which is meant.
        let several = plugin.kind == .integration && installations.count > 1 && catalog.mayInstall(plugin)
        let single = installations.count == 1 ? installations.first : nil
        if several, !busy {
            header.button.show(.install, title: Text.installAgain)
            header.note.text = Text.who(plugin)
        } else if action == .view {
            // A member who can't set it up sees what a manager would tap, greyed.
            let state = catalog.installState(plugin).state
            header.button.show(.view, title: state == .notInstalled ? Text.install : state == .needsSetup ? Text.configure : Text.open, enabled: false)
            header.note.text = Text.membersCantSetUp
        } else {
            header.button.show(action)
            header.note.text = Text.note(plugin, action: action, mine: single?.isPrivate == true)
        }
        header.more.menu = moreMenu(plugin, catalog: catalog)

        if catalog.needsSetup(plugin), plugin.kind == .integration, installations.count < 2 {
            banner.show(lead: Text.oneStepLeftLead, rest: plugin.authMethods.isEmpty ? Text.noLongerOffered : Text.connectToTurnOn(plugin.name))
            shown.append(.banner)
        }
        let count = plugin.kind == .integration ? catalog.installationCount(of: pluginId) : 0
        if count > 0 {
            titles[.installed]?.text = Text.installedCount(count)
            installed.show(groups(plugin, catalog: catalog, scale: scale), images: session.images)
            shown.append(.installed)
        }
        facts.show(catalog.facts(plugin))
        shown.append(.facts)

        let phone = plugin.phonePreviews
        if !phone.isEmpty {
            let height = PluginPreviewStripLayout.Metrics.height
            previews.show(phone, images: phone.map { art.image($0.image.still, points: height * CGFloat(max(0.3, min($0.image.aspect, 2))), scale: scale) })
            shown.append(.previews)
        }
        let toolGroups = plugin.toolGroups
        if !toolGroups.isEmpty {
            groups.show(toolGroups)
            shown.append(.groups)
        }
        let links = policyLinks(plugin, installations)
        if !links.isEmpty {
            policies.show(links)
            shown.append(.policies)
        }
        let aboutText = plugin.store?.about ?? plugin.description
        if !aboutText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            about.attributedText = PluginMarkdown.attributed(aboutText)
            shown.append(.about)
        }
        var items: [(String, String)] = [(Text.madeBy, plugin.publisher.name)]
        if let category = plugin.store?.category { items.append((Text.category, category.title)) }
        if plugin.kind == .feature {
            if catalog.isInstalled(plugin) { items.append((Text.installedFor, Text.justYou)) }
        } else if let single {
            items.append((Text.installedFor, single.isPrivate ? Text.justYou : Text.wholeTeam))
        }
        if !plugin.version.isEmpty { items.append((Text.versionLabel, plugin.version)) }
        info.show(items)
        shown.append(.info)
        show(shown)
    }

    /// What opens the policies that apply to an installation: one row, or
    /// one for each installation by its name.
    private func policyLinks(_ plugin: Plugin, _ installations: [PluginInstallation]) -> [PluginLinksView.Item] {
        guard plugin.kind == .integration else { return [] }
        return installations.map { installation in
            PluginLinksView.Item(id: installation.id, title: installations.count == 1 ? Strings.Policies.applying : installation.title) { [weak self] in
                guard let self else { return }
                let page = PluginPoliciesViewController(session: session, installationId: installation.id, name: installation.title)
                navigationController?.pushViewController(page, animated: true)
            }
        }
    }

    /// Every installation the person knows of: the team's, then a group for
    /// each person with their own, the reader's first as "Name (you)". A row
    /// leads with what the integration is; who connected it is under it, or
    /// heads the group when it is a person's own.
    private func groups(_ plugin: Plugin, catalog: PluginCatalog, scale: CGFloat) -> [PluginInstallationsView.Group] {
        typealias Text = Strings.Plugins
        typealias Item = PluginInstallationsView.Item
        let (team, mine, others) = catalog.installationGroups(of: pluginId)
        let me = session.home.userId ?? mine.first?.ownerUserId
        session.viewerPeople.want(mine.compactMap(\.ownerUserId) + others.map(\.userId))
        let myName = me.flatMap { session.viewerPeople.user($0)?.name ?? session.snapshot.references.users[$0] }
        let picture = art.image(plugin.image, points: PluginInstallationsLayout.Metrics.mark, scale: scale)
        func face(_ id: String, name: String) -> Row.Mark {
            UserProfileViewController.mark(AgentWire.ProfileUser(id: id, name: name, photo: session.viewerPeople.user(id)?.photo), me: me, myPhoto: session.home.profilePhoto)
        }
        func opens(_ installation: PluginInstallation) -> (() -> Void)? {
            guard installation.available, catalog.mayChange(installation), !plugin.authMethods.isEmpty || !plugin.toolGroups.isEmpty else { return nil }
            return { [weak self] in
                Analytics.shared.controlUsed(.pluginConfigure, on: .plugin)
                self?.presentConfigure(installationId: installation.id)
            }
        }
        func item(_ installation: PluginInstallation, by: String? = nil, opened: (() -> Void)?) -> Item {
            let name = installation.integrationName
            let label = installation.label == name ? nil : installation.label
            let to = installation.connectedTo.joined(separator: ", ")
            let place = !to.isEmpty ? to : installation.status == .active ? nil : Text.notConnectedYet
            let detail = [by ?? "", [label, place].compactMap { $0 }.joined(separator: " · ")]
            let status = installation.status
            return Item(id: installation.id, picture: picture, name: name, detail: detail.filter { !$0.isEmpty }.joined(separator: "\n"),
                        status: installation.enabled ? Text.status(installation) : Text.off,
                        tone: !installation.enabled || status == .installing ? .quiet : status == .active ? .ready : .waiting, opened: opened)
        }
        func connector(_ installation: PluginInstallation) -> String? {
            installation.connectedBy.map { by in
                let name = by.userId == me ? Strings.Members.yourself(by.name) : by.name
                return installation.status == .active && !installation.connectedTo.isEmpty ? Text.connectedBy(name) : Text.addedBy(name)
            }
        }
        var groups: [PluginInstallationsView.Group] = []
        if !team.isEmpty {
            groups.append(.init(heading: Text.wholeTeam, face: nil, items: team.map { item($0, by: connector($0), opened: opens($0)) }))
        }
        if !mine.isEmpty {
            groups.append(.init(heading: myName.map(Strings.Members.yourself) ?? Strings.Messaging.you, face: face(me ?? "", name: myName ?? ""),
                                items: mine.map { item($0, opened: opens($0)) }))
        }
        for person in others {
            let name = person.name ?? Text.someMember
            groups.append(.init(heading: name, face: face(person.userId, name: name), items: person.installations.enumerated().map { index, other in
                item(PluginInstallation(id: "member-\(other.userId)-\(index)", pluginId: other.pluginId, pluginName: plugin.name, label: other.label, status: other.status,
                                        presentedName: other.presentedName, enabled: other.enabled, connectedTo: other.connectedTo), opened: nil)
            }))
        }
        return groups
    }

    private func show(_ shown: [Section]) {
        sections = shown
        for (section, view) in [(Section.header, header), (.banner, banner), (.installed, installed), (.facts, facts), (.previews, previews), (.groups, groups), (.policies, policies),
                                (.about, about), (.info, info), (.message, message)] as [(Section, UIView)] {
            view.isHidden = !shown.contains(section)
        }
        for (section, label) in titles { label.isHidden = !shown.contains(section) }
        view.setNeedsLayout()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        scroll.frame = view.bounds
        let width = scroll.readableColumn(width: view.bounds.width)
        let inner = max(0, width - PluginPageLayout.Metrics.margin * 2)
        func height(_ section: Section) -> CGFloat {
            switch section {
            case .header: header.layout(width: width).size.height
            case .banner: banner.layout(width: width).size.height
            case .installed: installed.layout(width: width).size.height
            case .facts: facts.layout(width: width).height
            case .previews: previews.layout(width: width).height
            case .groups: groups.layout(width: width).card.height
            case .policies: policies.layout(width: width).height
            case .about: Measurable.label(about).height(fitting: inner)
            case .info: info.layout(width: width).size.height
            case .message: Measurable.label(message).height(fitting: inner)
            }
        }
        let layout = PluginPageLayout(width: width, sections: sections.map { section in
            PluginPageLayout.Section(title: titles[section].map { Measurable.label($0) }, height: height(section),
                                     gapBefore: section == .banner || section == .facts && !sections.contains(.installed) ? 0 : section == .message ? 48 : nil)
        })
        for (section, laid) in zip(sections, layout.sections) {
            titles[section]?.frame = laid.title ?? .zero
            let view: UIView = switch section {
            case .header: header
            case .banner: banner
            case .installed: installed
            case .facts: facts
            case .previews: previews
            case .groups: groups
            case .policies: policies
            case .about: about
            case .info: info
            case .message: message
            }
            // Text runs inside the margins; the rest lay out their own.
            view.frame = section == .about || section == .message ? laid.column : laid.block
        }
        scroll.contentSize = CGSize(width: width, height: layout.contentHeight)
    }

    override func traitCollectionDidChange(_ previous: UITraitCollection?) {
        super.traitCollectionDidChange(previous)
        render()
    }

    // MARK: Acts

    /// Opens or folds a tool group, as a tap on it does.
    func toggleGroup(_ id: String) { groups.toggle(id) }

    private func mainAction() {
        guard let catalog = session.plugins.state.catalog, let plugin = catalog.plugin(pluginId) else { return }
        // What the button says: Install Another where there are several.
        switch busy.isEmpty ? header.button.action : .working {
        case .install:
            Analytics.shared.controlUsed(.pluginInstall, on: .plugin)
            if plugin.kind == .feature { installFeature(plugin) } else { askAndInstall(plugin) }
        case .configure:
            Analytics.shared.controlUsed(.pluginConfigure, on: .plugin)
            presentConfigure()
        // An integration opens its settings; a feature lives on home.
        case .open:
            if plugin.kind == .feature { navigationController?.popToRootViewController(animated: true) } else { presentConfigure() }
        case .view, .working:
            break
        }
    }

    /// What "…" holds: per installation Sign Out and Remove, Install
    /// Again; a feature's Uninstall. Nil when there is nothing.
    private func moreMenu(_ plugin: Plugin, catalog: PluginCatalog) -> UIMenu? {
        typealias Text = Strings.Plugins
        if plugin.kind == .feature {
            guard catalog.installed(plugin) else { return nil }
            return UIMenu(children: [UIAction(title: Text.uninstall, image: Glyphs.image("trash", size: 17), attributes: .destructive) { [weak self] _ in
                self?.confirmUninstall(plugin, catalog: catalog)
            }])
        }
        let installations = catalog.installations(of: plugin.id).filter { $0.available && catalog.mayChange($0) }
        var children: [UIMenuElement] = []
        for installation in installations {
            var actions: [UIMenuElement] = []
            if installation.isSignedIn {
                actions.append(UIAction(title: Text.signOut, image: Glyphs.image("log-out-outline", size: 17)) { [weak self] _ in self?.signOut(installation) })
            }
            actions.append(UIAction(title: Text.remove, image: Glyphs.image("trash", size: 17), attributes: .destructive) { [weak self] _ in
                self?.confirmRemove(installation)
            })
            // One installation's acts sit inline; several are each a submenu.
            if installations.count == 1 { children.append(UIMenu(options: .displayInline, children: actions)) }
            else { children.append(UIMenu(title: "\(installation.title) · \(Text.status(installation))", children: actions)) }
        }
        if !catalog.installations(of: plugin.id).isEmpty, catalog.mayInstall(plugin) {
            children.insert(UIAction(title: Text.installAgain, image: Glyphs.image("add", size: 17)) { [weak self] _ in
                Analytics.shared.controlUsed(.pluginAddInstallation, on: .plugin)
                self?.askAndInstall(plugin)
            }, at: 0)
        }
        return children.isEmpty ? nil : UIMenu(children: children)
    }

    /// Runs `act` with the button spinning; a refusal is said under `failure`.
    private func run<T: Sendable>(_ name: String, action: AnalyticsEvent.ConfigAction, failure: String, _ act: @escaping @Sendable (AgentClient) async throws -> T, then: ((T) -> Void)? = nil) {
        guard !busy.contains(name) else { return }
        busy.insert(name)
        render()
        Task { @MainActor [weak self] in
            guard let self else { return }
            do {
                let value = try await SettingsAnalytics.change(action, on: action == .pluginUninstall ? .pluginRemoveConfirm : .plugin) {
                    try await session.plugins.write(act)
                }
                busy.remove(name)
                render()
                then?(value)
            } catch {
                busy.remove(name)
                render()
                Alerts.show(failure, Strings.Plugins.words(error), on: self)
            }
        }
    }

    /// Asks whose it is where that is open, then installs it.
    private func askAndInstall(_ plugin: Plugin) {
        guard let catalog = session.plugins.state.catalog else { return }
        PluginScreens.askWhose(plugin, catalog: catalog, from: self) { [weak self] own in self?.install(plugin, private: own) }
    }

    /// Installs it once more; one that needs setting up goes straight on
    /// to its setup sheet.
    func install(_ plugin: Plugin, private own: Bool? = nil) {
        let pluginId = plugin.id
        run("plugin-install", action: .pluginInstall, failure: Strings.Plugins.installFailed, { try await $0.installPlugin(pluginId, private: own) }) { [weak self] installation in
            guard installation.status != .active, !plugin.authMethods.isEmpty else { return }
            self?.presentConfigure(installationId: installation.id)
        }
    }

    /// Installs a feature plugin for the person's account; installed
    /// already, the server answers it as it is.
    func installFeature(_ plugin: Plugin) {
        let (pluginId, engine) = (plugin.id, session.engine)
        run("plugin-install", action: .pluginInstall, failure: Strings.Plugins.installFailed, { try await $0.installPlugin(pluginId) }) { _ in
            Task { await engine.refreshFeatures() }
        }
    }

    func confirmUninstall(_ plugin: Plugin, catalog: PluginCatalog) {
        typealias Text = Strings.Plugins
        Analytics.shared.controlUsed(.pluginUninstall, on: .plugin)
        let alert = UIAlertController(title: Text.uninstallTitle(plugin.name), message: Text.uninstallKeeps(plugin.name), preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: Strings.Common.cancel, style: .cancel))
        alert.addAction(UIAlertAction(title: Text.uninstall, style: .destructive) { [weak self] _ in self?.uninstallFeature(plugin, catalog: catalog) })
        present(alert, animated: true)
    }

    /// Its installation's ID is the plugin's (API.md, "Feature plugins");
    /// one already uninstalled counts as uninstalled.
    func uninstallFeature(_ plugin: Plugin, catalog: PluginCatalog) {
        let id = catalog.installations(of: plugin.id).first?.id ?? plugin.id
        let engine = session.engine
        run("plugin-uninstall", action: .pluginUninstall, failure: Strings.Plugins.uninstallFailed, { try await $0.removePluginInstallation(id) }) { _ in
            Task { await engine.refreshFeatures() }
        }
    }

    /// The setup sheet, for `installationId` or the one the server names.
    @discardableResult
    func presentConfigure(installationId: String? = nil, method: PluginAuthMethod? = nil, start: Bool = false) -> PluginConfigureViewController? {
        guard presentedViewController == nil, let catalog = session.plugins.state.catalog, let plugin = catalog.plugin(pluginId) else { return nil }
        guard let id = installationId ?? catalog.installation(for: plugin)?.id ?? catalog.installations(of: pluginId).last?.id else { return nil }
        let sheet = PluginConfigureViewController(session: session, pluginId: pluginId, installationId: id, method: method?.id)
        let navigation = UINavigationController(rootViewController: sheet)
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        navigation.modalPresentationStyle = .pageSheet
        navigation.sheetPresentationController?.detents = [.large()]
        navigation.sheetPresentationController?.prefersGrabberVisible = true
        present(navigation, animated: true) {
            if start, let method { sheet.connect(method) }
        }
        return sheet
    }

    /// Sets `installation` up by `method`: the sheet, going straight on to
    /// the method's form or the provider's page.
    func setUp(_ installation: PluginInstallation, method: PluginAuthMethod) {
        presentConfigure(installationId: installation.id, method: method, start: true)
    }

    func signOut(_ installation: PluginInstallation) {
        let id = installation.id
        run("installation-\(id)-sign-out", action: .pluginConfigure, failure: Strings.Plugins.signOutFailed) { try await $0.disconnectPluginInstallation(id) }
    }

    func confirmRemove(_ installation: PluginInstallation) {
        typealias Text = Strings.Plugins
        Analytics.shared.controlUsed(.pluginUninstall, on: .plugin)
        let alert = UIAlertController(title: Text.removeTitle(installation.title), message: Text.removeMessage, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: Strings.Common.cancel, style: .cancel))
        alert.addAction(UIAlertAction(title: Text.removeConfirm, style: .destructive) { [weak self] _ in self?.remove(installation) })
        present(alert, animated: true)
    }

    func remove(_ installation: PluginInstallation) {
        let id = installation.id
        run("installation-\(id)-remove", action: .pluginUninstall, failure: Strings.Plugins.removeFailed) { try await $0.removePluginInstallation(id) }
    }
}
#endif
