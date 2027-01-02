#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyIcons
import HappyLayout
import UIKit

/// Desktop's Activity (dbc3d4a): what happened on the computer, newest
/// change first, in home's inset grouped cards by date (Today, Yesterday,
/// the previous seven and thirty days, then by month). An entry's row
/// carries its subject's face, its title, when it last changed and a dot
/// while it is new; under them up to three faces of who changed it and its
/// newest change. Opening one opens its subject.
///
/// One bar row: Activity's mark and name, and where the computer keeps
/// Highlights (`feedHighlights`) a Highlights | All switch at its right,
/// Highlights by default (`FeedLibrary.setFilter`). Highlights are the rich
/// previews made in the tasks the person follows; All is everything on the
/// team. An artifact's entry with a cover or a summary is a post: its row,
/// its summary, cut at four lines until Show more opens it in place, and
/// its cover across the card (`FeedCoverView`); the rest are plain rows.
/// There is nothing to mark read: being here reads everything
/// (`FeedLibrary.enter`), and what was new stays marked until the person
/// leaves.
///
/// The entries are the engine's (`FeedLibrary`), kept on the phone and
/// followed through its events, so the screen opens on what it last
/// showed. They are references only: every row is joined, off the main
/// thread, with the account's directory (`SyncEngine.feedDirectories`),
/// so a task renamed or a picture changed redraws exactly the rows that
/// show it, and an entry whose subject isn't synced isn't shown.
final class FeedViewController: UIViewController {
    private let session: Session
    private let feed: FeedLibrary
    let activity = CardListView()
    /// Highlights | All, at the bar's right where the computer keeps Highlights.
    private let filters: UISegmentedControl
    private lazy var filterItem: UIBarButtonItem = {
        let item = UIBarButtonItem(customView: filters)
        // The switch is its own glass: no bar capsule around it.
        if #available(iOS 26.0, *) { item.hidesSharedBackground = true }
        return item
    }()
    /// The filter the switch shows as chosen.
    private var shownFilter = FeedFilter.all
    private var pipeline: ApplyPipeline<FeedListInput, Applied, Output>?
    private var watching: Task<Void, Never>?
    /// The entries the rows on screen show, and the rows, by ID.
    private(set) var entries: [String: FeedItem] = [:]
    private(set) var rows: [String: FeedRow] = [:]
    private var faces: [String: FeedFace] = [:]
    private var lastEntryId: String?
    private var hasMore = false
    private var loadingMore = false
    /// The posts whose summary is open in full, by entry.
    private(set) var expanded: Set<String> = []

    struct Applied: Sendable {
        var items: [String: CardItem] = [:]
        var order: [String] = []
        var counter: UInt64 = 0
    }

    struct Output: Sendable {
        var items: [CardItem]
        var faces: [String: FeedFace]
        var entries: [String: FeedItem]
        var rows: [String: FeedRow]
        var lastEntryId: String?
        var filter: FeedFilter
        /// The computer keeps Highlights: the switch shows.
        var highlights: Bool
        var hasMore: Bool
        var loadingMore: Bool
        var width: CGFloat
        var replan: @Sendable (CGFloat) -> [CardItem]
    }

