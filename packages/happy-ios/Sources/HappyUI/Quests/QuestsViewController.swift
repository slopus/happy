#if canImport(UIKit)
import HappyCore
import HappyIcons
import HappyLayout
import UIKit
import UltraView

/// The Quests page of a Happy Cloud server with its `quests` flag on
/// (Steve, 2026-12-30): every quest (`Quest`) in the server's order, newest
/// first, each its picture, its name and whose it is, opening its own page
/// (`QuestViewController`). Agents make them, so nothing here does. It
/// follows the quests home holds (`HomeSnapshot.quests`, read again on
/// every `quests.changed`), so it is never refreshed by hand; Try Again
/// stands where none could be read.
final class QuestsViewController: UIViewController {
    private let session: Session
    let list = CardListView()
    private var pipeline: ApplyPipeline<QuestListInput, Applied, Output>?
    private var homeWatch: Watch?
    private var headerWatch: Watch?
    /// What the list was last given.
    private var shown = QuestListInput.Content()
    /// Each row's quest and each face's mark, as last shown.
    private var quests: [String: Quest] = [:]
    private var faces: [String: Row.Mark] = [:]
    private lazy var edits = EntityIconActions(session: session, controller: self)

    struct Applied: Sendable {
        var items: [String: CardItem] = [:]
        var order: [String] = []
        var counter: UInt64 = 0
    }

    struct Output: Sendable {
        var items: [CardItem]
        var width: CGFloat
        var quests: [String: Quest]
        var faces: [String: Row.Mark]
        /// The same items at another width, for a width change.
        var replan: @Sendable (CGFloat) -> [CardItem]
    }

