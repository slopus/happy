#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit
import UltraView

/// Desktop's Automations page on a phone, opened from home's Automations
/// row on a server that has automata: every automation the person sees and
/// is not archived, in the server's order, each opening its conversation.
/// It follows the automata home holds (`HomeSnapshot.automataListed`,
/// read again on every `automaton.` event), so it is never refreshed by
/// hand; the times ago move on each minute.
final class AutomationsViewController: UIViewController {
    private let session: Session
    let list = CardListView()
    private var pipeline: ApplyPipeline<AutomationListInput, Applied, Output>?
    private var homeWatch: Watch?
    private var headerWatch: Watch?
    private var clock: Timer?
    private var shownMinute = 0
    /// What the list was last given of home.
    private var shownAutomata: [Automaton]?
    private var shownCanAsk = false
    /// Each row's conversation and name, and each face's mark, as last shown.
    private var opens: [String: (agentId: String, name: String)] = [:]
    private var faces: [String: Row.Mark] = [:]

    struct Applied: Sendable {
        var items: [String: CardItem] = [:]
        var order: [String] = []
        var counter: UInt64 = 0
    }

    struct Output: Sendable {
        var items: [CardItem]
        var width: CGFloat
        var opens: [String: (agentId: String, name: String)]
        var faces: [String: Row.Mark]
        /// The same items at another width, for a width change.
        var replan: @Sendable (CGFloat) -> [CardItem]
    }

    init(session: Session) {
        self.session = session
        super.init(nibName: nil, bundle: nil)
        title = AutomationWords.screens().title
        navigationItem.largeTitleDisplayMode = .never
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    // Not `isolated deinit` (see `Watch`).
    deinit {
        pipeline?.cancel()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        sidebarVisited(.item("nav:automations"), session: session)
        followsTextSize()
        view.backgroundColor = UIColor(Palette.groupedGround)
        view.accessibilityIdentifier = "automations"
        list.accessibilityIdentifier = "automations-list"
        view.addSubview(list)
        HeaderBar.edge(list.edge, in: self)
        list.onSelect = { [weak self] id in self?.open(id) }
        list.makeOverlay = { [weak self] overlay, _ in self?.makeFace(overlay) }
        list.menu = { [weak self] id in self?.menu(id) }

        let initial = currentInput()
        shownAutomata = initial.automata
        shownCanAsk = initial.canAsk
        let pipeline = ApplyPipeline<AutomationListInput, Applied, Output>(
            input: initial,
            state: Applied(),
            derive: { input, applied in Self.derive(input, applied: applied) },
            apply: { [weak self] output in self?.show(output) ?? false }
        )
        self.pipeline = pipeline
        homeWatch = session.watchHome { [weak self] home in
            guard let self else { return }
            // A home change that changes no automaton derives nothing.
            let canAsk = session.gate.allowsSending(toChiefOfStaff: true)
            guard home.automataListed != shownAutomata || canAsk != shownCanAsk else { return }
            shownAutomata = home.automataListed
            shownCanAsk = canAsk
            self.pipeline?.update { input in
                input.automata = home.automataListed
                input.canAsk = canAsk
            }
        }
        registerForTraitChanges(UIView.textSizeTraits + [UITraitUserInterfaceStyle.self, ThemeTrait.self, UITraitDisplayScale.self]) { (self: Self, _) in
            self.updateInput()
        }
        headerWatch = session.watchHeader { [weak self] state in
            self?.navigationItem.title = Strings.HeaderStatus.title(state) ?? AutomationWords.screens().title
        }
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        clock = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.tick() }
        }
        updateInput()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        clock?.invalidate()
        clock = nil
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

    private func currentInput() -> AutomationListInput {
        var input = AutomationListInput()
        input.automata = session.home.automataListed
        input.canAsk = session.gate.allowsSending(toChiefOfStaff: true)
        input.words = AutomationWords.screens(chief: session.chiefName)
        input.width = list.contentWidth
        input.height = max(0, list.bounds.height - list.contentInsets.top - list.contentInsets.bottom)
        input.scale = traitCollection.textEnvironment?.scale.multiplier ?? 1
        input.displayScale = traitCollection.displayScale > 0 ? traitCollection.displayScale : 2
        input.dark = traitCollection.userInterfaceStyle == .dark
        input.theme = traitCollection.theme
        input.now = Date()
        return input
    }

