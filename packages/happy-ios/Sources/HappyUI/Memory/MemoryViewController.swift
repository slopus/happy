#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// Desktop's Memory page on a phone: the team's memory, read only, as a
/// graph (`MemoryGraphView`) or as a table of one class at a time
/// (`MemoryTableView`), Graph | Table in the bar and the table's class
/// picked at its right. Kept on the phone and read again on every
/// `memory.changed`, so it is never refreshed by hand. An entry opens its
/// own page (`MemoryEntityViewController`).
final class MemoryViewController: UIViewController {
    enum Mode: Int { case graph, table }

    private let session: Session
    private let resource: ServerResource<MemoryGraph>
    private let modes = UISegmentedControl(items: [Strings.Memory.graph, Strings.Memory.table])
    let graphView = MemoryGraphView()
    let tableView = MemoryTableView()
    private let notes = CardListView()
    private var state = ServerResource<MemoryGraph>.State()
    private var kinds: [MemoryViews.Kind] = []
    private var kind: String?
    private var following: Task<Void, Never>?
    private var planning: Task<Void, Never>?
    private var tabling: Task<Void, Never>?
    private var noting: Task<Void, Never>?
    private var headerWatch: Watch?
    private var tabledWidth: CGFloat = 0
    private(set) var mode = Mode.graph

