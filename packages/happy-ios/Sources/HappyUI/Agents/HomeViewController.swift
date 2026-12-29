#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// Home: one paired computer's sidebar, as desktop's classic sidebar
/// (`SidebarRows`) draws it, under the navigation bar. Nothing is
/// typed here: compose in the bar (`compose()`) opens new work, an empty
/// conversation whose first message makes it. Desktop's Search and Create
/// rows aren't drawn: search is a field of the host's at the head of the
/// list (`HomeSearchField`), compose the bar's.
///
/// Search is that field (the host drives `beginSearch`, `search(_:)`
/// and `endSearch`); what answers shows in its own component over home
/// (`HomeSearchResultsView`): the rows that answer, then the quick actions
/// and the settings that do, as desktop's ⌘K palette lists them; or, picked
/// under the field, one kind of thing alone (`Search.Scope`). Home's
/// rows, scroll and insets stay as they were through opening, typing and
/// closing: the list only fades from under the results, on a phone going up
/// with the field (`listLift`).
final class HomeViewController: UIViewController {
    private let context: AppContext
    /// The computer this screen always shows; nil to follow the choice.
    private let fixedAgentConnection: String?
    let sidebar = SidebarList()
    private let empty = EmptyView()
    private(set) var session: Session?
    private var accountsObservation: AccountsObservation?
    private var snapshot = Snapshot()
    private(set) var agentHome = HomeSnapshot()
    /// The computer's last snapshot as it came, before this phone's
    /// subtask highlighting (`LocalSettings.highlightsSubtasks`) is laid on.
    private var connectionHome = HomeSnapshot()
    /// Whether `agentHome` has subtasks quieted.
    private var agentHomeQuiets = true
    private var connectionWatch: Task<Void, Never>?
    private var headerWatch: Watch?
    private var accessWatch: Watch?
    /// The network keeping the link away (`LinkState.isNetworkProblem`):
    /// no network at all the header says, so the list doesn't too; a
    /// Wi-Fi's sign-in or a network that blocks Happy the list explains.
    private var networkProblem: LinkState?
    /// A new task on its way to the screen: a second tap meanwhile opens nothing more.
    private var opening = false
    /// Search, while it is open.
    private var search: Search?
    /// What search finds, over home.
    let resultsView = HomeSearchResultsView()
    /// The results hold what an empty search shows (`readyResults`).
    private var resultsReady = false
    /// The keyboard's top in this screen; nil while it has never shown.
    private var keyboardTop: CGFloat?

    private struct Search {
        var query = ""
        /// What it looks for.
        var scope = HappyCore.Search.Scope.everything
        /// What each quick action, setting or found thing does, by its row's id.
        var results: [String: () -> Void] = [:]
        /// What the computer found, and for which query and scope.
        var remote: (query: String, scope: HappyCore.Search.Scope, results: [HappyCore.Search.Result])?
        /// The computer's answer on its way, cancelled by the next keystroke.
        var asking: Task<Void, Never>?
        /// The computer hasn't answered what is asked now.
        var waiting = false

        /// What the computer found for what is asked now.
        var answered: [HappyCore.Search.Result]? {
            remote?.query == query && remote?.scope == scope ? remote?.results : nil
        }
    }

    /// Whether this computer answers search; nil until asked. A no is asked
    /// again the next time search opens, so a computer upgraded meanwhile
    /// is searched without the app starting over.
    private var servesSearch: Bool?
    /// The Surfaces and artifacts the phone keeps, searched as it types.
    private var surfaceCatalog: SurfaceCatalogFeed?
    private var catalogWatches: [Task<Void, Never>] = []
    private var unjoinedForSearch: [Row]?
    private var surfaces: [AgentWire.Surface] = []
    private var artifacts: [ArtifactSummary] = []
    /// The people search found on a Happy Cloud server, by user ID, read
    /// once each for their pictures (`GET /v0/users`); those asked for.
    private var people: [String: TeamUser] = [:]
    private var peopleAsked: Set<String> = []
    /// The team as the phone holds it, read as search opens.
    private var teammates: [TeamUser] = []
    /// The Spaces the person joined, read as search opens, searched as it types.
    private var spaceApps: [SpaceApp] = []
    private var spacesReading: Task<Void, Never>?
    /// Change Icon… and Remove Icon on tasks' and channels' holds, where
    /// the server keeps icons (`EntityIconActions.offered`).
    private var entityIcons: EntityIconActions?

    /// One of desktop's palette actions (`actionRows`), as a phone has them.
    private struct QuickAction {
        var id: String
        var title: String
        var glyph: String
        var run: () -> Void
    }

    /// Search ended here (a quick action took the screen): the bar's
    /// search field closes too, with a motion or not.
    var onSearchEnded: ((_ animated: Bool) -> Void)?

    /// Every snapshot shown, for the screen around this one.
    var onSnapshot: ((Snapshot) -> Void)?

    /// Home's list moved, however it moved, for the screen around this
    /// one.
    var onListScroll: (() -> Void)?
    /// The list came, or gave way to the empty state.
    var onListShown: (() -> Void)?
    /// Home's rows changed (`HomeSnapshot.rows`): the phone's drawer lists
    /// its places from them.
    var onRows: (([Row]) -> Void)?
    /// The rows the phone's drawer lists its places from: none beside the
    /// new sidebar, which alone draws what the server placed (Inbox, pages
    /// and vaults included), so the drawer is Home and Settings.
    var drawerRows: [Row] { agentHome.arranged != nil ? [] : snapshot.rows }

    /// The rows home's list draws: the new sidebar's while the server
    /// keeps a layout (`HomeSnapshot.arranged`), else home's own.
    private var shownRows: [Row] = []
    private var waitingForViewport = false

    /// The rows home's list draws; with the drawer beside it, without the
    /// places the drawer lists. A Space or an automaton shared with the
    /// person says by whom while it is new, in the screens' language.
    private func listed(_ rows: [Row]) -> [Row] {
        // The iPad's sidebar too: the new sidebar alone, search above it;
        // the places open from New Tab, the app being tab first (Steve,
        // 2026-12-20), as the phone's open from its drawer.
        let drawn = agentHome.arranged != nil ? SidebarArrangementRows.withoutAbove(rows) : Drawer.home(rows)
        let forms = session?.forms.summariesByAgent ?? [:]
        func listed(_ row: Row) -> Row {
            // A split says it in the half whose conversation asks.
            if row.kind == .split {
                var row = row
                row.tiles = row.tiles.map(listed)
                return row
            }
            // Forms waiting say so first, in the label the server wrote.
            if let agentId = row.agentId, let summary = forms[agentId] {
                var row = row
                row.formAlert = summary
                row.detail = FormAlert.label(summary)
                return row
            }
            guard row.share?.new == true, row.detail == nil else { return row }
            var row = row
            row.detail = Strings.Shares.sharedBy(row.sharedByName)
            return row
        }
        return drawn.map(listed)
    }

    /// The new sidebar's state while home draws it; nil: the old list.
    var arrangement: SidebarArrangementStore.State? { agentHome.arranged != nil ? agentHome.arrangement : nil }
    /// The new sidebar came or went, or its spaces changed: the bar's
    /// spaces menu follows (`spacesMenu`).
    var onArrangement: (() -> Void)?

    /// Home's rows as last derived, for the drawer opening before the next change.
    var rows: [Row] { snapshot.rows }

    /// The scroll edge the bar shades: it follows home's list.
    var list: UIScrollView { sidebar.edge }

    /// Home's list, under the bar.
    var homeList: SidebarList { sidebar }

    /// Search's results over home, while something answers.
    var resultsList: UIScrollView? { search != nil ? resultsView.list.edge : nil }

    /// The bar home lays its content under.
    var contentInsets = HomeContentInsets(safeArea: .zero, dock: 0) {
        didSet { if contentInsets != oldValue { view.setNeedsLayout() } }
    }
    /// How far up the list has gone as search opened (0 or less): the host
    /// moves it within its own animation.
    var listLift: CGFloat = 0 {
        didSet { if listLift != oldValue { view.setNeedsLayout() } }
    }
    var searchContentInsets: HomeContentInsets? {
        didSet { if searchContentInsets != oldValue { view.setNeedsLayout() } }
    }

