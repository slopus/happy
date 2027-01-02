#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit
import UltraView

/// Desktop's fixed Artifacts row: every artifact of the computer in home's
/// inset grouped cards, grouped by when it last changed (Today, Yesterday,
/// the previous seven and thirty days, then by month), newest first, with
/// "New" in the bar for a todo list or a document. It
/// opens on the list it last showed, kept on the phone by the account's
/// catalog (`SyncEngine.artifacts`, which follows its events and reads it
/// whole after a gap), read again as it opens. The bar's search filters by title and kind. A row opens the artifact where it is
/// edited, or the artifact viewer on the latest version (`ArtifactScreens`).
final class ArtifactsViewController: UIViewController, UISearchResultsUpdating {
    private let session: Session
    private let feed: ArtifactCatalogFeed
    private let thumbnails: ArtifactThumbnails
    let list = CardListView()
    private lazy var searchController = UISearchController(searchResultsController: nil)
    private let sections = UISegmentedControl(items: [Strings.Artifacts.title, Strings.Spaces.title])
    private var spaceAccess: Watch?
    private var spaces: SpacesViewController?
    private var pipeline: ApplyPipeline<ArtifactListInput, Applied, Output>?
    private var headerWatch: Watch?
    private var following: Task<Void, Never>?
    private lazy var actions = ArtifactActions(session: session, controller: self)
    private var accessWatch: Watch?
    /// What the rows on screen show, by ID.
    private(set) var artifacts: [String: ArtifactSummary] = [:]
    /// Opened on Spaces where the server has them (the New Tab page's Go to).
    private let opensOnSpaces: Bool

    struct Applied: Sendable {
        var items: [String: CardItem] = [:]
        var order: [String] = []
        var counter: UInt64 = 0
    }

    struct Output: Sendable {
        var items: [CardItem]
        var artifacts: [String: ArtifactSummary]
        var width: CGFloat
        /// The same items at another width, for a width change.
        var replan: @Sendable (CGFloat) -> [CardItem]
    }

