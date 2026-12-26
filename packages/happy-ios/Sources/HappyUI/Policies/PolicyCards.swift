#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit
import UltraView

/// What a page of policy cards derives from, off the main thread.
struct PolicyCardsInput<Value: PolicyDocumentRead>: Sendable {
    var state = ServerResource<PolicyAnswer<Value>>.State()
    var words = PolicyWords()
    var query = ""
    var width: CGFloat = 0
    var height: CGFloat = 0
    var scale: CGFloat = 1
    var displayScale: CGFloat = 2
    var dark = false
    var theme: CustomTheme?
}

/// The policies' words, read on the main thread for the derivations.
struct PolicyWords: Equatable, Sendable {
    var loading = "", empty = "", failed = "", forbidden = "", unavailable = "", hidden = "", deny = "", onUse = "", allowed = "", denied = "", off = "", notYou = ""
    var ignored = "", applying = "", noneApply = "", outcomes = "", toolsUnavailable = "", tools = "", noTools = ""

    @MainActor static var current: PolicyWords {
        typealias S = Strings.Policies
        return PolicyWords(loading: S.loading, empty: S.empty, failed: S.failed, forbidden: S.forbidden, unavailable: S.unavailable, hidden: S.hidden, deny: S.deny,
                           onUse: S.onUse, allowed: S.allowed, denied: S.denied, off: S.off, notYou: S.notYou, ignored: S.ignored, applying: S.applying,
                           noneApply: S.noneApply, outcomes: S.outcomes, toolsUnavailable: S.toolsUnavailable, tools: S.tools, noTools: S.noTools)
    }
}

/// The cards of a page of policies as they are worked out, one after
/// another: headings, a policy by its description with its small marks, a
/// plugin's tools, what happens when one is used. Off the main thread.
struct PolicyCards {
    typealias M = CardListMetrics
    let words: PolicyWords
    private let width: CGFloat, height: CGFloat, scale: CGFloat, displayScale: CGFloat, dark: Bool
    private(set) var items: [CardItem] = []

    init<Value>(_ input: PolicyCardsInput<Value>) {
        words = input.words
        (width, height, scale, displayScale, dark) = (input.width, input.height, input.scale, input.displayScale, input.dark)
    }

    /// What the server answered, or nil once a note has said why there is
    /// nothing: still loading, a failure, a refusal, or `missing`.
    mutating func value<Value>(_ input: PolicyCardsInput<Value>, missing: String) -> Value? {
        guard width > 0 else { return nil }
        switch input.state.value {
        case .value(let value): return value
        case .forbidden: page("forbidden", words.forbidden, scene: .owl)
        case .toolsUnavailable: page("toolsUnavailable", words.toolsUnavailable, scene: .owl)
        case nil where !input.state.loaded: page("loading", words.loading, scene: .snail)
        case nil: page("failed", input.state.unavailable ? missing : words.failed, scene: .owl)
        }
        return nil
    }

    /// A note in place of the whole page.
    mutating func page(_ id: String, _ text: String, scene: StateScene) {
        items.append(CardItems.note("policies:note:\(id)", text, scene: scene, fill: height, width: width, maxWidth: .greatestFiniteMagnitude, scale: scale, dark: dark, displayScale: displayScale))
    }

    /// A quiet line under a heading, in place of its rows.
    mutating func note(_ id: String, _ text: String) {
        items.append(CardItems.note("policies:note:\(id)", text, padding: 12, width: width, maxWidth: .greatestFiniteMagnitude, scale: scale, dark: dark, displayScale: displayScale))
    }

    mutating func heading(_ id: String, _ text: String) {
        items.append(CardItems.heading("policies:heading:\(id)", text, width: width, maxWidth: .greatestFiniteMagnitude, afterCard: !items.isEmpty, dark: dark, displayScale: displayScale))
    }

    private typealias Badge = (text: String, ink: ColorToken, fill: ColorToken)

    /// A policy's own marks: that it denies, that it is off.
    private func badges(_ policy: AccessPolicy) -> [Badge] {
        (policy.denies ? [(words.deny, Palette.tileRed, Palette.tileRedFill)] : []) + (policy.enabled ? [] : [(words.off, Palette.settingsSecondary, Palette.tileNeutralFill)])
    }

