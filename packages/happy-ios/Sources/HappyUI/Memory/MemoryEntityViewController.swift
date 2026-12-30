#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit
import UltraView

/// One entry of memory (`GET /v0/memory/entities/:id`): its card, the
/// server's Gen UI layout of its fields, drawn by the app's Gen UI
/// renderer; then what it links to and what links to it, each opening
/// that entry; then its history, every statement about it newest first,
/// those taken back struck through. Read again when `memory.changed`
/// names it.
final class MemoryEntityViewController: UIViewController {
    private let session: Session
    let entityId: String
    /// The graph's palette slots, where the graph opened it.
    private let hues: [String: Int]
    let list = CardListView()
    private var pipeline: ApplyPipeline<MemoryEntityInput, Applied, Output>?
    private var loading: Task<Void, Never>?
    private var following: Task<Void, Never>?
    private var opens: [String: String] = [:]
    private var card: GenUIPlanner?
    private var block: GenUIBlockView?
    /// The card's charts opened past their `maxHeight`, as its slot was sized.
    private var expandedCharts: Set<String> = []

    struct Applied: Sendable {
        var items: [String: CardItem] = [:]
        var order: [String] = []
        var counter: UInt64 = 0
    }

    struct Output: Sendable {
        var items: [CardItem]
        var opens: [String: String]
        var card: GenUIPlanner?
        var expanded: Set<String>
        var width: CGFloat
        var replan: @Sendable (CGFloat) -> [CardItem]
    }

