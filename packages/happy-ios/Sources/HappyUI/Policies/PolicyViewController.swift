#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// One access policy, read-only: its description, its category, whether it
/// allows or denies and is on, who changed it last and when. What decides
/// is the server's own JSON, folded behind "Show JSON" and then shown as
/// it is, to select and copy; a server that sends none has no such row.
/// Read again whenever the policies change.
final class PolicyViewController: UIViewController {
    private let session: Session
    private var page: PolicyPage
    private let resource: ServerResource<PolicyAnswer<PolicyPage>>
    private var following: Task<Void, Never>?
    private var users: [String: TeamUser] = [:]

    private let scroll = UIScrollView()
    private let notice = UILabel()
    private let descriptionCard = PolicyViewController.card()
    private let descriptionLabel = UILabel()
    private let factsCard = PolicyViewController.card()
    private var facts: [(label: UILabel, value: UILabel, separator: UIView)] = []
    private let jsonCard = PolicyViewController.card()
    private let toggle = PolicyActionRow(chevron: true)
    private let copy = PolicyActionRow(chevron: false)
    private var rules: [UIView] = []
    /// TextKit 1, as its height is measured off the main thread (`CardText`).
    private lazy var json = makeJSONView()

    private(set) var showsJSON = false
    /// The JSON as text and its height, worked out off the main thread for `key`.
    private struct Prepared { var key: Key; var text: String; var height: CGFloat }
    private struct Key: Equatable { var document: JSONValue; var width: CGFloat; var font: CardFont; var scale: CGFloat }
    private var prepared: Prepared?
    private var preparing: (key: Key, task: Task<Void, Never>)?
    private var copied: Task<Void, Never>?

    /// What the page shows, for the tests.
    var shownNotice: String? { notice.text }
    var shownDescription: String? { descriptionLabel.text }
    var shownFacts: [[String]] { facts.map { [$0.label.text ?? "", $0.value.text ?? ""] } }
    var offersJSON: Bool { !toggle.isHidden }
    var shownJSON: String? { showsJSON && prepared != nil ? json.text : nil }

