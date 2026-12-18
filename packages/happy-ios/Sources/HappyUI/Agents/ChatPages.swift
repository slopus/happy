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
    /// All the pages' size; at rest on the chat it holds only the first.
    var pagesSize: CGSize = .zero {
        didSet { if pagesSize != oldValue { applySize() } }
    }
    /// At rest on the chat the pager scrolls nothing and holds nothing
    /// sideways, so the chat is any chat to iOS: its swipe back from
    /// anywhere works as it does everywhere else. Leaving it is `leave`'s.
    private(set) var locked = true
    /// The swipe off the chat, to the left only; the transcript's pans
    /// wait for it, and it waits for the edge's back.
    let leave = UIPanGestureRecognizer()
    private let leaveGate = ChatPagerLeaveGate()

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
        leave.addTarget(self, action: #selector(leaving(_:)))
        leaveGate.pager = self
        leave.delegate = leaveGate
        addGestureRecognizer(leave)
        applySize()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    private var leadingSign: CGFloat { effectiveUserInterfaceLayoutDirection == .rightToLeft ? -1 : 1 }

    /// Whether a swipe off the chat begins: at rest on it, sideways, to the left.
    fileprivate func leaves() -> Bool {
        guard locked else { return false }
        let velocity = leave.velocity(in: self)
        return abs(velocity.x) > abs(velocity.y) && -leadingSign * velocity.x > 0
    }

    override func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
        guard gesture === panGestureRecognizer else { return super.gestureRecognizerShouldBegin(gesture) }
        // Only a sideways swipe turns the page.
        let velocity = panGestureRecognizer.velocity(in: self)
        guard abs(velocity.x) > abs(velocity.y) else { return false }
        return super.gestureRecognizerShouldBegin(gesture)
    }

    /// The chat follows the finger off to the left; let go, it goes on to
    /// the next page or back, by where it was flung.
    @objc private func leaving(_ pan: UIPanGestureRecognizer) {
        let width = bounds.width
        switch pan.state {
        case .began:
            unlock()
        case .changed:
            contentOffset.x = min(width, max(0, -leadingSign * pan.translation(in: self).x))
        case .ended, .cancelled, .failed:
            let velocity = -leadingSign * pan.velocity(in: self).x
            let projected = contentOffset.x + velocity * 0.2
            show(pan.state == .ended && projected > width / 2 ? 1 : 0, animated: true)
        default:
            break
        }
    }

    private func unlock() {
        guard locked else { return }
        locked = false
        applySize()
    }

    /// Back at rest on the chat: locked again.
    private func lockIfHome() {
        guard !locked, contentOffset.x <= 0.5, !isDragging, !isDecelerating, leave.state != .changed else { return }
        locked = true
        applySize()
    }

    private func applySize() {
        let size = locked ? CGSize(width: bounds.width, height: pagesSize.height) : pagesSize
        if contentSize != size { contentSize = size }
        isScrollEnabled = !locked
        if locked, contentOffset.x != 0 { contentOffset.x = 0 }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        if locked { applySize() }
    }

    func show(_ page: Int, animated: Bool) {
        if page > 0 { unlock() }
        let x = ChatPagesLayout.offset(page: page, width: bounds.width)
        if abs(contentOffset.x - x) < 0.5 || !animated {
            contentOffset = CGPoint(x: x, y: 0)
            settle(page)
            lockIfHome()
            return
        }
        setContentOffset(CGPoint(x: x, y: 0), animated: true)
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        onScroll?()
        settle(ChatPagesLayout.page(offset: contentOffset.x, width: bounds.width, count: count))
    }

    func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) { lockIfHome() }
    func scrollViewDidEndScrollingAnimation(_ scrollView: UIScrollView) { lockIfHome() }
    func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) {
        if !decelerate { lockIfHome() }
    }

    private func settle(_ next: Int) {
        guard next != page else { return }
        page = next
        onPage?(next)
    }
}

/// `ChatPagerView.leave`'s delegate: UIKit doesn't ask a scroll view
/// whether a recognizer of its own other than its pan begins.
private final class ChatPagerLeaveGate: NSObject, UIGestureRecognizerDelegate {
    weak var pager: ChatPagerView?

