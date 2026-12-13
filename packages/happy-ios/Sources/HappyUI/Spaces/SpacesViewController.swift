#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

final class SpacesViewController: UIViewController, UISearchResultsUpdating {
    private typealias W = Strings.Spaces
    private let session: Session
    private let list = CardListView()
    private let search = UISearchController(searchResultsController: nil)
    private var input = SpaceListInput()
    private var pipeline: ApplyPipeline<SpaceListInput, Applied, Output>?
    private var apps: [String: SpaceApp] = [:]
    private var query = ""
    private var following: Task<Void, Never>?
    private var reading: Task<Void, Never>?
    private var changing = Set<String>()
    private var access: Watch?

    init(session: Session) {
        self.session = session
        super.init(nibName: nil, bundle: nil)
        title = W.title
        navigationItem.largeTitleDisplayMode = .never
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    deinit {
        following?.cancel()
        reading?.cancel()
        pipeline?.cancel()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        followsTextSize()
        view.backgroundColor = UIColor(Palette.groupedGround)
        view.accessibilityIdentifier = "direct-spaces"
        list.accessibilityIdentifier = "spaces-list"
        view.addSubview(list)
        list.onSelect = { [weak self] id in self?.select(id) }
        list.makeOverlay = { [weak self] _, id in self?.joinButton(id) }
        list.menu = { [weak self] id in self?.menu(id) }
        list.accessibilityActions = { [weak self] id in
            guard let joined = self?.apps[id]?.joined else { return [] }
            return [UIAccessibilityCustomAction(name: joined ? W.leave : W.join) { [weak self] _ in self?.change(id); return true }]
        }
        HeaderBar.edge(list.edge, in: self)
        search.searchResultsUpdater = self
        search.obscuresBackgroundDuringPresentation = false
        search.searchBar.placeholder = W.search
        search.searchBar.searchTextField.accessibilityIdentifier = "spaces-search-field"
        navigationItem.searchController = search
        navigationItem.hidesSearchBarWhenScrolling = false
        navigationItem.preferredSearchBarPlacement = .integratedButton
        navigationItem.searchBarPlacementAllowsToolbarIntegration = false
        definesPresentationContext = true
        navigationItem.rightBarButtonItem = UIBarButtonItem(image: Glyphs.image("refresh", size: 20), primaryAction: UIAction(title: Strings.Browser.reload) { [weak self] _ in self?.refresh() })
        pipeline = ApplyPipeline(input: input, state: Applied(), derive: Self.derive, apply: { [weak self] output in
            guard let self, output.input.width == self.list.contentWidth else { return false }
            self.apps = output.apps
            self.list.apply(output.items, animated: true) { width in
                var input = output.input
                input.width = width
                return input.rows()
            }
            return true
        })
        registerForTraitChanges(UIView.textSizeTraits + [UITraitUserInterfaceStyle.self, UITraitDisplayScale.self]) { (self: Self, _) in self.update() }
        var offered = session.snapshot.references.servesSpaces
        access = session.watch { [weak self] snapshot in
            let enabled = snapshot.references.servesSpaces
            guard offered != enabled else { return }
            offered = enabled
            if enabled { self?.refresh() }
            else {
                self?.reading?.cancel()
                self?.replace(note: W.removed)
            }
        }
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        following?.cancel()
        following = Task { [store = session.store, weak self] in
            let events = await store.events(matching: ["spaces.changed"] + Permissions.refreshEvents, onResume: true)
            guard !Task.isCancelled else { return }
            self?.refresh()
            for await _ in events {
                guard !Task.isCancelled else { return }
                self?.refresh(debounce: true)
            }
        }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        following?.cancel()
        reading?.cancel()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        list.maxWidth = ContentWidth.maxWidth
        list.frame = view.bounds
        let safe = view.safeAreaInsets
        list.setInsets(UIEdgeInsets(top: safe.top + CardListMetrics.contentTop, left: 0, bottom: safe.bottom + CardListMetrics.contentBottom, right: 0))
        update()
    }

    private struct Applied: Sendable {
        var items: [String: CardItem] = [:]
        var order: [String] = []
        var apps: [String: SpaceApp] = [:]
        var counter: UInt64 = 0
    }
    private struct Output: Sendable {
        let input: SpaceListInput
        let apps: [String: SpaceApp]
        let items: [CardItem]
    }
    nonisolated private static func derive(_ input: SpaceListInput, _ applied: Applied) -> (output: Output, state: Applied)? {
        var counter = applied.counter
        let items = CardItems.revise(input.rows(), previous: applied.items, counter: &counter)
        let order = items.map(\.id)
        let apps = Dictionary((input.joined.items + input.discover.items).map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        guard apps != applied.apps || order != applied.order || counter != applied.counter else { return nil }
        let state = Applied(items: Dictionary(uniqueKeysWithValues: items.map { ($0.id, $0) }), order: order, apps: apps, counter: counter)
        return (Output(input: input, apps: apps, items: items), state)
    }

    private func update() {
        input.width = list.contentWidth
        input.maxWidth = ContentWidth.maxWidth
        input.scale = traitCollection.textEnvironment?.scale.multiplier ?? 1
        input.displayScale = max(1, traitCollection.displayScale)
        input.dark = traitCollection.userInterfaceStyle == .dark
        pipeline?.update { [input] in $0 = input }
    }

    func updateSearchResults(for searchController: UISearchController) {
        let next = (searchController.searchBar.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard query != next else { return }
        query = next
        replace(note: W.loading)
        refresh(debounce: true)
    }

    private func replace(note: String) {
        input.joined = .init()
        input.discover = .init()
        input.note = note
        update()
    }

    private func refresh(debounce: Bool = false, more: Bool? = nil) {
        reading?.cancel()
        let cursor = more == true ? input.joined.cursor : input.discover.cursor
        reading = Task { [client = session.client, query, weak self] in
            do {
                if debounce { try await Task.sleep(for: .milliseconds(220)) }
                if let more, let cursor {
                    let page = try await client.spaceApps(query: query, joined: more, cursor: cursor)
                    guard !Task.isCancelled, let self else { return }
                    var group = more ? input.joined : input.discover
                    group.items.append(contentsOf: page.spaces)
                    group.cursor = page.nextPageCursor == cursor ? nil : page.nextPageCursor
                    if more { input.joined = group } else { input.discover = group }
                } else {
                    async let joined = client.spaceApps(query: query, joined: true)
                    async let discover = client.spaceApps(query: query, joined: false)
                    let (first, second) = try await (joined, discover)
                    guard !Task.isCancelled, let self else { return }
                    input.joined = .init(items: first.spaces, cursor: first.nextPageCursor)
                    input.discover = .init(items: second.spaces, cursor: second.nextPageCursor)
                }
                guard let self else { return }
                input.note = input.joined.items.isEmpty && input.discover.items.isEmpty ? (query.isEmpty ? W.empty : W.noMatches) : nil
                update()
            } catch {
                guard !Task.isCancelled else { return }
                self?.replace(note: W.unavailable)
            }
        }
    }

    private func select(_ id: String) {
        if id == SpaceListInput.joinedMore { return refresh(more: true) }
        if id == SpaceListInput.discoverMore { return refresh(more: false) }
        guard let space = apps[id] else { return }
        navigationController?.pushViewController(SpaceViewController(session: session, id: id, preview: space.publishedVersion == nil, title: space.title), animated: true)
    }

    private func joinButton(_ id: String) -> UIButton {
        var config = UIButton.Configuration.tinted()
        config.cornerStyle = .capsule
        config.buttonSize = .small
        config.title = W.join
        let button = UIButton(configuration: config, primaryAction: UIAction { [weak self] _ in self?.change(id) })
        button.accessibilityIdentifier = "space-join-" + id
        return button
    }

    private func menu(_ id: String) -> UIMenu? {
        guard let app = apps[id] else { return nil }
        let open = UIAction(title: Strings.Artifacts.open) { [weak self] _ in self?.select(id) }
        let change = UIAction(title: app.joined == true ? W.leave : W.join) { [weak self] _ in self?.change(id) }
        return UIMenu(children: [open, change])
    }

    private func change(_ id: String) {
        guard let app = apps[id], changing.insert(id).inserted else { return }
        Task { [client = session.client, weak self] in
            defer { self?.changing.remove(id) }
            do { try await client.setSpaceJoined(id, joined: app.joined != true) }
            catch { if let self { Alerts.show(W.changeFailed, on: self) } }
            self?.refresh()
        }
    }
}
#endif