    init(session: Session, page: PolicyPage) {
        self.session = session
        self.page = page
        let (client, store) = (session.client, session.engine.spaces)
        let (id, ignored) = (page.policy.id, page.policy.ignoredReason != nil)
        // Not kept on the phone: the list it was opened from is.
        resource = ServerResource(fetch: { try await client.accessPolicy(id, ignored: ignored) }, decode: { PolicyAnswer.read($0) }, keep: { _ in }, kept: { nil },
                                  events: { await store.events(matching: PolicyList.events, onResume: true) })
        super.init(nibName: nil, bundle: nil)
        title = Strings.Policies.policy
        navigationItem.largeTitleDisplayMode = .never
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    // Not `isolated deinit` (see `Watch`).
    deinit {
        following?.cancel()
        preparing?.task.cancel()
        copied?.cancel()
        let resource = resource
        Task { await resource.stop() }
    }

    private static func card() -> UIView {
        let view = UIView()
        view.backgroundColor = UIColor(Palette.groupedCard)
        view.layer.cornerRadius = CardListMetrics.radius
        view.layer.cornerCurve = .continuous
        view.clipsToBounds = true
        return view
    }

    private func makeJSONView() -> UITextView {
        let view = UITextView(usingTextLayoutManager: false)
        view.isEditable = false
        view.isSelectable = true
        view.isScrollEnabled = false
        view.backgroundColor = .clear
        view.textContainerInset = .zero
        view.textContainer.lineFragmentPadding = 0
        view.layoutManager.allowsNonContiguousLayout = true
        view.dataDetectorTypes = []
        view.accessibilityIdentifier = "policy-json"
        return view
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        followsTextSize()
        view.accessibilityIdentifier = "policy"
        view.backgroundColor = UIColor(Palette.groupedGround)
        scroll.alwaysBounceVertical = true
        view.addSubview(scroll)
        notice.textColor = UIColor(Palette.settingsSecondary)
        descriptionLabel.textColor = UIColor(Palette.text)
        descriptionLabel.accessibilityIdentifier = "policy-description"
        for label in [notice, descriptionLabel] { label.numberOfLines = 0 }
        toggle.accessibilityIdentifier = "policy-json-toggle"
        toggle.addAction(UIAction { [weak self] _ in self?.setShowsJSON(!(self?.showsJSON ?? true)) }, for: .touchUpInside)
        copy.accessibilityIdentifier = "policy-json-copy"
        copy.addAction(UIAction { [weak self] _ in self?.copyJSON() }, for: .touchUpInside)
        for view in [notice, descriptionCard, descriptionLabel, factsCard, jsonCard, toggle, copy, json] as [UIView] { scroll.addSubview(view) }
        // The rows' press fill keeps to the card's round corners.
        for view in [toggle, copy] { jsonCard.addSubview(view) }
        render()
        let (resource, engine) = (resource, session.engine)
        following = Task { [weak self] in
            let users = await engine.keptTeammates()
            self?.named(users)
            let states = await resource.states()
            await resource.start()
            for await state in states {
                guard let self else { return }
                self.heard(state)
            }
        }
        registerForTraitChanges(UIView.textSizeTraits + [UITraitDisplayScale.self]) { (self: Self, _) in self.render() }
    }

    private func named(_ users: [String: TeamUser]) {
        self.users = users
        render()
    }

    private func heard(_ state: ServerResource<PolicyAnswer<PolicyPage>>.State) {
        typealias Text = Strings.Policies
        switch state.value {
        case .value(let read):
            page = PolicyPage(policy: read.policy, categories: read.categories.isEmpty ? page.categories : read.categories)
            notice.text = nil
        // What it was opened with stays, but is said to be gone.
        case .forbidden: notice.text = Text.forbidden
        case .toolsUnavailable: notice.text = nil
        case nil: notice.text = state.unavailable ? Text.gone : nil
        }
        render()
    }

    // MARK: JSON

    func setShowsJSON(_ shows: Bool) {
        guard shows != showsJSON else { return }
        showsJSON = shows
        Haptics.play(.pick)
        render()
    }

    private func copyJSON() {
        guard let prepared else { return }
        UIPasteboard.general.string = prepared.text
        Haptics.play(.pick)
        UIAccessibility.post(notification: .announcement, argument: Strings.Common.copied)
        copy.title.text = Strings.Common.copied
        copied?.cancel()
        copied = Task { [weak self] in
            try? await Task.sleep(for: .seconds(1.5))
            guard !Task.isCancelled else { return }
            self?.copy.title.text = Strings.Policies.copyJSON
        }
    }

    /// Writes the JSON out and measures it off the main thread, once for
    /// a document, a width and a text size.
    private func prepare(width: CGFloat) {
        guard showsJSON, width > 0, let document = page.policy.document else { return }
        let scale = max(1, traitCollection.displayScale)
        let font = CardFont(.regular, PolicyPageMetrics.jsonSize, scale: textScale, mono: true)
        let key = Key(document: document, width: width, font: font, scale: scale)
        guard prepared?.key != key, preparing?.key != key else { return }
        preparing?.task.cancel()
        let policy = page.policy
        preparing = (key, Task { [weak self] in
            let made = await Task.detached(priority: .userInitiated) { () -> Prepared in
                let text = policy.json ?? ""
                return Prepared(key: key, text: text, height: CardText.measure(text, font: font, width: width, maxLines: 0, scale: scale).height)
            }.value
            guard !Task.isCancelled, let self else { return }
            preparing = nil
            prepared = made
            json.attributedText = NSAttributedString(string: made.text, attributes: CardText.attributes(font, color: UIColor(Palette.text), wraps: true))
            view.setNeedsLayout()
        })
    }

    // MARK: Drawing

    private var textScale: CGFloat { traitCollection.textEnvironment?.scale.multiplier ?? 1 }

    private func render() {
        guard isViewLoaded else { return }
        typealias Text = Strings.Policies
        typealias M = CardListMetrics
        let policy = page.policy
        func font(_ size: CGFloat) -> UIFont { CardFont(.regular, size, scale: textScale).font }
        notice.font = font(M.noteSize)
        descriptionLabel.font = font(PolicyPageMetrics.descriptionSize)
        descriptionLabel.text = policy.description.isEmpty ? policy.id : policy.description
        var shown: [(String, String)] = []
        if let reason = policy.ignoredReason, !reason.isEmpty { shown.append((Text.ignoredWhy, reason)) }
        if !policy.category.isEmpty { shown.append((Text.category, page.category)) }
        let mode = policy.mode.map { $0 == "allow" ? Text.allow : $0 == "deny" ? Text.deny : $0 }
        // One the server ignores decides nothing, on or off.
        if policy.ignoredReason == nil { shown.append((Text.state, [mode, policy.enabled ? Text.on : Text.off].compactMap { $0 }.joined(separator: " · "))) }
        let changed = [author(policy.updatedBy), policy.updatedAt.map(Text.when)].compactMap { $0 }
        if !changed.isEmpty { shown.append((Text.changed, changed.joined(separator: "\n"))) }
        while facts.count < shown.count {
            let fact = (label: UILabel(), value: UILabel(), separator: UIView())
            fact.label.textColor = UIColor(Palette.settingsSecondary)
            fact.value.textColor = UIColor(Palette.text)
            for label in [fact.label, fact.value] { label.numberOfLines = 0 }
            fact.separator.backgroundColor = UIColor(Palette.groupedSeparator)
            for view in [fact.label, fact.value, fact.separator] as [UIView] { scroll.addSubview(view) }
            facts.append(fact)
        }
        while facts.count > shown.count { let fact = facts.removeLast(); for view in [fact.label, fact.value, fact.separator] as [UIView] { view.removeFromSuperview() } }
        for (fact, words) in zip(facts, shown) {
            fact.label.font = font(M.subtitleSize)
            fact.value.font = font(M.titleSize)
            fact.label.text = words.0
            fact.value.text = words.1
        }
        for row in [toggle, copy] { row.title.font = font(M.titleSize) }
        toggle.title.text = showsJSON ? Text.hideJSON : Text.showJSON
        toggle.chevronTurned = showsJSON
        if copied == nil || copied?.isCancelled == true || copy.title.text == nil { copy.title.text = Text.copyJSON }
        view.setNeedsLayout()
    }

    /// Who made the change, as the team knows them; an agent is said to be
    /// one, with whom it worked for.
    private func author(_ author: AccessPolicy.Author?) -> String? {
        guard let author else { return nil }
        let name = author.userId.flatMap { users[$0]?.name }.flatMap { $0.isEmpty ? nil : $0 }
        guard author.agentId != nil else { return name }
        return name.map(Strings.Policies.agentFor) ?? Strings.Policies.anAgent
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        scroll.frame = view.bounds
        let width = scroll.readableColumn(width: view.bounds.width)
        prepare(width: PolicyPageLayout.textWidth(width))
        let hasJSON = page.policy.document != nil
        let opened = hasJSON && showsJSON && prepared != nil
        let layout = PolicyPageLayout(
            width: width, notice: notice.text == nil ? nil : .label(notice), description: .label(descriptionLabel),
            facts: facts.map { (label: .label($0.label), value: .label($0.value)) },
            json: hasJSON ? .init(toggle: .label(toggle.title), copy: .label(copy.title), textHeight: opened ? prepared?.height : nil) : nil,
            hairline: 1 / max(1, traitCollection.displayScale)
        )
        notice.frame = layout.notice ?? .zero
        descriptionCard.frame = layout.descriptionCard
        descriptionLabel.frame = layout.description
        factsCard.isHidden = layout.factsCard == nil
        factsCard.frame = layout.factsCard ?? .zero
        for (fact, frames) in zip(facts, layout.facts) {
            fact.label.frame = frames.label
            fact.value.frame = frames.value
            fact.separator.isHidden = frames.separator == nil
            fact.separator.frame = frames.separator ?? .zero
        }
        place(layout.json)
        scroll.contentSize = CGSize(width: width, height: layout.contentHeight)
    }

    private func place(_ frames: PolicyPageLayout.JSON?) {
        let card = frames?.card ?? .zero
        func local(_ rect: CGRect) -> CGRect { rect.offsetBy(dx: -card.minX, dy: -card.minY) }
        jsonCard.isHidden = frames == nil
        jsonCard.frame = card
        toggle.isHidden = frames == nil
        if let frames { toggle.place(local(frames.toggle), title: local(frames.toggleLabel), chevron: local(frames.chevron)) }
        copy.isHidden = frames?.copy == nil
        if let row = frames?.copy, let label = frames?.copyLabel { copy.place(local(row), title: local(label), chevron: nil) }
        json.isHidden = frames?.text == nil
        json.frame = frames?.text ?? .zero
        let separators = frames?.separators ?? []
        while rules.count < separators.count {
            let rule = UIView()
            rule.backgroundColor = UIColor(Palette.groupedSeparator)
            jsonCard.addSubview(rule)
            rules.append(rule)
        }
        for (index, rule) in rules.enumerated() {
            rule.isHidden = index >= separators.count
            if index < separators.count { rule.frame = local(separators[index]) }
        }
    }
}

/// A row of the JSON's card a finger takes: Show JSON with its chevron, Copy JSON.
private final class PolicyActionRow: UIControl {
    let title = UILabel()
    private let chevron: UIImageView?

