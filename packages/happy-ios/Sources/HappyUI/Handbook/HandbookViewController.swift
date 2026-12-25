#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit
import UltraView

/// Desktop's Handbook page on a phone, where the server keeps a handbook
/// (`capabilities.handbook`): the bar's search, then the sections read down
/// the screen (`HandbookSections`): the pages in no folder, each of the
/// team's folders, the reader's private folder last. Each section is a
/// hairline card whose rows say a page's title with its description under
/// it, "Always in context" and "Security document" as small badges, and
/// unapplied changes as the faces of who made them and an orange dot. A
/// row pushes the page (`HandbookPageViewController`). The handbook is
/// kept on the phone and read again on every `handbook.` event, so the
/// page is never refreshed by hand.
final class HandbookViewController: UIViewController, UISearchResultsUpdating {
    private let session: Session
    private let resource: ServerResource<Handbook>
    let list = CardListView()
    private lazy var searchController = UISearchController(searchResultsController: nil)
    private var pipeline: ApplyPipeline<HandbookListInput, Applied, Output>?
    private var following: Task<Void, Never>?
    private var headerWatch: Watch?
    /// What the rows on screen show, by row ID, and each face's mark.
    private var items: [String: HandbookItem] = [:]
    private var faces: [String: Row.Mark] = [:]

    struct Applied: Sendable {
        var items: [String: CardItem] = [:]
        var order: [String] = []
        var counter: UInt64 = 0
    }

    struct Output: Sendable {
        var items: [CardItem]
        var pages: [String: HandbookItem]
        var faces: [String: Row.Mark]
        var width: CGFloat
        var replan: @Sendable (CGFloat) -> [CardItem]
    }

    init(session: Session) {
        self.session = session
        let client = session.client
        resource = ServerResource(engine: session.engine, resource: "handbook", prefixes: [Handbook.events],
                                  fetch: { try await client.handbook() }, decode: Handbook.read)
        super.init(nibName: nil, bundle: nil)
        title = Strings.Handbook.title
        navigationItem.largeTitleDisplayMode = .never
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    // Not `isolated deinit` (see `Watch`).
    deinit {
        following?.cancel()
        pipeline?.cancel()
        let resource = resource
        Task { await resource.stop() }
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        sidebarVisited(.item(Handbook.navItem), session: session)
        followsTextSize()
        view.backgroundColor = UIColor(Palette.surface)
        view.accessibilityIdentifier = "handbook"
        list.accessibilityIdentifier = "handbook-list"
        view.addSubview(list)
        HeaderBar.edge(list.edge, in: self)
        list.onSelect = { [weak self] id in self?.open(id) }
        list.makeOverlay = { [weak self] overlay, _ in self?.makeFace(overlay) }
        searchController.searchResultsUpdater = self
        searchController.obscuresBackgroundDuringPresentation = false
        searchController.searchBar.placeholder = Strings.Handbook.search
        searchController.searchBar.searchTextField.accessibilityIdentifier = "handbook-search-field"
        navigationItem.searchController = searchController
        navigationItem.hidesSearchBarWhenScrolling = false
        navigationItem.preferredSearchBarPlacement = .stacked
        if #available(iOS 26.0, *) { navigationItem.searchBarPlacementAllowsToolbarIntegration = false }
        definesPresentationContext = true

        let pipeline = ApplyPipeline<HandbookListInput, Applied, Output>(
            input: currentInput(),
            state: Applied(),
            derive: { input, applied in Self.derive(input, applied: applied) },
            apply: { [weak self] output in self?.show(output) ?? false }
        )
        self.pipeline = pipeline
        let (resource, engine) = (resource, session.engine)
        following = Task { [weak pipeline] in
            let states = await resource.states()
            pipeline?.follow(ifChanged: states) { input, state in
                guard input.state != state else { return false }
                input.state = state
                return true
            }
            await resource.start()
        }
        Task { [weak pipeline] in
            let users = await engine.teammates()
            pipeline?.update { $0.users = users }
        }
        registerForTraitChanges(UIView.textSizeTraits + [UITraitUserInterfaceStyle.self, ThemeTrait.self, UITraitDisplayScale.self]) { (self: Self, _) in
            self.updateInput()
        }
        headerWatch = session.watchHeader { [weak self] state in
            self?.navigationItem.title = Strings.HeaderStatus.title(state) ?? Strings.Handbook.title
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

    func updateSearchResults(for searchController: UISearchController) { updateInput() }

    // MARK: Derivation

    private func currentInput() -> HandbookListInput {
        var input = HandbookListInput()
        input.words = .current
        input.query = searchController.searchBar.text ?? ""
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
            input.query = next.query
            input.width = next.width
            input.maxWidth = next.maxWidth
            input.height = next.height
            input.scale = next.scale
            input.displayScale = next.displayScale
            input.dark = next.dark
            input.theme = next.theme
        }
    }

    nonisolated static func derive(_ input: HandbookListInput, applied: Applied) -> (output: Output, state: Applied)? {
        let next = HandbookListItems.items(input)
        var counter = applied.counter
        let items = CardItems.revise(next.items, previous: applied.items, counter: &counter)
        let order = items.map(\.id)
        guard order != applied.order || !items.allSatisfy({ applied.items[$0.id]?.revision == $0.revision }) else { return nil }
        let state = Applied(items: Dictionary(items.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first }), order: order, counter: counter)
        let replan: @Sendable (CGFloat) -> [CardItem] = { width in
            var input = input
            input.width = width
            return HandbookListItems.items(input).items
        }
        return (Output(items: items, pages: next.pages, faces: next.faces, width: input.width, replan: replan), state)
    }

    private func show(_ output: Output) -> Bool {
        guard output.width == list.contentWidth else { return false }
        items = output.pages
        faces = output.faces
        list.apply(output.items, animated: true, replan: output.replan)
        return true
    }

    private func makeFace(_ overlay: CardOverlay) -> UIView? {
        guard overlay.kind == HandbookListItems.faceKind, let mark = faces[overlay.key] else { return nil }
        let face = FeedFaceView(face: .mark(mark, round: true), radius: overlay.radius, ringed: false, side: overlay.frame.width, images: session.images)
        // A ring of the card's ground parts overlapping faces.
        face.layer.borderWidth = 1.5
        face.layer.borderColor = UIColor(Palette.surface).resolvedColor(with: traitCollection).cgColor
        face.layer.cornerRadius = overlay.radius
        return face
    }

    // MARK: Opening

    /// Opens the row `id`, as a tap on it does (and the harness).
    func open(_ id: String) {
        guard let item = items[id] else { return }
        navigationController?.pushViewController(HandbookPageViewController(session: session, item: item), animated: true)
    }
}

/// What the Handbook's list derives from.
struct HandbookListInput: Sendable {
    var state = ServerResource<Handbook>.State()
    /// The team, by user ID: the faces of unapplied changes.
    var users: [String: TeamUser] = [:]
    var words = HandbookWords()
    var query = ""
    var width: CGFloat = 0
    var maxWidth: CGFloat = .greatestFiniteMagnitude
    var height: CGFloat = 0
    var scale: CGFloat = 1
    var displayScale: CGFloat = 2
    var dark = false
    var theme: CustomTheme? = nil
}

/// The Handbook's words, read on the main thread for the list's derivation.
struct HandbookWords: Equatable, Sendable {
    var personal = "", alwaysInContext = "", security = "", unapplied = "", loading = "", empty = "", emptyDetail = ""
    var noResults = "", failed = "", unavailable = ""