    init(session: Session) {
        self.session = session
        super.init(nibName: nil, bundle: nil)
        title = Strings.Quests.title
        navigationItem.largeTitleDisplayMode = .never
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    // Not `isolated deinit` (see `Watch`).
    deinit { pipeline?.cancel() }

    override func viewDidLoad() {
        super.viewDidLoad()
        sidebarVisited(.item(Quest.navItem), session: session)
        followsTextSize()
        view.backgroundColor = UIColor(Palette.groupedGround)
        view.accessibilityIdentifier = "quests"
        list.accessibilityIdentifier = "quests-list"
        view.addSubview(list)
        HeaderBar.edge(list.edge, in: self)
        list.onSelect = { [weak self] id in self?.open(id) }
        list.makeOverlay = { [weak self] overlay, _ in self?.makeFace(overlay) }
        list.menu = { [weak self] id in self?.menu(id) }

        let initial = currentInput()
        shown = initial.content
        pipeline = ApplyPipeline<QuestListInput, Applied, Output>(
            input: initial,
            state: Applied(),
            derive: { input, applied in Self.derive(input, applied: applied) },
            apply: { [weak self] output in self?.show(output) ?? false }
        )
        homeWatch = session.watchHome { [weak self] _ in self?.take() }
        // Whose each is, named once read.
        session.viewerPeople.watch(self) { [weak self] in self?.take() }
        registerForTraitChanges(UIView.textSizeTraits + [UITraitUserInterfaceStyle.self, ThemeTrait.self, UITraitDisplayScale.self]) { (self: Self, _) in
            self.updateInput()
        }
        headerWatch = session.watchHeader { [weak self] state in
            self?.navigationItem.title = Strings.HeaderStatus.title(state) ?? Strings.Quests.title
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

    // MARK: Derivation

    private func content() -> QuestListInput.Content {
        let home = session.home
        let people = session.viewerPeople
        let ids = Set((home.quests ?? []).compactMap(\.ownerUserId))
        people.want(Array(ids))
        var owners: [String: String] = [:]
        for id in ids {
            if let name = people.user(id)?.name.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty { owners[id] = Strings.Quests.owner(name) }
        }
        return QuestListInput.Content(on: home.questsOn, quests: home.quests, missed: home.questsMissed, owners: owners)
    }

    /// Home changed: a change that is none of the list's derives nothing.
    private func take() {
        let next = content()
        guard next != shown else { return }
        shown = next
        pipeline?.update { $0.content = next }
    }

    private func currentInput() -> QuestListInput {
        var input = QuestListInput()
        input.content = content()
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
        shown = next.content
        pipeline?.update { $0 = next }
    }

    nonisolated static func derive(_ input: QuestListInput, applied: Applied) -> (output: Output, state: Applied)? {
        var counter = applied.counter
        let items = CardItems.revise(QuestListItems.items(input), previous: applied.items, counter: &counter)
        let order = items.map(\.id)
        guard order != applied.order || !items.allSatisfy({ applied.items[$0.id]?.revision == $0.revision }) else { return nil }
        let state = Applied(items: Dictionary(items.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first }), order: order, counter: counter)
        let replan: @Sendable (CGFloat) -> [CardItem] = { width in
            var input = input
            input.width = width
            return QuestListItems.items(input)
        }
        let quests = input.content.quests ?? []
        return (Output(items: items, width: input.width,
                       quests: Dictionary(quests.map { (QuestListItems.rowId($0), $0) }, uniquingKeysWith: { first, _ in first }),
                       faces: Dictionary(quests.map { (QuestListItems.faceKey($0), $0.mark) }, uniquingKeysWith: { first, _ in first }),
                       replan: replan), state)
    }

    private func show(_ output: Output) -> Bool {
        guard output.width == list.contentWidth else { return false }
        quests = output.quests
        faces = output.faces
        list.apply(output.items, animated: true, replan: output.replan)
        return true
    }

    private func makeFace(_ overlay: CardOverlay) -> UIView? {
        guard overlay.kind == QuestListItems.faceKind, let mark = faces[overlay.key] else { return nil }
        return FeedFaceView(face: .mark(mark, round: false), radius: overlay.radius, ringed: false, side: overlay.frame.width, images: session.images)
    }

    /// A held quest's Edit, its owner's alone, as its tab's.
    private func menu(_ id: String) -> UIMenu? {
        // As home has it now: the rows are told of a change to what they draw alone.
        guard let row = quests[id], let quest = session.home.quests?.first(where: { $0.id == row.id }),
              EntityIconActions.questSubject(quest, session: session) != nil else { return nil }
        return UIMenu(children: [UIAction(title: Strings.EntityIcons.edit, image: Glyphs.image("create-outline", size: 20), identifier: .init("entity-edit")) { [weak self] _ in
            self?.edits.editQuest(quest)
        }])
    }

    // MARK: Opening

    /// Opens the row `id`, as a tap on it does.
    func open(_ id: String) {
        if id == QuestListItems.retryId {
            let engine = session.engine
            Task { await engine.retryQuests() }
            return
        }
        guard let quest = quests[id] else { return }
        navigationController?.pushViewController(QuestViewController(session: session, questId: quest.id, title: quest.name), animated: true)
    }
}

/// What the Quests list derives from.
struct QuestListInput: Sendable {
    /// What home says of them; `owners`: the line naming each owner, by user ID.
    struct Content: Equatable, Sendable {
        var on = false
        var quests: [Quest]?
        var missed = false
        var owners: [String: String] = [:]
    }

    var content = Content()
    var words = QuestWords()
    var width: CGFloat = 0
    var maxWidth: CGFloat = .greatestFiniteMagnitude
    var height: CGFloat = 0
    var scale: CGFloat = 1
    var displayScale: CGFloat = 2
    var dark = false
    var theme: CustomTheme? = nil
}

/// The page's words, read on the main thread for the list's derivation.
struct QuestWords: Equatable, Sendable {
    var loading = "", none = "", noneDetail = "", failed = "", tryAgain = "", unavailable = "", untitled = ""

    @MainActor static var current: QuestWords {
        typealias S = Strings.Quests
        return QuestWords(loading: S.loading, none: S.none, noneDetail: S.noneDetail, failed: S.failed, tryAgain: S.tryAgain, unavailable: S.unavailable, untitled: S.untitled)
    }
}

/// The list's slots, worked out off the main thread: every quest in one
/// card, or a note in their place.
enum QuestListItems {
    static let faceKind = "face"
    static let retryId = "quests:retry"

    static func rowId(_ quest: Quest) -> String { "quest:\(quest.id)" }

    /// The overlay key of a quest's face: another once its picture changes.
    nonisolated static func faceKey(_ quest: Quest) -> String { "\(quest.id)|\(quest.mark)" }

    nonisolated static func items(_ input: QuestListInput) -> [CardItem] {
        guard input.width > 0 else { return [] }
        let words = input.words, content = input.content
        func note(_ id: String, _ text: String, size: CGFloat = CardListMetrics.noteSize, padding: CGFloat = 24, scene: StateScene? = nil, fill: Bool = false) -> CardItem {
            CardItems.note("quests:note:\(id)", text, size: size, padding: padding, scene: scene, fill: fill ? input.height : nil, width: input.width,
                           maxWidth: input.maxWidth, scale: input.scale, dark: input.dark, displayScale: input.displayScale)
        }
        guard content.on else { return [note("unavailable", words.unavailable, size: 17, scene: .owl, fill: true)] }
        guard let quests = content.quests else {
            guard content.missed else { return [note("loading", words.loading, scene: .snail, fill: true)] }
            return [note("failed", words.failed, size: 17, scene: .owl),
                    CardItems.heading("quests:gap", "", width: input.width, maxWidth: input.maxWidth, afterCard: false, dark: input.dark, displayScale: input.displayScale),
                    row(retryId, words.tryAgain, detail: nil, face: nil, place: .alone, input: input)]
        }
        guard !quests.isEmpty else { return [note("empty", words.none, size: 17, scene: .robot), note("detail", words.noneDetail, padding: 0)] }
        return zip(quests, CardPlace.run(quests.count)).map { quest, place in
            let name = quest.name.trimmingCharacters(in: .whitespacesAndNewlines)
            return row(rowId(quest), name.isEmpty ? words.untitled : name, detail: quest.ownerUserId.flatMap { content.owners[$0] }, face: faceKey(quest), place: place, input: input)
        }
    }

    /// A row: a quest's in its `face`, or the retry's under its glyph.
    nonisolated static func row(_ id: String, _ title: String, detail: String?, face: String?, place: CardPlace, input: QuestListInput) -> CardItem {
        typealias M = CardListMetrics
        let titleFont = CardFont(.medium, M.titleSize, scale: input.scale)
        let small = CardFont(.regular, M.subtitleSize, scale: input.scale)
        let layout = CardRowLayout(width: input.width, maxWidth: input.maxWidth, place: place, leading: CGSize(width: M.tile, height: M.tile),
                                   title: CardText.measurable(title, font: titleFont, maxLines: 1, scale: input.displayScale),
                                   subtitle: detail.map { CardText.measurable($0, font: small, maxLines: 1, scale: input.displayScale) },
                                   hairline: 1 / max(1, input.displayScale), scale: input.displayScale)
        var drawing = CardDrawing(dark: input.dark, displayScale: input.displayScale)
        if face == nil, let tile = layout.leading {
            drawing.marks.append(.tile(tile, radius: M.tileRadius, Palette.tileOrangeFill))
            drawing.icon(.ionicons("refresh-outline"), size: M.tileGlyph, Palette.tileOrange, in: tile)
        }
        drawing.text(title, titleFont, Palette.text, layout.title)
        if let detail, let frame = layout.subtitle { drawing.text(detail, small, Palette.settingsSecondary, frame) }
        drawing.rule(layout.separator)
        var item = CardItem(id: id, kind: .row, size: layout.size, card: layout.card, place: place, drawing: drawing, opens: true)
        if let face, let frame = layout.leading { item.overlays = [CardOverlay(kind: faceKind, key: face, frame: frame, radius: M.tileRadius)] }
        item.accessibilityLabel = title
        item.accessibilityValue = detail
        return item
    }
}
#endif