    mutating func policies(_ policies: [AccessPolicy]) {
        for (policy, place) in zip(policies, CardPlace.run(policies.count)) { row(policy, badges: badges(policy), place: place) }
    }

    mutating func applying(_ policies: [ApplicablePolicies.Applying]) {
        for (applying, place) in zip(policies, CardPlace.run(policies.count)) {
            var badges = badges(applying.policy)
            if applying.effect == .onUse { badges.append((words.onUse, Palette.tileOrange, Palette.tileOrangeFill)) }
            if applying.appliesToYou == false { badges.append((words.notYou, Palette.settingsSecondary, Palette.tileNeutralFill)) }
            row(applying.policy, badges: badges, place: place)
        }
    }

    static func rowId(_ policy: AccessPolicy) -> String { "policy:\(policy.id)" }
    static func rowId(_ tool: ApplicablePolicies.Tool) -> String { "tool:\(tool.name)" }

    /// The description whole, the start of why the server ignores it (its
    /// page has it whole), then the marks (`HandbookRowLayout`, without its faces).
    private mutating func row(_ policy: AccessPolicy, badges: [Badge], place: CardPlace) {
        let titleFont = CardFont(.regular, M.titleSize, scale: scale)
        let small = CardFont(.regular, M.subtitleSize, scale: scale)
        let badgeFont = CardFont(.medium, HandbookRowMetrics.badgeSize, scale: scale)
        // Never a blank row: a policy without a description goes by its ID.
        let title = policy.description.isEmpty ? policy.id : policy.description
        let reason = policy.ignoredReason ?? ""
        let layout = HandbookRowLayout(
            width: width, place: place, title: CardText.measurable(title, font: titleFont, maxLines: 0, scale: displayScale), titleLine: CardText.line(titleFont, scale: displayScale),
            description: reason.isEmpty ? nil : CardText.measurable(reason, font: small, maxLines: 2, scale: displayScale),
            badges: badges.map { CardText.measure($0.text, font: badgeFont, width: width, maxLines: 1, scale: displayScale) }, faces: 0, pending: false,
            hairline: 1 / max(1, displayScale), scale: displayScale
        )
        var drawing = CardDrawing(dark: dark, displayScale: displayScale)
        drawing.text(title, titleFont, policy.enabled ? Palette.text : Palette.settingsSecondary, layout.title, wraps: true)
        if let frame = layout.description { drawing.text(reason, small, Palette.settingsSecondary, frame, wraps: true) }
        for ((badge, pill), text) in zip(zip(badges, layout.badges), layout.badgeTexts) {
            drawing.marks.append(.tile(pill, radius: pill.height / 2, badge.fill))
            drawing.text(badge.text, badgeFont, badge.ink, text)
        }
        drawing.rule(layout.separator)
        var card = CardItem(id: Self.rowId(policy), kind: .row, size: layout.size, card: layout.card, place: place, drawing: drawing, opens: true)
        card.accessibilityLabel = title
        card.accessibilityValue = (badges.map(\.text) + [reason]).filter { !$0.isEmpty }.joined(separator: ", ")
        items.append(card)
    }

    mutating func tools(_ tools: [ApplicablePolicies.Tool]) {
        for (tool, place) in zip(tools, CardPlace.run(tools.count)) {
            card(Self.rowId(tool), tool.name, font: CardFont(.regular, M.titleSize - 1, scale: scale, mono: true), trailing: tool.kind, ink: Palette.settingsSecondary, place: place, opens: true)
        }
    }

    mutating func outcomes(_ outcomes: [ApplicablePolicies.Outcome]) {
        for (outcome, place) in zip(outcomes, CardPlace.run(outcomes.count)) {
            let (word, ink) = said(outcome.status)
            card("outcome:\(outcome.id)", outcome.label, font: CardFont(.regular, M.titleSize, scale: scale), detail: outcome.message, trailing: word, ink: ink, place: place, opens: false)
        }
    }

