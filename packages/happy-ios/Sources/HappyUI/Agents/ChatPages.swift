#if canImport(UIKit)
import HappyCore
import HappyIcons
import HappyLayout
import UIKit

/// The pages of an agent chat on a phone, desktop's chat and the views of
/// its side panel side by side: the transcript, what the agent is doing,
/// its workspace's changes, and the pages it opened on its computer. A
/// swipe moves between them and the tab bar under the composer names
/// them; the composer stays on every page and always sends to the chat.
enum ChatPage: Int, CaseIterable {
    case chat, activity, changes, browser

    var title: String {
        switch self {
        case .chat: Strings.ChatPages.chat
        case .activity: Strings.ChatPages.activity
        case .changes: Strings.WorkspaceChanges.changes
        case .browser: Strings.ChatPages.browser
        }
    }

    var icon: Icon {
        switch self {
        case .chat: .ionicons("chatbubble-outline")
        case .activity: .ionicons("pulse-outline")
        case .changes: .ionicons("git-compare-outline")
        case .browser: .ionicons("globe-outline")
        }
    }
}

/// The pages side by side, one screen each. Its pan waits for the edge's
/// swipe back, so the edge always goes back; elsewhere a sideways swipe
/// turns the page, and on the first page one to the right is iOS's back.
final class ChatPagerView: UIScrollView, UIScrollViewDelegate {
    /// The page nearest the offset changed, while the finger moves too.
    var onPage: ((Int) -> Void)?
    var onScroll: (() -> Void)?
    private(set) var page = 0
    var count = 1

    override init(frame: CGRect) {
        super.init(frame: frame)
        isPagingEnabled = true
        bounces = false
        showsHorizontalScrollIndicator = false
        showsVerticalScrollIndicator = false
        contentInsetAdjustmentBehavior = .never
        scrollsToTop = false
        delegate = self
        accessibilityIdentifier = "chat-pages"
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// Only a sideways swipe turns the page, so the transcript's own pan
    /// (which waits for this one) scrolls at once; on the first page a
    /// swipe to the right is iOS's back, never the pager's.
    override func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
        guard gesture === panGestureRecognizer else { return super.gestureRecognizerShouldBegin(gesture) }
        let velocity = panGestureRecognizer.velocity(in: self)
        guard abs(velocity.x) > abs(velocity.y) else { return false }
        let leading = effectiveUserInterfaceLayoutDirection == .rightToLeft ? -velocity.x : velocity.x
        if contentOffset.x <= 0, leading > 0 { return false }
        return super.gestureRecognizerShouldBegin(gesture)
    }

    /// At rest on the first page it moves nothing sideways, as far as
    /// iOS's back is concerned.
    var restsOnFirstPage: Bool { contentOffset.x <= 0 && !isDragging && !isDecelerating }

    func show(_ page: Int, animated: Bool) {
        let x = ChatPagesLayout.offset(page: page, width: bounds.width)
        setContentOffset(CGPoint(x: x, y: 0), animated: animated)
        settle(page)
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        onScroll?()
        settle(ChatPagesLayout.page(offset: contentOffset.x, width: bounds.width, count: count))
    }

    private func settle(_ next: Int) {
        guard next != page else { return }
        page = next
        onPage?(next)
    }
}

/// The tabs under the composer: a small glass capsule of icons, no
/// titles, the shown page's on a pill, as a tab bar has it; a dot on the
/// chat's while replies wait. The keyboard covers it.
final class ChatPagesTabBar: UIView {
    var onPick: ((ChatPage) -> Void)?
    private(set) var pages: [ChatPage] = []
    /// The card's column in the bar, which the capsule takes.
    var column: (x: CGFloat, width: CGFloat) = (0, 0) {
        didSet { if column != oldValue { setNeedsLayout() } }
    }
    private let glass = GlassCapsuleView(interactive: true, tinted: false)
    private let pill = UIView()
    private var buttons: [UIButton] = []
    private let dot = UIView()
    private var selected = ChatPage.chat
    private var unread = 0