    init(session: Session, entityId: String, title: String? = nil, hues: [String: Int] = [:]) {
        self.session = session
        self.entityId = entityId
        self.hues = hues
        super.init(nibName: nil, bundle: nil)
        self.title = title
        navigationItem.largeTitleDisplayMode = .never
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    deinit {
        loading?.cancel()
        following?.cancel()
        pipeline?.cancel()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        followsTextSize()
        view.backgroundColor = UIColor(Palette.groupedGround)
        view.accessibilityIdentifier = "memory-entity"
        list.accessibilityIdentifier = "memory-entity-list"
        view.addSubview(list)
        HeaderBar.edge(list.edge, in: self)
        list.onSelect = { [weak self] id in self?.open(id) }
        list.makeOverlay = { [weak self] overlay, _ in self?.makeCard(overlay) }
        let pipeline = ApplyPipeline<MemoryEntityInput, Applied, Output>(
            input: currentInput(),
            state: Applied(),
            derive: { input, applied in Self.derive(input, applied: applied) },
            apply: { [weak self] output in self?.show(output) ?? false }
        )
        self.pipeline = pipeline
        let engine = session.engine
        Task { [weak pipeline] in
            let users = await engine.teammates()
            pipeline?.update { $0.users = users }
        }
        load()
        let store = session.engine.spaces
        let id = entityId
        following = Task { [weak self] in
            let events = await store.events(matching: [Memory.event], onResume: true)
            for await event in events {
                if case .event(let value) = event, !Memory.changed(value).contains(id) { continue }
                self?.load()
            }
        }
        registerForTraitChanges(UIView.textSizeTraits + [UITraitUserInterfaceStyle.self, ThemeTrait.self, UITraitDisplayScale.self]) { (self: Self, _) in
            self.updateInput()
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

    private func load() {
        loading?.cancel()
        let (client, id) = (session.client, entityId)
        loading = Task { [weak self] in
            let read: MemoryEntityInput.Read
            do { read = .page(try await client.memoryEntity(id)) }
            catch is CancellationError { return }
            catch AgentClientError.status(404, _, _) { read = .gone }
            catch { read = .failed }
            guard let self, !Task.isCancelled else { return }
            if case .page(let page) = read { title = page.entity.shownName }
            pipeline?.update { $0.read = read }
        }
    }

    private func currentInput() -> MemoryEntityInput {
        var input = MemoryEntityInput()
        input.hues = hues
        input.words = .current
        input.width = list.contentWidth
        input.height = max(0, list.bounds.height - list.contentInsets.top - list.contentInsets.bottom)
        input.scale = traitCollection.textEnvironment?.scale.multiplier ?? 1
        input.displayScale = traitCollection.displayScale > 0 ? traitCollection.displayScale : 2
        input.dark = traitCollection.userInterfaceStyle == .dark
        input.theme = traitCollection.theme
        input.text = traitCollection.textEnvironment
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
            input.text = next.text
        }
    }

    nonisolated static func derive(_ input: MemoryEntityInput, applied: Applied) -> (output: Output, state: Applied)? {
        let next = MemoryEntityItems.items(input)
        var counter = applied.counter
        let items = CardItems.revise(next.items, previous: applied.items, counter: &counter)
        let order = items.map(\.id)
        guard order != applied.order || !items.allSatisfy({ applied.items[$0.id]?.revision == $0.revision }) else { return nil }
        let state = Applied(items: Dictionary(items.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first }), order: order, counter: counter)
        let replan: @Sendable (CGFloat) -> [CardItem] = { width in
            var input = input
            input.width = width
            return MemoryEntityItems.items(input).items
        }
        return (Output(items: items, opens: next.opens, card: next.card, expanded: input.expanded, width: input.width, replan: replan), state)
    }

    private func show(_ output: Output) -> Bool {
        guard output.width == list.contentWidth else { return false }
        opens = output.opens
        card = output.card
        expandedCharts = output.expanded
        // A card read again over the same slot is drawn in its view.
        if let block, let card, block.bounds.width > 0 {
            block.show(card, width: block.bounds.width, identity: "memory/\(entityId)", files: nil, runs: MemoryEntityItems.runs, expanded: output.expanded)
        }
        list.apply(output.items, animated: true, replan: output.replan)
        return true
    }

    /// The card's Gen UI, over its slot; its only actions open web pages.
    private func makeCard(_ overlay: CardOverlay) -> UIView? {
        guard overlay.kind == MemoryEntityItems.cardKind, let card else { return nil }
        let block = GenUIBlockView()
        block.frame = overlay.frame
        block.interaction.onAction = { [weak self] _, action in
            guard let self, MemoryEntityItems.runs(action) else { return }
            _ = GenUIActionRunner.run(action, session: session, from: self)
        }
        block.onExpand = { [weak self] expanded in self?.pipeline?.update { $0.expanded = expanded } }
        block.show(card, width: overlay.frame.width, identity: "memory/\(entityId)", files: nil, runs: MemoryEntityItems.runs, expanded: expandedCharts)
        self.block = block
        return block
    }

    private func open(_ id: String) {
        guard let target = opens[id] else { return }
        navigationController?.pushViewController(MemoryEntityViewController(session: session, entityId: target, hues: hues), animated: true)
    }
}

struct MemoryEntityInput: Sendable {
    enum Read: Sendable {
        case loading
        case page(MemoryEntityPage)
        case gone
        case failed
    }

    var read = Read.loading
    var users: [String: TeamUser] = [:]
    var hues: [String: Int] = [:]
    var words = MemoryWords()
    var width: CGFloat = 0
    var maxWidth: CGFloat = .greatestFiniteMagnitude
    var height: CGFloat = 0
    var scale: CGFloat = 1
    var displayScale: CGFloat = 2
    var dark = false
    var theme: CustomTheme? = nil
    var text: TextEnvironment?
    /// Its card's charts opened past their `maxHeight`.
    var expanded: Set<String> = []
}

/// Memory's words, read on the main thread for its derivations.
struct MemoryWords: Equatable, Sendable {
    var loading = "", empty = "", emptyDetail = "", unavailable = "", failed = "", noRecords = "", links = "", linkedFrom = "", history = ""
    var retracted = "", bySystem = "", byAgent = "", byPerson = "", entityFailed = "", entityGone = "", disabled = ""

    @MainActor static var current: MemoryWords {
        typealias S = Strings.Memory
        return MemoryWords(loading: S.loading, empty: S.empty, emptyDetail: S.emptyDetail, unavailable: S.unavailable, failed: S.failed, noRecords: S.noRecords,
                           links: S.links, linkedFrom: S.linkedFrom, history: S.history, retracted: S.retracted, bySystem: S.bySystem, byAgent: S.byAgent,
                           byPerson: S.byPerson, entityFailed: S.entityFailed, entityGone: S.entityGone, disabled: S.disabled)
    }
}

enum MemoryEntityItems {
    static let cardKind = "card"
    /// The most statements its history lists.
    static let mostHistory = 150