    private func said(_ verdict: ApplicablePolicies.Verdict) -> (String, ColorToken) {
        switch verdict {
        case .allowed: (words.allowed, Palette.tileGreen)
        case .denied: (words.denied, Palette.tileRed)
        case .onUse: (words.onUse, Palette.tileOrange)
        case .other(let word): (word, Palette.settingsSecondary)
        }
    }

    private mutating func card(_ id: String, _ title: String, font: CardFont, detail: String? = nil, trailing: String?, ink: ColorToken, place: CardPlace, opens: Bool) {
        let small = CardFont(.regular, M.subtitleSize, scale: scale)
        let trailingFont = CardFont(.medium, M.subtitleSize + 1, scale: scale)
        let layout = CardRowLayout(
            width: width, place: place, title: CardText.measurable(title, font: font, maxLines: 0, scale: displayScale),
            subtitle: detail.map { CardText.measurable($0, font: small, maxLines: 0, scale: displayScale) },
            trailing: trailing.map { CardText.measure($0, font: trailingFont, width: width / 2, maxLines: 1, scale: displayScale) },
            titleLine: CardText.line(font, scale: displayScale), hairline: 1 / max(1, displayScale), scale: displayScale
        )
        var drawing = CardDrawing(dark: dark, displayScale: displayScale)
        drawing.text(title, font, Palette.text, layout.title, wraps: true)
        if let detail, let frame = layout.subtitle { drawing.text(detail, small, Palette.settingsSecondary, frame, wraps: true) }
        if let trailing, let frame = layout.trailing { drawing.text(trailing, trailingFont, ink, frame) }
        drawing.rule(layout.separator)
        var card = CardItem(id: id, kind: .row, size: layout.size, card: layout.card, place: place, drawing: drawing, opens: opens)
        card.accessibilityLabel = title
        card.accessibilityValue = [trailing, detail].compactMap { $0 }.joined(separator: ", ")
        items.append(card)
    }
}

/// A page of policy cards that follows one read of the server
/// (`ServerResource`): laid out off the main thread, a change touching
/// only the rows it changed, never refreshed by hand. A page says what its
/// rows are (`rows`) and what a tap opens (`open`).
class PolicyCardsViewController<Value: PolicyDocumentRead>: UIViewController {
    typealias Answer = PolicyAnswer<Value>
    typealias Rows = @Sendable (PolicyCardsInput<Value>) -> [CardItem]

    let session: Session
    let list = CardListView()
    /// What the rows on screen show.
    private(set) var shown: Value?
    /// The server, or what was kept of it, has said something.
    private(set) var answered = false
    /// Set before the page loads, for one with a search field.
    var searchController: UISearchController?
    private let resource: ServerResource<Answer>
    private let rows: Rows
    private var pipeline: ApplyPipeline<PolicyCardsInput<Value>, Applied, Output>?
    private var following: Task<Void, Never>?
    private var headerWatch: Watch?
    private var retrying: Task<Void, Never>?
    private let name: String

    struct Applied: Sendable {
        var items: [String: CardItem] = [:]
        var order: [String] = []
        var counter: UInt64 = 0
        var value: Value?
    }

    struct Output: Sendable {
        var items: [CardItem]
        var value: Value?
        /// The read failed for now, and no event will say when it wouldn't.
        var retries: Bool
        var answered: Bool
        var width: CGFloat
        var replan: @Sendable (CGFloat) -> [CardItem]
    }