    @MainActor static var current: HandbookWords {
        typealias S = Strings.Handbook
        return HandbookWords(personal: S.personal, alwaysInContext: S.alwaysInContext, security: S.security, unapplied: S.unapplied, loading: S.loading,
                             empty: S.empty, emptyDetail: S.emptyDetail, noResults: S.noResults, failed: S.failed, unavailable: S.unavailable)
    }
}

/// The list's slots, worked out off the main thread: each section's
/// heading over its hairline card of pages, or one note in their place.
enum HandbookListItems {
    static let faceKind = "face"

    static func rowId(_ item: HandbookItem) -> String { "page:\(item.id)" }

    struct Made {
        var items: [CardItem]
        var pages: [String: HandbookItem]
        var faces: [String: Row.Mark]
    }

    nonisolated static func items(_ input: HandbookListInput) -> Made {
        guard input.width > 0 else { return Made(items: [], pages: [:], faces: [:]) }
        let words = input.words
        func note(_ id: String, _ text: String, size: CGFloat = CardListMetrics.noteSize, padding: CGFloat = 12, scene: StateScene? = nil, fill: Bool = false) -> CardItem {
            CardItems.note("handbook:note:\(id)", text, size: size, padding: padding, scene: scene, fill: fill ? input.height : nil, width: input.width,
                           maxWidth: input.maxWidth, scale: input.scale, dark: input.dark, displayScale: input.displayScale)
        }
        let state = input.state
        guard let handbook = state.value else {
            if !state.loaded { return Made(items: [note("loading", words.loading, padding: 24, scene: .snail, fill: true)], pages: [:], faces: [:]) }
            let text = state.unavailable ? words.unavailable : words.failed
            return Made(items: [note("failed", text, size: 17, padding: 24, scene: .owl, fill: true)], pages: [:], faces: [:])
        }
        guard !handbook.items.isEmpty else {
            return Made(items: [note("empty", words.empty, size: 17, padding: 24, scene: .wand), note("detail", words.emptyDetail, padding: 0)], pages: [:], faces: [:])
        }
        let sections = HandbookSections.make(handbook, query: input.query)
        guard !sections.isEmpty else { return Made(items: [note("none", words.noResults, padding: 24, scene: .owl)], pages: [:], faces: [:]) }
        var out: [CardItem] = []
        var pages: [String: HandbookItem] = [:]
        var faces: [String: Row.Mark] = [:]
        for (index, section) in sections.enumerated() {
            let title = section.kind == .personal ? words.personal : section.title
            if let title {
                out.append(CardItems.heading("handbook:section:\(section.id)", title, width: input.width, maxWidth: input.maxWidth, afterCard: index > 0,
                                             dark: input.dark, displayScale: input.displayScale))
            } else if index > 0 {
                out.append(CardItems.heading("handbook:gap:\(section.id)", "", width: input.width, maxWidth: input.maxWidth, afterCard: true,
                                             dark: input.dark, displayScale: input.displayScale))
            }
            for (item, place) in zip(section.items, CardPlace.run(section.items.count)) {
                let made = row(item, place: place, input: input)
                out.append(made.item)
                pages[made.item.id] = item
                for (key, mark) in made.faces { faces[key] = mark }
            }
        }
        return Made(items: out, pages: pages, faces: faces)
    }