    var chevronTurned = false {
        didSet {
            chevron?.image = Glyphs.image(chevronTurned ? "chevron-up" : "chevron-down", size: PolicyPageMetrics.chevron)
        }
    }

    init(chevron: Bool) {
        self.chevron = chevron ? UIImageView(image: Glyphs.image("chevron-down", size: PolicyPageMetrics.chevron)) : nil
        super.init(frame: .zero)
        title.textColor = UIColor(Palette.textLink)
        self.chevron?.tintColor = UIColor(Palette.settingsSecondary)
        self.chevron?.contentMode = .center
        for view in [title, self.chevron].compactMap({ $0 as UIView? }) {
            view.isUserInteractionEnabled = false
            addSubview(view)
        }
        isAccessibilityElement = true
        accessibilityTraits = .button
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override var accessibilityLabel: String? {
        get { title.text }
        set {}
    }

    override var isHighlighted: Bool {
        didSet { backgroundColor = isHighlighted ? UIColor(Palette.groupedCellHighlight) : nil }
    }

    /// All three in the card's space.
    func place(_ frame: CGRect, title words: CGRect, chevron mark: CGRect?) {
        self.frame = frame
        title.frame = words.offsetBy(dx: -frame.minX, dy: -frame.minY)
        if let mark { chevron?.frame = mark.offsetBy(dx: -frame.minX, dy: -frame.minY) }
    }
}
#endif