    init(session: Session, title: String, resource: ServerResource<Answer>, rows: @escaping Rows) {
        self.session = session
        self.resource = resource
        self.rows = rows
        name = title
        super.init(nibName: nil, bundle: nil)
        self.title = title
        navigationItem.largeTitleDisplayMode = .never
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    // Not `isolated deinit` (see `Watch`).
    deinit {
        following?.cancel()
        retrying?.cancel()
        pipeline?.cancel()
        let resource = resource
        Task { await resource.stop() }
    }

    /// Opens the row `id`, as a tap on it does.
    func open(_ id: String) {}

    /// What the server answered just showed, or changed.
    func showed() {}

    func openPolicy(_ policy: AccessPolicy, categories: [PolicyCategory]) {
        navigationController?.pushViewController(PolicyViewController(session: session, page: PolicyPage(policy: policy, categories: categories)), animated: true)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        followsTextSize()
        view.backgroundColor = UIColor(Palette.groupedGround)
        view.addSubview(list)
        HeaderBar.edge(list.edge, in: self)
        list.onSelect = { [weak self] id in self?.open(id) }
        let rows = rows
        let pipeline = ApplyPipeline<PolicyCardsInput<Value>, Applied, Output>(
            input: moved(PolicyCardsInput()), state: Applied(),
            derive: { input, applied in Self.derive(input, applied: applied, rows: rows) },
            apply: { [weak self] output in self?.show(output) ?? false }
        )
        self.pipeline = pipeline
        let resource = resource
        following = Task { [weak pipeline] in
            let states = await resource.states()
            pipeline?.follow(ifChanged: states) { input, state in
                guard input.state != state else { return false }
                input.state = state
                return true
            }
            await resource.start()
        }
        registerForTraitChanges(UIView.textSizeTraits + [UITraitUserInterfaceStyle.self, ThemeTrait.self, UITraitDisplayScale.self]) { (self: Self, _: UITraitCollection) in
            self.updateInput()
        }
        headerWatch = session.watchHeader { [weak self] state in
            guard let self else { return }
            navigationItem.title = Strings.HeaderStatus.title(state) ?? name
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

    /// `input` with what the screen decides as it is now.
    private func moved(_ input: PolicyCardsInput<Value>) -> PolicyCardsInput<Value> {
        var input = input
        input.words = .current
        input.query = searchController?.searchBar.text ?? ""
        input.width = list.contentWidth
        input.height = max(0, list.bounds.height - list.contentInsets.top - list.contentInsets.bottom)
        input.scale = traitCollection.textEnvironment?.scale.multiplier ?? 1
        input.displayScale = traitCollection.displayScale > 0 ? traitCollection.displayScale : 2
        input.dark = traitCollection.userInterfaceStyle == .dark
        input.theme = traitCollection.theme
        return input
    }

    func updateInput() {
        let next = moved(PolicyCardsInput())
        pipeline?.update { input in
            let state = input.state
            input = next
            input.state = state
        }
    }

    nonisolated private static func derive(_ input: PolicyCardsInput<Value>, applied: Applied, rows: @escaping Rows) -> (output: Output, state: Applied)? {
        guard input.width > 0 else { return nil }
        var counter = applied.counter
        let items = CardItems.revise(rows(input), previous: applied.items, counter: &counter)
        let order = items.map(\.id)
        let value = input.state.value?.value
        guard order != applied.order || value != applied.value || !items.allSatisfy({ applied.items[$0.id]?.revision == $0.revision }) else { return nil }
        let state = Applied(items: Dictionary(items.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first }), order: order, counter: counter, value: value)
        let retries = switch input.state.value {
        case .toolsUnavailable: true
        case nil: input.state.failed
        case .value, .forbidden: false
        }
        return (Output(items: items, value: value, retries: retries, answered: input.state.loaded, width: input.width, replan: { width in
            var input = input
            input.width = width
            return rows(input)
        }), state)
    }

    private func show(_ output: Output) -> Bool {
        guard output.width == list.contentWidth else { return false }
        shown = output.value
        answered = output.answered
        list.apply(output.items, animated: true, replan: output.replan)
        retry(output.retries)
        showed()
        return true
    }

    /// Reads again after a while, and again after longer ones, for as long as it fails.
    private func retry(_ retries: Bool) {
        guard retries else {
            retrying?.cancel()
            retrying = nil
            return
        }
        guard retrying == nil else { return }
        let resource = resource
        retrying = Task {
            var wait = Duration.seconds(5)
            while !Task.isCancelled {
                try? await Task.sleep(for: wait)
                guard !Task.isCancelled else { return }
                await resource.refresh()
                wait = min(wait * 2, .seconds(60))
            }
        }
    }
}
#endif