    override init(frame: CGRect) {
        super.init(frame: frame)
        accessibilityIdentifier = "chat-tabs"
        addSubview(glass)
        pill.backgroundColor = UIColor(Palette.text).withAlphaComponent(0.08)
        pill.isUserInteractionEnabled = false
        glass.contentView.addSubview(pill)
        dot.backgroundColor = UIColor(Palette.textDestructive)
        dot.isUserInteractionEnabled = false
        dot.isHidden = true
        glass.contentView.addSubview(dot)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// Its height from the screen's foot.
    func height(safeBottom: CGFloat) -> CGFloat {
        ChatPagesTabsLayout.height(safeBottom: safeBottom)
    }

    func show(_ pages: [ChatPage]) {
        guard pages != self.pages else { return }
        self.pages = pages
        buttons.forEach { $0.removeFromSuperview() }
        buttons = pages.map { page in
            let button = UIButton(type: .system)
            button.setImage(.icon(page.icon, size: 20), for: .normal)
            button.accessibilityLabel = page.title
            button.accessibilityIdentifier = "chat-tab-\(page)"
            button.addAction(UIAction { [weak self] _ in self?.onPick?(page) }, for: .touchUpInside)
            glass.contentView.insertSubview(button, belowSubview: dot)
            return button
        }
        apply()
        setNeedsLayout()
    }

    func select(_ page: ChatPage) {
        guard page != selected else { return }
        selected = page
        apply()
        UIView.animate(withDuration: 0.3, delay: 0, usingSpringWithDamping: 0.85, initialSpringVelocity: 0, options: [.beginFromCurrentState, .allowUserInteraction]) {
            self.layoutIfNeeded()
        }
    }

    func setUnread(_ count: Int) {
        unread = count
        apply()
    }

    private func apply() {
        for (page, button) in zip(pages, buttons) {
            button.tintColor = UIColor(page == selected ? Palette.text : Palette.textSecondary)
            button.accessibilityTraits = page == selected ? [.button, .selected] : .button
        }
        dot.isHidden = unread == 0
        buttons.first?.accessibilityValue = unread > 0 ? Strings.ChatPages.new(unread) : nil
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = ChatPagesTabsLayout(column: column, count: buttons.count, safeBottom: 0)
        glass.frame = layout.capsule
        for (button, frame) in zip(buttons, layout.buttons) { button.frame = frame }
        if let index = pages.firstIndex(of: selected), layout.buttons.indices.contains(index) {
            pill.frame = layout.buttons[index]
            pill.layer.cornerRadius = pill.frame.height / 2
        }
        if let first = layout.buttons.first {
            dot.frame = ChatPagesTabsLayout.dot(button: first)
            dot.layer.cornerRadius = dot.frame.height / 2
        }
    }
}

/// Over the composer while the chat is swiped away and replies came
/// since: the first line of the latest, and how many. What the agent is
/// at is the header's alone. A tap goes back to the chat.
final class ChatAwayStrip: UIControl {
    /// The composer's glass, untinted, as the card and the tabs have it.
    private let glass = GlassCapsuleView(interactive: true, tinted: false)
    private let line = UILabel()
    private let count = UILabel()
    private(set) var unread = 0

    override init(frame: CGRect) {
        super.init(frame: frame)
        glass.isUserInteractionEnabled = false
        addSubview(glass)
        for label in [line, count] {
            label.font = Fonts.ui(.regular, size: WorkingLayout.Metrics.fontSize)
            label.isUserInteractionEnabled = false
            glass.contentView.addSubview(label)
        }
        line.textColor = UIColor(Palette.text)
        count.textColor = UIColor(Palette.textLink)
        count.textAlignment = .right
        accessibilityIdentifier = "chat-away"
        isAccessibilityElement = true
        accessibilityTraits = .button
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// Anything to say: replies not read.
    var says: Bool { unread > 0 }

    func show(unread: Int, last: String?) {
        self.unread = unread
        line.text = last ?? Strings.ChatPages.backToChat
        count.text = unread > 0 ? Strings.ChatPages.new(unread) : nil
        accessibilityLabel = [line.text, count.text].compactMap { $0 }.joined(separator: ", ")
        setNeedsLayout()
    }

    /// The count's own width, nil without one.
    var countWidth: CGFloat? {
        guard let text = count.text, !text.isEmpty else { return nil }
        return ceil(count.sizeThatFits(CGSize(width: CGFloat.greatestFiniteMagnitude, height: 0)).width)
    }

    func place(_ layout: ChatAwayStripLayout) {
        if frame != layout.frame { frame = layout.frame }
        glass.frame = bounds
        line.frame = layout.text
        count.isHidden = layout.count == nil
        if let frame = layout.count { count.frame = frame }
    }

    override var isHighlighted: Bool {
        didSet { alpha = isHighlighted ? 0.6 : 1 }
    }
}

/// What the agent is doing, desktop's side-panel Activity for one chat:
/// what it is at now and the subtasks it started, then the steps of its
/// turns, newest first. A step opens its tool's screen.
final class ChatActivityViewController: UITableViewController {
    struct Step: Equatable {
        var id: String
        var title: String
        var detail: String?
        var icon: Icon
        var running: Bool
        var failed: Bool
    }

    var onOpen: ((String) -> Void)?
    private var now: [(title: String, detail: String?)] = []
    private var subtasks: [String] = []
    private var steps: [Step] = []
    private var shown: (ChatSnapshot.Shown)?

    init() { super.init(style: .insetGrouped) }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        tableView.accessibilityIdentifier = "chat-activity"
        tableView.register(UITableViewCell.self, forCellReuseIdentifier: "row")
        tableView.backgroundColor = UIColor(Palette.groupedBackground)
        // Its cards keep the composer's sides (`ChatScreenLayout.Metrics.paddingH`).
        tableView.cellLayoutMarginsFollowReadableWidth = false
        tableView.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 0, leading: ChatScreenLayout.Metrics.paddingH, bottom: 0, trailing: ChatScreenLayout.Metrics.paddingH)
        viewRespectsSystemMinimumLayoutMargins = false
    }