    init(session: Session) {
        self.session = session
        feed = session.engine.feed
        let words = Strings.Feed.words
        filters = UISegmentedControl(items: FeedFilter.allCases.map(words.name))
        super.init(nibName: nil, bundle: nil)
        title = Strings.Feed.title
        navigationItem.largeTitleDisplayMode = .never
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    // Not `isolated deinit`: that aborts on the iOS 26.3 runtime (see
    // `Watch`). Cancelling needs no actor.
    deinit {
        watching?.cancel()
        pipeline?.cancel()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        sidebarVisited(.item("nav:activity"), session: session)
        followsTextSize()
        view.backgroundColor = UIColor(Palette.groupedGround)
        view.accessibilityIdentifier = "direct-feed"
        activity.accessibilityIdentifier = "feed-list"
        view.addSubview(activity)
        activity.onSelect = { [weak self] id in self?.open(id) }
        activity.onSelectAt = { [weak self] id, point in
            guard let self else { return }
            if FeedListItems.toggleHit(activity.items.first { $0.id == id }, at: point) { toggleSummary(id) } else { open(id) }
        }
        activity.accessibilityActions = { [weak self] id in self?.summaryActions(id) ?? [] }
        activity.onScroll = { [weak self] in self?.loadMoreIfNeeded() }
        activity.makeOverlay = { [weak self] overlay, id in
            guard let self else { return nil }
            if overlay.kind == FeedListItems.coverKind { return makeCover(overlay, id: id) }
            return makeFace(overlay, faces: faces)
        }
        setUpBar()

        let words = Strings.Feed.words
        var input = FeedListInput(words: words, dates: .current)
        input.personSeed = session.personSeed
        let pipeline = ApplyPipeline<FeedListInput, Applied, Output>(
            input: input,
            state: Applied(),
            derive: { input, applied in Self.derive(input, applied: applied) },
            apply: { [weak self] output in self?.show(output) ?? false }
        )
        self.pipeline = pipeline
        updateInput()
        watching = Task { [feed, engine = session.engine, weak pipeline] in
            let states = await feed.states()
            pipeline?.follow(ifChanged: states) { input, state in
                guard input.state != state else { return false }
                input.state = state
                return true
            }
            // One directory per account; each list joins its own rows with it.
            pipeline?.follow(ifChanged: await engine.feedDirectories()) { input, directory in
                guard input.directory != directory else { return false }
                input.directory = directory
                return true
            }
        }
        registerForTraitChanges(UIView.textSizeTraits + [UITraitUserInterfaceStyle.self, ThemeTrait.self, UITraitDisplayScale.self]) { (self: Self, _) in
            self.updateInput()
        }
        NotificationCenter.default.addObserver(self, selector: #selector(dayChanged), name: .NSCalendarDayChanged, object: nil)
    }

    /// One row: Activity's mark and name in the bar's title, and
    /// Highlights | All at its right once the computer says it keeps them.
    private func setUpBar() {
        HeaderBar.edge(activity.edge, in: self)
        let mark = UIImageView(image: .icon(Glyphs.icon("feed"), size: 18))
        mark.tintColor = UIColor(Palette.tileRed)
        let name = UILabel()
        name.text = Strings.Feed.title
        name.font = .preferredFont(forTextStyle: .headline)
        name.adjustsFontForContentSizeCategory = true
        let title = UIStackView(arrangedSubviews: [mark, name])
        title.spacing = FeedMetrics.titleGap
        title.alignment = .center
        title.accessibilityIdentifier = "feed-title"
        navigationItem.titleView = title
        filters.accessibilityIdentifier = "feed-filter"
        filters.accessibilityLabel = Strings.Feed.words.filter
        filters.selectedSegmentIndex = FeedFilter.allCases.firstIndex(of: shownFilter) ?? 0
        filters.addAction(UIAction { [weak self] _ in
            guard let self, FeedFilter.allCases.indices.contains(filters.selectedSegmentIndex) else { return }
            choose(FeedFilter.allCases[filters.selectedSegmentIndex])
        }, for: .valueChanged)
    }

    func choose(_ filter: FeedFilter) {
        showFilter(filter, offered: true)
        Task { [feed] in await feed.setFilter(filter) }
    }

    /// The switch shows only where the computer keeps Highlights, the one
    /// shown chosen.
    private func showFilter(_ filter: FeedFilter, offered: Bool) {
        if offered != (navigationItem.rightBarButtonItem != nil) {
            navigationItem.rightBarButtonItem = offered ? filterItem : nil
        }
        guard filter != shownFilter else { return }
        shownFilter = filter
        filters.selectedSegmentIndex = FeedFilter.allCases.firstIndex(of: filter) ?? 0
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        // Leaving takes the new marks away; coming back reads anew.
        Task { [feed] in await feed.leave() }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        Analytics.shared.screenViewed(.activity)
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        // Today may be yesterday by now.
        updateInput()
        // Being here reads everything; what was new stays marked until the person leaves.
        Task { [feed] in await feed.enter() }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let safe = view.safeAreaInsets
        activity.maxWidth = ContentWidth.maxWidth
        activity.frame = view.bounds
        activity.setInsets(UIEdgeInsets(top: safe.top + CardListMetrics.contentTop, left: 0, bottom: safe.bottom + CardListMetrics.contentBottom, right: 0))
        updateInput()
    }

    // MARK: Derivation

    private func updateInput() {
        let width = activity.contentWidth
        let maxWidth = ContentWidth.maxWidth
        let personSeed = session.personSeed
        let scale = traitCollection.textEnvironment?.scale.multiplier ?? 1
        let displayScale = traitCollection.displayScale > 0 ? traitCollection.displayScale : 2
        let dark = traitCollection.userInterfaceStyle == .dark
        let words = Strings.Feed.words
        let dates = Strings.Artifacts.DateWords.current
        pipeline?.update { input in
            input.width = width
            input.maxWidth = maxWidth
            input.scale = scale
            input.displayScale = displayScale
            input.dark = dark
            input.words = words
            input.dates = dates
            input.now = Date()
            input.personSeed = personSeed
        }
    }

    /// Midnight, said on whatever thread the system posts it from.
    @objc nonisolated private func dayChanged() {
        Task { @MainActor [weak self] in self?.updateInput() }
    }

    nonisolated static func derive(_ input: FeedListInput, applied: Applied) -> (output: Output, state: Applied)? {
        let next = FeedListItems.items(input)
        var counter = applied.counter
        let items = CardItems.revise(next.items, previous: applied.items, counter: &counter)
        let order = items.map(\.id)
        guard order != applied.order || !items.allSatisfy({ applied.items[$0.id]?.revision == $0.revision }) else { return nil }
        var entries: [String: FeedItem] = [:]
        for entry in input.state.items { entries[entry.id] = entry }
        let rows = Dictionary(next.rows.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let state = Applied(items: Dictionary(items.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first }), order: order, counter: counter)
        let replan: @Sendable (CGFloat) -> [CardItem] = { width in
            var input = input
            input.width = width
            return FeedListItems.items(input).items
        }
        let output = Output(
            items: items, faces: next.faces, entries: entries, rows: rows, lastEntryId: input.state.items.last?.id,
            filter: input.state.filter, highlights: input.state.highlights,
            hasMore: input.state.hasMore, loadingMore: input.state.loadingMore,
            width: input.width, replan: replan
        )
        return (output, state)
    }

    private func show(_ output: Output) -> Bool {
        guard output.width == activity.contentWidth else { return false }
        entries = output.entries
        rows = output.rows
        faces.merge(output.faces) { _, new in new }
        lastEntryId = output.lastEntryId
        hasMore = output.hasMore
        loadingMore = output.loadingMore
        showFilter(output.filter, offered: output.highlights)
        activity.apply(output.items, animated: true, replan: output.replan)
        loadMoreIfNeeded()
        return true
    }

    // MARK: Activity

    /// The next page, once the last entry held is on screen.
    private func loadMoreIfNeeded() {
        guard hasMore, !loadingMore, let lastEntryId, activity.frame(of: lastEntryId) != nil else { return }
        loadingMore = true
        Task { [feed] in await feed.loadMore() }
    }

    private func open(_ id: String) {
        guard let entry = entries[id], let row = rows[id] else { return }
        Task { [feed] in await feed.open(entry) }
        FeedOpening.open(row, session: session, from: self)
    }

    /// Opens a post's summary in full, or cuts it back to four lines.
    func toggleSummary(_ id: String) {
        expanded.formSymmetricDifference([id])
        let expanded = expanded
        pipeline?.update { $0.expanded = expanded }
    }

    private func summaryActions(_ id: String) -> [UIAccessibilityCustomAction] {
        guard FeedListItems.toggles(activity.items.first { $0.id == id }) else { return [] }
        let words = Strings.Feed.words
        return [UIAccessibilityCustomAction(name: expanded.contains(id) ? words.showLess : words.showMore) { [weak self] _ in
            self?.toggleSummary(id)
            return true
        }]
    }

    /// A post's cover, read at the size it is drawn.
    private func makeCover(_ overlay: CardOverlay, id: String) -> UIView? {
        guard let cover = rows[id]?.post?.cover else { return nil }
        return FeedCoverView(cover: cover, frame: overlay.frame, radius: overlay.radius, displayScale: traitCollection.displayScale, images: session.images)
    }

    private func makeFace(_ overlay: CardOverlay, faces: [String: FeedFace]) -> UIView? {
        guard overlay.kind == FeedListItems.faceKind || overlay.kind == FeedListItems.actorKind, let face = faces[overlay.key] else { return nil }
        return FeedFaceView(face: face, radius: overlay.radius, ringed: overlay.kind == FeedListItems.actorKind, side: overlay.frame.width, images: session.images)
    }
}

/// Where a Feed entry goes when it is opened: a task's or a bot's chat, a
/// Surface's screen, an artifact's viewer, as its row resolved them from
/// the directory. Chats count themselves read, which counts them seen;
/// Surfaces and artifacts tell the Feed they were opened (`SurfaceScreens`,
/// `ArtifactScreens`).
@MainActor
enum FeedOpening {
    static func open(_ row: FeedRow, session: Session, from controller: UIViewController) {
        if case .artifact(let artifact) = row.target { return controller.openArtifact(artifact, session: session) }
        guard let next = screen(row, session: session) else { return }
        controller.navigationController?.pushViewController(next, animated: true)
    }

    static func screen(_ row: FeedRow, session: Session) -> UIViewController? {
        switch row.target {
        case .chat(let agentId, let title):
            let home = session.home.allRows.first { $0.agentId == agentId && $0.kind == .space }
            session.warm.tap(agentId)
            return ChatViewController(session: session, agentId: agentId, title: title, spaceId: home?.spaceId, intro: nil)
        case .surface(let surface):
            return SurfaceScreens.make(session: session, surface: surface)
        case .artifact(let artifact):
            return ArtifactScreens.make(session: session, artifact: artifact)
        case nil:
            return nil
        }
    }
}
#endif