    func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
        pager?.leaves() ?? false
    }
}

/// The tabs under the composer: a small glass capsule of icons, no
/// titles. The pill under the shown page slides with the pages as they
/// move (`progress`), and each icon's ink with it, so a swipe or a tap
/// moves it smoothly from one icon to the next; a dot on the chat's while
/// replies wait. Icons, not buttons, so a tap doesn't flash one. The
/// keyboard covers it.
final class ChatPagesTabBar: UIView {
    var onPick: ((ChatPage) -> Void)?
    private(set) var pages: [ChatPage] = []
    /// The card's column in the bar, which the capsule takes.
    var column: (x: CGFloat, width: CGFloat) = (0, 0) {
        didSet { if column != oldValue { setNeedsLayout() } }
    }
    /// The pager's place, in pages.
    var progress: CGFloat = 0 {
        didSet { if progress != oldValue { place(); ink() } }
    }
    private let glass = GlassCapsuleView(interactive: false, tinted: false)
    private let pill = UIView()
    private var icons: [UIImageView] = []
    private let dot = UIView()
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
        addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(tapped(_:))))
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self]) { (self: Self, _) in self.ink() }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// Its height from the screen's foot.
    func height(safeBottom: CGFloat) -> CGFloat {
        ChatPagesTabsLayout.height(safeBottom: safeBottom)
    }

    private var layout: ChatPagesTabsLayout {
        ChatPagesTabsLayout(column: column, count: icons.count, safeBottom: 0)
    }

    func show(_ pages: [ChatPage]) {
        guard pages != self.pages else { return }
        self.pages = pages
        icons.forEach { $0.removeFromSuperview() }
        icons = pages.map { page in
            let icon = UIImageView(image: .icon(page.icon, size: 20))
            icon.contentMode = .center
            icon.isAccessibilityElement = true
            icon.accessibilityTraits = .button
            icon.accessibilityLabel = page.title
            icon.accessibilityIdentifier = "chat-tab-\(page)"
            glass.contentView.insertSubview(icon, belowSubview: dot)
            return icon
        }
        ink()
        setNeedsLayout()
    }

    func setUnread(_ count: Int) {
        unread = count
        dot.isHidden = unread == 0
        icons.first?.accessibilityValue = unread > 0 ? Strings.ChatPages.new(unread) : nil
    }

    @objc private func tapped(_ tap: UITapGestureRecognizer) {
        guard let index = layout.button(at: tap.location(in: self).x), pages.indices.contains(index) else { return }
        onPick?(pages[index])
    }

    /// Each icon's ink, between the quiet and the full by how near the pill is.
    private func ink() {
        let quiet = UIColor(Palette.textSecondary).resolvedColor(with: traitCollection)
        let full = UIColor(Palette.text).resolvedColor(with: traitCollection)
        let shown = Int(progress.rounded())
        for (index, icon) in icons.enumerated() {
            icon.tintColor = Self.mix(quiet, full, ChatPagesTabsLayout.emphasis(index: index, progress: progress))
            icon.accessibilityTraits = index == shown ? [.button, .selected] : .button
        }
    }

    private static func mix(_ from: UIColor, _ to: UIColor, _ amount: CGFloat) -> UIColor {
        var a = (r: CGFloat(0), g: CGFloat(0), b: CGFloat(0), a: CGFloat(0))
        var b = a
        from.getRed(&a.r, green: &a.g, blue: &a.b, alpha: &a.a)
        to.getRed(&b.r, green: &b.g, blue: &b.b, alpha: &b.a)
        return UIColor(red: a.r + (b.r - a.r) * amount, green: a.g + (b.g - a.g) * amount, blue: a.b + (b.b - a.b) * amount, alpha: a.a + (b.a - a.a) * amount)
    }

    private func place() {
        let layout = layout
        pill.frame = layout.pill(progress: progress)
        pill.layer.cornerRadius = pill.frame.height / 2
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = layout
        glass.frame = layout.capsule
        for (icon, frame) in zip(icons, layout.buttons) { icon.frame = frame }
        place()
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
    private let glass = GlassCapsuleView(interactive: false, tinted: false)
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