    init(session: Session, opensOnSpaces: Bool = false) {
        self.session = session
        self.opensOnSpaces = opensOnSpaces
        feed = session.engine.artifacts
        thumbnails = ArtifactThumbnails(session: session)
        super.init(nibName: nil, bundle: nil)
        title = Strings.Artifacts.title
        navigationItem.largeTitleDisplayMode = .never
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    // Not `isolated deinit`: that aborts on the iOS 26.3 runtime (see
    // `Watch`). Cancelling needs no actor.
    deinit {
        following?.cancel()
        pipeline?.cancel()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        // Opened on Spaces, the catalog says so as it shows (`showSection`).
        if !opensOnSpaces || !session.snapshot.references.servesSpaces { sidebarVisited(.item("nav:artifacts"), session: session) }
        followsTextSize()
        view.backgroundColor = UIColor(Palette.groupedGround)
        view.accessibilityIdentifier = "direct-artifacts"
        list.accessibilityIdentifier = "artifacts-list"
        view.addSubview(list)
        list.onSelect = { [weak self] id in self?.open(id) }
        list.menu = { [weak self] id in self?.menu(id) }
        list.makeOverlay = { [weak self] overlay, id in self?.makeOverlay(overlay, id: id) }
        setUpBar()

        let pipeline = ApplyPipeline<ArtifactListInput, Applied, Output>(
            input: currentInput(),
            state: Applied(),
            derive: { input, applied in Self.derive(input, applied: applied) },
            apply: { [weak self] output in self?.show(output) ?? false }
        )
        self.pipeline = pipeline
        following = Task { [feed, weak pipeline] in
            let states = await feed.states()
            pipeline?.follow(ifChanged: states) { input, state in
                guard input.state != state else { return false }
                input.state = state
                return true
            }
            await feed.start()
            // Read whenever the screen opens, connected or not.
            await feed.refresh()
        }
        registerForTraitChanges(UIView.textSizeTraits + [UITraitUserInterfaceStyle.self, ThemeTrait.self, UITraitDisplayScale.self]) { (self: Self, _) in
            self.updateInput()
        }
        NotificationCenter.default.addObserver(self, selector: #selector(dayChanged), name: .NSCalendarDayChanged, object: nil)
        headerWatch = session.watchHeader { [weak self] state in
            self?.navigationItem.title = Strings.HeaderStatus.title(state) ?? Strings.Artifacts.title
        }
        accessWatch = session.watchAccess { [weak self] in self?.showNew() }
        sections.accessibilityIdentifier = "artifacts-sections"
        sections.selectedSegmentIndex = opensOnSpaces ? 1 : 0
        sections.addAction(UIAction { [weak self] _ in self?.showSection() }, for: .valueChanged)
        spaceAccess = session.watch { [weak self] snapshot in
            guard let self else { return }
            let available = snapshot.references.servesSpaces
            guard (navigationItem.titleView === sections) != available else { return }
            navigationItem.titleView = available ? sections : nil
            if !available {
                sections.selectedSegmentIndex = 0
                showSection()
            } else if sections.selectedSegmentIndex == 1 {
                showSection()
            }
        }
        showNew()
    }

    /// Both catalogs share the bar, search field, and navigation stack. Only
    /// keep a live Spaces subscription while that section is on screen.
    private func showSection() {
        let showSpaces = sections.selectedSegmentIndex == 1 && session.snapshot.references.servesSpaces
        guard showSpaces != (spaces != nil) else { return }
        list.isHidden = showSpaces
        if showSpaces {
            // The Spaces catalog, a page of its own in the sidebar.
            sidebarVisited(.item("nav:spaces"), session: session)
            let panel = SpacesViewController(session: session)
            spaces = panel
            addChild(panel)
            panel.view.frame = view.bounds
            view.addSubview(panel.view)
            panel.didMove(toParent: self)
            HeaderBar.edge(panel.list.edge, in: self)
            navigationItem.rightBarButtonItem = panel.reloadItem
            searchController.searchBar.placeholder = Strings.Spaces.search
            searchController.searchBar.searchTextField.accessibilityIdentifier = "spaces-search-field"
            searchController.searchResultsUpdater = panel
            panel.updateSearchResults(for: searchController)
        } else {
            sidebarVisited(.item("nav:artifacts"), session: session)
            spaces?.willMove(toParent: nil)
            spaces?.view.removeFromSuperview()
            spaces?.removeFromParent()
            spaces = nil
            navigationItem.rightBarButtonItem = nil
            setUpBar()
            updateInput()
            showNew()
        }
    }

    /// "New", where the computer makes todo lists and documents and the
    /// person's role may write.
    private func showNew() {
        Task { [weak self] in
            guard let self else { return }
            let menu = await actions.newMenu { [weak self] artifact in self?.open(artifact) }
            guard spaces == nil else { return }
            guard let menu else {
                navigationItem.rightBarButtonItem = nil
                return
            }
            let item = UIBarButtonItem(image: UIImage(systemName: "plus"), menu: menu)
            item.accessibilityLabel = Strings.Artifacts.new
            item.accessibilityIdentifier = "artifacts-new"
            navigationItem.rightBarButtonItem = item
        }
    }

    /// The bar's own search, growing into a field in it, as Settings'.
    private func setUpBar() {
        HeaderBar.edge(list.edge, in: self)
        searchController.searchResultsUpdater = self
        searchController.obscuresBackgroundDuringPresentation = false
        searchController.searchBar.placeholder = Strings.Artifacts.search
        searchController.searchBar.searchTextField.accessibilityIdentifier = "artifacts-search-field"
        navigationItem.searchController = searchController
        navigationItem.hidesSearchBarWhenScrolling = false
        navigationItem.preferredSearchBarPlacement = .integratedButton
        if #available(iOS 26.0, *) { navigationItem.searchBarPlacementAllowsToolbarIntegration = false }
        definesPresentationContext = true
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        Analytics.shared.screenViewed(.artifacts)
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        // Today may be yesterday by now.
        updateInput()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        spaces?.view.frame = view.bounds
        list.maxWidth = ContentWidth.maxWidth
        list.frame = view.bounds
        let safe = view.safeAreaInsets
        list.setInsets(UIEdgeInsets(top: safe.top + CardListMetrics.contentTop, left: 0, bottom: safe.bottom + CardListMetrics.contentBottom, right: 0))
        updateInput()
    }

    // MARK: Derivation

    private func currentInput() -> ArtifactListInput {
        var input = ArtifactListInput(words: .current)
        input.width = list.contentWidth
        input.height = max(0, list.bounds.height - list.contentInsets.top - list.contentInsets.bottom)
        input.scale = traitCollection.textEnvironment?.scale.multiplier ?? 1
        input.displayScale = traitCollection.displayScale > 0 ? traitCollection.displayScale : 2
        input.dark = traitCollection.userInterfaceStyle == .dark
        input.theme = traitCollection.theme
        input.query = searchController.searchBar.text ?? ""
        input.now = Date()
        return input
    }

    private func updateInput() {
        let next = currentInput()
        pipeline?.update { input in
            input.width = next.width
            input.maxWidth = next.maxWidth
            input.height = next.height
            input.scale = next.scale
            input.displayScale = next.displayScale
            input.dark = next.dark
            input.theme = next.theme
            input.query = next.query
            input.now = next.now
            input.words = next.words
        }
    }

    /// Midnight, said on whatever thread the system posts it from.
    @objc nonisolated private func dayChanged() {
        Task { @MainActor [weak self] in self?.updateInput() }
    }

    nonisolated static func derive(_ input: ArtifactListInput, applied: Applied) -> (output: Output, state: Applied)? {
        let next = ArtifactListItems.items(input)
        var counter = applied.counter
        let items = CardItems.revise(next, previous: applied.items, counter: &counter)
        let order = items.map(\.id)
        guard order != applied.order || !items.allSatisfy({ applied.items[$0.id]?.revision == $0.revision }) else { return nil }
        var artifacts: [String: ArtifactSummary] = [:]
        for artifact in input.state.items { artifacts[artifact.id] = artifact }
        let state = Applied(items: Dictionary(items.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first }), order: order, counter: counter)
        let replan: @Sendable (CGFloat) -> [CardItem] = { width in
            var input = input
            input.width = width
            return ArtifactListItems.items(input)
        }
        return (Output(items: items, artifacts: artifacts, width: input.width, replan: replan), state)
    }

    private func show(_ output: Output) -> Bool {
        guard output.width == list.contentWidth else { return false }
        artifacts = output.artifacts
        list.apply(output.items, animated: true, replan: output.replan)
        return true
    }

    // MARK: Acts

    func updateSearchResults(for searchController: UISearchController) { updateInput() }

    private func open(_ id: String) {
        guard let artifact = artifacts[id] else { return }
        open(artifact)
    }

    private func open(_ artifact: ArtifactSummary) {
        openArtifact(artifact.artifact, session: session)
    }

    private func menu(_ id: String) -> UIMenu? {
        guard let artifact = artifacts[id] else { return nil }
        let title = artifact.title.isEmpty ? Strings.untitledArtifact : artifact.title
        let link = CopyLinkItem.action(.reference(.init(kind: .artifact, id: id)), in: session, identifier: "artifact-copy-link")
        return UIMenu(children: [
            UIAction(title: Strings.Artifacts.open, image: Glyphs.image("chevron-forward", size: 20)) { [weak self] _ in self?.open(id) },
            UIAction(title: Strings.Artifacts.copyTitle, image: Glyphs.image("copy-outline", size: 20)) { _ in UIPasteboard.general.string = title },
        ] + [link].compactMap { $0 } + [UIMenu(options: .displayInline, children: [actions.menu(id)])])
    }

    /// A row's picture, still: the daemon's preview of its cover, else of
    /// its picture or recording (its first frame, its poster), through the
    /// computer's images as the Feed's posts read theirs, over its
    /// ThumbHash. Without a preview, an older daemon's: the cover itself,
    /// else the picture's own file or first frame (`ArtifactThumbnails`).
    private func makeOverlay(_ overlay: CardOverlay, id: String) -> UIView? {
        guard let artifact = artifacts[id] else { return nil }
        let scale = traitCollection.displayScale
        if overlay.kind == ArtifactListItems.faceKind, case .icon(let path, let face)? = artifact.faceMark {
            return EntityIconTileView(path: path, face: face, frame: overlay.frame, radius: overlay.radius, displayScale: scale, images: session.images, tiled: false)
        }
        if overlay.kind == ArtifactListItems.pictureKind, let path = artifact.imagePath {
            return FeedCoverView(image: path, width: 0, height: 0, thumbhash: artifact.imageThumbhash,
                                 frame: overlay.frame, radius: overlay.radius, displayScale: scale, images: session.images)
        }
        if overlay.kind == ArtifactListItems.thumbnailKind {
            if let path = artifact.entryPreviewPath, let entry = artifact.entry, let preview = entry.preview {
                return FeedCoverView(image: path, width: preview.width, height: preview.height, thumbhash: entry.thumbhash,
                                     frame: overlay.frame, radius: overlay.radius, displayScale: scale, images: session.images)
            }
            let view = ArtifactThumbnailView(radius: overlay.radius)
            view.image = ThumbHashImages.image(artifact.entry?.thumbhash)
            let pixels = Int((max(overlay.frame.width, overlay.frame.height) * max(scale, 2)).rounded(.up))
            thumbnails.show(artifact, in: view, pixels: pixels)
            return view
        }
        guard overlay.kind == ArtifactListItems.coverKind, let cover = artifact.cover, let path = artifact.coverPath else { return nil }
        let still = artifact.coverPreviewPath.flatMap { path in cover.preview.map { (path, $0.width, $0.height) } } ?? (path, cover.width, cover.height)
        return FeedCoverView(image: still.0, width: still.1, height: still.2, thumbhash: cover.thumbhash,
                             frame: overlay.frame, radius: overlay.radius, displayScale: scale, images: session.images)
    }
}
#endif