    /// What the card may run: links out, and copies; nothing that acts for someone.
    static let runs: GenUIRuns = {
        var runs = GenUIRuns(host: GenUIHost(server: .cluster, origin: false, secretActions: false, plugins: false), sends: false, forms: false)
        runs.messageOnly = true
        return runs
    }()

    struct Made {
        var items: [CardItem]
        var opens: [String: String]
        var card: GenUIPlanner?
    }

    nonisolated static func items(_ input: MemoryEntityInput) -> Made {
        guard input.width > 0 else { return Made(items: [], opens: [:], card: nil) }
        let words = input.words
        func note(_ id: String, _ text: String, scene: StateScene? = nil, fill: Bool = false) -> CardItem {
            CardItems.note("entity:note:\(id)", text, size: 17, padding: 24, scene: scene, fill: fill ? input.height : nil, width: input.width,
                           maxWidth: input.maxWidth, scale: input.scale, dark: input.dark, displayScale: input.displayScale)
        }
        let page: MemoryEntityPage
        switch input.read {
        case .loading: return Made(items: [note("loading", words.loading, scene: .snail, fill: true)], opens: [:], card: nil)
        case .gone: return Made(items: [note("gone", words.entityGone, scene: .owl, fill: true)], opens: [:], card: nil)
        case .failed: return Made(items: [note("failed", words.entityFailed, scene: .owl, fill: true)], opens: [:], card: nil)
        case .page(let read): page = read
        }
        var out: [CardItem] = []
        var opens: [String: String] = [:]
        let column = CardColumn(width: input.width, maxWidth: input.maxWidth)
        var planner: GenUIPlanner?
        if let document = page.card {
            let traits = GenUITraits(text: input.text, displayScale: input.displayScale)
            let card = GenUIPlanner(document: document, traits: traits, framed: true)
            let height = card.height(width: column.width, expanded: input.expanded)
            var item = CardItem(id: "entity:card", kind: .note, size: CGSize(width: input.width, height: height), drawing: CardDrawing(dark: input.dark, displayScale: input.displayScale))
            item.overlays = [CardOverlay(kind: cardKind, key: "card:\(page.entity.id):\(column.width)", frame: CGRect(x: column.x, y: 0, width: column.width, height: height))]
            out.append(item)
            planner = card
        }
        let names = Dictionary((page.related + [page.entity]).map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let predicates = Dictionary(page.predicates.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        func field(_ id: String) -> String { predicates[id]?.title ?? MemoryPredicate.title(name: id, label: nil) }
        func section(_ id: String, _ title: String, _ rows: [CardItem]) {
            guard !rows.isEmpty else { return }
            out.append(CardItems.heading("entity:\(id)", title, width: input.width, maxWidth: input.maxWidth, afterCard: !out.isEmpty, dark: input.dark,
                                         displayScale: input.displayScale))
            out += rows
        }
        let outgoing = page.assertions.filter { $0.live && $0.objectId != nil }
        section("links", words.links, zip(outgoing, CardPlace.run(outgoing.count)).map { assertion, place in
            let target = assertion.objectId ?? ""
            let id = "link:\(assertion.id)"
            opens[id] = target
            return link(id, entity: names[target], fallback: target, field: field(assertion.predicateId), place: place, input: input)
        })
        let incoming = page.incoming.filter(\.live)
        section("from", words.linkedFrom, zip(incoming, CardPlace.run(incoming.count)).map { assertion, place in
            let id = "from:\(assertion.id)"
            opens[id] = assertion.subjectId
            return link(id, entity: names[assertion.subjectId], fallback: assertion.subjectId, field: field(assertion.predicateId), place: place, input: input)
        })
        let history = Array(page.assertions.sorted { ($0.assertedAt, $0.id) > ($1.assertedAt, $1.id) }.prefix(mostHistory))
        section("history", words.history, zip(history, CardPlace.run(history.count)).map { assertion, place in
            let value = assertion.objectId.map { names[$0]?.shownName ?? $0 }
                ?? assertion.value.map { MemoryValues.text($0, predicates[assertion.predicateId]?.valueType ?? .text) } ?? ""
            let who: String
            switch assertion.sourceKind {
            case "agent": who = words.byAgent
            case "user": who = assertion.sourceId.flatMap { input.users[$0]?.name } ?? words.byPerson
            default: who = words.bySystem
            }
            return statement("history:\(assertion.id)", field: field(assertion.predicateId), value: value,
                             detail: "\(who) · \(MemoryValues.date(assertion.assertedAt))", retracted: !assertion.live, place: place, input: input)
        })
        return Made(items: out, opens: opens, card: planner)
    }

    /// A link's row: a swatch in its entity's class's colour, its name over the field that links it.
    nonisolated static func link(_ id: String, entity: MemoryEntity?, fallback: String, field: String, place: CardPlace, input: MemoryEntityInput) -> CardItem {
        typealias M = CardListMetrics
        let titleFont = CardFont(.regular, M.titleSize, scale: input.scale)
        let small = CardFont(.regular, M.subtitleSize, scale: input.scale)
        let name = entity?.shownName ?? fallback
        let swatch = CGSize(width: 12, height: 12)
        let layout = CardRowLayout(width: input.width, maxWidth: input.maxWidth, place: place, leading: swatch,
                                   title: CardText.measurable(name, font: titleFont, maxLines: 1, scale: input.displayScale),
                                   subtitle: CardText.measurable(field, font: small, maxLines: 1, scale: input.displayScale),
                                   hairline: 1 / max(1, input.displayScale), scale: input.displayScale)
        var drawing = CardDrawing(dark: input.dark, displayScale: input.displayScale)
        if let frame = layout.leading {
            let classId = entity?.isClass == true ? entity?.id : entity?.classes.first
            drawing.marks.append(.tile(frame, radius: frame.width / 2, MemoryHues.all[MemoryHues.of(classId, in: input.hues)].ink))
        }
        drawing.text(name, titleFont, Palette.text, layout.title)
        if let frame = layout.subtitle { drawing.text(field, small, Palette.settingsSecondary, frame) }
        drawing.rule(layout.separator)
        var item = CardItem(id: id, kind: .row, size: layout.size, card: layout.card, place: place, drawing: drawing, opens: true)
        item.accessibilityLabel = name
        item.accessibilityValue = field
        return item
    }

    /// One statement of its history: the field and what it said, then who said it and when.
    nonisolated static func statement(_ id: String, field: String, value: String, detail: String, retracted: Bool, place: CardPlace, input: MemoryEntityInput) -> CardItem {
        typealias M = CardListMetrics
        let titleFont = CardFont(.regular, 15, scale: input.scale)
        let small = CardFont(.regular, M.subtitleSize, scale: input.scale)
        let title = value.isEmpty ? field : "\(field): \(value)"
        let layout = CardRowLayout(width: input.width, maxWidth: input.maxWidth, place: place,
                                   title: CardText.measurable(title, font: titleFont, maxLines: 3, scale: input.displayScale),
                                   subtitle: CardText.measurable(detail, font: small, maxLines: 1, scale: input.displayScale),
                                   hairline: 1 / max(1, input.displayScale), scale: input.displayScale)
        var drawing = CardDrawing(dark: input.dark, displayScale: input.displayScale)
        drawing.text(title, titleFont, retracted ? Palette.settingsSecondary : Palette.text, layout.title, wraps: true, strike: retracted)
        if let frame = layout.subtitle { drawing.text(detail, small, Palette.settingsSecondary, frame) }
        drawing.rule(layout.separator)
        var item = CardItem(id: id, kind: .row, size: layout.size, card: layout.card, place: place, drawing: drawing)
        item.accessibilityLabel = title
        item.accessibilityValue = [detail, retracted ? input.words.retracted : nil].compactMap { $0 }.joined(separator: ", ")
        return item
    }
}
#endif