    init(context: AppContext, computer: String? = nil) {
        self.context = context
        fixedAgentConnection = computer
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        // The conversation's own ground, light and dark; the list on it is
        // grouped, a quiet card per section, Happy's own card first.
        applyGround()
        registerForTraitChanges([SidebarColumnTrait.self]) { (self: Self, _) in self.applyGround() }
        view.addSubview(sidebar)
        view.addSubview(empty)
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardWillChange(_:)), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(keepPlace), name: UIApplication.didEnterBackgroundNotification, object: nil)
        resultsView.isHidden = true
        resultsView.alpha = 0
        resultsView.list.onSelect = { [weak self] row in self?.open(row) }
        resultsView.onDismiss = { [weak self] in self?.endSearch() }
        resultsView.list.onIntent = { [weak self] row in
            guard let agentId = row.agentId, !row.isSurface else { return }
            self?.session?.warm.intent(agentId)
        }
        view.addSubview(resultsView)
        sidebar.onSelect = { [weak self] row in self?.open(row) }
        sidebar.onIntent = { [weak self] row in
            guard let agentId = row.agentId, !row.isSurface else { return }
            self?.session?.warm.intent(agentId)
        }
        sidebar.preview = { [weak self] row in self?.preview(for: row) }
        sidebar.onOpenPreview = { [weak self] row in
            self?.open(row, animated: false)
            return self?.navigationController?.topViewController
        }
        sidebar.onReorder = { [weak self] move in self?.reorder(move) }
        sidebar.onSwipe = { [weak self] row in self?.swiped(row) }
        sidebar.menu = { [weak self] row in self?.menu(row) }
        sidebar.spaceRemoval = { [weak self] row in self?.spaceRemoval(row) }
        sidebar.onAdd = { [weak self] row in self?.add(row) }
        sidebar.onWillBeginDragging = { [weak self] in self?.listWillBeginDragging() }
        sidebar.onScroll = { [weak self] in self?.listDidScroll() }
        sidebar.onMove = { [weak self] in self?.onListScroll?() }
        sidebar.onDidEndDragging = { [weak self] decelerate in self?.listDidEndDragging(decelerate: decelerate) }
        sidebar.onDidEndDecelerating = { [weak self] in self?.listDidEndDecelerating() }
        empty.onPair = { [weak self] in
            guard let self else { return }
            AccountAdding.begin(context: context, from: self)
        }
        accountsObservation = context.account.observeAccounts { [weak self] _ in self?.attach() }
        attach()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        attach()
        // Back from Settings, where subtask highlighting may have changed.
        if let session, session.localSettings.highlightsSubtasks == agentHomeQuiets { applyConnection(connectionHome) }
        if let store = session?.store { Task { await store.attentionVisibleUpdate(true) } }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        // On a phone the row opened stays lit while its screen comes in,
        // then lets go, as Telegram's chat list does: coming back, by the
        // back button or a swipe, finds nothing selected. Beside the main
        // panel home never disappears, and its selection follows what the
        // panel shows (`shownBeside`).
        sidebar.selectedRowId = nil
        if let store = session?.store { Task { await store.attentionVisibleUpdate(false) } }
        keepPlace()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if session?.isCloud == true { warmUp() }
    }

    /// No ground as the iPad's sidebar: the system's sidebar shows there.
    private func applyGround() {
        view.backgroundColor = traitCollection.isSidebarColumn ? .clear : UIColor(Palette.groupedGround)
        // What search finds is on the sidebar's glass too.
        resultsView.backgroundColor = traitCollection.isSidebarColumn ? .clear : UIColor(Palette.groupedGround)
    }

    /// The computer shown: the fixed one, the last chosen, or the first paired.
    private func agentConnectionID() -> String? {
        let direct = context.account.agentConnections
        if let fixedAgentConnection { return direct.accounts.contains { $0.id == fixedAgentConnection } ? fixedAgentConnection : nil }
        let preference = Preference(variant: context.variant)
        let live = direct.accounts.filter { !$0.revoked }
        if let chosen = preference.agentConnectionID, live.contains(where: { $0.id == chosen }) { return chosen }
        return live.first?.id
    }

    private func attach() {
        let id = agentConnectionID()
        guard id != session?.accountID else { return }
        // Another computer's sidebar: what was searched was the last one's.
        endSearch(animated: false)
        servesSearch = nil
        resultsReady = false
        resultsView.clear()
        people = [:]
        peopleAsked = []
        teammates = []
        connectionWatch?.cancel(); connectionWatch = nil
        headerWatch = nil; networkProblem = nil
        accessWatch?.invalidate(); accessWatch = nil
        session = id.flatMap { Session.session(for: $0, context: context) }
        entityIcons = session.map { EntityIconActions(session: $0, controller: self) }
        // Forms waiting say so on their rows (`listed`).
        session?.forms.watch(self) { [weak self] in
            guard let self else { return }
            sidebar.apply(listed(shownRows))
        }
        sidebar.images = session?.images
        sidebar.scripts = session?.scripts
        resultsView.list.images = session?.images
        sidebar.apply([])
        shownRows = []
        sidebar.onArrange = nil
        sidebar.opensAt = keptPlace()
        snapshot = Snapshot()
        agentHome = HomeSnapshot()
        connectionHome = HomeSnapshot()
        if let session {
            accessWatch = session.watchAccess { [weak self] in self?.showResults() }
            connectionWatch = Task { [weak self, engine = session.engine] in
                for await snapshot in await engine.snapshots() {
                    guard !Task.isCancelled, let self else { return }
                    self.applyConnection(snapshot)
                }
            }
            headerWatch = session.watchHeader { [weak self] state in
                guard let self, networkProblem != (state.isNetworkProblem ? state : nil) else { return }
                networkProblem = state.isNetworkProblem ? state : nil
                applyConnection(connectionHome)
            }
            // New work opens on the computer's models: read ahead of compose.
            session.models.load()
        }
        applyChrome()
    }

    /// Connection snapshots may change the notice at the top of the list,
    /// which comes and goes as a row does (`SidebarList.notice`): the rows'
    /// inset stays, and rows on screen move only at the list's top.
    func applyConnection(_ home: HomeSnapshot) {
        connectionHome = home
        agentHomeQuiets = session?.localSettings.highlightsSubtasks != true
        let previousArrangement = arrangement
        agentHome = home.quietingSubtasks(agentHomeQuiets)
        let previous = drawerRows
        let previousShown = shownRows
        snapshot = Snapshot()
        snapshot.availability = agentHome.loaded ? .available : .loading
        snapshot.live = agentHome.live
        snapshot.rows = agentHome.rows
        snapshot.allRows = agentHome.allRows
        // A refused action says why for a moment, as a pairing to redo does.
        // The network in the way (a Wi-Fi's sign-in, a network that
        // blocks Happy) is said in place of whatever the link last failed with.
        snapshot.error = (networkProblem == nil ? agentHome.error : networkProblem.flatMap(Strings.Connectivity.notice))
            ?? agentHome.notice.map { $0.isEmpty ? Strings.refused : $0 }
            ?? arrangement?.failure
        onSnapshot?(snapshot)
        shownRows = agentHome.arranged ?? agentHome.rows
        // The new sidebar's rows move among its widgets and leave it; the
        // old list's bots and tasks move among their peers and leave the
        // person's list.
        if (agentHome.arranged != nil) != (sidebar.onArrange != nil) {
            sidebar.onArrange = agentHome.arranged == nil ? nil : { [weak self] change in
                guard let store = self?.session?.engine.arrangement else { return }
                Task {
                    switch change {
                    case .item(let item, let place, let after):
                        // Into a folder or within it; anywhere else takes it out of one.
                        if let folderId = place.flatMap(SidebarArrangement.folderId) {
                            await store.folderItemMove(folderId, item: item, after: after)
                        } else {
                            await store.itemMove(item, widgetId: place, after: after)
                        }
                    case .apart(let item, let kind, let after, let widgetId):
                        await store.itemPinApart(item, kind: kind, after: after, widgetId: widgetId)
                    case .widget(let widgetId, let after):
                        await store.widgetMove(widgetId, after: after)
                    }
                }
            }
        }
        sidebar.admitsWidget = (arrangement?.space.widgets.count ?? 0) < SidebarArrangement.Limits.widgets
        if previousShown != shownRows {
            sidebar.apply(listed(shownRows))
            if shownBeside != nil { updateSelection() }
        }
        if previous != drawerRows { onRows?(drawerRows) }
        if previousArrangement != arrangement { onArrangement?() }
        if let told = toldUnsaved, !agentHome.unsavedEdits.contains(told) { toldUnsaved = nil }
        if !agentHome.unsavedEdits.isEmpty { tellUnsaved() }
        if search != nil { showResults() }
        warmUp()
        applyChrome()
        if !resultsReady { readyResults() }
    }

    private func applyChrome() {
        let hasAgentConnection = session != nil
        empty.isHidden = hasAgentConnection && snapshot.availability != .unsupported
        empty.message = !hasAgentConnection ? Strings.noAgentConnection : Strings.unsupported
        empty.showsPair = !hasAgentConnection
        if sidebar.isHidden == empty.isHidden {
            sidebar.isHidden = !empty.isHidden
            onListShown?()
        }
        // Only what the link can't fix on its own (a refusal, a pairing to
        // redo): a link on its way back says so in the title alone.
        let notice = snapshot.error.map { $0.isEmpty ? Strings.refused : $0 }
        // Prioritizing being off is Settings' business: home says nothing of it.
        // The server has no row to open yet when creation itself failed.
        // The same account outbox can retry it even after an app restart.
        sidebar.onRetryNotice = nil
        if notice == nil, let session, session.isCloud, let pending = connectionHome.pendingSend {
            sidebar.notice = pending.failed ? Strings.sendFailed : Strings.queuedMessage
            if pending.failed {
                sidebar.onRetryNotice = { [weak self, weak session] in
                    guard let self, let session, self.session === session,
                          self.connectionHome.pendingSend == pending else { return }
                    Task { try? await session.engine.retryMessage(pending.id) }
                }
            }
        } else { sidebar.notice = notice }
        view.setNeedsLayout()
    }

    // MARK: Moving and archiving

    /// A bot or task carried somewhere new, as desktop moves it: it stays
    /// where it was put, and goes back only if the computer refuses.
    private func reorder(_ move: SidebarReorder.Move) {
        guard let engine = session?.engine else { return }
        Task { await engine.reorder(move) }
    }

    /// A bot or task swiped away, at once, without asking; its row comes
    /// back if the computer refuses. A task is left, as desktop's "Leave
    /// task": it goes from the person's list and stays for everyone else.
    /// A bot is archived, as desktop's row menu archives it.
    private func swiped(_ row: Row) {
        // In the new sidebar a swipe only takes the item out of it: a task
        // is never left, a bot never archived.
        if arrangement != nil {
            guard let item = row.arranged?.item, let store = session?.engine.arrangement else { return }
            Task { await store.itemRemove(item) }
            return
        }
        guard let engine = session?.engine, let kind = row.targetKind, let id = row.targetId else { return }
        if kind == "task" {
            Task { await engine.leave(kind: kind, id: id) }
        } else {
            Task { await engine.archive(kind: kind, id: id) }
        }
    }

    // MARK: Search

    /// What is typed in the search field.
    func search(_ query: String) {
        guard search != nil, search?.query != query else { return }
        search?.query = query
        ask(query)
        showResults()
    }

    /// Another kind of thing to look for: the query stays, asked again for
    /// it, and what it finds starts at the list's top.
    func search(in scope: HappyCore.Search.Scope) {
        guard let current = search, current.scope != scope else { return }
        search?.scope = scope
        ask(current.query)
        showResults(fromTop: true)
    }

    /// The computer's half of `query`, after a pause in the typing: the
    /// last request goes as the next keystroke, or another scope, comes. A
    /// computer that doesn't serve it leaves the phone's own results.
    private func ask(_ query: String) {
        search?.asking?.cancel()
        search?.waiting = false
        let typed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let scope = search?.scope, let client = session?.client, !typed.isEmpty, typed.count <= 256, servesSearch != false else { return }
        search?.waiting = true
        search?.asking = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(120))
            guard !Task.isCancelled else { return }
            let results = await self?.answer(typed, scope: scope, client: client)
            // Cancelled, or typed and picked past: another asks now.
            guard !Task.isCancelled, let self, search?.query == query, search?.scope == scope else { return }
            search?.waiting = false
            if let results { search?.remote = (query, scope, results) }
            showResults()
            if let results { readPeople(results, client: client) }
        }
    }

    /// The computer's answer; nil where it serves no search, or failed.
    private func answer(_ typed: String, scope: HappyCore.Search.Scope, client: AgentClient) async -> [HappyCore.Search.Result]? {
        if servesSearch == nil {
            guard let serves = try? await client.servesSearch(), !Task.isCancelled else { return nil }
            servesSearch = serves
        }
        guard servesSearch == true else { return nil }
        let v2 = session?.home.serves("searchV2") == true
        return try? await client.search(typed, v2: v2, scope: scope).results
    }

    /// The pictures of the people the computer found, one read for all
    /// those not yet asked for; a person's search result names them only.
    private func readPeople(_ results: [HappyCore.Search.Result], client: AgentClient) {
        guard session?.isCloud == true else { return }
        let wanted = HappyCore.Search.people(results, limit: HappyCore.Search.scopeLimit).map(\.userId).filter { !peopleAsked.contains($0) }
        guard !wanted.isEmpty else { return }
        peopleAsked.formUnion(wanted)
        Task { [weak self] in
            guard let users = try? await client.teamUsers(wanted), let self else { return }
            for user in users { people[user.id] = user }
            if search != nil { showResults() }
        }
    }

    /// The team the phone holds, for People and who wrote a channel's message.
    private func readTeammates() {
        guard let session, session.isCloud else { return }
        Task { [weak self] in
            let teammates = Array(await session.engine.teammates().values)
            guard let self, self.session === session, self.teammates != teammates else { return }
            self.teammates = teammates
            if search != nil { showResults() }
        }
    }

    /// The Surface catalog and the artifacts, kept current while search is open.
    private func watchCatalogs() {
        guard let session, catalogWatches.isEmpty else { return }
        let feed = SurfaceCatalogFeed(engine: session.engine)
        surfaceCatalog = feed
        let artifacts = session.engine.artifacts
        catalogWatches = [
            Task { [weak self, engine = session.engine] in
                for await rows in await engine.taskCatalogUpdates() {
                    guard let self, !Task.isCancelled, search != nil else { return }
                    unjoinedForSearch = rows
                    showResults()
                }
            },
            Task { [weak self] in
                await feed.start()
                for await state in await feed.states() {
                    guard let self, !Task.isCancelled else { return }
                    surfaces = state.surfaces
                    if search != nil { showResults() }
                }
            },
            Task { [weak self] in
                await artifacts.start()
                for await state in await artifacts.states() {
                    guard let self, !Task.isCancelled else { return }
                    self.artifacts = state.items
                    if search != nil { showResults() }
                }
            },
        ]
    }

    private func stopCatalogs() {
        catalogWatches.forEach { $0.cancel() }
        catalogWatches = []
        unjoinedForSearch = nil
        if let feed = surfaceCatalog { Task { await feed.stop() } }
        surfaceCatalog = nil
    }

    /// Search can open: a computer's list is up.
    var canSearch: Bool { session != nil && !sidebar.isHidden }

    /// The field opened. Home keeps its rows and its scroll; the results
    /// fade in over it as its list fades out, the conversations last active
    /// until something is typed.
    func beginSearch() {
        guard canSearch, search == nil else { return }
        if servesSearch == false { servesSearch = nil }
        search = Search()
        watchCatalogs()
        readSpaces()
        readTeammates()
        showResults()
        // The status bar takes the results to their top, never home under them.
        sidebar.list.scrollsToTop = false
        resultsView.isHidden = false
        HomeSearchMotion.animate(travels: searchTravels) {
            self.resultsView.alpha = 1
            self.sidebar.alpha = 0
        }
    }

    /// The field closed: the results fade away, and home is as it was.
    func endSearch(animated: Bool = true) {
        guard search != nil else { return }
        search?.asking?.cancel()
        search = nil
        stopCatalogs()
        spacesReading?.cancel()
        spacesReading = nil
        HomeSearchMotion.animate(animated, travels: searchTravels) {
            self.resultsView.alpha = 0
            self.sidebar.alpha = 1
        } completion: { [weak self] in
            // Search opened again while it faded: it stays.
            guard let self, search == nil else { return }
            resultsView.clear()
            resultsView.isHidden = true
            sidebar.list.scrollsToTop = true
            readyResults()
        }
        onSearchEnded?(animated)
    }

    /// What an empty search shows, laid out before it opens: rows are
    /// measured off the main thread, and would come in after the results
    /// have faded in over an empty screen. Opening brings it up to date.
    private func readyResults() {
        guard canSearch, search == nil else { return }
        let recent = HappyCore.Search.recent(snapshot.allRows)
        resultsReady = !recent.isEmpty
        resultsView.show(recent, query: "")
    }

    /// In step with the field's own way up and down; the sidebar's stays put.
    private var searchTravels: Bool { !traitCollection.isSidebarColumn && !UIAccessibility.isReduceMotionEnabled }

    /// What answers the query, in the results over home: what was found,
    /// the quick actions and the settings that answer it, each section where
    /// its best answer puts it, as desktop's ⌘K palette orders them. Nothing
    /// typed: the conversations last active. Narrowed to one kind, that
    /// alone, all the phone holds of it while nothing is typed.
    private func showResults(fromTop: Bool = false) {
        guard var search else { return }
        if search.scope != .everything { return showNarrowed(search, fromTop: fromTop) }
        let query = search.query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !query.isEmpty else {
            search.results = [:]
            self.search = search
            resultsView.show(HappyCore.Search.recent(snapshot.allRows), query: "", fromTop: fromTop)
            return
        }
        let remote = search.answered
        let fused = foundResults(for: query, remote: remote)
        let sections = [peopleResults(for: query, remote: remote ?? [])] + results(for: query)
        var runs = fused.runs
        var shown: [(rows: [Row], best: Int)] = [(fused.rows, fused.best)]
        for section in sections {
            runs.merge(section.runs) { first, _ in first }
            shown.append((section.rows, section.best))
        }
        search.results = runs
        self.search = search
        // A stable sort: equals keep found, people, actions, settings.
        let ordered = shown.enumerated().filter { !$0.element.rows.isEmpty }.sorted { ($0.element.best, $0.offset) < ($1.element.best, $1.offset) }
        resultsView.show(ordered.flatMap(\.element.rows), query: query, fromTop: fromTop)
    }

    /// One kind of thing, in one list: what the phone holds of it fused with
    /// what the computer found, at most `Search.scopeLimit`, and nothing
    /// else, no actions or settings.
    private func showNarrowed(_ search: Search, fromTop: Bool) {
        let query = search.query.trimmingCharacters(in: .whitespacesAndNewlines)
        let remote = query.isEmpty ? nil : search.answered
        let (rows, runs) = if search.scope == .people { teamResults(for: query, remote: remote ?? []) } else {
            { ($0.rows, $0.runs) }(foundResults(for: query, remote: remote, scope: search.scope))
        }
        self.search?.results = runs
        resultsView.show(rows, query: query, narrowed: true, waiting: search.waiting, fromTop: fromTop)
    }

    /// One flat list of what was found for `query`, at most
    /// `Search.foundLimit`: what the phone holds, at once, fused with what
    /// the computer found once it answers (`Search.found`), as desktop's
    /// palette lists it. Every result draws alike, a glyph before its
    /// title and the line desktop gives it under; a thing both found is
    /// the phone's row, with the words a content match was found in under
    /// it. A sidebar row opens as the sidebar opens it. `best` is where the
    /// list stands among the other sections (`Search.foundBest`).
    private func foundResults(for query: String, remote answer: [HappyCore.Search.Result]?, scope: HappyCore.Search.Scope = .everything) -> (rows: [Row], runs: [String: () -> Void], best: Int) {
        let local = Array(HappyCore.Search.local(rows: searchRows + (scope == .channels ? hiddenChannels : []), unjoined: unjoinedForSearch ?? agentHome.unjoinedTasks, surfaces: surfaces, artifacts: artifacts, spaces: servesSpacesNow ? spaceApps : [],
                                                 automata: agentHome.automata.values.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }, cluster: session?.isCloud == true, query: query, scope: scope).prefix(scope.foundLimit))
        let names = searchNames()
        // A Space found, or the Spaces catalog, opens only where the computer serves Spaces.
        let servesSpaces = servesSpacesNow
        // One opened from here is an automation's from its first frame.
        for result in answer ?? [] where result.type == "automaton" {
            guard let agentId = result.agentId, let id = result.automatonId else { continue }
            session?.namedAutomata[agentId] = .hint(id: id, name: result.name ?? "", agentId: agentId)
        }
        let remote = (answer ?? []).filter { ($0.type != "space" && $0.pageId != PlaceRows.spacesKind) || servesSpaces }.compactMap { result in HappyCore.Search.shown(result, names: names).map { (result: result, shown: $0) } }
        let fused = HappyCore.Search.found(local: local.map(\.key), remote: remote.map { (HappyCore.Search.fusionKey($0.result), $0.result.rank) }, limit: scope.foundLimit)
        var rows: [Row] = []
        var runs: [String: () -> Void] = [:]
        for one in fused {
            let id = "found:\(one.key)"
            if let index = one.local {
                let found = local[index].found
                var row: Row
                switch found {
                case .row(let held):
                    // A project wears its own avatar, as its tab does.
                    row = Row(id: id, nodeId: id, kind: .result, label: held.label, mark: ServerProject.opened(held) != nil || held.about != nil ? held.mark : .glyph(Self.glyph(held)))
                    row.isPlaceholder = held.isPlaceholder
                    runs[id] = { [weak self] in self?.open(held) }
                case .surface(let surface):
                    row = Row(id: id, nodeId: id, kind: .result, label: surface.name, mark: .glyph(Rows.surfaceGlyph(surface.type, access: surface.access)))
                    runs[id] = { [weak self] in self?.openSurface(surface, row: id) }
                case .artifact(let artifact):
                    row = Row(id: id, nodeId: id, kind: .result, label: artifact.title, mark: .glyph(artifact.live ? "globe-outline" : HappyCore.Search.artifactGlyph(artifact.type)))
                    runs[id] = { [weak self] in self?.openArtifact(id: artifact.id, type: artifact.type, title: artifact.title, row: id) }
                case .space(let spaceId, let title, let preview):
                    row = Row(id: id, nodeId: id, kind: .result, label: title, mark: .glyph("layers"))
                    runs[id] = { [weak self] in self?.open(.space(id: spaceId, preview: preview, title: title), row: id) }
                case .automaton(let automaton):
                    row = Row(id: id, nodeId: id, kind: .result, label: automaton.name, mark: .glyph(Rows.automatonGlyph))
                    if let agentId = automaton.agentId {
                        runs[id] = { [weak self] in self?.open(.conversation(agentId: agentId, title: automaton.name), row: id) }
                    }
                }
                // What the computer found in the content, where it found the thing too.
                row.detail = one.remote.flatMap { remote[$0].shown.snippet } ?? local[index].detail
                rows.append(row)
            } else if let index = one.remote {
                let shown = remote[index].shown
                var row = Row(id: id, nodeId: id, kind: .result, label: shown.title, mark: shown.mark ?? .glyph(shown.glyph))
                row.detail = shown.detail
                rows.append(row)
                runs[id] = { [weak self] in self?.open(shown.opens, row: id) }
            }
        }
        let best = HappyCore.Search.foundBest(localRanks: local.map(\.rank), answered: !remote.isEmpty)
        return (rows, runs, best)
    }

    /// The people the computer found, under their own heading, each with
    /// their picture (else their placeholder, as their tasks wear it) and
    /// opening their profile. A Happy Cloud server's only: a computer of
    /// one's own has no team, so nothing shows there whatever it answers.
    private func peopleResults(for query: String, remote: [HappyCore.Search.Result]) -> (rows: [Row], runs: [String: () -> Void], best: Int) {
        guard let session, UserProfileViewController.offered(session) else { return ([], [:], .max) }
        let found = HappyCore.Search.people(remote)
        guard !found.isEmpty else { return ([], [:], .max) }
        var rows = [Row(id: "search:people", nodeId: "search:people", kind: .section, label: Strings.UserProfile.people)]
        var runs: [String: () -> Void] = [:]
        for person in found {
            let (row, run) = personResult(person, session: session)
            rows.append(row)
            runs[row.id] = run
        }
        // Where the best name puts them among the quick actions and
        // settings; one the computer matched otherwise, as a match anywhere.
        let best = found.compactMap { HappyCore.Search.rank($0.name, query) }.min() ?? 2
        return (rows, runs, best)
    }

    /// The People scope: the team as the phone holds it fused with who the
    /// computer found, each opening their profile.
    private func teamResults(for query: String, remote: [HappyCore.Search.Result]) -> (rows: [Row], runs: [String: () -> Void]) {
        guard let session, UserProfileViewController.offered(session) else { return ([], [:]) }
        let limit = HappyCore.Search.scopeLimit
        let local = HappyCore.Search.teammates(teammates, query: query).map { HappyCore.Search.Person(userId: $0.id, name: $0.name) }
        let found = HappyCore.Search.people(remote, limit: limit)
        var rows: [Row] = []
        var runs: [String: () -> Void] = [:]
        for one in HappyCore.Search.found(local: local.map { HappyCore.Search.personKey($0.userId) },
                                          remote: found.enumerated().map { (HappyCore.Search.personKey($0.element.userId), $0.offset + 1) }, limit: limit) {
            guard let person = one.local.map({ local[$0] }) ?? one.remote.map({ found[$0] }) else { continue }
            let (row, run) = personResult(person, session: session)
            rows.append(row)
            runs[row.id] = run
        }
        return (rows, runs)
    }

    private func personResult(_ person: HappyCore.Search.Person, session: Session) -> (row: Row, run: () -> Void) {
        let rowId = "search:people:\(person.userId)"
        let known = people[person.userId] ?? teammates.first { $0.id == person.userId }
        let user = TeamUser(id: person.userId, name: person.name.isEmpty ? known?.name ?? "" : person.name, photo: known?.photo)
        let mark = UserProfileViewController.mark(AgentWire.ProfileUser(id: user.id, name: user.name, photo: user.photo),
                                                  me: session.home.userId, myPhoto: session.home.profilePhoto)
        return (Row(id: rowId, nodeId: rowId, kind: .result, label: user.name, mark: mark), { [weak self] in
            guard let self, let session = self.session else { return }
            show(UserProfileViewController(session: session, user: user), for: rowId)
        })
    }

    /// The channels and DMs the person hid from their list, which are still
    /// theirs to find.
    private var hiddenChannels: [Row] {
        guard let session else { return [] }
        let messaging = session.engine.messaging.latest
        return messaging.channels.filter(\.membership.hidden).map {
            MessagingRows.row($0, me: session.home.userId, names: messaging.names, photos: messaging.people.mapValues { $0.photo?.thumbhash })
        }
    }

    /// What search finds among the person's own: the sidebar's rows, and
    /// the Spaces catalog where the computer serves it, which no sidebar
    /// lists but a New Tab's Go to opens.
    private var searchRows: [Row] { snapshot.allRows + (servesSpacesNow ? [PlaceRows.spaces()] : []) }

    /// What the phone holds to name what the computer found.
    private func searchNames() -> HappyCore.Search.Names {
        var named: [String: AgentWire.Surface] = [:]
        for row in searchRows where row.isSurface {
            if let id = row.targetId { named[id] = AgentWire.Surface(id: id, type: row.surfaceType ?? "", name: row.label) }
        }
        for surface in surfaces { named[surface.id] = surface }
        var titles: [String: String] = [:]
        for artifact in artifacts where !artifact.deleted { titles[artifact.id] = artifact.title }
        var conversations: [String: String] = [:]
        for row in snapshot.allRows where !row.isSurface {
            if let agentId = row.agentId, conversations[agentId] == nil { conversations[agentId] = row.label }
        }
        var channels: [String: Row] = [:]
        for row in snapshot.allRows + hiddenChannels where row.targetKind == MessagingRows.channelKind {
            if let id = row.targetId { channels[id] = row }
        }
        let names = Dictionary(teammates.map { ($0.id, $0.name) }, uniquingKeysWith: { first, _ in first })
        return HappyCore.Search.Names(surfaces: named, artifacts: titles, conversations: conversations, channels: channels, people: names, v2: session?.home.serves("searchV2") == true,
                                      serverProjects: session?.home.serverProjects != nil, cluster: session?.isCloud == true, documents: session?.home.documents?.on == true)
    }

    /// A sidebar row's glyph among the results, as the computer's result
    /// for it would have.
    static func glyph(_ row: Row) -> String {
        if row.kind == .session { return "chatbubbles-outline" }
        switch row.targetKind {
        case "surface", "vault":
            if case .glyph(let glyph) = row.mark { return glyph }
            return Rows.surfaceGlyph(row.surfaceType)
        case "task", "bot", "agent": return "agents"
        case "automaton": return Rows.automatonGlyph
        default:
            if case .glyph(let glyph) = row.mark { return glyph }
            // A channel wearing its own icon, or a DM a face.
            if row.targetKind == MessagingRows.channelKind { return row.isChannel ? "hash" : "people-outline" }
            return "agents"
        }
    }

    /// Opens what the computer found, where the phone shows it: a message
    /// opens its conversation, a todo or an event its list or calendar, a
    /// vault's folder or file its place in the vault.
    private func open(_ opens: HappyCore.Search.Opens, row: String) {
        guard let session else { return }
        switch opens {
        case .conversation(let agentId, let title):
            session.warm.tap(agentId)
            if let screen = ServerDocumentScreens.conversation(agentId, session: session) { return show(screen, for: row) }
            show(ChatViewController(session: session, agentId: agentId, title: title.isEmpty ? Strings.untitledSession : title, spaceId: nil, intro: nil), for: row)
        case .message(let agentId, let messageId, let title):
            session.warm.tap(agentId)
            if let screen = ServerDocumentScreens.conversation(agentId, messageId: messageId, session: session) { return show(screen, for: row) }
            show(ChatViewController(session: session, agentId: agentId, title: title, spaceId: nil, intro: nil, focusing: messageId), for: row)
        case .channelMessage(let channelId, let messageId, let title):
            show(ChannelViewController(session: session, channelId: channelId, title: title, focusing: messageId), for: row)
        case .channel(let id, let title):
            show(ChannelViewController(session: session, channelId: id, title: title), for: row)
        case .serverProject(let id, let title):
            show(ServerProjectViewController(session: session, projectId: id, title: title), for: row)
        case .surface(let id, let type, let name):
            openSurface(AgentWire.Surface(id: id, type: type, name: name), row: row)
        case .space(let id, let preview, let title):
            present(SpaceViewController(session: session, id: id, preview: preview, title: title), animated: true)
        case .artifact(let id, let type, let title):
            openArtifact(id: id, type: type, title: title, row: row)
        case .page(let id):
            // As a New Tab's Go to opens it, and as the sidebar's row does,
            // into the recents whether or not the sidebar lists it.
            guard let page = snapshot.allRows.first(where: { $0.depth == 0 && PlaceRows.pageId($0) == id }) ?? PlaceRows.page(id) else { return }
            open(page)
        case .vaultItem(let surfaceId, let id, let folder, let vaultName):
            let vaultName = vaultName ?? Strings.Vaults.title
            // The vault opens on the item and takes its place in the sidebar, as desktop's `onVaultItemOpen` opens it.
            Task { [engine = session.engine] in await engine.join(surfaceId: surfaceId) }
            Task { [weak self] in
                do {
                    let place = try await session.engine.vaults.location(surfaceId, id, folder: folder)
                    guard let self else { return }
                    let controller: UIViewController = folder
                        ? VaultViewController(session: session, surfaceId: surfaceId, vaultName: vaultName, folder: place.entry, ancestors: place.ancestors)
                        : VaultPreviewViewController(session: session, surfaceId: surfaceId, vaultName: vaultName, entry: place.entry)
                    show(controller, for: row)
                } catch {
                    guard let self else { return }
                    Alerts.show(Strings.Vaults.failedTitle, VaultActions.message(error), on: self)
                }
            }
        }
    }

    private func openSurface(_ surface: AgentWire.Surface, row: String) {
        guard let session else { return }
        let controller = SurfaceScreens.make(session: session, surface: surface)
        MainPanelKey.record(surface.type == "vault" ? session.vaultItem(surface.id) : "surface:\(surface.id)", for: controller)
        show(controller, for: row)
    }

    private func openArtifact(id: String, type: String, title: String, row: String) {
        guard let session else { return }
        show(ArtifactScreens.make(session: session, artifact: Artifact(id: id, version: 1, type: type, title: title, followsLatest: true)), for: row)
    }

    private func show(_ controller: UIViewController, for rowId: String) {
        openedRows.setObject(rowId as NSString, forKey: controller)
        navigationController?.pushViewController(controller, animated: true)
    }

    /// The quick actions and the settings that answer `query`, at most six
    /// of each, best first, each section under its heading, with what each
    /// row does and its best answer's rank.
    private func results(for query: String) -> [(rows: [Row], runs: [String: () -> Void], best: Int)] {
        func section(_ id: String, _ label: String, _ found: [(id: String, title: String, glyph: String, run: () -> Void)]) -> (rows: [Row], runs: [String: () -> Void], best: Int) {
            guard !found.isEmpty else { return ([], [:], .max) }
            var rows = [Row(id: "search:\(id)", nodeId: "search:\(id)", kind: .section, label: label)]
            var runs: [String: () -> Void] = [:]
            for one in found {
                let rowId = "search:\(id):\(one.id)"
                rows.append(Row(id: rowId, nodeId: rowId, kind: .result, label: one.title, mark: .glyph(one.glyph)))
                runs[rowId] = one.run
            }
            let best = found.compactMap { HappyCore.Search.rank($0.title, query) }.min() ?? .max
            return (rows, runs, best)
        }
        let actions = HappyCore.Search.ranked(quickActions().filter { !$0.id.hasPrefix("new-work") || session?.gate.allows(.contentWrite) ?? true }, query: query) { $0.title }
        let computer = session?.accountID
        let entries = SettingsIndex.computer(isCloud: session?.isCloud == true, computeAvailable: session.map(ComputeViewController.offered) == true,
                                             monitorAvailable: MonitorScreens.offered(agentHome))
        let settings = HappyCore.Search.ranked(entries, query: query) { $0.title }
        return [
            section("actions", Strings.quickActions, actions.map { ($0.id, $0.title, $0.glyph, $0.run) }),
            section("settings", Strings.settingsResults, settings.map { entry in
                (entry.id, entry.title, entry.glyph, { [weak self] in
                    guard let self else { return }
                    SettingsViewController.open(context: context, computer: computer, reveal: entry.id, from: parent ?? self)
                })
            }),
        ]
    }

    /// What desktop's palette offers to do from anywhere, as a phone does it.
    private func quickActions() -> [QuickAction] {
        [
            // New work takes the screen, so the search gives it back first.
            QuickAction(id: "new-work", title: Strings.newWork, glyph: "compose") { [weak self] in
                self?.endSearch(animated: false)
                self?.compose()
            },
            QuickAction(id: "new-work-picture", title: Strings.newWorkWithPicture, glyph: "image-outline") { [weak self] in
                self?.endSearch(animated: false)
                self?.makeNewWork(library: true)
            },
        ] + ServerDocumentScreens.offered(session).map { kind in
            QuickAction(id: "new-\(kind.wire)", title: kind.screen.new, glyph: kind.glyph) { [weak self] in
                self?.endSearch(animated: false)
                self?.makeServerDocument(kind)
            }
        } + [
            QuickAction(id: "connect-agent", title: Strings.connectAgent, glyph: "laptop-outline") { [weak self] in
                guard let self else { return }
                AccountAdding.begin(context: context, from: self)
            },
            QuickAction(id: "scan", title: Strings.scanQRCode, glyph: "qr-code-outline") { [weak self] in
                guard let self else { return }
                Scan.scan(context: context, on: self)
            },
            QuickAction(id: "settings", title: Strings.openSettingsAction, glyph: "settings-outline") { [weak self] in
                guard let self else { return }
                SettingsViewController.open(context: context, computer: session?.accountID, from: parent ?? self)
            },
        ]
    }

    @objc private func keyboardWillChange(_ notification: Notification) {
        guard let frame = notification.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect else { return }
        keyboardTop = min(view.bounds.height, view.convert(frame, from: nil).minY)
        resultsView.keyboardTop = keyboardTop
        guard search != nil, view.window != nil else { return }
        // A keyboard of a screen over home's moves it only once it's back.
        let top = parent ?? self
        guard navigationController?.topViewController === top, top.presentedViewController == nil else {
            view.setNeedsLayout()
            return
        }
        let duration = notification.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double ?? 0.25
        let curve = notification.userInfo?[UIResponder.keyboardAnimationCurveUserInfoKey] as? UInt ?? 7
        UIView.animate(withDuration: duration, delay: 0, options: [UIView.AnimationOptions(rawValue: curve << 16), .beginFromCurrentState]) {
            self.resultsView.layoutIfNeeded()
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let bounds = view.bounds
        // Search's results keep clear of the keyboard; home's list never
        // changes for them.
        // On a wide window the list, what search finds and the empty state
        // all hold to `ContentWidth.maxWidth` and sit in the middle; a
        // phone is as wide as it ever was.
        let layout = HomeLayout(size: bounds.size, contentTop: contentInsets.contentTop, chromeTop: contentInsets.chromeTop, listBottom: contentInsets.listBottom, maxWidth: ContentWidth.maxWidth, sides: LayoutInsets(view.safeAreaInsets))
        resultsView.frame = layout.content
        // The results start right at the header's foot, with no gap of home's.
        let searchInsets = searchContentInsets ?? contentInsets
        resultsView.insets = UIEdgeInsets(top: searchInsets.chromeTop, left: 0, bottom: searchInsets.listBottom, right: 0)
        sidebar.frame = layout.content.offsetBy(dx: 0, dy: listLift)
        session?.warm.layOut(width: layout.column.width, environment: traitCollection.textEnvironment)
        let insets = UIEdgeInsets(layout.listInsets)
        let indicator = UIEdgeInsets(layout.indicatorInsets)
        if sidebar.contentInsets != insets {
            // A shrinking top leaves nothing scrolled past it.
            let atTop = sidebar.isAtTop
            sidebar.setInsets(insets, indicator: indicator, keepsTop: atTop || (!sidebar.isDragging && sidebar.contentOffsetY < -insets.top))
        } else {
            sidebar.setInsets(insets, indicator: indicator, keepsTop: false)
        }
        empty.frame = layout.empty
    }


    // MARK: Beside the main panel

    /// The main panel's root while home is the iPad's sidebar; nil on a
    /// phone. Its row stays selected, found again as the rows change.
    var shownBeside: UIViewController? {
        didSet { if shownBeside !== oldValue { updateSelection() } }
    }

    /// The row each screen was opened from, while it lives.
    private let openedRows = NSMapTable<UIViewController, NSString>.weakToStrongObjects()

    private func updateSelection() {
        sidebar.selectedRowId = shownBeside.flatMap(selectedRowId(for:))
    }

    /// The row of what `shown` shows: the one it was opened from while
    /// that is still listed, else the first row of its conversation.
    private func selectedRowId(for shown: UIViewController) -> String? {
        let rows = snapshot.rows
        if let opened = openedRows.object(forKey: shown) as String?, rows.contains(where: { $0.id == opened }) { return opened }
        if let chat = shown as? ChatViewController, !chat.shownAgentId.isEmpty {
            return rows.first { ($0.kind == .space || $0.kind == .session) && !$0.isSurface && $0.agentId == chat.shownAgentId }?.id
        }
        if shown is ArtifactsViewController { return rows.first { $0.targetKind == "artifacts" }?.id }
        if shown is AutomationsViewController { return rows.first { $0.targetKind == "automations" }?.id }
        if shown is PluginsViewController { return rows.first { $0.targetKind == "plugins" }?.id }
        if shown is PipelinesViewController { return rows.first { $0.targetKind == "pipelines" }?.id }
        if shown is FeedViewController { return rows.first { $0.targetKind == "feed" }?.id }
        if shown is InboxViewController { return rows.first { $0.targetKind == "inbox" }?.id }
        if shown is WidgetsViewController { return rows.first { $0.targetKind == WidgetRows.placeKind }?.id }
        if shown is HandbookViewController { return rows.first { $0.targetKind == "handbook" }?.id }
        if shown is MemoryViewController { return rows.first { $0.targetKind == "memory" }?.id }
        if shown is FilesViewController { return rows.first { $0.targetKind == "files" }?.id }
        if let channel = shown as? ChannelViewController { return MessagingRows.rowId(channel.channelId) }
        if let ref = (shown as? any ServerDocumentShowing)?.server?.ref { return rows.first { $0.about == ref }?.id }
        if let project = shown as? ServerProjectViewController { return rows.first { ServerProject.opened($0) == project.projectId }?.id }
        return nil
    }

    /// Pushes what a row opens; from the sidebar it becomes the main
    /// panel's root (`SidebarNavigationController`).
    private func show(_ controller: UIViewController, for row: Row, animated: Bool) {
        openedRows.setObject(row.id as NSString, forKey: controller)
        navigationController?.pushViewController(controller, animated: animated)
    }

    // MARK: Acts

    func open(_ row: Row, animated: Bool = true) {
        guard let session else { return }
        // A folder's row folds and unfolds it, on this phone alone; shared
        // with the person, it is new no longer.
        if row.targetKind == SidebarArrangementRows.folderKind, let folderId = row.targetId {
            let store = session.engine.arrangement
            Task { await store.folderFold(folderId) }
            if row.share != nil { Task { await session.engine.markShareSeen(.folder(folderId)) } }
            return
        }
        Task { await session.store.attentionInput() }
        // What it opens says it was visited, as it loads (`SidebarVisits`):
        // one the new sidebar has taken out or not placed yet comes back.
        // Shared with the person: opened, it is new no longer.
        if let share = row.share { Task { await session.engine.markShareSeen(share.item) } }
        // A quick action or a setting search found; the search stays for coming back.
        if row.kind == .result {
            view.window?.endEditing(true)
            search?.results[row.id]?()
            return
        }
        switch row.kind {
        case .space where row.targetKind == MessagingRows.channelKind:
            guard let id = row.targetId else { return }
            show(ChannelViewController(session: session, channelId: id, title: MessagingRows.screenTitle(row), focusing: row.mentionAt?.messageId), for: row, animated: animated)
        case .space where ServerProject.opened(row) != nil:
            guard let controller = place(row) else { return }
            sidebar.selectedRowId = row.id
            show(controller, for: row, animated: animated)
        case .space where row.targetKind == "project" || row.targetKind == "workspace":
            // A folder opens nothing: its sessions are listed under it.
            break
        case .space where row.isSurface && SurfaceKinds.opensScreen(row):
            sidebar.selectedRowId = row.id
            Task { [weak self] in
                guard let controller = await self?.surfaceScreen(row), let self else { return }
                show(controller, for: row, animated: animated)
            }
        case .space where row.openSpace != nil:
            guard let viewer = place(row) else { return }
            present(viewer, animated: animated)
        case .space where row.targetKind == SidebarPlacedItems.artifactKind:
            // An artifact the new sidebar placed: open as search opens one.
            guard let id = row.targetId else { return }
            sidebar.selectedRowId = row.id
            openArtifact(id: id, type: row.surfaceType ?? "", title: row.label, row: row.id)
        case .space where row.targetKind == SidebarPlacedItems.linkKind:
            guard let link = row.link else { return }
            open(link, session: session)
        case .space where row.targetKind == "space":
            // A Space shared with the person: its published version.
            guard let id = row.targetId, session.snapshot.references.servesSpaces else { return }
            present(SpaceViewController(session: session, id: id, preview: false, title: row.label), animated: animated)
        case .space where row.targetKind == PlaceRows.spacesKind:
            // The Spaces catalog search found, as a New Tab's Go to opens it.
            guard session.snapshot.references.servesSpaces else { return }
            show(ArtifactsViewController(session: session, opensOnSpaces: true), for: row, animated: animated)
        case .space where Drawer.placeKinds.contains(row.targetKind ?? ""):
            guard let controller = place(row) else { return }
            sidebar.selectedRowId = row.id
            show(controller, for: row, animated: animated)
        case _ where row.targetKind == WidgetRows.kind:
            // A widget's card or tile: it opens on the Widgets page, brought into view.
            show(WidgetsViewController(session: session, focus: row.targetId), for: row, animated: animated)
        case .search:
            beginSearch()
        case .create:
            compose()
        case .space where session.home.shows(row.about) != nil:
            // A document or todo list, a draft too: its content, over its conversation.
            guard let screen = ServerDocumentScreens.make(session: session, row: row) else { return openConversation(row, animated: animated) }
            sidebar.selectedRowId = row.id
            if let agentId = row.agentId { session.warm.tap(agentId) }
            show(screen, for: row, animated: animated)
        case .space where row.isDraft && row.targetKind == "task" && row.targetId != nil:
            sidebar.selectedRowId = row.id
            openDraft(row, animated: animated)
        case .space, .session:
            openConversation(row, animated: animated)
        default:
            break
        }
    }

    private func openConversation(_ row: Row, animated: Bool) {
        guard let session, var agentId = row.agentId else { return }
        sidebar.selectedRowId = row.id
        // Mentioned there: it opens on the mention, in whichever of the
        // task's conversations it is.
        let mention = row.mentionAt
        if let mentioned = mention?.agentId { agentId = mentioned }
        session.warm.tap(agentId)
        let space = row.spaceId.flatMap { id in snapshotSpace(id) }
        let chat = ChatViewController(session: session, agentId: agentId, title: agentId == row.agentId ? row.label : "", spaceId: row.spaceId, intro: space,
                                      focusing: mention?.messageId)
        show(chat, for: row, animated: animated)
    }

    /// A draft task's row: the new work it still is (`Store.newTask(openingDraft:)`); one the store no
    /// longer knows as a draft opens as any conversation.
    private func openDraft(_ row: Row, animated: Bool) {
        guard let session, let taskId = row.targetId, let agentId = row.agentId, !opening else { return }
        opening = true
        Task { @MainActor in
            defer { opening = false }
            let chat: ChatViewController
            if let task = await session.store.newTask(openingDraft: taskId) {
                chat = await NewWork.chat(session, task: task)
            } else {
                chat = ChatViewController(session: session, agentId: agentId, title: row.label, spaceId: row.spaceId, intro: nil)
            }
            show(chat, for: row, animated: animated)
        }
    }

    /// A heading's "+": new work of its kind, or Happy Messaging's own.
    func add(_ row: Row) {
        guard let session, let add = row.add else { return }
        switch add {
        case .task: makeNewWork()
        case .bot:
            // People don't make bots here: the Chief of Staff does, asked in its conversation.
            guard let host = parent ?? navigationController?.topViewController else { return }
            ChiefOfStaffAsk.open(.newBot, session: session, from: host)
        case .channel, .directMessage: openMessagingAction(add, row: row, session: session)
        }
    }

    private func openMessagingAction(_ add: SectionAdd, row: Row, session: Session) {
        guard let host = parent ?? navigationController?.topViewController else { return }
        switch add {
        case .channel:
            let browse = { [weak self] in self?.show(BrowseChannelsViewController(session: session), for: row, animated: true) }
            if session.gate.allows(.messagingChannelsCreate) {
                let sheet = UIAlertController(title: Strings.Messaging.addChannels, message: nil, preferredStyle: .actionSheet)
                sheet.addAction(UIAlertAction(title: Strings.Messaging.createChannel, style: .default) { [weak self] _ in
                    self?.show(CreateChannelViewController(session: session), for: row, animated: true)
                })
                sheet.addAction(UIAlertAction(title: Strings.Messaging.browseChannels, style: .default) { _ in browse() })
                presentMessagingSheet(sheet, on: host)
            } else {
                browse()
            }
        case .directMessage:
            let picker = PeoplePickerViewController(session: session, title: Strings.Messaging.pickPeople, action: Strings.Messaging.start,
                                                    maximum: 8) { _ in }
            picker.openChannel = { ids in
                let joined = try await session.engine.messaging.openDM(userIds: ids)
                return ChannelViewController(session: session, channelId: joined.id)
            }
            show(picker, for: row, animated: true)
        default: break
        }
    }

    /// A held row's menu: in the new sidebar, where it stands first (Pin,
    /// Pin as icon, Pin as large avatar for a bot where there is room,
    /// Unpin, Remove from sidebar, as desktop's), then what else it has; an
    /// empty widget's takes the widget away.
    func menu(_ row: Row) -> [[MenuItem]]? {
        // A Projects row: its owner's Edit, then Move up and Move down.
        if row.targetKind == ServerProject.sectionKind {
            let groups = iconMenu(row) + (serverProjectMenu(row).map { [$0] } ?? [])
            return groups.isEmpty ? nil : groups
        }
        let groups = (messagingMenu(row) ?? []) + (sharedMenu(row) ?? []) + iconMenu(row)
        let messaging = groups.isEmpty ? nil : groups
        guard arrangement != nil, let store = session?.engine.arrangement else { return messaging }
        typealias S = Strings.SidebarArrangement
        if row.targetKind == SidebarArrangementRows.emptyKind, let widgetId = row.arranged?.widgetId {
            let icons = row.targetId == SidebarArrangement.WidgetKind.icons.rawValue
            return [[MenuItem(title: icons ? S.removeIcons : S.removeList, icon: "trash-outline", destructive: true) {
                Task { await store.widgetRemove(widgetId) }
            }]]
        }
        guard let item = row.arranged?.item else { return messaging }
        if SidebarArrangement.isFolder(item), let folderId = row.targetId { return folderMenu(row, folderId: folderId, store: store) }
        var place: [MenuItem]
        if row.arranged?.widgetId != nil {
            place = [MenuItem(title: S.unpin, icon: "pin-off") { Task { await store.itemUnpin(item) } }]
        } else {
            place = [MenuItem(title: S.pin, icon: "pin") { Task { await store.itemPin(item, kind: .list) } }]
            // A split stands only in a list or the recents.
            if !SidebarArrangement.isSplit(item) {
                place.append(MenuItem(title: S.pinAsIcon, icon: "apps-outline") { Task { await store.itemPin(item, kind: .icons) } })
            }
        }
        // Anything but a split goes large where the space has no avatars
        // widget yet, or its one has room for it.
        let avatars = arrangement?.space.widgets.first { $0.kind == .avatars }
        if !SidebarArrangement.isSplit(item), avatars.map({ !$0.items.contains(item) && $0.admits(item) }) ?? true {
            place.append(MenuItem(title: S.pinAsAvatar, icon: "person-circle-outline") { Task { await store.itemPin(item, kind: .avatars) } })
        }
        // A split's own first: its two items stand on their own again.
        if SidebarArrangement.isSplit(item), agentHome.serves(SidebarArrangementStore.splitsCapability) {
            place.insert(MenuItem(title: S.separate, icon: "browsers-outline") { Task { await store.splitSeparate(item) } }, at: 0)
        }
        if let folders = folderItems(item, in: row.arranged?.folderId, store: store) { place += folders }
        place.append(MenuItem(title: S.remove, icon: "close-circle-outline", destructive: true) { Task { await store.itemRemove(item) } })
        // A widget's creator or a server owner deletes it from here too, as from its page.
        if let widget = deletableWidget(item) {
            place.append(MenuItem(title: Strings.Widgets.deleteWidget, icon: "trash-outline", destructive: true) { [weak self] in self?.deleteWidget(widget) })
        }
        return [place] + (messaging ?? [])
    }

    /// Makes a document or todo list and opens it at once, its title taking the keyboard.
    func makeServerDocument(_ kind: ServerDocument.Kind) {
        guard let session, ServerDocumentScreens.offered(session).contains(kind), let host = parent ?? navigationController?.topViewController, !opening else { return }
        opening = true
        Haptics.play(.newWork)
        ServerDocumentScreens.create(kind, session: session, on: host) { [weak self] screen in
            self?.navigationController?.pushViewController(screen, animated: true)
        } done: { [weak self] in self?.opening = false }
    }

    private func serverDocumentActions() -> [UIAction] {
        ServerDocumentScreens.offered(session).map { kind in
            UIAction(title: kind.screen.new, image: Glyphs.image(kind.glyph, size: 20)) { [weak self] _ in self?.makeServerDocument(kind) }
        }
    }

    /// Tells the person of changes that will never be saved, one document at a time.
    private func tellUnsaved() {
        guard !tellingUnsaved, let session, let edits = agentHome.unsavedEdits.first(where: { $0 != toldUnsaved }),
              var top = navigationController?.view.window?.rootViewController else { return }
        while let over = top.presentedViewController, !over.isBeingDismissed { top = over }
        tellingUnsaved = true
        guard top.presentedViewController == nil, !top.isBeingPresented, !(top is UIAlertController) else {
            // Something is on its way over or off the screen: after it.
            Task { [weak self] in
                try? await Task.sleep(for: .milliseconds(600))
                self?.tellingUnsaved = false
                self?.tellUnsaved()
            }
            return
        }
        ServerDocumentScreens.tell(edits, on: top) { [weak self] in
            Task {
                await session.engine.dismissUnsavedEdits(edits)
                // Home may still hold them for a moment.
                self?.toldUnsaved = edits
                self?.tellingUnsaved = false
                self?.tellUnsaved()
            }
        }
    }

    /// A row of the Projects section: Move up and Move down, the person's
    /// own order on this device (`SyncEngine.moveServerProject`).
    private func serverProjectMenu(_ row: Row) -> [MenuItem]? {
        guard row.targetKind == ServerProject.sectionKind, let id = row.targetId, let session,
              let shown = session.home.serverProjects, let index = shown.firstIndex(where: { $0.id == id }) else { return nil }
        let engine = session.engine
        var items: [MenuItem] = []
        if index > 0 { items.append(MenuItem(title: Strings.Todos.moveUp, icon: "arrow-up") { Task { await engine.moveServerProject(id, by: -1) } }) }
        if index < shown.count - 1 { items.append(MenuItem(title: Strings.Todos.moveDown, icon: "arrow-down") { Task { await engine.moveServerProject(id, by: 1) } }) }
        return items.isEmpty ? nil : items
    }

    /// A folder's menu, in every row's order: where it stands (pin or unpin
    /// it, only ever among a list's rows, never as an icon; ungroup it for
    /// everyone; take it out of this space), then sharing it with people
    /// where the server shares folders and copying its link, then Edit (its
    /// name and picture where the server keeps folders' pictures, else its
    /// name alone).
    private func folderMenu(_ row: Row, folderId: String, store: SidebarArrangementStore) -> [[MenuItem]] {
        typealias S = Strings.SidebarArrangement
        let item = SidebarArrangement.folderItem(folderId)
        let place = [
            row.arranged?.widgetId != nil
                ? MenuItem(title: S.unpin, icon: "pin-off") { Task { await store.itemUnpin(item) } }
                : MenuItem(title: S.pin, icon: "pin") { Task { await store.itemPin(item, kind: .list) } },
            MenuItem(title: S.ungroup, icon: "albums-outline") { Task { await store.folderDelete(folderId) } },
            MenuItem(title: S.remove, icon: "close-circle-outline", destructive: true) { Task { await store.itemRemove(item) } },
        ]
        var share: [MenuItem] = []
        // Anyone who has it standing may let people in: it stands on top of their recents, new.
        if let session, session.home.serves(Shares.capability), agentHome.serves(SidebarArrangementStore.folderSharesCapability) {
            share.append(MenuItem(title: S.shareFolder, icon: "person-add-outline") { [weak self, weak session] in
                guard let self, let session, let host = parent ?? navigationController?.topViewController else { return }
                ShareActions.present(.folder(folderId), title: row.label, session: session, from: host)
            })
        }
        if let session, let link = CopyLinkItem.link(.reference(.init(kind: .folder, id: folderId)), in: session) {
            share.append(MenuItem(title: Strings.InstanceLinks.copyLink, icon: "link-outline") { CopyLinkItem.copy(link) })
        }
        let edit = iconMenu(row).first
            ?? [MenuItem(title: S.renameFolder, icon: "pencil-outline") { [weak self] in self?.renameFolder(folderId, name: row.label) }]
        return [place, share, edit].filter { !$0.isEmpty }
    }

    /// An item's folder choices, where the server keeps folders: out of the
    /// one it is in, and Add to folder (Move to folder from one): the
    /// shown space's other folders, or a new one holding it. Nil for a
    /// split or a folder, which never go in one.
    private func folderItems(_ item: String, in folderId: String?, store: SidebarArrangementStore) -> [MenuItem]? {
        guard agentHome.serves(SidebarArrangementStore.foldersCapability), let state = arrangement,
              !SidebarArrangement.isSplit(item), !SidebarArrangement.isFolder(item) else { return nil }
        typealias S = Strings.SidebarArrangement
        let images = session?.images
        let others = state.spaceFolders.filter { $0.id != folderId }.map { folder in
            // What its row wears, the plain glyph drawn as the menu's others.
            let worn = agentHome.arranged?.first { $0.id == folder.item }.flatMap { SidebarArrangementRows.ownPicture($0.mark) }
            return MenuItem(title: folder.name, icon: "folder-outline", picture: worn.map { (mark: $0, images: images) }) { Task { await store.folderItemMove(folder.id, item: item) } }
        }
        let new = MenuItem(title: S.newFolder, icon: "add-outline") { [weak self] in self?.makeFolder(holding: [item]) }
        var items = [MenuItem(title: folderId == nil ? S.addToFolder : S.moveToFolder, icon: "folder-outline", children: others + [new])]
        if let folderId {
            items.insert(MenuItem(title: S.removeFromFolder, icon: "exit-outline") { Task { await store.folderItemRemove(folderId, item: item) } }, at: 0)
        }
        return items
    }

    /// Asks for a name, then makes a folder holding `items` in the shown space.
    private func makeFolder(holding items: [String]) {
        guard let store = session?.engine.arrangement, let host = parent ?? navigationController?.topViewController else { return }
        Task { @MainActor in
            guard let name = await Alerts.prompt(Strings.SidebarArrangement.newFolder, placeholder: Strings.SidebarArrangement.name, text: "",
                                                 keyboard: .default, capitalization: .sentences, confirmTitle: Strings.SidebarArrangement.create, on: host) else { return }
            await store.folderCreate(items: items, name: name)
        }
    }

    private func renameFolder(_ folderId: String, name: String) {
        guard let store = session?.engine.arrangement, let host = parent ?? navigationController?.topViewController else { return }
        Task { @MainActor in
            guard let name = await Alerts.prompt(Strings.SidebarArrangement.renameFolder, placeholder: Strings.SidebarArrangement.name, text: name,
                                                 keyboard: .default, capitalization: .sentences, confirmTitle: Strings.SidebarArrangement.save, on: host) else { return }
            await store.folderRename(folderId, name: name)
        }
    }

    /// The widget sidebar `item` names, where the person may delete it.
    private func deletableWidget(_ item: String) -> Widget? {
        guard let session, let state = connectionHome.widgets else { return nil }
        switch session.gate {
        case .open: return state.deletable(item: item, userId: nil, owner: false, gated: false)
        case .cloud(let permissions): return state.deletable(item: item, userId: session.home.userId, owner: permissions?.owner == true, gated: true)
        }
    }

    /// Asks, then deletes `widget` for everyone: gone at once, back with the error if the server refuses.
    private func deleteWidget(_ widget: Widget) {
        guard let session, let host = parent ?? navigationController?.topViewController else { return }
        let library = session.engine.widgets
        Task { @MainActor in
            guard await Alerts.confirm(Strings.Widgets.deleteConfirm(widget.name), Strings.Widgets.deleteBody,
                                       confirmTitle: Strings.Widgets.delete, destructive: true, on: host) else { return }
            do {
                try await library.delete(widget.id)
            } catch {
                Alerts.show(Strings.Widgets.deleteFailed, Store.describe(error), on: host)
            }
        }
    }

    /// The bar's spaces menu while the new sidebar shows: each space to
    /// show and a new one, then the shown one's own (rename it, add a
    /// pinned list, icons or large bot avatars, delete it, never the last), as desktop's
    /// space bar and space menu offer them.
    func spacesMenu() -> UIMenu? {
        guard let state = arrangement, let store = session?.engine.arrangement else { return nil }
        typealias S = Strings.SidebarArrangement
        func image(_ name: String) -> UIImage { Glyphs.image(name, size: 20) }
        let spaces = state.spaces.map { space in
            UIAction(title: space.name, state: space.id == state.spaceId ? .on : .off) { _ in Task { await store.spaceActivate(space.id) } }
        }
        let create = UIAction(title: S.newSpace, image: image("add-outline")) { _ in Task { await store.spaceCreate() } }
        let shown = state.space
        let rename = UIAction(title: S.rename, image: image("pencil-outline")) { [weak self] _ in self?.renameSpace(shown) }
        let addList = UIAction(title: S.addList, image: image("list-outline")) { _ in Task { await store.widgetCreate(.list) } }
        let addIcons = UIAction(title: S.addIcons, image: image("apps-outline")) { _ in Task { await store.widgetCreate(.icons) } }
        let addAvatars = UIAction(title: S.addAvatars, image: image("person-circle-outline")) { _ in Task { await store.widgetCreate(.avatars) } }
        let newFolder = agentHome.serves(SidebarArrangementStore.foldersCapability)
            ? [UIAction(title: S.newFolder, image: image("folder-outline")) { [weak self] _ in self?.makeFolder(holding: []) }] : []
        let delete = UIAction(title: S.delete, image: image("trash-outline"), attributes: state.spaces.count > 1 ? .destructive : [.destructive, .disabled]) { [weak self] _ in
            self?.deleteSpace(shown)
        }
        return UIMenu(title: shown.name, children: [
            UIMenu(options: .displayInline, children: spaces + [create]),
            UIMenu(options: .displayInline, children: serverDocumentActions()),
            UIMenu(options: .displayInline, children: [rename, addList, addIcons, addAvatars] + newFolder),
            UIMenu(options: .displayInline, children: [delete]),
        ])
    }

    private func renameSpace(_ space: SidebarArrangement.Space) {
        guard let store = session?.engine.arrangement, let host = parent ?? navigationController?.topViewController else { return }
        Task { @MainActor in
            guard let name = await Alerts.prompt(Strings.SidebarArrangement.rename, placeholder: Strings.SidebarArrangement.name, text: space.name,
                                                 keyboard: .default, capitalization: .sentences, confirmTitle: Strings.SidebarArrangement.save, on: host) else { return }
            await store.spaceRename(space.id, name: name)
        }
    }

    private func deleteSpace(_ space: SidebarArrangement.Space) {
        guard let session, let host = parent ?? navigationController?.topViewController else { return }
        let store = session.engine.arrangement
        // The server deletes the links that stand only in it.
        let links = session.snapshot.references.servesLinks && (space.widgets.flatMap(\.items) + space.recents).contains { $0.hasPrefix("link:") }
        Task { @MainActor in
            guard await Alerts.confirm(Strings.SidebarArrangement.deleteConfirm(space.name),
                                       links ? Strings.SidebarArrangement.deleteBodyLinks : Strings.SidebarArrangement.deleteBody,
                                       confirmTitle: Strings.SidebarArrangement.delete, destructive: true, on: host) else { return }
            await store.spaceRemove(space.id)
        }
    }

    private func messagingMenu(_ row: Row) -> [[MenuItem]]? {
        guard row.targetKind == MessagingRows.channelKind, let id = row.targetId, let session else { return nil }
        let library = session.engine.messaging
        let unread = row.unread
        let mark = MenuItem(title: unread ? Strings.Messaging.markAsRead : Strings.Messaging.markAsUnread,
                            icon: unread ? "checkmark" : "ellipse-outline") { [weak self] in
            Task { @MainActor in
                do {
                    if unread, let joined = await library.current.joined(id) {
                        await library.markRead(id, seq: joined.read.lastSeq)
                    } else if !unread {
                        try await library.markUnread(id, seq: nil)
                    }
                } catch { self?.showMessagingError(error) }
            }
        }
        let notifications = MenuItem(title: Strings.Messaging.notifications, icon: "notifications-outline") { [weak self] in
            self?.messagingNotifications(id, library: library)
        }
        // As desktop: hidden until its next message; still in it, still unread.
        let hide = MenuItem(title: Strings.Messaging.hideFromSidebar, icon: "eye-off-outline") { [weak self] in
            Task { @MainActor in
                do { try await library.setHidden(id, true) }
                catch { self?.showMessagingError(error) }
            }
        }
        var groups = [[mark, notifications], [hide]]
        if row.isChannel {
            groups.append([MenuItem(title: Strings.Messaging.leave, icon: "exit-outline", destructive: true) { [weak self] in
                Task { @MainActor in
                    guard let self, let host = self.parent ?? self.navigationController?.topViewController,
                          await Alerts.confirm(Strings.Messaging.leaveConfirm(row.label), Strings.Messaging.leaveBody,
                                               confirmTitle: Strings.Messaging.leave, destructive: true, on: host) else { return }
                    do { try await library.leave(id) }
                    catch { self.showMessagingError(error) }
                }
            }])
        }
        return groups
    }

    private func messagingNotifications(_ id: String, library: MessagingLibrary) {
        Task { @MainActor [weak self] in
            guard let self, let host = parent ?? navigationController?.topViewController,
                  let joined = await library.current.joined(id) else { return }
            let title = joined.supportsDefault ? Strings.Messaging.personalNotifications : Strings.Messaging.notifications
            let sheet = UIAlertController(title: title, message: nil, preferredStyle: .actionSheet)
            for choice in joined.notifyChoices {
                let action = UIAlertAction(title: Strings.Messaging.notify(choice, in: joined), style: .default) { [weak self] _ in
                    Task { @MainActor in
                        do { try await library.setNotify(id, choice) }
                        catch { self?.showMessagingError(error) }
                    }
                }
                action.isEnabled = joined.notifyChoice != choice
                sheet.addAction(action)
            }
            presentMessagingSheet(sheet, on: host)
        }
    }

    private func presentMessagingSheet(_ sheet: UIAlertController, on host: UIViewController) {
        sheet.addAction(UIAlertAction(title: Strings.Common.cancel, style: .cancel))
        sheet.popoverPresentationController?.sourceItem = host.navigationItem.rightBarButtonItem
        sheet.popoverPresentationController?.sourceView = host.view
        host.present(sheet, animated: true)
    }

    private func showMessagingError(_ error: any Error) {
        guard let host = parent ?? navigationController?.topViewController else { return }
        Alerts.show(Strings.Messaging.failed, Store.describe(error), on: host)
    }

    /// The screen a place's row opens: home's own rows beside the iPad's
    /// sidebar, the phone's drawer (`PhoneDrawer`).
    func place(_ row: Row) -> UIViewController? {
        guard let session else { return nil }
        if let item = row.openSpace {
            guard session.snapshot.references.servesSpaces, rows.contains(where: { $0.openSpace == item }) else { return nil }
            return SpaceViewController(session: session, id: item.id, preview: item.preview, title: item.title)
        }
        switch row.targetKind {
        case "artifacts": return ArtifactsViewController(session: session)
        case "automations": return AutomationsViewController(session: session)
        case "plugins": return PluginsViewController(session: session)
        case "pipelines": return PipelinesViewController(session: session)
        case "feed": return FeedViewController(session: session)
        case "inbox": return InboxViewController(session: session)
        case WidgetRows.placeKind: return WidgetsViewController(session: session)
        case "handbook": return HandbookViewController(session: session)
        case "memory": return MemoryViewController(session: session)
        case "files": return FilesViewController(session: session)
        default:
            return ServerProject.opened(row).map { ServerProjectViewController(session: session, projectId: $0, title: row.label) }
        }
    }

    /// A row shared with the person: Share… where they may share it on,
    /// and its link.
    private func sharedMenu(_ row: Row) -> [[MenuItem]]? {
        guard let session, let host = parent ?? navigationController?.topViewController else { return nil }
        if let share = row.share {
            let items = ShareActions.menuItems(share.item, title: row.label, canShare: share.canShare, agentId: share.agentId, session: session, from: host)
            return items.isEmpty ? nil : [items]
        }
        guard let subject = Self.shareSubject(row), let share = ShareActions.holdItem(subject, session: session, from: host) else { return nil }
        return [[share]]
    }

    /// What a row's Share shares (desktop's and Android's "Share
    /// anything"): a task's, bot's or subtask's conversation, a channel or
    /// DM, a vault or another Surface, or the artifact one kept.
    static func shareSubject(_ row: Row) -> ShareSubject? {
        if row.targetKind == MessagingRows.channelKind, let id = row.targetId {
            return ShareSubject(.reference(.init(kind: .surface, id: id)), title: MessagingRows.screenTitle(row))
        }
        if row.isSurface {
            if let artifactId = row.artifactId { return ShareSubject(.reference(.init(kind: .artifact, id: artifactId)), title: row.label) }
            if let id = row.targetId { return ShareSubject(.reference(.init(kind: .surface, id: id)), title: row.label) }
        }
        if let agentId = row.agentId, row.kind == .space || row.kind == .session, !row.isDraft {
            return ShareSubject(.reference(.init(kind: .agent, id: agentId)), as: HappyShareLink.Role(row), title: row.label)
        }
        return nil
    }

    /// Edit: a task's to anyone in it (not a draft's or a subtask's), a
    /// channel's, a bot's (the Chief of Staff's too) and, where the server
    /// gives every kind an avatar (`entityAvatarsEverywhere`), a shared
    /// automaton's and an artifact's; a Space's, open or shared with the
    /// person; and a vault's name. Greyed, never hidden, for whoever may
    /// not change it (a channel's non-admins, a bot the person may not
    /// rename, a role that may not write); the server refuses the rest and
    /// says why.
    private func iconMenu(_ row: Row) -> [[MenuItem]] {
        guard let entityIcons, let session else { return [] }
        if let subject = EntityIconActions.subject(row, session: session) { return [entityIcons.menuItems(subject)] }
        if row.targetId != nil, let artifactId = row.artifactId {
            let editable = EntityIconActions.may(session, artifacts.first { $0.id == artifactId }?.canEdit, else: session.gate.allows(.contentWrite))
            return [[MenuItem(title: Strings.EntityIcons.edit, icon: "create-outline", disabled: !editable) { [weak entityIcons] in
                guard editable else { return }
                Task { await entityIcons?.editArtifact(artifactId, name: row.label, mark: row.mark, tint: MarkTint.of(row)) }
            }]]
        }
        if let id = row.targetId, row.openSpace != nil || row.targetKind == "space", EntityIconActions.offered(session) {
            // One shared with the person says nothing of who may change it:
            // the Space is read as Edit is tapped.
            let editable = row.openSpace?.editable ?? true
            return [[MenuItem(title: Strings.EntityIcons.edit, icon: "create-outline", disabled: !editable) { [weak entityIcons] in
                guard editable else { return }
                Task { await entityIcons?.editSpace(id) }
            }]]
        }
        if let id = row.targetId, row.isSurface, row.surfaceType == "vault" {
            let editable = session.vaultAccess(id).canWrite(session.gate)
            return [[MenuItem(title: Strings.Vaults.rename, icon: "create-outline", disabled: !editable) { [weak self] in
                guard editable, let self, let host = parent ?? navigationController?.topViewController else { return }
                let actions = VaultActions(session: session, surfaceId: id, vaultName: row.label, host: host)
                vaultActions = actions
                actions.renameVault(current: row.label)
            }]]
        }
        return []
    }

    /// Held while a vault's new name is asked and sent.
    private var vaultActions: VaultActions?
    /// Changes that were not saved are being said (`tellUnsaved`).
    private var tellingUnsaved = false
    /// What was said last, while home still holds it.
    private var toldUnsaved: UnsavedEdits?

    #if DEBUG || HAPPY_FIXTURES
    private var harnessHold: HoldOverlay?
    /// The harness's hold: the row titled `label` (or `row`), its menu up.
    func holdMenu(label: String, row given: Row? = nil) {
        guard let window = view.window, let session,
              let row = given ?? ((session.home.arranged ?? []) + session.snapshot.allRows + session.home.allRows).first(where: { $0.label == label }) else { return }
        let source = CGRect(x: 16, y: 180, width: window.bounds.width - 32, height: 52)
        let overlay = HoldOverlay(window: window, items: menu(row) ?? [], preview: nil, source: source, snapshot: nil)
        harnessHold = overlay
        overlay.present()
    }
    #endif

    /// Whether the computer serves Spaces, so a Space found can open.
    private var servesSpacesNow: Bool { session?.snapshot.references.servesSpaces == true }

    /// The Spaces the person joined, read once each time search opens, and
    /// the results shown again with them.
    private func readSpaces() {
        spacesReading?.cancel()
        guard let session, servesSpacesNow else { return }
        spacesReading = Task { [weak self, client = session.client] in
            guard let page = try? await client.spaceApps(query: "", joined: true), !Task.isCancelled, let self, search != nil else { return }
            spaceApps = page.spaces
            showResults()
        }
    }

    func spaceRemoval(_ row: Row) -> MenuItem? {
        guard let item = row.openSpace, let session else { return nil }
        return MenuItem(title: Strings.Spaces.removeFromSidebar, icon: "remove-circle-outline") { [weak self, weak session] in
            guard let self, let session, self.session === session else { return }
            Task { await session.engine.closeSpace(item.id) }
        }
    }

    /// The screen a Surface's row opens (`SurfaceKinds.opensScreen`): the
    /// artifact one kept for an artifact points at, in its editor or the
    /// viewer, or a vault; nil for a row that opens a conversation.
    func surfaceScreen(_ row: Row) async -> UIViewController? {
        guard let session, row.isSurface else { return nil }
        if let artifactId = row.artifactId {
            return await ArtifactScreens.make(session: session, artifactId: artifactId, title: row.label)
        }
        guard row.surfaceType == "vault", let id = row.targetId else { return nil }
        return SurfaceScreens.make(session: session, surface: AgentWire.Surface(id: id, type: "vault", name: row.label))
    }

    /// What a hold on a row shows over its menu: a conversation's newest
    /// messages, read only, at Telegram's preview size. Rows without one
    /// (headings, surfaces, search) show only their menu.
    private func preview(for row: Row) -> UIViewController? {
        guard let session, row.kind == .space || row.kind == .session, !row.isSurface, let agentId = row.agentId else { return nil }
        let space = row.spaceId.flatMap { id in snapshotSpace(id) }
        let chat = ChatViewController(session: session, agentId: agentId, title: row.label, spaceId: row.spaceId, intro: space, previewing: true)
        let window = view.window
        let screen = window?.bounds.size ?? view.bounds.size
        let insets = window?.safeAreaInsets ?? view.safeAreaInsets
        chat.preferredContentSize = PreviewLayout.size(screen: screen, top: insets.top, bottom: insets.bottom, sides: ChatScreenLayout.sides(size: screen, safeArea: LayoutInsets(insets)), regular: traitCollection.horizontalSizeClass == .regular)
        return chat
    }

    private func snapshotSpace(_ spaceId: String) -> ChatViewController.Intro? {
        guard let row = snapshot.rows.first(where: { $0.spaceId == spaceId }) else { return nil }
        if case .clay(let slug) = row.mark { return .clay(slug) }
        return nil
    }

    /// The bar's compose: the New Tab page, which says what there is to
    /// start. Nothing is made, or read, for it.
    func compose() {
        // A role that can't write content starts nothing (`RoleGate`).
        guard let session, session.gate.allows(.contentWrite), !opening,
              navigationController?.topViewController === parent || navigationController?.topViewController === self else { return }
        Haptics.play(.newWork)
        navigationController?.pushViewController(NewTabViewController(session: session), animated: true)
    }

    /// A new task, where it is known to be one (the New Tab page asks): its
    /// empty conversation is pushed with the keyboard, or, for a picture,
    /// the "+" sheet over it. Nothing is made
    /// on the computer and no row shows until its first message is sent,
    /// so leaving it leaves nothing behind; compose again before then opens
    /// the same one, with what was typed in it.
    ///
    /// `draft`, words said into home's microphone and stopped, wait typed
    /// in its composer; `saying`, words let go of, are sent as it comes in.
    func makeNewWork(library: Bool = false, draft: String? = nil, saying: String? = nil) {
        // A role that can't write content starts nothing (`RoleGate`).
        guard session?.gate.allows(.contentWrite) ?? true else { return }
        guard let session, !opening, navigationController?.topViewController === parent || navigationController?.topViewController === self else { return }
        opening = true
        let store = session.store
        Task { @MainActor in
            defer { opening = false }
            let chat = await NewWork.chat(session, task: store.newTask(drafts: session.drafts), library: library, prefill: draft.map { ChatPrefill(prefix: $0) }, saying: saying, keyboard: true)
            // Gone from the screen meanwhile: nothing is pushed over another.
            guard navigationController?.topViewController === parent || navigationController?.topViewController === self else { return }
            Haptics.play(.newWork)
            guard let navigation = navigationController else { return }
            NewWork.push(chat, on: navigation)
            // Over the screen it goes to, as that screen comes in.
            if library { chat.presentAttach(from: navigation) }
        }
    }

    /// Words let go of on home's microphone: a new task starts with them as
    /// its first message. It opens unless Settings › Agents says to stay on
    /// home (`LocalSettings.dictationOpensTask`); then it is made from here
    /// and its row comes in, or, not made (offline, refused), it opens
    /// with the message waiting to retry.
    func startWork(saying words: String) {
        guard let session, session.gate.allows(.contentWrite) else { return }
        guard !session.localSettings.dictationOpensTask else { return makeNewWork(saying: words) }
        Haptics.play(.send)
        let task = NewTask(client: session.client)
        let conversation = Conversation(client: session.client, store: session.store, agentId: task.agentId, newTask: task,
                                        mode: session.newWorkMode, persistence: session.engine)
        Task { @MainActor [weak self] in
            await conversation.start()
            let accepted = await conversation.send(text: words)
            // Waits for the message to be handed to the computer, and saves.
            await conversation.stop()
            guard !(await task.isMade), let session = self?.session else { return }
            // Not saved: the words come back typed in, to send again.
            let chat = await NewWork.chat(session, task: task, prefill: accepted ? nil : ChatPrefill(prefix: words))
            guard let self,
                  navigationController?.topViewController === parent || navigationController?.topViewController === self else { return }
            navigationController?.pushViewController(chat, animated: true)
        }
    }
}

