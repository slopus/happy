#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import HappyStore
import UIKit

/// V2 settings, pushed from the picture in either home's header,
/// laid out as Telegram's settings are (its techniques, none of its code):
/// the navigation bar with back at the left, search (the bar's own
/// integrated search) and the QR button at the right; every computer and account as circles, the chosen one
/// centred and ringed, its name and line under it; then every setting the
/// chosen profile has, in grouped cards, with Appearance and About each a
/// page of their own, as Happy's settings have them.
/// Tapping a profile in the accounts card makes it the active one in
/// place: the page stays, its contents dissolve into that profile's, and
/// that profile's home replaces the old one underneath, unseen
/// (`AppCoordinator.install` keeps this page on top), so back goes there.
///
/// Both kinds of profile have one page, in one order: the profile's
/// picture over its name, the accounts card, who it is, how it looks,
/// Support us, About, then Disconnect or Sign out. A Happy account's
/// picture is only that. A computer's page: the agent's picture, whose menu
/// asks it to change its picture or name (`AgentEditButton`,
/// `ChiefOfStaffAsk`; nothing renamed here, but a Happy Cloud server, in
/// its Edit, `ServerRename`); the person's own Profile
/// there (`ProfileViewController`); Appearance (the theme, which
/// each profile keeps on this phone, and Hide projects). A Happy
/// account's, in the same places: Account and Backup & Restore where the
/// computer has Profile; Language, Voice and Agents beside Appearance;
/// connecting a terminal before Support us. Those pages write to that
/// account's synced settings, so they are on its page alone. Voice is on
/// both: its time is this device's (`CallAllowance`), whichever profile
/// spends it.
final class SettingsViewController: UIViewController, UIScrollViewDelegate, UISearchResultsUpdating, UISearchControllerDelegate, AnalyticsPlaced {
    /// Pushes settings over `controller`, on `computer`'s page (the active
    /// profile's when nil), showing the row `reveal` names if there is one.
    /// Once: a second tap meanwhile does nothing. The agent's two asks,
    /// found by home's search, run as its picture's menu runs them: Happy's
    /// conversation opens over home with the words typed in.
    static func open(context: AppContext, computer: String?, reveal: String? = nil, from controller: UIViewController) {
        guard let navigation = controller.navigationController, navigation.topViewController === controller else { return }
        let asks = [SettingsIndex.changeAgentName.id: ChatPrefill.agentName, SettingsIndex.changeAgentAvatar.id: ChatPrefill.agentAvatar]
        if let ask = reveal.flatMap({ asks[$0] }), let computer, let session = Session.session(for: computer, context: context) {
            // A Happy Cloud server's name: its Edit, over its page.
            if ask != .agentName || !ServerRename.renames(session) {
                return ChiefOfStaffAsk.open(ask, session: session, from: controller)
            }
        }
        let settings = SettingsViewController(context: context, computer: computer)
        settings.reveal = reveal
        settings.editsServer = reveal == SettingsIndex.changeAgentName.id
        navigation.pushViewController(settings, animated: true)
    }

    private struct Profile: Equatable {
        var id: String
        var name: String
        var subtitle: String
        /// What kind it is: Happy Agent or Happy CLI.
        var kind: String = Strings.agentConnection
        var isAgentConnection: Bool
        var isActive: Bool
    }

    private let context: AppContext
    private var shownID: String?
    /// The profiles the page had, to tell one just added.
    private var knownProfiles: Set<String> = []
    private var profiles: [Profile] = []
    private let scroll = UIScrollView()
    private let name = UILabel()
    private let subtitle = UILabel()
    private var cards: [SettingsCardView] = []
    private lazy var footers = SettingsFooters(in: scroll)
    private lazy var headers = SettingsFooters(in: scroll, headers: true)
    private var rows: [[SettingsRow]] = []
    /// What the page shows now, card by card, and where the profiles'
    /// strip is: for the tests, which read the page rather than the screen.
    var shownRowIDs: [[String]] { rows.map { $0.map(\.id) } }
    /// The group names over the cards, top to bottom: for the tests. They
    /// are placed in layout, so this lays out first.
    var shownHeaders: [String] { view.layoutIfNeeded(); return headers.texts }
    var shownRowTitles: [[String]] { rows.map { $0.map(\.title) } }
    var stripFrame: CGRect { settingsLayout.strip }
    /// The ids of the rows drawn with a tick.
    var tickedRowIDs: [String] { rows.joined().filter { $0.value == "✓" }.map(\.id) }
    /// The profile the page is showing, which its heading names.
    var shownProfileID: String? { shownID }

    /// Runs the row `id`'s action, as a finger on it would.
    func tapRow(_ id: String) {
        rows.joined().first { $0.id == id }?.action?()
    }
    /// The row `id` as the page shows it.
    func shownRow(_ id: String) -> SettingsRow? { rows.joined().first { $0.id == id } }
    /// The frames last applied.
    private var settingsLayout = SettingsLayout(width: 0, nameHeight: 0, subtitleHeight: 0, cards: [])
    private lazy var searchController = UISearchController(searchResultsController: nil)
    private var query: String?
    private let empty = UILabel()
    private var observation: AccountsObservation?
    /// Bought, restored or lapsed: Support Happy's row says so at once.
    private var offersObservation: SubscriptionObservation?
    private var prioritizingWatch: Watch?
    private var prioritizing: Bool?
    private var connectionSettingsWatch: Watch?
    private var projectsHidden = false
    /// "Hide subtasks", where the server keeps it: nil where it doesn't.
    private var subtasksHidden: Bool?
    /// "Send read receipts", where the server keeps read receipts: nil where it doesn't.
    private var receiptsSent: Bool?
    /// The shown connection's themes (Happy Theme v1): nil until its
    /// settings are read, and for a Happy CLI account.
    private var themeSettings: ThemeSettings?
    /// Whether the shown computer serves provider sign-in; read from its
    /// health each time it is shown.
    private var providerSignIn = false
    /// Whether the shown computer serves plugins: its home has their row.
    private var pluginsServed = false
    private var monitorServed = false
    /// Whether the shown Happy Cloud server lists the account's devices
    /// (`capabilities.accountDevices`): Devices shows under Profile.
    private var devicesServed = false
    private var devicesServedRead: Task<Void, Never>?
    /// The shown server keeps phones to notify: Happy Cloud always, any
    /// other where its health says `capabilities.pushRegistrations`.
    private var pushServed = false
    private var pushServedRead: Task<Void, Never>?
    /// The shown server's billing, where the reader may manage it
    /// (`payments.manage`): Billing shows only once `GET /v0/payments`
    /// has answered, and never after a refusal.
    private var billing: PaymentsAccount?
    private var billingRead: Task<Void, Never>?
    private var providerSignInRead: Task<Void, Never>?
    /// What the shown computer's new sessions start on, and its models
    /// followed while its page shows, for New Sessions.
    private var modelPreferences = ModelPreferences()
    private var modelsWatch: Watch?
    private var accessWatch: Watch?
    /// The person's own profile on the computer shown, for its row.
    private var profileWatch: (id: String, watch: Watch)?
    private var profileName = ""
    private var profilePhoto: UIImage?
    private var appeared = false
    /// The profile's picture over its name; on a connection's page, the
    /// agent's, with its pencil and menu.
    let agentButton = AgentEditButton()
    /// The nested page open over this one, drawn again with it.
    private weak var page: SettingsPageViewController?
    /// The Happy account's own settings, while its page shows.
    private var settingsObservation: StoreObservation?
    private var snapshot = SettingsSnapshot()
    private var images: [String: UIImage] = [:]
    /// The placeholder each account without a picture moves as.
    private var liveSeeds: [String: String] = [:]
    private var imageKeys: [String: String] = [:]
    private var imageJobs: [String: Task<Void, Never>] = [:]
    private var busy = false
    private var connecting = false
    private var versionClicks = MultiClickCounter()
    private var switching: Task<Void, Never>?
    /// The profile last chosen, which the switches in line end on.
    private var wanted: String?
    /// The row home's search found, shown once the page is on screen
    /// and has it (a row that waits on the computer comes a moment later).
    private var reveal: String?
    /// Opened to rename the server: its Edit, once the page is up.
    private var editsServer = false
    nonisolated(unsafe) private var rootChange: NSObjectProtocol?
    /// Support Happy's boba, one for the page, so it plays once and holds.
    private lazy var boba = SupportBobaArt()
    /// What the Voice row and page say; tests give their own.
    var voiceStatus: () -> AgentVoiceStatus = { AgentVoiceStatus.current() }