    init(session: Session) {
        self.session = session
        let client = session.client
        resource = ServerResource(engine: session.engine, resource: "memory-graph", prefixes: [Memory.event],
                                  fetch: { try await client.memoryGraph() }, decode: MemoryGraph.read, unavailable: Memory.unavailable)
        super.init(nibName: nil, bundle: nil)
        title = Strings.Memory.title
        navigationItem.largeTitleDisplayMode = .never
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    // Not `isolated deinit` (see `Watch`).
    deinit {
        following?.cancel()
        planning?.cancel()
        tabling?.cancel()
        noting?.cancel()
        let resource = resource
        Task { await resource.stop() }
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        sidebarVisited(.item(Memory.navItem), session: session)
        view.backgroundColor = UIColor(Palette.surface)
        view.accessibilityIdentifier = "memory"
        modes.selectedSegmentIndex = mode.rawValue
        modes.accessibilityIdentifier = "memory-modes"
        modes.addAction(UIAction { [weak self] _ in self?.show(Mode(rawValue: self?.modes.selectedSegmentIndex ?? 0) ?? .graph) }, for: .valueChanged)
        navigationItem.titleView = modes
        notes.accessibilityIdentifier = "memory-notes"
        for view in [graphView, tableView, notes] as [UIView] { self.view.addSubview(view) }
        HeaderBar.edge(tableView.scroll, in: self)
        graphView.onOpen = { [weak self] id in self?.open(id) }
        tableView.onOpen = { [weak self] id in self?.open(id) }
        let resource = resource
        following = Task { [weak self] in
            let states = await resource.states()
            await resource.start()
            for await state in states {
                guard let self else { return }
                take(state)
            }
        }
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self, UITraitDisplayScale.self]) { (self: Self, _) in
            self.planTable()
            self.showNote()
        }
        headerWatch = session.watchHeader { [weak self] state in
            self?.modes.isHidden = Strings.HeaderStatus.title(state) != nil
            self?.navigationItem.title = Strings.HeaderStatus.title(state) ?? Strings.Memory.title
        }
        show(mode)
    }

    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        view.setNeedsLayout()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        graphView.frame = view.bounds
        // A table scrolls sideways under its own edges, so it stops at the
        // sides itself; the graph runs edge to edge and fits inside them.
        let band = ChatColumn(rowWidth: view.bounds.width, sides: LayoutInsets(view.safeAreaInsets))
        tableView.frame = CGRect(x: band.x, y: 0, width: band.width, height: view.bounds.height)
        notes.frame = view.bounds
        notes.maxWidth = ContentWidth.maxWidth
        let safe = view.safeAreaInsets
        notes.setInsets(UIEdgeInsets(top: safe.top + CardListMetrics.contentTop, left: 0, bottom: safe.bottom + CardListMetrics.contentBottom, right: 0))
        if tabledWidth != tableView.bounds.width { planTable() }
        showNote()
    }

    // MARK: State

    private func take(_ next: ServerResource<MemoryGraph>.State) {
        let graphChanged = next.value != state.value
        state = next
        if graphChanged, let graph = next.value {
            planGraph(graph)
            let kinds = Task.detached(priority: .userInitiated) { MemoryViews.kinds(graph) }
            Task { [weak self] in
                let found = await kinds.value
                guard let self else { return }
                self.kinds = found
                if kind.map({ id in !found.contains { $0.id == id } }) ?? true { kind = found.first?.id }
                showKinds()
                planTable()
                showNote()
            }
        }
        showNote()
    }

    private func planGraph(_ graph: MemoryGraph) {
        planning?.cancel()
        let scale = traitCollection.displayScale > 0 ? traitCollection.displayScale : 2
        planning = Task { [weak self] in
            let plan = await Task.detached(priority: .userInitiated) { MemoryGraphPlan.make(graph, scale: scale) }.value
            guard !Task.isCancelled, let self else { return }
            graphView.show(plan)
        }
    }

    private func planTable() {
        tabling?.cancel()
        guard let graph = state.value, let kind else { return }
        let width = tableView.bounds.width
        guard width > 0 else { return }
        tabledWidth = width
        let (dark, displayScale) = (traitCollection.userInterfaceStyle == .dark, traitCollection.displayScale > 0 ? traitCollection.displayScale : 2)
        tabling = Task { [weak self] in
            let plan = await Task.detached(priority: .userInitiated) {
                MemoryTablePlan.make(MemoryViews.table(graph, classId: kind, hues: MemoryHues.all.count), width: width, dark: dark, displayScale: displayScale, scale: 1)
            }.value
            guard !Task.isCancelled, let self else { return }
            tableView.show(plan)
        }
    }

    /// The note in place of the graph or the table: loading, none, or why not.
    private func showNote() {
        let words = MemoryWords.current
        var shown: [(id: String, text: String, size: CGFloat, scene: StateScene?)] = []
        if state.value == nil {
            if !state.loaded { shown = [("loading", words.loading, CardListMetrics.noteSize, .snail)] }
            else { shown = [("failed", state.unavailable ? words.unavailable : words.failed, 17, .owl)] }
        } else if state.value?.entities.isEmpty == true {
            shown = [("empty", words.empty, 17, .robot), ("detail", words.emptyDetail, CardListMetrics.noteSize, nil)]
        } else if mode == .table, kinds.isEmpty {
            shown = [("records", words.noRecords, 17, .robot)]
        }
        notes.isHidden = shown.isEmpty
        graphView.isHidden = !shown.isEmpty || mode != .graph
        tableView.isHidden = !shown.isEmpty || mode != .table
        guard !shown.isEmpty else { return }
        noting?.cancel()
        let width = notes.contentWidth
        let height = max(0, notes.bounds.height - notes.contentInsets.top - notes.contentInsets.bottom)
        let (maxWidth, dark, displayScale) = (notes.maxWidth, traitCollection.userInterfaceStyle == .dark, traitCollection.displayScale > 0 ? traitCollection.displayScale : 2)
        guard width > 0 else { return }
        let planned = shown
        noting = Task { [weak self] in
            let items = await Task.detached(priority: .userInitiated) {
                planned.enumerated().map { index, note in
                    CardItems.note("memory:note:\(note.id)", note.text, size: note.size, padding: index == 0 ? 24 : 0, scene: note.scene,
                                   fill: planned.count == 1 ? height : nil, width: width, maxWidth: maxWidth, scale: 1, dark: dark, displayScale: displayScale)
                }
            }.value
            guard !Task.isCancelled, let self else { return }
            var counter: UInt64 = 0
            notes.apply(CardItems.revise(items, previous: [:], counter: &counter), animated: false, replan: nil)
        }
    }

    // MARK: Modes

    func show(_ mode: Mode) {
        self.mode = mode
        modes.selectedSegmentIndex = mode.rawValue
        showKinds()
        showNote()
    }

    /// The table's class, picked at the bar's right; the graph has none.
    private func showKinds() {
        guard mode == .table, !kinds.isEmpty else {
            navigationItem.rightBarButtonItem = nil
            return
        }
        let current = kinds.first { $0.id == kind }
        let actions = kinds.map { entry in
            UIAction(title: entry.name, subtitle: String(entry.count), state: entry.id == kind ? .on : .off) { [weak self] _ in self?.pick(entry.id) }
        }
        let item = UIBarButtonItem(title: current?.name ?? Strings.Memory.pickClass, menu: UIMenu(title: Strings.Memory.pickClass, children: actions))
        item.accessibilityIdentifier = "memory-class"
        item.accessibilityLabel = Strings.Memory.pickClass
        item.accessibilityValue = current.map { Strings.Memory.kind($0.name, count: $0.count) }
        navigationItem.rightBarButtonItem = item
    }

    func pick(_ id: String) {
        guard id != kind else { return }
        kind = id
        showKinds()
        planTable()
    }

    private func open(_ id: String) {
        navigationController?.pushViewController(MemoryEntityViewController(session: session, entityId: id, hues: graphView.hues), animated: true)
    }
}
#endif