extension HomeViewController {
    private func listWillBeginDragging() {
        // Scrolling is being in the list: Prioritizing's batches wait.
        if let store = session?.store { Task { await store.attentionInput() } }
    }

    private func listDidScroll() {
        #if DEBUG || HAPPY_FIXTURES
        GymFrameMeter.noteScroll()
        #endif
    }

    private func listDidEndDragging(decelerate: Bool) {
        if !decelerate { warmUp(); keepPlace() }
    }

    private func listDidEndDecelerating() {
        warmUp()
        keepPlace()
    }

    // MARK: Place

    /// Where the list was left on this computer, kept on this phone: a new
    /// home for it, after a switch or a relaunch, opens there within the
    /// hour (Kirill). Nothing at the top.
    private var placeKey: String? { session.map { "home-place.\($0.accountID)" } }

    @objc private func keepPlace() {
        // A place still to open on stays as it was kept.
        guard let placeKey, sidebar.opensAt == nil else { return }
        guard let place = sidebar.place else { return UserDefaults.standard.removeObject(forKey: placeKey) }
        UserDefaults.standard.set(["row": place.rowId, "top": Double(place.top), "at": Date().timeIntervalSince1970], forKey: placeKey)
    }

    private func keptPlace() -> (rowId: String, top: CGFloat)? {
        guard let placeKey, let kept = UserDefaults.standard.dictionary(forKey: placeKey),
              let row = kept["row"] as? String, let top = kept["top"] as? Double, let at = kept["at"] as? Double,
              Date().timeIntervalSince1970 - at < 60 * 60 else { return nil }
        return (row, CGFloat(top))
    }

