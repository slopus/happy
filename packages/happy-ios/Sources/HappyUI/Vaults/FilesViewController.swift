#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit
import UltraView

/// Desktop's Files page on a phone: every vault of the team the reader can
/// see (`Files.vaults`), by name, the Policy vault last. A row opens the
/// vault as its own row does (`SurfaceScreens`), where its folders and
/// files are browsed and previewed. It follows the list of
/// vaults (`SurfaceCatalogFeed`), read again whenever it may have changed.
final class FilesViewController: UIViewController {
    private let session: Session
    private let catalog: SurfaceCatalogFeed
    let list = CardListView()
    private var pipeline: ApplyPipeline<FilesListInput, Applied, Output>?
    private var following: Task<Void, Never>?
    private var headerWatch: Watch?
    private var vaults: [String: AgentWire.Surface] = [:]

    struct Applied: Sendable {
        var items: [String: CardItem] = [:]
        var order: [String] = []
        var counter: UInt64 = 0
    }

    struct Output: Sendable {
        var items: [CardItem]
        var vaults: [String: AgentWire.Surface]
        var width: CGFloat
        var replan: @Sendable (CGFloat) -> [CardItem]
    }

    init(session: Session) {
        self.session = session
        catalog = SurfaceCatalogFeed(engine: session.engine)
        super.init(nibName: nil, bundle: nil)
        title = Strings.Files.title
        navigationItem.largeTitleDisplayMode = .never
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    // Not `isolated deinit` (see `Watch`).
    deinit {
        following?.cancel()
        pipeline?.cancel()
        let catalog = catalog
        Task { await catalog.stop() }
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        sidebarVisited(.item(Files.navItem), session: session)
        followsTextSize()
        view.backgroundColor = UIColor(Palette.groupedGround)
        view.accessibilityIdentifier = "files"
        list.accessibilityIdentifier = "files-list"
        view.addSubview(list)
        HeaderBar.edge(list.edge, in: self)
        list.onSelect = { [weak self] id in self?.open(id) }
        list.menu = { [weak self] id in self?.menu(id) }
        let pipeline = ApplyPipeline<FilesListInput, Applied, Output>(
            input: currentInput(),
            state: Applied(),
            derive: { input, applied in Self.derive(input, applied: applied) },
            apply: { [weak self] output in self?.show(output) ?? false }
        )
        self.pipeline = pipeline
        let catalog = catalog
        following = Task { [weak pipeline] in
            let states = await catalog.states()
            pipeline?.follow(ifChanged: states) { input, state in
                guard input.state != state else { return false }
                input.state = state
                return true
            }
            await catalog.start()
        }
        registerForTraitChanges(UIView.textSizeTraits + [UITraitUserInterfaceStyle.self, ThemeTrait.self, UITraitDisplayScale.self]) { (self: Self, _) in
            self.updateInput()
        }
        headerWatch = session.watchHeader { [weak self] state in
            self?.navigationItem.title = Strings.HeaderStatus.title(state) ?? Strings.Files.title
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        list.maxWidth = ContentWidth.maxWidth
        list.frame = view.bounds
        let safe = view.safeAreaInsets
        list.setInsets(UIEdgeInsets(top: safe.top + CardListMetrics.contentTop, left: 0, bottom: safe.bottom + CardListMetrics.contentBottom, right: 0))
        updateInput()
    }

    private func currentInput() -> FilesListInput {
        var input = FilesListInput()
        input.words = .current
        input.width = list.contentWidth
        input.height = max(0, list.bounds.height - list.contentInsets.top - list.contentInsets.bottom)
        input.scale = traitCollection.textEnvironment?.scale.multiplier ?? 1
        input.displayScale = traitCollection.displayScale > 0 ? traitCollection.displayScale : 2
        input.dark = traitCollection.userInterfaceStyle == .dark
        input.theme = traitCollection.theme
        return input
    }

    private func updateInput() {
        let next = currentInput()
        pipeline?.update { input in
            input.words = next.words
            input.width = next.width
            input.maxWidth = next.maxWidth
            input.height = next.height
            input.scale = next.scale
            input.displayScale = next.displayScale
            input.dark = next.dark
            input.theme = next.theme
        }
    }

    nonisolated static func derive(_ input: FilesListInput, applied: Applied) -> (output: Output, state: Applied)? {
        let next = FilesListItems.items(input)
        var counter = applied.counter
        let items = CardItems.revise(next, previous: applied.items, counter: &counter)
        let order = items.map(\.id)
        guard order != applied.order || !items.allSatisfy({ applied.items[$0.id]?.revision == $0.revision }) else { return nil }
        let state = Applied(items: Dictionary(items.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first }), order: order, counter: counter)
        let replan: @Sendable (CGFloat) -> [CardItem] = { width in
            var input = input
            input.width = width
            return FilesListItems.items(input)
        }
        let vaults = Dictionary(Files.vaults(input.state.surfaces).map { (FilesListItems.rowId($0), $0) }, uniquingKeysWith: { first, _ in first })
        return (Output(items: items, vaults: vaults, width: input.width, replan: replan), state)
    }

    private func show(_ output: Output) -> Bool {
        guard output.width == list.contentWidth else { return false }
        vaults = output.vaults
        list.apply(output.items, animated: true, replan: output.replan)
        return true
    }

    /// A held vault's Rename, greyed where the person may not write to it
    /// and for the Policy vault, which keeps its name. None on a cluster,
    /// whose vaults are never renamed here.
    func menu(_ id: String) -> UIMenu? {
        guard !session.isCloud, let vault = vaults[id] else { return nil }
        let access = vault.access != nil ? vault.vaultAccess : session.vaultAccess(vault.id)
        return UIMenu(children: [UIAction(title: Strings.Vaults.rename, image: Glyphs.image("create-outline", size: 20), identifier: .init("vault-rename"),
                                          attributes: access.canEditSettings(session.gate) ? [] : .disabled) { [weak self] _ in
            guard let self else { return }
            let actions = VaultActions(session: session, surfaceId: vault.id, vaultName: vault.name, host: self)
            renaming = actions
            actions.renameVault(current: vault.name)
        }])
    }

    /// Held while a new name is asked and sent.
    private var renaming: VaultActions?

    /// Whether the row `id` is shown.
    func lists(_ id: String) -> Bool { vaults[id] != nil }

    /// Opens the row `id`, as a tap on it does (and the harness).
    func open(_ id: String) {
        guard let vault = vaults[id] else { return }
        navigationController?.pushViewController(SurfaceScreens.make(session: session, surface: vault), animated: true)
    }
}

struct FilesListInput: Sendable {
    var state = SurfaceCatalogFeed.State()
    var words = FilesWords()
    var width: CGFloat = 0
    var maxWidth: CGFloat = .greatestFiniteMagnitude
    var height: CGFloat = 0
    var scale: CGFloat = 1
    var displayScale: CGFloat = 2
    var dark = false
    var theme: CustomTheme? = nil
}

struct FilesWords: Equatable, Sendable {
    var loading = "", empty = "", emptyDetail = "", readOnly = "", policy = "", untitled = ""