    init(context: AppContext, computer: String?) {
        self.context = context
        shownID = computer
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(Palette.settingsGround)
        view.accessibilityIdentifier = "settings"
        scroll.alwaysBounceVertical = true
        scroll.keyboardDismissMode = .interactive
        scroll.delegate = self
        view.addSubview(scroll)
        name.font = Fonts.ui(.medium, size: 28)
        name.textColor = UIColor(Palette.settingsText)
        name.textAlignment = .center
        name.accessibilityIdentifier = "settings-name"
        subtitle.font = Fonts.ui(.regular, size: 17)
        subtitle.textColor = UIColor(Palette.settingsSecondary)
        subtitle.textAlignment = .center
        agentButton.ask = { [weak self] in self?.ask($0) }
        agentButton.isHidden = true
        scroll.addSubview(agentButton)
        scroll.addSubview(name)
        scroll.addSubview(subtitle)
        empty.text = Strings.nothingFound
        empty.font = Fonts.ui(.regular, size: 17)
        empty.textColor = UIColor(Palette.settingsSecondary)
        empty.textAlignment = .center
        empty.isHidden = true
        scroll.addSubview(empty)
        setUpBar()
        // Support Happy's words follow the person's text size; the row grows.
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (self: Self, _) in self.view.setNeedsLayout() }
        observation = context.account.observeAccounts { [weak self] _ in self?.reload() }
        NotificationCenter.default.addObserver(self, selector: #selector(voiceChanged), name: Session.agentCallsChanged, object: nil)
        offersObservation = Offers.shared.observe { [weak self] in self?.rebuild() }
        // A switch made here builds the new home in its account's language:
        // this page, kept over it, speaks it too.
        rootChange = NotificationCenter.default.addObserver(forName: AppCoordinator.rootDidChange, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.rebuild() }
        }
        reload()
    }

    deinit {
        if let rootChange { NotificationCenter.default.removeObserver(rootChange) }
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        // Back from Welcome without signing in: no account is being added.
        if context.account.isAddingAccount, presentedViewController == nil { context.account.cancelAddingAccount() }
        // Back from a page over this one: the Profile row reads its profile again.
        if appeared, let id = profileWatch?.id { Session.session(for: id, context: context)?.profile.refresh() }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        placeAppeared(analyticsScreen)
        appeared = true
        if editsServer {
            editsServer = false
            reveal = nil
            return editServer()
        }
        guard reveal != nil else { return }
        showRevealed()
        // A row that hasn't come by now isn't coming.
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in self?.reveal = nil }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        placeWillDisappear()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        placeDisappeared(analyticsScreen)
    }

    /// Settings, or its search while the field is open.
    var analyticsScreen: AnalyticsEvent.Screen? { query == nil ? .settings : .settingsSearch }

    /// The row search found: scrolled to the middle and flashed, for the
    /// person to change or open; nothing runs on its own (a link would
    /// leave the app, an ask would open a conversation).
    private func showRevealed() {
        guard let id = reveal, query == nil, view.window != nil else { return }
        if !rows.joined().contains(where: { $0.id == id }), let page = page(holding: id) {
            reveal = nil
            return open(page, reveal: id)
        }
        guard let card = rows.firstIndex(where: { $0.contains { $0.id == id } }),
              let index = rows[card].firstIndex(where: { $0.id == id }), cards.indices.contains(card) else { return }
        reveal = nil
        view.layoutIfNeeded()
        if let y = settingsLayout.revealOffset(card: card, row: index, viewport: scroll.bounds.height, insets: LayoutInsets(scroll.adjustedContentInset)) {
            scroll.setContentOffset(CGPoint(x: scroll.contentOffset.x, y: y), animated: true)
        }
        cards[card].flash(index)
    }

    override func didMove(toParent parent: UIViewController?) {
        super.didMove(toParent: parent)
        guard parent == nil else { return }
        // Gone with Welcome over it, its account was never added.
        if context.account.isAddingAccount { context.account.cancelAddingAccount() }
    }

    // MARK: Bar

    /// The system's back and the bar's own search, which grows into a field
    /// in the bar. No title: the profile's picture and name head the page.
    /// No QR button: scanning is Add's.
    private func setUpBar() {
        navigationItem.largeTitleDisplayMode = .never
        HeaderBar.edge(scroll, in: self)
        searchController.searchResultsUpdater = self
        searchController.delegate = self
        searchController.obscuresBackgroundDuringPresentation = false
        searchController.searchBar.placeholder = Strings.searchSettings
        searchController.searchBar.searchTextField.accessibilityIdentifier = "settings-search-field"
        navigationItem.searchController = searchController
        navigationItem.hidesSearchBarWhenScrolling = false
        navigationItem.preferredSearchBarPlacement = .integratedButton
        // In the bar at the top, not iOS 26's toolbar at the bottom.
        if #available(iOS 26.0, *) { navigationItem.searchBarPlacementAllowsToolbarIntegration = false }
        definesPresentationContext = true
    }

    // MARK: Profiles

    private var shown: Profile? { profiles.first { $0.id == shownID } }

    /// Computers first, then Happy accounts, each in the order added.
    private func reload() {
        let accounts = context.account.accounts
        let direct = context.account.agentConnections.accounts
        profiles = (accounts.filter(\.isAgentConnection) + accounts.filter { !$0.isAgentConnection }).map { account in
            if account.isAgentConnection, let computer = direct.first(where: { $0.id == account.id }) {
                return Profile(id: account.id, name: computer.name, subtitle: Strings.AccountKind.subtitle(Strings.agentConnection, computer.revoked && computer.server != nil ? Strings.ServerSignIn.needsSignIn : computer.status.title), isAgentConnection: true, isActive: account.isActive)
            }
            // One with no name of its own is already called by its kind.
            let username = account.username.map { "@\($0)" }
            let subtitle = account.shownName == account.kindName ? username ?? "" : Strings.AccountKind.subtitle(account.kindName, username)
            return Profile(id: account.id, name: account.shownName, subtitle: subtitle, kind: account.kindName, isAgentConnection: false, isActive: account.isActive)
        }
        // With none left, the window's root is the link screen and this
        // page goes with the old one (`AppCoordinator.install`); it lets
        // go of what it watched meanwhile.
        guard !profiles.isEmpty else {
            shownID = nil
            return watchShown()
        }
        // One added while this page is open (Add Agent) is the active one:
        // the page turns to it, as the tick does.
        if !knownProfiles.isEmpty, let added = profiles.first(where: { $0.isActive && !knownProfiles.contains($0.id) }) { shownID = added.id }
        knownProfiles = Set(profiles.map(\.id))
        if shown == nil { shownID = (profiles.first(where: \.isActive) ?? profiles[0]).id }
        for account in accounts { loadImage(account) }
        watchShown()
        rebuild()
    }

    private func loadImage(_ account: AccountSummary) {
        let key = ProfilePictures.key(account, context: context)
        guard imageKeys[account.id] != key else { return }
        imageKeys[account.id] = key
        imageJobs[account.id]?.cancel()
        // What it has now in the first build, the picture when it comes.
        if let placeholder = ProfilePictures.immediate(account, context: context) { images[account.id] = placeholder }
        liveSeeds[account.id] = ProfilePictures.liveSeed(account, context: context)
        imageJobs[account.id] = Task { [weak self] in
            guard let self else { return }
            let image = await ProfilePictures.load(account, context: context)
            guard !Task.isCancelled, imageKeys[account.id] == key else { return }
            images[account.id] = image
            rebuild()
        }
    }

    /// The account tapped in the card, or found by search: it becomes the
    /// active profile without leaving this page. Search closes first; the
    /// page dissolves into the profile's at once, where it was scrolled to;
    /// its home replaces the old one under this page once the switch is
    /// made (`AppCoordinator.install`).
    private func choose(_ index: Int) {
        guard profiles.indices.contains(index) else { return }
        let profile = profiles[index]
        if query != nil { endSearch() }
        if shownID != profile.id {
            shownID = profile.id
            watchShown()
            crossfade()
        }
        // One switch at a time, and only the last choice still wanted (one
        // back to the active profile too, behind a switch away from it); a
        // failed one turns the page back to the profile that is active.
        let previous = switching
        let account = context.account
        wanted = profile.id
        switching = Task { [weak self] in
            await previous?.value
            guard self?.wanted ?? profile.id == profile.id,
                  account.accounts.first(where: { $0.id == profile.id })?.isActive == false else { return }
            do {
                try await Analytics.shared.accountSwitch(on: .screen(self?.analyticsScreen ?? .settings)) {
                    try await account.switchAccount(to: profile.id)
                }
            } catch is CancellationError {
                // A later choice took its place.
            } catch {
                guard let self, view.window != nil, shownID == profile.id else { return }
                shownID = account.accounts.first(where: \.isActive)?.id
                crossfade { self.reload() }
                Alerts.show(Strings.couldNotSwitch, error.localizedDescription, on: self)
            }
        }
    }

    /// The page's contents dissolve into what `change` makes of them (a
    /// fresh build by default), as home does on a switch: the same length
    /// and curve (`AppCoordinator.rootCrossfade`). Only the scrolling part
    /// changes; the bar and its search stay where they are. The page keeps
    /// its place, unless the new one ends before it (`SettingsLayout.keptOffset`).
    private func crossfade(_ change: (() -> Void)? = nil) {
        let apply = {
            UIView.performWithoutAnimation {
                if let change { change() } else { self.rebuild() }
                self.view.layoutIfNeeded()
                let offset = self.settingsLayout.keptOffset(self.scroll.contentOffset.y, viewport: self.scroll.bounds.height, insets: LayoutInsets(self.scroll.adjustedContentInset))
                if offset != self.scroll.contentOffset.y { self.scroll.setContentOffset(CGPoint(x: self.scroll.contentOffset.x, y: offset), animated: false) }
            }
        }
        guard view.window != nil else { return apply() }
        UIView.transition(with: scroll, duration: AppCoordinator.rootCrossfade, options: [.transitionCrossDissolve, .allowUserInteraction], animations: apply)
    }

    /// Telegram's "Add Account": the one Add flow, Happy Cloud or Local
    /// Happy as the account menu's Add asks (`AccountAdding.connect`).
    private func connectAgent() {
        AccountAdding.connect(context: context, from: self)
    }

    /// Another Happy account, beside the profiles there are.
    private func addHappyAccount() {
        guard isTop else { return }
        AccountAdding.begin(context: context, from: self)
    }

    private func watchShown() {
        watchProfile()
        connectionSettingsWatch?.invalidate(); connectionSettingsWatch = nil
        projectsHidden = false
        subtasksHidden = nil
        receiptsSent = nil
        themeSettings = nil
        pluginsServed = false
        monitorServed = false
        devicesServed = false
        devicesServedRead?.cancel(); devicesServedRead = nil
        pushServed = false
        pushServedRead?.cancel(); pushServedRead = nil
        billing = nil
        billingRead?.cancel(); billingRead = nil
        providerSignIn = false
        providerSignInRead?.cancel(); providerSignInRead = nil
        modelPreferences = ModelPreferences()
        modelsWatch?.invalidate()
        modelsWatch = nil
        accessWatch?.invalidate()
        accessWatch = nil
        prioritizingWatch?.invalidate()
        prioritizingWatch = nil
        prioritizing = nil
        settingsObservation = nil
        snapshot = SettingsSnapshot()
        guard let profile = shown else { return }
        if !profile.isAgentConnection {
            // Only the active account has a session to read.
            guard let session = context.account.session, session.keys.anonID == profile.id else { return }
            settingsObservation = session.store.observeSettings { [weak self] snapshot in
                guard let self, self.snapshot != snapshot else { return }
                self.snapshot = snapshot
                rebuild()
            }
            return
        }
        guard let session = Session.session(for: profile.id, context: context) else { return }
        accessWatch = session.watchAccess { [weak self] in self?.rebuild() }
        connectionSettingsWatch = session.watchHome { [weak self] snapshot in
            guard let self else { return }
            let hidden = DesktopSettingKeys.projectsHidden(snapshot.settings)
            let preferences = ModelPreferences(snapshot.settings)
            let plugins = snapshot.allRows.contains { $0.targetKind == "plugins" }
            let monitor = MonitorScreens.offered(snapshot)
            let subtasks = snapshot.hidesSubtasksServed ? DesktopSettingKeys.subtasksHidden(snapshot.settings) : nil
            let sent = snapshot.serves("readReceipts") ? ReceiptSettingKeys.sends(snapshot.settings) : nil
            let themes = ThemeSettings(snapshot.settings)
            guard hidden != projectsHidden || preferences != modelPreferences || plugins != pluginsServed || monitor != monitorServed
                    || subtasks != subtasksHidden || sent != receiptsSent || themes != themeSettings else { return }
            themeSettings = themes
            projectsHidden = hidden
            subtasksHidden = subtasks
            receiptsSent = sent
            modelPreferences = preferences
            pluginsServed = plugins
            monitorServed = monitor
            rebuild()
        }
        modelsWatch = session.models.watch { [weak self] in self?.rebuild() }
        session.models.load()
        billingRead = Task { [weak self, client = session.client] in
            guard let account = try? await client.payments(), !Task.isCancelled, let self else { return }
            billing = account
            rebuild()
        }
        if session.isCloud {
            pushServed = true
            devicesServedRead = Task { [weak self, client = session.client] in
                guard await client.servesAccountDevices(), !Task.isCancelled, let self else { return }
                devicesServed = true
                rebuild()
            }
        } else {
            pushServedRead = Task { [weak self, client = session.client] in
                guard (try? await client.health().capabilities?.pushRegistrations) == true, !Task.isCancelled, let self else { return }
                pushServed = true
                rebuild()
            }
            providerSignInRead = Task { [weak self, client = session.client] in
                guard (try? await client.servesProviderSignIn()) == true, !Task.isCancelled, let self else { return }
                providerSignIn = true
                rebuild()
            }
        }
        prioritizingWatch = session.watch { [weak self] snapshot in
            guard let self, prioritizing != snapshot.prioritizing else { return }
            prioritizing = snapshot.prioritizing
            rebuild()
        }
    }

    /// The Profile row follows the shown computer's profile: read once
    /// when the computer is shown, then as it changes.
    private func watchProfile() {
        let id = shown.flatMap { $0.isAgentConnection ? $0.id : nil }
        guard profileWatch?.id != id else { return }
        profileWatch?.watch.invalidate()
        profileWatch = nil
        profileName = ""
        profilePhoto = nil
        guard let id, let session = Session.session(for: id, context: context) else { return }
        let source = session.profile
        profileWatch = (id, source.watch { [weak self, weak source] in
            let photo = source?.photo ?? source?.placeholder
            guard let self, let source, profileName != source.state.name || profilePhoto !== photo else { return }
            profileName = source.state.name
            profilePhoto = photo
            rebuild()
        })
        source.refresh()
    }

    // MARK: Rows

    /// Every account and agent connection this phone has, in one card, the
    /// active one ticked, with Connect Agent under them. Tapping one makes
    /// it the active one in place; there is no selector and no second Add
    /// anywhere on the page. Every kind is one
    /// row: its picture (or the placeholder its ID picks) round, its name,
    /// and the tick, as the switcher's menu draws them. No row has a line
    /// of its own; the chosen one's is under its name at the top.
    private func accountRows() -> [SettingsRow] {
        typealias Row = SettingsRow
        // The tick is on the profile the page shows: the active one, or the
        // one just tapped while the switch to it is made. A signed-in Happy
        // account and an open agent connection both call themselves active;
        // the page shows the first in the order shown, the connection, the
        // same one the switcher names.
        var rows: [SettingsRow] = profiles.enumerated().map { index, profile in
            let server = context.account.agentConnections.server(for: profile.id)
            return Row(
                id: "account:\(profile.id)",
                title: profile.name,
                avatar: true,
                image: images[profile.id],
                liveSeed: liveSeeds[profile.id],
                value: profile.id == shownID ? "✓" : nil,
                accessory: .none,
                action: { [weak self] in self?.choose(index) },
                // Any of them goes from here, the shown one or not.
                menu: [Row.MenuItem(title: profile.isAgentConnection && server == nil ? Strings.disconnect : Strings.signOut, glyph: "log-out-outline", destructive: true) { [weak self] in
                    self?.remove(profile.id, direct: profile.isAgentConnection)
                }]
            )
        }
        rows.append(Row(SettingsIndex.connectAgent, accessory: .none, action: { [weak self] in self?.connectAgent() }))
        return rows
    }

    private func rowsFor(_ profile: Profile) -> [[SettingsRow]] {
        typealias Row = SettingsRow
        typealias Index = SettingsIndex
        let id = profile.id
        if profile.isAgentConnection {
            let server = context.account.agentConnections.server(for: id)
            let revoked = context.account.agentConnections.accounts.first { $0.id == id }?.revoked == true
            // A Happy Cloud server signs in through the Cloud account, and an
            // ended session signs in again from home's signed-out page: no
            // Server or Sign In Again rows here.
            let serverRows: [[SettingsRow]] = server.flatMap { HappyCloud.isCloud($0) ? nil : $0 }.map { origin in
                [[
                    Row(id: "server", title: Strings.ServerSignIn.server, value: HappyCloud.handle(server: origin) ?? URLComponents(string: origin)?.host ?? origin, accessory: .none),
                    Row(id: "server-sign-in", title: revoked ? Strings.ServerSignIn.needsSignIn : Strings.ServerSignIn.signInAgain, accessory: .none, action: { [weak self] in
                        guard let self else { return }
                        let instanceId = context.account.agentConnections.accounts.first { $0.id == id }?.instanceId
                        AccountAdding.signInToServer(context: context, from: self, server: origin, instanceId: instanceId)
                    }),
                ]]
            } ?? []
            let removal: [[SettingsRow]] = [[
                Row(id: server == nil ? "disconnect" : "sign-out", title: server == nil ? Strings.disconnect : Strings.ServerSignIn.signOut, accessory: .none, destructive: true, action: { [weak self] in self?.remove(id, direct: true) }),
            ]]
            // Compute and Secrets follow Inference and policy, as on desktop.
            let session = Session.session(for: id, context: context)
            let computeRows: [SettingsRow]
            if let session, ComputeViewController.offered(session) {
                computeRows = [Row(Index.computes, action: { [weak self] in
                    guard let self, ComputeViewController.offered(session) else { return }
                    navigationController?.pushViewController(ComputeViewController(session: session), animated: true)
                })]
            } else { computeRows = [] }
            let metadataRows: [SettingsRow] = session.flatMap { session in
                guard session.isCloud else { return nil }
                return [CloudMetadataViewController.Page.secrets].map { page in
                    Row(page.entry, action: { [weak self] in
                        guard let self else { return }
                        CloudMetadataViewController.open(page, session: session, from: self)
                    })
                }
            } ?? []
            // Usage closes the group, as desktop's Agents group has it; every
            // agent connection has one.
            let usageRows: [SettingsRow] = session.map { session in
                [Row(Index.usage, action: { [weak self] in
                    guard let self else { return }
                    TeamActivityViewController.openUsage(session: session, from: self)
                })]
            } ?? []
            // The System Monitor, after Usage: the computer's own, else a
            // System Monitor Surface it keeps (`MonitorScreens`).
            let monitorRows: [SettingsRow] = monitorServed ? session.map { session in
                [Row(Index.systemMonitor, action: { [weak self] in
                    guard let self else { return }
                    MonitorScreens.open(session: session, from: self)
                })]
            } ?? [] : []
            // Plugins ends the group, as desktop's Settings has it, where the
            // server serves them.
            let pluginRows: [SettingsRow] = pluginsServed ? Session.session(for: id, context: context).map { session in
                [Row(Index.plugins, action: { [weak self] in
                    self?.navigationController?.pushViewController(PluginsViewController(session: session), animated: true)
                })]
            } ?? [] : []
            // Desktop's sidebar, group for group: its unheaded first group
            // (General, here Appearance; Account, here Profile; Voice; and
            // the phone's Data and Storage), then Agents (what new sessions
            // start on, Inference, Compute, Secrets, Usage). The phone's own cards keep their
            // places: the accounts and the server at the top, Support
            // Happy under the first group, Privacy and About at the end.
            // The server's own settings, after Appearance, for its owner
            // where it has read receipts.
            let serverSettingsRows: [SettingsRow] = session.flatMap { session in
                ServerSettingsViewController.offered(session, receiptsServed: receiptsSent != nil) ? [Row(Index.server, action: { [weak self] in
                    self?.navigationController?.pushViewController(ServerSettingsViewController(session: session), animated: true)
                })] : nil
            } ?? []
            let groups: [[SettingsRow]] = [
                [
                    Row(Index.appearance, action: { [weak self] in self?.open(.appearance) }),
                ] + serverSettingsRows + [
                    Row(Index.profile, image: profilePhoto, value: profileName.isEmpty ? nil : profileName, action: { [weak self] in self?.openProfile() }),
                ] + devicesRows(session) + [
                    Row(Index.agentVoice, value: session?.isCloud == true ? session?.voiceRoute : voiceValue(), action: { [weak self] in self?.open(.agentVoice) }),
                    Row(Index.dataStorage, action: { [weak self] in self?.open(.dataStorage) }),
                ] + notificationsRows(session),
                [supportRow()],
                ([Row(Index.agents, action: { [weak self] in self?.open(.agents) })] + providersRows(id) + providerAccountRows(id) + computeRows + metadataRows + usageRows + monitorRows + pluginRows).withHeader(Strings.SettingsGroups.agents),
            ]
            // Members and Teams, desktop's Server group, on Happy Cloud;
            // then Billing, wherever the server lets the reader manage it.
            let serverGroup: [SettingsRow] = session.map { session in
                let people = session.isCloud ? [
                    Row(Index.members, action: { [weak self] in self?.navigationController?.pushViewController(MembersViewController(session: session), animated: true) }),
                    Row(Index.teams, action: { [weak self] in self?.navigationController?.pushViewController(TeamsViewController(session: session), animated: true) }),
                ] : []
                let billingRows = billing.map { account in
                    [Row(Index.billing, action: { [weak self] in
                        self?.navigationController?.pushViewController(BillingViewController(session: session, account: account), animated: true)
                    })]
                } ?? []
                return (people + billingRows).withHeader(Strings.SettingsGroups.team)
            } ?? []
            return ([
                accountRows(),
            ] + serverRows + groups + [
                serverGroup,
                [Row(Index.privacySettings, action: { [weak self] in self?.open(.privacy) })],
                aboutRows(),
            ] + removal).filter { !$0.isEmpty }
        }
        return [
            accountRows(),
            [
                Row(Index.account, action: { [weak self] in self?.open(.account) }),
                Row(Index.backupRestore, action: { [weak self] in self?.open(.backup) }),
            ],
            [
                Row(Index.appearance, action: { [weak self] in self?.push(.settingsAppearance, for: id) }),
                Row(Index.language, action: { [weak self] in self?.open(.language) }),
                Row(Index.agentVoice, value: voiceValue(), action: { [weak self] in self?.open(.agentVoice) }),
                Row(Index.agents, action: { [weak self] in self?.push(.settingsAgents, for: id) }),
                Row(Index.dataStorage, action: { [weak self] in self?.open(.dataStorage) }),
            ],
            [
                Row(Index.scanTerminal, accessory: .none, action: { [weak self] in self?.connectTerminal(scanning: true) }),
                Row(Index.enterTerminal, accessory: .none, action: { [weak self] in self?.connectTerminal(scanning: false) }),
            ],
            [Row(Index.supportUs, action: { [weak self] in self?.open(.supportUs) })],
            [Row(Index.privacySettings, action: { [weak self] in self?.open(.privacy) })],
            aboutRows(),
            [Row(id: "sign-out", title: Strings.signOut, accessory: .none, destructive: true, action: { [weak self] in self?.remove(id, direct: false) })],
        ].filter { !$0.isEmpty }
    }

    /// Devices, under Profile, both the person's own account (desktop's
    /// Settings › Devices), where the Happy Cloud server lists them.
    private func devicesRows(_ session: Session?) -> [SettingsRow] {
        guard devicesServed, let session, session.isCloud else { return [] }
        return [SettingsRow(SettingsIndex.devices, action: { [weak self] in
            self?.navigationController?.pushViewController(AccountDevicesViewController(session: session), animated: true)
        })]
    }

    /// Support Happy, under Profile: the boba, still, that Happy is open
    /// source and, quieter under it, the ask; a subscriber is thanked and
    /// told where to manage it. It pushes Support Happy's own page, where
    /// the boba moves.
    private func supportRow() -> SettingsRow {
        typealias Text = Strings.AgentVoice
        let subscribed = voiceStatus().subscribed
        var row = SettingsRow(id: SettingsIndex.supportBoba.id, title: subscribed ? Text.supportThanksTitle : Text.supportTitle, action: { [weak self] in self?.openSupport() })
        row.subtitle = subscribed ? Text.supportManage : Text.supportLine
        row.art = boba
        row.spoken = subscribed ? Text.supportThanksSpoken : Text.supportSpoken
        return row
    }

    private func openSupport() {
        guard isTop else { return }
        // Always the support page, on sale or not.
        navigationController?.pushViewController(SupportViewController(), animated: true)
    }

    /// The Voice row's value: the free time left on this device.
    @objc private func voiceChanged() { rebuild() }

    private func voiceValue() -> String {
        let minutes = voiceStatus().minutesLeft
        return minutes > 0 ? Strings.AgentVoice.minutesLeft(minutes) : Strings.AgentVoice.usedUp
    }

    /// The pages a row opens in settings' cards.
    enum Page: CaseIterable {
        case appearance, agents, supportUs, account, backup, language, dataStorage, agentVoice, privacy
    }

    /// Whether `profile`'s page has `page`: a computer's look, or a Happy
    /// account's own pages, once that account is the active one.
    private func has(_ page: Page, _ profile: Profile) -> Bool {
        switch page {
        case .appearance, .agents: profile.isAgentConnection
        case .agentVoice: profile.isAgentConnection || activeSession != nil
        case .privacy: true
        // An agent connection's is Support Happy, the boba row.
        case .supportUs: !profile.isAgentConnection
        case .dataStorage: profile.isAgentConnection || activeSession != nil
        case .account, .backup, .language: !profile.isAgentConnection && activeSession != nil
        }
    }

    private func make(_ page: Page) -> SettingsPageViewController? {
        switch page {
        case .appearance: SettingsPageViewController(title: SettingsIndex.appearance.title, screen: .settingsAppearance) { [weak self] in self?.appearanceRows() ?? [] }
        case .agents: SettingsPageViewController(title: SettingsIndex.agents.title, screen: .settingsAgents) { [weak self] in self?.agentRows() ?? [] }
        case .privacy: SettingsPageViewController(title: SettingsIndex.privacySettings.title, screen: .settingsPrivacy) { [weak self] in self.map { [[$0.agentActionsRow(), $0.locationRow()].compactMap { $0 }, [$0.analyticsRow()], [$0.privacyPolicyRow()]].filter { !$0.isEmpty } } ?? [] }
        case .supportUs: SupportUsViewController()
        case .account: activeSession.map { AccountSettingsViewController(context: context, session: $0) }
        case .backup: activeSession.map { BackupSettingsViewController(context: context, session: $0) }
        case .agentVoice: AgentVoiceViewController(session: shown.flatMap { $0.isAgentConnection ? Session.session(for: $0.id, context: context) : nil }, status: voiceStatus)
        case .language: activeSession.map { SettingsLanguageViewController(session: $0) }
        case .dataStorage:
            // The shown profile's media: a computer's library, or the active account's.
            DataStorageViewController(library: shown.flatMap { $0.isAgentConnection ? MediaLibrary.agent($0.id) : nil } ?? activeSession?.media,
                                      connection: { [weak self] in self?.connectionPage() })
        }
    }

    /// The rows `page` shows, for search.
    private func rows(_ page: Page) -> [[SettingsRow]] {
        if page == .appearance { return appearanceRows() }
        return make(page)?.makeRows() ?? []
    }

    /// The page that holds the row `id`, if a page does.
    private func page(holding id: String) -> Page? {
        guard let profile = shown else { return nil }
        return Page.allCases.first { page in has(page, profile) && rows(page).joined().contains { $0.id == id } }
    }

    /// The agent's asks go to the Chief of Staff: a cloud role must be
    /// able to write to it (`RoleGate`).
    private func mayAsk(_ id: String) -> Bool {
        Session.session(for: id, context: context)?.gate.allowsSending(toChiefOfStaff: true) ?? true
    }

    /// Whether the picture's menu has "Edit name" (`ServerRename`).
    private func nameable(_ id: String) -> Bool {
        Session.session(for: id, context: context).map(ServerRename.offered) ?? true
    }

    #if DEBUG || HAPPY_FIXTURES
    /// The harness's `-openAppearance`.
    func openAppearanceForHarness() { open(.appearance) }
    #endif

    private func open(_ page: Page, reveal: String? = nil) {
        guard isTop, let controller = make(page) else { return }
        controller.reveal = reveal
        self.page = controller
        navigationController?.pushViewController(controller, animated: true)
    }

    /// A computer's look on this phone: the theme, whether home shows
    /// projects (desktop's account setting, which home follows; there is
    /// deliberately no renderer or layout choice here), whether a shimmer
    /// runs in Low Power Mode and whether a chat groups its tool calls (the
    /// phone's own, for every profile).
    private func appearanceRows() -> [[SettingsRow]] {
        typealias Row = SettingsRow
        guard let id = shown?.id else { return [] }
        return themeRows(id) + [
            HappyCloud.isCloud(context.account.agentConnections.server(for: id)) ? [] : [Row(SettingsIndex.hideProjects, accessory: .toggle, isOn: projectsHidden, toggled: { [weak self] on in
                guard let self, shown?.id == id, !HappyCloud.isCloud(context.account.agentConnections.server(for: id)),
                      let engine = context.account.agentConnections.syncEngine(for: id) else { return }
                projectsHidden = on
                Task { try? await engine.setProjectsHidden(on) }
            })],
            subtasksHidden.map { hidden in
                [Row(SettingsIndex.hideSubtasks, accessory: .toggle, isOn: hidden, toggled: { [weak self] on in
                    guard let self, shown?.id == id, let engine = context.account.agentConnections.syncEngine(for: id) else { return }
                    subtasksHidden = on
                    Task { try? await engine.setSubtasksHidden(on) }
                })].withFooter(Strings.SubtasksHidden.description)
            } ?? [],
            receiptsSent.map { sent in
                [Row(SettingsIndex.sendReadReceipts, accessory: .toggle, isOn: sent, toggled: { [weak self] on in
                    guard let self, shown?.id == id, let engine = context.account.agentConnections.syncEngine(for: id) else { return }
                    receiptsSent = on
                    Task { [weak self] in
                        do {
                            try await engine.setSetting(ReceiptSettingKeys.send, value: .bool(on))
                        } catch {
                            // Kept as it was: say so rather than seem to have stopped sharing.
                            guard let self, receiptsSent == on else { return }
                            receiptsSent = !on
                            rebuild()
                            let alert = UIAlertController(title: Strings.Receipts.changeFailed, message: nil, preferredStyle: .alert)
                            alert.addAction(UIAlertAction(title: Strings.Receipts.ok, style: .cancel))
                            present(alert, animated: true)
                        }
                    }
                })].withFooter(Strings.Receipts.sendFooter)
            } ?? [],
            [Row(SettingsIndex.shimmerInLowPower, accessory: .toggle, isOn: ShimmerClock.shared.shimmersInLowPower, toggled: { on in
                ShimmerClock.shared.shimmersInLowPower = on
            })].withFooter(Strings.LowPowerShimmer.description),
            // This phone's: a chat open under Settings reads it as it comes back.
            [Row(SettingsIndex.groupToolCalls, accessory: .toggle, isOn: context.account.localSettings.groupsToolCalls, toggled: { [weak self] on in
                self?.context.account.localSettings.groupsToolCalls = on
            })].withFooter(Strings.ToolSections.description),
            // This phone's: a chat open under Settings reads it as it comes back.
            [Row(SettingsIndex.showThinking, accessory: .toggle, isOn: context.account.localSettings.showsThinking, toggled: { [weak self] on in
                self?.context.account.localSettings.showsThinking = on
            })].withFooter(Strings.ThinkingShown.description),
            // This phone's: a chat open under Settings reads it as it comes back.
            [Row(SettingsIndex.alwaysBubbles, accessory: .toggle, isOn: context.account.localSettings.alwaysBubbles, toggled: { [weak self] on in
                self?.context.account.localSettings.alwaysBubbles = on
            })].withFooter(Strings.AlwaysBubbles.description),
            // This phone's: home lays it on as it comes back.
            [Row(SettingsIndex.highlightSubtasks, accessory: .toggle, isOn: context.account.localSettings.highlightsSubtasks, toggled: { [weak self] on in
                self?.context.account.localSettings.highlightsSubtasks = on
            })].withFooter(Strings.SubtaskHighlight.description),
        ]
    }

    /// A computer's Agents: what new sessions start on, as desktop's
    /// General › New sessions has it, row for row and in its words, each
    /// value a pull-down and each description its card's footer. They are
    /// the person's own settings on the computer (`ModelPreferences`), so
    /// they follow them across devices. The model, effort and access shown
    /// are what a new session starts on now, fallbacks taken.
    private func agentRows() -> [[SettingsRow]] {
        typealias Row = SettingsRow
        typealias Text = Strings.NewSessions
        guard let id = shown?.id, let session = Session.session(for: id, context: context) else { return [] }
        let preferences = modelPreferences
        let catalog = session.models.catalog
        let mode = catalog?.startMode(preferences)
        let model = mode.flatMap { catalog?.model($0) }
        func menu<Choice: Equatable & Sendable>(_ control: AnalyticsEvent.Control, _ choices: [Choice], current: Choice?, title: @escaping (Choice) -> String, pick: @escaping @Sendable (Choice, inout ModelPreferences) -> Void) -> () -> UIMenu? {
            { [weak self] in
                UIMenu(children: choices.map { choice in
                    UIAction(title: title(choice), state: choice == current ? .on : .off) { _ in
                        self?.updateModelPreferences(control) { pick(choice, &$0) }
                    }
                })
            }
        }
        var start = Row(id: "agents-start", title: Text.startOn, value: Text.start(preferences.start), accessory: .none)
        start.pullDown = menu(.settingDefaultModel, [ModelPreferences.Start.lastSession, .defaultModel], current: preferences.start, title: Text.start) { $1.start = $0 }
        var defaultModel = Row(id: "agents-model", title: Text.defaultModel,
                               value: catalog == nil ? Text.reading : model?.name ?? mode?.modelId, accessory: .none)
        if let catalog, let mode {
            defaultModel.pullDown = { [weak self] in
                UIMenu(children: Self.servedModels(catalog).map { service in
                    UIMenu(title: service.label, options: .displayInline, children: service.models.map { choice in
                        UIAction(title: choice.name, state: choice.id == mode.modelId ? .on : .off) { _ in
                            self?.updateModelPreferences(.settingDefaultModel) { $0.modelId = choice.id }
                        }
                    })
                })
            }
        }
        var effort = Row(id: "agents-effort", title: Text.defaultEffort,
                         value: model.flatMap { $0.efforts.isEmpty ? nil : mode.map { ModelMenus.effortName($0.effort) } }, accessory: .none)
        if let model, let mode, !model.efforts.isEmpty {
            effort.pullDown = menu(.settingDefaultEffort, model.efforts, current: mode.effort, title: ModelMenus.effortName) { $1.effort = $0 }
        }
        let access = mode?.permissionMode ?? preferences.permissionMode ?? "auto"
        var permission = Row(id: "agents-access", title: Text.defaultAccess, value: Strings.permissionName(access), accessory: .none)
        permission.pullDown = menu(.settingPermissionMode, ModelPickers.permissionModes, current: access, title: Strings.permissionName) { $1.permissionMode = $0 }
        return [
            [start].withFooter(Text.startFooter(preferences.start)),
            [defaultModel, effort].withFooter(Text.modelFooter(preferences.start)),
            [permission].withFooter(Text.accessFooter),
            // This phone's, not the computer's: where a task started from
            // home's microphone leaves the person.
            [Row(SettingsIndex.dictationOpensTask, accessory: .toggle, isOn: context.account.localSettings.dictationOpensTask, toggled: { [weak self] on in
                self?.context.account.localSettings.dictationOpensTask = on
            })].withFooter(Strings.Record.opensTaskFooter),
            [Row(SettingsIndex.multilingualDictation, accessory: .toggle, isOn: context.account.localSettings.multilingualDictation, toggled: { [weak self] on in
                self?.context.account.localSettings.multilingualDictation = on
            })].withFooter(Strings.Record.multilingualFooter),
            [Row(SettingsIndex.chatPages, accessory: .toggle, isOn: context.account.localSettings.chatPages, toggled: { [weak self] on in
                self?.context.account.localSettings.chatPages = on
            })].withFooter(Strings.ChatPages.settingFooter),
            [Row(SettingsIndex.subtleSend, accessory: .toggle, isOn: context.account.localSettings.subtleSendButton, toggled: { [weak self] on in
                self?.context.account.localSettings.subtleSendButton = on
            })].withFooter(Strings.ChatPages.subtleSendFooter),
        ]
    }

    /// The models a new session can start on, by the server's group (each
    /// provider without one alone, under its name): those an account that
    /// is on and listed offers, each once, in the computer's order.
    private static func servedModels(_ catalog: ModelCatalog) -> [(label: String, models: [ModelCatalog.Model])] {
        var services: [(id: String, label: String, models: [ModelCatalog.Model])] = []
        for provider in catalog.providers where !provider.isDisabled && !provider.hidden {
            let id = provider.group?.id ?? provider.id
            let index = services.firstIndex { $0.id == id } ?? {
                services.append((id, provider.group?.name ?? provider.name ?? provider.id, []))
                return services.count - 1
            }()
            for model in provider.models where !provider.hiddenModels.contains(model.id) && !services[index].models.contains(where: { $0.id == model.id }) {
                services[index].models.append(model)
            }
        }
        return services.filter { !$0.models.isEmpty }.map { ($0.label, $0.models) }
    }

    private func updateModelPreferences(_ control: AnalyticsEvent.Control, _ change: @escaping @Sendable (inout ModelPreferences) -> Void) {
        guard let id = shown?.id, let engine = context.account.agentConnections.syncEngine(for: id) else { return }
        Analytics.shared.controlUsed(control, on: .settingsAgents)
        Task {
            _ = try? await SettingsAnalytics.change(.settingSave, on: .settingsAgents) {
                try await engine.updateModelPreferences(change)
            }
        }
    }

    /// What agents may do in this app without asking, on the Privacy page
    /// of a server that has client tools.
    private func agentActionsRow() -> SettingsRow? {
        guard let profile = shown, profile.isAgentConnection else { return nil }
        let id = profile.id, allowed = ClientToolPermissions.shared.allowed(on: id)
        guard !allowed.isEmpty || Session.session(for: id, context: context)?.home.capabilities.contains(ClientToolWire.capability) == true else { return nil }
        return SettingsRow(SettingsIndex.agentActions, value: allowed.isEmpty ? nil : "\(allowed.count)", action: { [weak self] in
            self?.navigationController?.pushViewController(AgentActionsViewController(connection: id), animated: true)
        })
    }

    /// Who is told where this device is, on the Privacy page of a server
    /// that keeps it.
    private func locationRow() -> SettingsRow? {
        guard let profile = shown, profile.isAgentConnection, let session = Session.session(for: profile.id, context: context),
              session.home.serves(UserLocation.capability) else { return nil }
        let sharing = context.account.agentConnections.location
        return SettingsRow(SettingsIndex.location, action: { [weak self] in
            self?.navigationController?.pushViewController(LocationSettingsViewController(session: session, sharing: sharing), animated: true)
        })
    }

    /// This phone's own analytics switch, whatever is signed in, on the
    /// Privacy page: a phone with only agent connections has no account
    /// setting to turn off. Off deletes what was waiting to be sent.
    private func analyticsRow() -> SettingsRow {
        let entry = SettingsIndex.analytics
        return SettingsRow(id: entry.id, title: entry.title, icon: (entry.glyph, entry.tile), accessory: .toggle,
                    isOn: !Analytics.shared.deviceOptOut, toggled: { [weak self] on in
            let kept = Analytics.shared.setDeviceOptOut(!on)
            // Turned on: recorded once it is, as nothing is before. Off
            // sends nothing: it deleted everything.
            if on {
                let attempt = Analytics.shared.configStarted(.analyticsEnable, on: .settingsPrivacy)
                if kept { attempt.succeeded() } else { attempt.failed(.storageFailed) }
            }
            self?.rebuild()
            if !kept, !on, let self {
                Alerts.show(Strings.Common.error, Strings.SettingsAccount.analyticsNotSaved, on: self.page ?? self)
            }
        }, footer: Strings.SettingsAccount.analyticsFooter)
    }

    /// The privacy policy, under the switch whose sending it describes.
    private func privacyPolicyRow() -> SettingsRow {
        SettingsRow(SettingsIndex.privacy, action: { [weak self] in self?.openBrowser(Strings.Links.privacy) })
    }

    private func aboutRows() -> [SettingsRow] {
        typealias Row = SettingsRow
        typealias Index = SettingsIndex
        return ([
            Row(Index.whatsNew, action: { [weak self] in self?.show(ChangelogViewController()) }),
            Row(Index.githubRepo, value: Strings.Links.githubDetail, action: { [weak self] in self?.openBrowser(Strings.Links.github) }),
            Row(Index.reportIssue, action: { [weak self] in self?.openBrowser(Strings.Links.issues) }),
            Row(Index.privacy, action: { [weak self] in self?.openBrowser(Strings.Links.privacy) }),
            Row(Index.terms, action: { [weak self] in self?.openBrowser(Strings.Links.terms) }),
            Row(Index.eula, action: { [weak self] in self?.openBrowser(Strings.Links.eula) }),
            Row(Index.version, value: SettingsIndexModel.versionDetail(version: context.version, build: context.build, variant: context.variant), accessory: .none, action: { [weak self] in self?.versionTapped() }),
        ] + developerRows()).withFooter(aboutFooter)
    }

    /// Developer mode's own rows, after Version, in English only.
    private func developerRows() -> [SettingsRow] {
        guard context.account.localSettings.devModeEnabled else { return [] }
        let welcome = SettingsRow(id: "first-screen", title: "First screen (test A/B)", action: { [weak self] in  // localization: ignore (developer-only)
            guard let self else { return }
            AccountAdding.firstScreen(context: context, from: self)
        })
        return (context.variant == .production ? [] : [welcome]) + [SettingsRow(id: "genui-fixtures", title: "Gen UI fixtures", action: { [weak self] in self?.show(GenUIFixturesViewController()) })]  // localization: ignore (developer-only)
    }

    /// Cloud lists Inference and access policies. Desktop's machine-local
    /// instruction documents stay out even when the server knows `policy.edit`.
    private func providersRows(_ id: String) -> [SettingsRow] {
        guard let session = Session.session(for: id, context: context), session.isCloud else { return [] }
        let providers = SettingsRow(SettingsIndex.providers, action: { [weak self] in
            guard let self else { return }
            ProvidersViewController.open(.providers, session: session, from: self)
        })
        let policies = SettingsRow(SettingsIndex.policies, action: { [weak self] in
            self?.navigationController?.pushViewController(PoliciesViewController(session: session), animated: true)
        })
        return [providers, policies]
    }

    /// The server's push settings, where it keeps phones to notify.
    private func notificationsRows(_ session: Session?) -> [SettingsRow] {
        guard pushServed, let session else { return [] }
        return [SettingsRow(SettingsIndex.notifications, action: { [weak self] in
            self?.navigationController?.pushViewController(CloudPushSettingsViewController(session: session), animated: true)
        })]
    }

    /// A computer's own Codex, Claude and Grok accounts, where its health
    /// says it signs them in (`capabilities.providerSignIn`); never on Happy
    /// Cloud, whose Inference has its own.
    private func providerAccountRows(_ id: String) -> [SettingsRow] {
        guard providerSignIn, let session = Session.session(for: id, context: context), !session.isCloud else { return [] }
        return [SettingsRow(SettingsIndex.providerAccounts, action: { [weak self] in
            self?.navigationController?.pushViewController(ProviderAccountsViewController(session: session), animated: true)
        })]
    }

    /// The relay app's words, about keys kept on this phone, aren't true
    /// of a Happy Cloud server, whose agents and data are on the server.
    /// In developer mode, first: that it is on and how to turn it off.
    private var aboutFooter: String {
        let cloud = shown.flatMap { Session.session(for: $0.id, context: context) }?.isCloud == true
        let about = cloud ? Strings.HappyCloud.aboutFooter : Strings.Settings.aboutFooter
        return context.account.localSettings.devModeEnabled ? Strings.developerModeFooter + "\n\n" + about : about
    }

    /// What search looks through: the page's rows and the profiles.
    private func searchRows(_ query: String) -> [SettingsRow] {
        var found: [SettingsRow] = []
        for (index, profile) in profiles.enumerated() where profile.name.localizedCaseInsensitiveContains(query) {
            found.append(SettingsRow(id: "profile:\(profile.id)", title: profile.name, avatar: true, image: images[profile.id], liveSeed: liveSeeds[profile.id], value: profile.kind, action: { [weak self] in
                self?.choose(index)
            }))
        }
        // The agent's two asks live in its picture's menu; found here, they run.
        if let profile = shown, profile.isAgentConnection, mayAsk(profile.id) {
            let asks = [(SettingsIndex.changeAgentName, ChatPrefill.agentName), (SettingsIndex.changeAgentAvatar, ChatPrefill.agentAvatar)].filter { $0.1 != .agentName || nameable(profile.id) }
            for (entry, ask) in asks where entry.title.localizedCaseInsensitiveContains(query) {
                found.append(SettingsRow(entry, accessory: .none, action: { [weak self] in
                    self?.endSearch()
                    self?.ask(ask)
                }))
            }
        }
        if let profile = shown {
            // A row on a page of its own opens that page and shows it there,
            // but the computer's look, which changes here.
            let pages = Page.allCases.filter { has($0, profile) }.flatMap { page in
                rows(page).joined().filter { !$0.dimmed && !$0.isCode }.map { row in
                    guard page != .appearance else { return row }
                    var row = row
                    row.action = { [weak self] in
                        self?.endSearch()
                        self?.open(page, reveal: row.id)
                    }
                    row.toggled = nil
                    row.accessory = .chevron
                    return row
                }
            }
            var titles = Set<String>()
            found += (rowsFor(profile).joined() + pages).filter { $0.title.localizedCaseInsensitiveContains(query) && !$0.destructive && titles.insert($0.title).inserted }
        }
        return found
    }

    private func rebuild() {
        guard isViewLoaded, let profile = shown else { return }
        if let query, !query.isEmpty {
            // One card of what was found, under no group's name.
            let found = searchRows(query).map { row in var row = row; row.header = nil; return row }
            rows = found.isEmpty ? [] : [found]
        } else if query != nil {
            rows = []
        } else {
            rows = rowsFor(profile)
        }
        rows = SettingsAnalytics.instrumented(rows) { [weak self] in self?.analyticsScreen }
        page?.reload()
        let searching = query != nil
        name.isHidden = searching
        subtitle.isHidden = searching
        // The profile's picture over its name, the one the accounts card
        // shows; only a connection's has the pencil and the agent's menu.
        agentButton.isHidden = searching
        let session = profile.isAgentConnection ? Session.session(for: profile.id, context: context) : nil
        let everywhere = session.map(EntityIconActions.everywhere) ?? false
        agentButton.editable = profile.isAgentConnection && (everywhere || mayAsk(profile.id))
        agentButton.nameable = nameable(profile.id)
        if everywhere, let session {
            let run: @MainActor () -> Void = { [weak self] in self?.editServer() }
            let canEdit = context.account.agentConnections.accounts.first { $0.id == profile.id }?.canEdit
            agentButton.edit = (enabled: EntityIconActions.may(session, canEdit, else: session.gate.allows(.configManage)), run: run)
        } else {
            agentButton.edit = nil
        }
        agentButton.picture = images[profile.id]
        agentButton.liveSeed = liveSeeds[profile.id]
        empty.isHidden = !(searching && !(query ?? "").isEmpty && rows.isEmpty)
        name.text = profile.name
        subtitle.text = profile.subtitle
        while cards.count < rows.count { let card = SettingsCardView(); scroll.addSubview(card); cards.append(card) }
        while cards.count > rows.count { cards.removeLast().removeFromSuperview() }
        view.setNeedsLayout()
        // A row search found that only came now (one waiting on the computer).
        if reveal != nil, view.window != nil { DispatchQueue.main.async { [weak self] in self?.showRevealed() } }
    }

    // MARK: Layout

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let searching = query != nil
        // Under the bar, whose row is in the safe area: the cards scroll under it.
        scroll.frame = view.bounds
        let width = scroll.readableColumn(width: view.bounds.width)
        let specs = SettingsCardView.specs(rows, width: width, traits: traitCollection)
        let picture = shown == nil ? nil : agentButton.intrinsicContentSize.width
        let layout = SettingsLayout(width: width, nameHeight: ceil(name.font.lineHeight), subtitleHeight: ceil(subtitle.font.lineHeight), cards: specs, footers: SettingsCardView.footers(rows, width: width), headers: SettingsCardView.headers(rows), searching: searching, showsStrip: false, picture: picture)
        settingsLayout = layout
        agentButton.frame = layout.picture
        name.frame = layout.name
        subtitle.frame = layout.subtitle
        empty.frame = layout.empty
        for (index, card) in cards.enumerated() where layout.cards.indices.contains(index) {
            let frame = layout.cards[index]
            card.frame = frame.frame
            card.show(rows[index], layout: frame)
        }
        footers.show(rows.map { $0.last?.footer }, layout: layout.cards)
        headers.show(rows.map { $0.first?.header }, layout: layout.cards)
        scroll.contentSize = CGSize(width: width, height: layout.contentHeight)
    }

    // MARK: Search

    /// The bar's search field opened: the page narrows as it is typed in.
    func willPresentSearchController(_ searchController: UISearchController) {
        // Nothing for the field to sit beside on a wide phone: closing, it
        // goes straight back into its button, where beside Back it first
        // settled as a field next to it, then shrank (two motions). The
        // edge swipe still goes back meanwhile.
        navigationItem.setHidesBackButton(true, animated: true)
        Analytics.shared.controlUsed(.search, on: .settings)
        query = ""
        Analytics.shared.screenViewed(.settingsSearch)
        rebuild()
    }

    func updateSearchResults(for searchController: UISearchController) {
        guard query != nil else { return }
        query = searchController.searchBar.text ?? ""
        rebuild()
    }

    func willDismissSearchController(_ searchController: UISearchController) {
        navigationItem.setHidesBackButton(false, animated: true)
        guard query != nil else { return }
        Analytics.shared.controlUsed(.close, on: .settingsSearch)
        query = nil
        Analytics.shared.screenViewed(.settings)
        rebuild()
    }

    private func endSearch() {
        searchController.isActive = false
    }

    // MARK: Actions

    /// How the shown profile reaches its computer or server, and the
    /// last ten minutes over it, for Data and Storage's Connection row: a
    /// computer's any time, a Happy account's once it is the active one
    /// (only it has a session).
    private func connectionPage() -> UIViewController? {
        guard let profile = shown else { return nil }
        if profile.isAgentConnection {
            guard context.account.agentConnections.metrics(for: profile.id) != nil else { return nil }
            return ConnectionViewController(context: context, source: .agent(id: profile.id))
        }
        return activeSession.map { ConnectionViewController(context: context, source: .legacy($0)) }
    }

    /// The person's own name and picture on the computer shown.
    private func openProfile() {
        guard isTop, let id = profileWatch?.id, let session = Session.session(for: id, context: context) else { return }
        show(ProfileViewController(source: session.profile))
    }

    /// "Change agent name" and "Change agent avatar" change nothing here:
    /// they open Happy's conversation on the computer shown with the ask
    /// typed in, unsent, for the person to finish (`ChiefOfStaffAsk`). A
    /// Happy Cloud server's name is the server's: renamed in its Edit
    /// (`ServerRename`).
    private func ask(_ prefill: ChatPrefill) {
        guard isTop, let profile = shown, profile.isAgentConnection, let session = Session.session(for: profile.id, context: context) else { return }
        if prefill == .agentName, ServerRename.renames(session) {
            Analytics.shared.controlUsed(.serverRename, on: .settings, target: nil)
            return editServer()
        }
        Analytics.shared.controlUsed(prefill == .agentName ? .agentEditName : .agentEditAvatar, on: .settings)
        ChiefOfStaffAsk.open(prefill, session: session, from: self)
    }

    /// The server's Edit: its name (a Happy Cloud server's is renamed
    /// here, the one place it is) and, where the server gives every kind
    /// an avatar, its picture, icon, art or emoji, in the shared picker.
    private var serverEdits: EntityIconActions?

    private func editServer() {
        guard isTop, let profile = shown, let session = Session.session(for: profile.id, context: context),
              let account = context.account.agentConnections.accounts.first(where: { $0.id == profile.id }) else { return }
        let path = EntityIconTarget.server.path
        let mark: Row.Mark = account.face.map { .icon(path: path, face: $0) }
            ?? (account.thumbhash != nil ? .image(path: path, thumbhash: account.thumbhash) : .placeholder(seed: context.account.agentConnections.placeholderSeed(for: profile.id) ?? profile.id))
        let connections = context.account.agentConnections
        let id = profile.id
        let edits = EntityIconActions(session: session, controller: self)
        serverEdits = edits
        edits.changed = { _ in Task { await connections.reread(id) } }
        let everywhere = EntityIconActions.everywhere(session)
        var subject = EntityIconActions.everywhere(.init(target: .server, name: account.name, renamable: ServerRename.renames(session) && session.gate.allows(.configManage),
                                                         mark: mark, pick: account.pick, removable: account.face != nil || account.thumbhash != nil,
                                                         editable: everywhere && EntityIconActions.may(session, account.canEdit, else: session.gate.allows(.configManage)),
                                                         rename: { name in try await connections.rename(id, to: name) }), session: session)
        if !everywhere { (subject.icons, subject.art, subject.emoji) = (false, false, false) }
        edits.choose(subject)
    }

    private func setPrioritizing(_ on: Bool) {
        guard let profile = shown, let session = Session.session(for: profile.id, context: context) else { return }
        prioritizing = on
        let store = session.store
        Task { await store.setPrioritizing(on) }
    }

    private func setTheme(_ theme: ThemePreference) {
        ThemeController.set(theme, in: context)
        rebuild()
    }

    /// The theme's cards: System, Light, Dark and the server's saved
    /// themes, with a note when a more specific choice decides this device;
    /// then "Only on this device". The phone's own three where no server
    /// keeps themes.
    private func themeRows(_ id: String) -> [[SettingsRow]] {
        typealias Row = SettingsRow
        guard let settings = themeSettings, let engine = context.account.agentConnections.syncEngine(for: id) else {
            let current = context.account.localSettings.themePreference
            return [ThemePreference.allCases.map { theme in
                Row(id: "theme-\(theme)", title: Self.themeName(theme), value: theme == current ? "✓" : nil, accessory: .none, action: { [weak self] in self?.setTheme(theme) })
            }]
        }
        let device = ThemeSettings.deviceKey
        let resolution = settings.resolve(device: device)
        let choices: [ThemeChoice] = [.system, .light, .dark] + settings.library.map { .custom($0.id) }
        var picker = choices.map { choice in
            Row(id: choice == .system ? "theme-adaptive" : "theme-\(choice.rawValue)", title: Self.choiceName(choice, in: settings), value: choice == resolution.choice ? "✓" : nil, accessory: .none, action: { [weak self] in
                guard let self, shown?.id == id else { return }
                ThemeController.choose(choice, onlyThisDevice: nil, engine: engine, in: context)
            })
        }
        if let note = Self.themeNote(resolution.level, settings: settings) { picker = picker.withFooter(note) }
        guard device != nil else { return [picker] }
        let own = resolution.level == .device
        return [picker, [Row(id: "theme-only-this-device", title: Strings.Themes.onlyThisDevice, accessory: .toggle, isOn: own, toggled: { [weak self] on in
            guard let self, shown?.id == id else { return }
            ThemeController.onlyThisDevice(on, engine: engine)
        })].withFooter(Strings.Themes.onlyThisDeviceFooter)]
    }

    private static func choiceName(_ choice: ThemeChoice, in settings: ThemeSettings) -> String {
        switch choice {
        case .system: Strings.SettingsAppearance.themeAdaptive
        case .light: Strings.SettingsAppearance.themeLight
        case .dark: Strings.SettingsAppearance.themeDark
        case .custom(let id): settings.theme(id)?.name ?? id
        }
    }

    /// Says when a choice more specific than the default decides this
    /// device, and what the more general one shows elsewhere.
    private static func themeNote(_ level: ThemeSettings.Level, settings: ThemeSettings) -> String? {
        switch level {
        case .device: Strings.Themes.deviceNote(choiceName(settings.resolveWithoutDevice().choice, in: settings))
        case .platform: Strings.Themes.iosNote(choiceName(settings.resolveDefault().choice, in: settings))
        case .mobile: Strings.Themes.mobileNote(choiceName(settings.resolveDefault().choice, in: settings))
        case .default, .fallback: nil
        }
    }

    private static func themeName(_ theme: ThemePreference) -> String {
        switch theme {
        case .adaptive: Strings.SettingsAppearance.themeAdaptive
        case .light: Strings.SettingsAppearance.themeLight
        case .dark: Strings.SettingsAppearance.themeDark
        }
    }

    /// Ten taps toggle developer mode, as on Happy's settings.
    private func versionTapped() {
        guard versionClicks.click(at: Date()) else { return }
        let enabled = !context.account.localSettings.devModeEnabled
        context.account.localSettings.devModeEnabled = enabled
        Alerts.show(Strings.Modals.developerMode, enabled ? Strings.Modals.developerModeEnabled : Strings.Modals.developerModeDisabled, on: self)
        rebuild()
    }

    /// A Happy account's page, once that account is the active one.
    private func push(_ route: Route, for id: String) {
        guard isTop, let session = context.account.session, session.keys.anonID == id else { return }
        show(Screens.make(route, context: context, session: session))
    }

    private func show(_ controller: UIViewController) {
        guard isTop else { return }
        navigationController?.pushViewController(controller, animated: true)
    }

    /// Nothing pushed or on its way: a second tap meanwhile opens nothing.
    private var isTop: Bool {
        navigationController?.topViewController === self && navigationController?.transitionCoordinator == nil && (presentedViewController == nil || presentedViewController === searchController)
    }

    private var activeSession: AccountSession? {
        guard let session = context.account.session, session.keys.anonID == shownID else { return nil }
        return session
    }

    private func connectTerminal(scanning: Bool) {
        guard !connecting, activeSession != nil else { return }
        connecting = true
        Task { @MainActor in
            defer { connecting = false }
            let text = scanning ? await SettingsConnections.scanTerminal(on: self) : await SettingsConnections.promptTerminalURL(on: self)
            guard let text else { return }
            await SettingsConnections.approveTerminal(text, context: context, on: self)
        }
    }

    /// Signs out the account `id`, or disconnects the computer, once the
    /// person says so: from its row's hold, or Sign out and Disconnect.
    func remove(_ id: String, direct: Bool) {
        guard !busy else { return }
        busy = true
        Task { [weak self] in
            guard let self else { return }
            defer { busy = false }
            // A legacy account's key is the only way back: the warning says
            // so. One made for a computer has no key to bring it back.
            let account = context.account.accounts.first { $0.id == id }
            // The last one: the first screen follows the confirm, its
            // gradient ready by then.
            if context.account.accounts.count == 1 { GrainGradientView.prepare() }
            let server = context.account.agentConnections.server(for: id) != nil
            // Signing out of a server or a Happy account; a computer is removed.
            let dialog: AnalyticsEvent.Screen = server || !direct ? .signOutConfirm : .phoneUnpairConfirm
            Analytics.shared.screenViewed(dialog)
            if server {
                let confirmed = await Alerts.confirm(Strings.ServerSignIn.signOutTitle, Strings.ServerSignIn.signOutDetail, confirmTitle: Strings.ServerSignIn.signOut, destructive: true, on: self)
                confirmedSignOut(confirmed, on: dialog)
                guard confirmed else { return }
                return signOut(id, direct: direct, on: dialog)
            }
            let detail = account.map { direct ? Strings.removeDetail : $0.isLegacy ? Strings.SettingsAccount.logoutConfirm : Strings.AccountSwitcher.signOutMadeForComputer($0.shownName) } ?? Strings.removeDetail
            let confirmed = await Alerts.confirm(direct ? Strings.disconnectTitle : Strings.signOutTitle, detail, confirmTitle: direct ? Strings.disconnect : Strings.signOut, destructive: true, on: self)
            confirmedSignOut(confirmed, on: dialog)
            guard confirmed else { return }
            signOut(id, direct: direct, on: dialog)
        }
    }

    /// The sign-out dialog answered: its confirm or cancel, and Settings
    /// back under it.
    private func confirmedSignOut(_ confirmed: Bool, on dialog: AnalyticsEvent.Screen) {
        Analytics.shared.controlUsed(confirmed ? .confirm : .cancel, on: dialog)
        Analytics.shared.screenViewed(analyticsScreen ?? .settings)
    }

    /// Once confirmed, at once: the account leaves the card, and the next
    /// one opens if it was the one open (`AccountController.beginSignOut`);
    /// what is slow goes on behind. A computer's session goes with it. A
    /// Happy account forgets nothing here, since `Session.forget` also
    /// clears caches shared by every account.
    func signOut(_ id: String, direct: Bool, on dialog: AnalyticsEvent.Screen? = nil) {
        let server = context.account.agentConnections.server(for: id) != nil
        let attempt = dialog.map { Analytics.shared.configStarted(server || !direct ? .accountSignOut : .phoneUnpair, on: $0, in: direct ? .connection(id) : .shown) }
        do {
            let cleanup = try context.account.beginSignOut(accountID: id)
            Task {
                do { try await cleanup.value; attempt?.succeeded() }
                catch { attempt?.failed(.storageFailed) }
            }
        } catch {
            attempt?.failed(.storageFailed)
            return Alerts.show(Strings.couldNotRemove, error.localizedDescription, on: self)
        }
        // Off its page first, so nothing here still watches its session.
        if shownID == id { shownID = nil }
        reload()
        if direct { Session.forget(id) }
        Haptics.play(.putAway)
    }
}
#endif