    /// The rows the sidebar shows and where it is scrolled, for reading
    /// ahead what is on screen and around it.
    private func warmUp() {
        guard let session, !snapshot.allRows.isEmpty else { return }
        let shown = sidebar.shownRows
        let visible = shown.isEmpty ? nil : sidebar.visibleRange
        if session.isCloud, sidebar.window != nil {
            if visible != nil { session.warm.didDisplay() }
            else if !shown.isEmpty, !waitingForViewport {
                // A list can have applied the rows before their views exist.
                // Don't depend on a later home event to measure the viewport.
                waitingForViewport = true
                Task { [weak self, weak session] in
                    await self?.sidebar.settle()
                    guard let self else { return }
                    defer { waitingForViewport = false }
                    guard let session, self.session === session, sidebar.window != nil else { return }
                    session.warm.didDisplay()
                    warmUp()
                }
            }
        }
        session.warm.update(rows: shown.isEmpty ? snapshot.rows : shown, visible: visible, references: snapshot.references, verified: agentHome.live && !agentHome.syncing)
    }
}

/// No computer paired, or one too old: what to do about it.
final class EmptyView: UIView {
    var onPair: (() -> Void)?
    private let mark = MarkView()
    private let label = UILabel()
    private let button = UIButton(type: .system)

    var message = "" { didSet { label.text = message; setNeedsLayout() } }
    var showsPair = true { didSet { button.isHidden = !showsPair } }