    @MainActor static var current: FilesWords {
        FilesWords(loading: Strings.Files.loading, empty: Strings.Files.empty, emptyDetail: Strings.Files.emptyDetail, readOnly: Strings.Files.readOnly,
                   policy: Strings.Files.policy, untitled: Strings.Vaults.title)
    }
}

/// The vaults in one card, each its folder tile, its name and, where it
/// is so, that it is read only or holds the server's policies.
enum FilesListItems {
    static func rowId(_ vault: AgentWire.Surface) -> String { "vault:\(vault.id)" }

    nonisolated static func items(_ input: FilesListInput) -> [CardItem] {
        guard input.width > 0 else { return [] }
        let words = input.words
        func note(_ id: String, _ text: String, size: CGFloat = CardListMetrics.noteSize, padding: CGFloat = 12, scene: StateScene? = nil, fill: Bool = false) -> CardItem {
            CardItems.note("files:note:\(id)", text, size: size, padding: padding, scene: scene, fill: fill ? input.height : nil, width: input.width,
                           maxWidth: input.maxWidth, scale: input.scale, dark: input.dark, displayScale: input.displayScale)
        }
        guard input.state.loaded else { return [note("loading", words.loading, padding: 24, scene: .snail, fill: true)] }
        let vaults = Files.vaults(input.state.surfaces)
        guard !vaults.isEmpty else { return [note("empty", words.empty, size: 17, padding: 24, scene: .closedLock), note("detail", words.emptyDetail, padding: 0)] }
        return zip(vaults, CardPlace.run(vaults.count)).map { row($0, place: $1, input: input) }
    }

    nonisolated static func row(_ vault: AgentWire.Surface, place: CardPlace, input: FilesListInput) -> CardItem {
        typealias M = CardListMetrics
        let words = input.words
        let titleFont = CardFont(.regular, M.titleSize, scale: input.scale)
        let small = CardFont(.regular, M.subtitleSize, scale: input.scale)
        let name = vault.name.isEmpty ? words.untitled : vault.name
        let detail = vault.policyVault == true ? words.policy : vault.access == "read" ? words.readOnly : nil
        let layout = CardRowLayout(width: input.width, maxWidth: input.maxWidth, place: place, leading: CGSize(width: M.tile, height: M.tile),
                                   title: CardText.measurable(name, font: titleFont, maxLines: 1, scale: input.displayScale),
                                   subtitle: detail.map { CardText.measurable($0, font: small, maxLines: 1, scale: input.displayScale) },
                                   hairline: 1 / max(1, input.displayScale), scale: input.displayScale)
        var drawing = CardDrawing(dark: input.dark, displayScale: input.displayScale)
        if let tile = layout.leading {
            let tint = vault.policyVault == true ? (Palette.tileOrange, Palette.tileOrangeFill) : (Palette.tileIndigo, Palette.tileIndigoFill)
            drawing.marks.append(.tile(tile, radius: M.tileRadius, tint.1))
            drawing.icon(.ionicons(vault.policyVault == true ? "shield-checkmark-outline" : "folder-open-outline"), size: M.tileGlyph, tint.0, in: tile)
        }
        drawing.text(name, titleFont, Palette.text, layout.title)
        if let detail, let frame = layout.subtitle { drawing.text(detail, small, Palette.settingsSecondary, frame) }
        drawing.rule(layout.separator)
        var item = CardItem(id: rowId(vault), kind: .row, size: layout.size, card: layout.card, place: place, drawing: drawing, opens: true)
        item.accessibilityLabel = name
        item.accessibilityValue = detail
        return item
    }
}
#endif