    /// Who made a page's unapplied changes, the people first: their
    /// pictures where the team says, else their placeholders.
    nonisolated static func pendingFaces(_ item: HandbookItem, users: [String: TeamUser]) -> [(key: String, mark: Row.Mark)] {
        guard item.pending else { return [] }
        let people = item.pendingUserIds.map { id -> (String, Row.Mark) in
            guard let photo = users[id]?.photo else { return ("user:\(id)", .placeholder(seed: id)) }
            return ("user:\(id)", .image(path: TeamUser.photoPath(id), thumbhash: photo.thumbhash))
        }
        let agents = item.pendingAgentIds.map { ("agent:\($0)", Row.Mark.placeholder(seed: $0)) }
        return Array((people + agents).prefix(HandbookRowMetrics.mostFaces)).map { (key: $0.0, mark: $0.1) }
    }

    nonisolated static func row(_ item: HandbookItem, place: CardPlace, input: HandbookListInput) -> (item: CardItem, faces: [String: Row.Mark]) {
        typealias M = CardListMetrics
        typealias H = HandbookRowMetrics
        let words = input.words
        let titleFont = CardFont(.medium, M.titleSize, scale: input.scale)
        let small = CardFont(.regular, M.subtitleSize, scale: input.scale)
        let badgeFont = CardFont(.medium, H.badgeSize, scale: input.scale)
        let description = item.description.trimmingCharacters(in: .whitespacesAndNewlines)
        var badges: [(text: String, ink: ColorToken, fill: ColorToken)] = []
        if item.alwaysInContext { badges.append((words.alwaysInContext, Palette.tileBlue, Palette.tileBlueFill)) }
        if item.security { badges.append((words.security, Palette.tileRed, Palette.tileRedFill)) }
        let badgeSizes = badges.map { CardText.measure($0.text, font: badgeFont, width: input.width, maxLines: 1, scale: input.displayScale) }
        let pending = pendingFaces(item, users: input.users)
        let layout = HandbookRowLayout(
            width: input.width, maxWidth: input.maxWidth, place: place,
            title: CardText.measurable(item.title, font: titleFont, maxLines: 2, scale: input.displayScale), titleLine: CardText.line(titleFont, scale: input.displayScale),
            description: description.isEmpty ? nil : CardText.measurable(description, font: small, maxLines: H.descriptionLines, scale: input.displayScale),
            badges: badgeSizes, faces: pending.count, pending: item.pending, hairline: 1 / max(1, input.displayScale), scale: input.displayScale
        )
        var drawing = CardDrawing(dark: input.dark, displayScale: input.displayScale)
        drawing.text(item.title, titleFont, Palette.text, layout.title, wraps: true)
        if let frame = layout.description { drawing.text(description, small, Palette.settingsSecondary, frame, wraps: true) }
        for ((badge, pill), text) in zip(zip(badges, layout.badges), layout.badgeTexts) {
            drawing.marks.append(.tile(pill, radius: pill.height / 2, badge.fill))
            drawing.text(badge.text, badgeFont, badge.ink, text)
        }
        if let dot = layout.dot { drawing.marks.append(.tile(dot, radius: dot.width / 2, Palette.tileOrange)) }
        drawing.rule(layout.separator)
        var card = CardItem(id: rowId(item), kind: .row, size: layout.size, card: layout.card, place: place, drawing: drawing, opens: true)
        card.bordered = true
        card.overlays = zip(pending, layout.faces).map { face, frame in CardOverlay(kind: faceKind, key: face.key, frame: frame, radius: frame.width / 2) }
        card.accessibilityLabel = item.title
        card.accessibilityValue = ([description] + badges.map(\.text) + (item.pending ? [words.unapplied] : [])).filter { !$0.isEmpty }.joined(separator: ", ")
        return (card, Dictionary(pending.map { ($0.key, $0.mark) }, uniquingKeysWith: { first, _ in first }))
    }
}
#endif