    private func updateInput() {
        let next = currentInput()
        shownMinute = Int(next.now.timeIntervalSince1970 / 60)
        pipeline?.update { input in
            input.words = next.words
            input.width = next.width
            input.maxWidth = next.maxWidth
            input.height = next.height
            input.scale = next.scale
            input.displayScale = next.displayScale
            input.dark = next.dark
            input.theme = next.theme
            input.now = next.now
        }
    }

    /// Each minute the times ago move on; nothing is derived in between.
    private func tick() {
        let now = Date()
        let minute = Int(now.timeIntervalSince1970 / 60)
        guard minute != shownMinute else { return }
        shownMinute = minute
        pipeline?.update { $0.now = now }
    }

    nonisolated static func derive(_ input: AutomationListInput, applied: Applied) -> (output: Output, state: Applied)? {
        let next = AutomationListItems.items(input)
        var counter = applied.counter
        let items = CardItems.revise(next, previous: applied.items, counter: &counter)
        let order = items.map(\.id)
        guard order != applied.order || !items.allSatisfy({ applied.items[$0.id]?.revision == $0.revision }) else { return nil }
        let state = Applied(items: Dictionary(items.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first }), order: order, counter: counter)
        let replan: @Sendable (CGFloat) -> [CardItem] = { width in
            var input = input
            input.width = width
            return AutomationListItems.items(input)
        }
        let automata = input.automata ?? []
        var opens: [String: (agentId: String, name: String)] = [:]
        for automaton in automata {
            guard let agentId = automaton.agentId, !agentId.isEmpty else { continue }
            opens[AutomationListItems.rowId(automaton)] = (agentId, automaton.name)
        }
        let faces = Dictionary(automata.map { (AutomationListItems.faceKey($0), AutomationListItems.face($0)) }, uniquingKeysWith: { first, _ in first })
        return (Output(items: items, width: input.width, opens: opens, faces: faces, replan: replan), state)
    }

    private func show(_ output: Output) -> Bool {
        guard output.width == list.contentWidth else { return false }
        opens = output.opens
        faces = output.faces
        list.apply(output.items, animated: true, replan: output.replan)
        return true
    }

    private func makeFace(_ overlay: CardOverlay) -> UIView? {
        guard overlay.kind == AutomationListItems.faceKind, let mark = faces[overlay.key] else { return nil }
        return FeedFaceView(face: .mark(mark, round: false), radius: overlay.radius, ringed: false, side: overlay.frame.width, images: session.images)
    }

    /// A row's hold: Edit for its picture, icon, art or emoji, where the
    /// server gives automata every avatar kind; greyed where the person's
    /// role may not write.
    private lazy var edits = EntityIconActions(session: session, controller: self)

    private func menu(_ id: String) -> UIMenu? {
        guard EntityIconActions.everywhere(session),
              let automaton = shownAutomata?.first(where: { AutomationListItems.rowId($0) == id }) else { return nil }
        let opens = EntityIconActions.opens(EntityIconActions.automatonSubject(automaton, session: session))
        return UIMenu(children: [UIAction(title: Strings.EntityIcons.edit, image: Glyphs.image("create-outline", size: 20), identifier: .init("entity-edit"),
                                          attributes: opens ? [] : .disabled) { [weak self] _ in self?.edits.editAutomaton(automaton) }])
    }

    // MARK: Opening

    private func open(_ id: String) {
        if id == AutomationListItems.askId {
            ChiefOfStaffAsk.open(.newAutomation, session: session, from: self)
            return
        }
        guard let target = opens[id] else { return }
        session.warm.tap(target.agentId)
        let chat = ChatViewController(session: session, agentId: target.agentId, title: target.name.isEmpty ? Strings.untitledSession : target.name, spaceId: nil, intro: nil)
        navigationController?.pushViewController(chat, animated: true)
    }
}
#endif