    override init(frame: CGRect) {
        super.init(frame: frame)
        mark.seed = "v2"
        label.font = Fonts.ui(.medium, size: 16)
        label.textColor = UIColor(Palette.rowText)
        label.textAlignment = .center
        label.numberOfLines = 0
        var configuration = UIButton.Configuration.filled()
        configuration.cornerStyle = .capsule
        configuration.baseBackgroundColor = UIColor(Palette.rowTextActive)
        configuration.baseForegroundColor = UIColor(Palette.groupedBackground)
        configuration.attributedTitle = AttributedString(Strings.connectAgent, attributes: AttributeContainer([.font: Fonts.ui(.semiBold, size: 16)]))
        configuration.contentInsets = NSDirectionalEdgeInsets(top: 12, leading: 22, bottom: 12, trailing: 22)
        button.configuration = configuration
        button.addAction(UIAction { [weak self] _ in self?.onPair?() }, for: .touchUpInside)
        for view in [mark, label, button] { addSubview(view) }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = EmptyLayout(size: bounds.size, label: label.measurable, button: button.isHidden ? nil : button.sizeThatFits(.zero))
        mark.frame = layout.mark
        label.frame = layout.label
        button.frame = layout.button ?? .zero
    }
}

extension HomeViewController: WidgetActing {
    /// The sidebar's widget cards read their pictures and run their links here.
    var widgetSession: Session? { session }
}
#endif