    /// The chat as it is now; only what this page draws is compared.
    func show(_ chat: ChatSnapshot) {
        let next = ChatSnapshot.Shown(chat)
        guard next != shown else { return }
        shown = next
        now = chat.activity.map { [(Strings.HeaderStatus.text(.online, activity: $0, loaded: true).capitalizedFirst, nil)] } ?? []
        subtasks = chat.subagentTitles.values.sorted()
        steps = next.steps
        guard isViewLoaded else { return }
        tableView.reloadData()
        applyEmpty()
    }

    private enum Section { case now, subtasks, steps }
    private var sections: [Section] {
        (now.isEmpty ? [] : [.now]) + (subtasks.isEmpty ? [] : [.subtasks]) + (steps.isEmpty ? [] : [.steps])
    }

    private func applyEmpty() {
        guard sections.isEmpty else { return contentUnavailableConfiguration = nil }
        var empty = UIContentUnavailableConfiguration.empty()
        empty.image = .icon(ChatPage.activity.icon, size: 40)
        empty.text = Strings.ChatPages.nothingYet
        empty.secondaryText = Strings.ChatPages.activityHint
        contentUnavailableConfiguration = empty
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        applyEmpty()
    }

    override func numberOfSections(in tableView: UITableView) -> Int { sections.count }

    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        switch sections[section] {
        case .now: now.count
        case .subtasks: subtasks.count
        case .steps: steps.count
        }
    }

    override func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? {
        switch sections[section] {
        case .now: Strings.ChatPages.now
        case .subtasks: Strings.ChatPages.subtasks
        case .steps: Strings.ChatPages.steps
        }
    }

    override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "row", for: indexPath)
        var content = UIListContentConfiguration.subtitleCell()
        content.secondaryTextProperties.color = UIColor(Palette.textSecondary)
        content.imageProperties.tintColor = UIColor(Palette.textSecondary)
        cell.accessoryView = nil
        cell.selectionStyle = .none
        switch sections[indexPath.section] {
        case .now:
            content.text = now[indexPath.row].title
            content.image = .icon(.ionicons("flash-outline"), size: 20)
            cell.accessoryView = Self.spinner()
        case .subtasks:
            content.text = subtasks[indexPath.row]
            content.image = .icon(.ionicons("git-branch-outline"), size: 20)
        case .steps:
            let step = steps[indexPath.row]
            content.text = step.title
            content.textProperties.numberOfLines = 1
            content.secondaryText = step.detail
            content.image = .icon(step.icon, size: 20)
            if step.failed { content.imageProperties.tintColor = UIColor(Palette.textDestructive) }
            if step.running { cell.accessoryView = Self.spinner() }
            cell.selectionStyle = .default
        }
        cell.contentConfiguration = content
        return cell
    }

    override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        guard sections[indexPath.section] == .steps else { return }
        onOpen?(steps[indexPath.row].id)
    }

    private static func spinner() -> UIView {
        let spinner = UIActivityIndicatorView(style: .medium)
        spinner.startAnimating()
        return spinner
    }
}

extension ChatSnapshot {
    /// What the activity page draws of a chat: its working line, subtasks
    /// and the last steps, so a streamed token or a draft redraws nothing.
    struct Shown: Equatable {
        var activity: Activity?
        var subtasks: [String: String]
        var steps: [ChatActivityViewController.Step]

        static let limit = 60

        init(_ chat: ChatSnapshot) {
            activity = chat.activity
            subtasks = chat.subagentTitles
            var steps: [ChatActivityViewController.Step] = []
            for item in chat.items.reversed() where steps.count < Self.limit {
                guard case .tool(let tool) = item.role else { continue }
                let words = ToolWords(tool)
                let counts = [words.added.map { "+\(ToolWords.compact($0))" }, words.deleted.map { "\u{2212}\(ToolWords.compact($0))" }].compactMap { $0 }
                steps.append(.init(
                    id: item.id,
                    title: [words.verb, words.subject].filter { !$0.isEmpty }.joined(separator: " "),
                    detail: counts.isEmpty ? nil : counts.joined(separator: " "),
                    icon: words.glyph, running: tool.running && chat.working, failed: tool.failed
                ))
            }
            self.steps = steps
        }
    }
}

/// The browser's page before the agent opened anything on its computer:
/// what will show here.
final class ChatBrowserPlaceholderViewController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(Palette.groupedBackground)
        var empty = UIContentUnavailableConfiguration.empty()
        empty.image = .icon(ChatPage.browser.icon, size: 40)
        empty.text = Strings.ChatPages.noPage
        empty.secondaryText = Strings.ChatPages.browserHint
        contentUnavailableConfiguration = empty
    }
}

private extension String {
    var capitalizedFirst: String { prefix(1).uppercased() + dropFirst() }
}
#endif
