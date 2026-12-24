#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// Settings › Usage on a server whose health says `memberActivity`, as
/// desktop's team calendar, simply: four numbers for today and this week,
/// then last month and this one as calendars, each day shaded by what it
/// came to. The bar's filter picks whose (everyone, or one person, where
/// the reader may see the team's) and what is counted (messages or
/// tokens); it is this page's own and forgotten when it closes.
///
/// Read from `GET /v0/usage/members` when it shows and every ten seconds
/// while it does, as desktop polls it. A failed read keeps what was shown.
final class TeamActivityViewController: UIViewController {
    private let source: any MemberActivitySource
    private let now: @MainActor () -> Date
    private let timeZone: TimeZone

    let scroll = UIScrollView()
    private let spinner = UIActivityIndicatorView(style: .medium)
    private let emptyTitle = UILabel()
    private let emptyBody = UILabel()
    private var titles: [UILabel] = []
    private var subtitles: [UILabel] = []
    private var cards: [UIView] = []
    let stats = ActivityStatsView()
    let months = [ActivityMonthView(), ActivityMonthView()]

    private(set) var read: MemberActivityRead?
    private var failure: String?
    /// Whose activity shows; nil is everyone.
    private(set) var selected: String?
    private(set) var metric: ActivityMetric = .messages
    private(set) var activity: HappyCore.TeamActivity?
    private var polling: Task<Void, Never>?
    private var reading = false

    init(source: any MemberActivitySource, timeZone: TimeZone = .current, now: @escaping @MainActor () -> Date = { Date() }) {
        self.source = source
        self.timeZone = timeZone
        self.now = now
        super.init(nibName: nil, bundle: nil)
        title = Strings.Usage.title
    }

    convenience init(session: Session) {
        self.init(source: LiveMemberActivity(client: session.client))
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    deinit { polling?.cancel() }

    /// Settings › Usage: each person's activity on a Happy Cloud server whose
    /// health says `memberActivity`, the accounts' usage anywhere else.
    static func openUsage(session: Session, from controller: UIViewController) {
        Task { @MainActor [weak controller] in
            let team = session.isCloud ? await session.client.servesMemberActivity() : false
            let page: UIViewController = team ? TeamActivityViewController(session: session) : UsageViewController(session: session)
            controller?.navigationController?.pushViewController(page, animated: true)
        }
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "team-activity"
        view.backgroundColor = UIColor(Palette.settingsGround)
        navigationItem.largeTitleDisplayMode = .never
        let filter = UIBarButtonItem(image: .icon(.ionicons("options-outline"), size: 22), menu: UIMenu(children: [
            UIDeferredMenuElement.uncached { [weak self] done in done(self?.filterMenu() ?? []) },
        ]))
        filter.accessibilityLabel = Strings.TeamActivity.filter
        navigationItem.rightBarButtonItem = filter
        scroll.alwaysBounceVertical = true
        view.addSubview(scroll)
        for _ in 0..<3 {
            let title = UILabel()
            title.font = UsageType.title
            title.accessibilityTraits = .header
            let subtitle = UILabel()
            subtitle.font = UsageType.subtitle
            let card = UIView()
            card.backgroundColor = UIColor(Palette.settingsCard)
            card.layer.cornerRadius = UsageMetrics.radius
            card.layer.cornerCurve = .continuous
            for subview in [title, subtitle, card] { scroll.addSubview(subview) }
            titles.append(title)
            subtitles.append(subtitle)
            cards.append(card)
        }
        cards[0].addSubview(stats)
        for (card, month) in zip(cards.dropFirst(), months) { card.addSubview(month) }
        emptyTitle.font = UsageType.emptyTitle
        emptyBody.font = UsageType.emptyBody
        emptyBody.numberOfLines = 0
        for label in [emptyTitle, emptyBody] {
            label.textAlignment = .center
            view.addSubview(label)
        }
        view.addSubview(spinner)
        applyColors()
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self]) { (self: Self, _) in self.applyColors() }
        show()
    }

    private func applyColors() {
        let text = UIColor(Palette.settingsText)
        let secondary = UIColor(Palette.settingsSecondary)
        titles.forEach { $0.textColor = text }
        subtitles.forEach { $0.textColor = secondary }
        emptyTitle.textColor = text
        emptyBody.textColor = secondary
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        load()
        guard polling == nil else { return }
        polling = Task { [weak self] in
            while (try? await Task.sleep(for: .seconds(10))) != nil { self?.load() }
        }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        polling?.cancel()
        polling = nil
    }

    // MARK: Reading

    /// One read at a time; a tick while one is out is skipped.
    func load() {
        guard !reading else { return }
        reading = true
        let source = source
        let zone = timeZone.identifier
        Task { [weak self] in
            do {
                let read = try await source.read(days: HappyCore.TeamActivity.days, timeZone: zone)
                guard let self else { return }
                if read != self.read { self.read = read }
                failure = nil
            } catch {
                self?.failure = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            }
            self?.reading = false
            self?.show()
        }
    }

    // MARK: Filters

    private func filterMenu() -> [UIMenuElement] {
        var sections: [UIMenuElement] = []
        if let read, read.team, read.members.count > 1 {
            let everyone = UIAction(title: Strings.TeamActivity.everyone, state: selected == nil ? .on : .off) { [weak self] _ in self?.select(nil) }
            let people = people(read).map { member in
                UIAction(title: member.name, state: selected == member.id ? .on : .off) { [weak self] _ in self?.select(member.id) }
            }
            sections.append(UIMenu(title: Strings.TeamActivity.show, options: .displayInline, children: [everyone] + people))
        }
        sections.append(UIMenu(title: Strings.TeamActivity.count, options: .displayInline, children: ActivityMetric.allCases.map { metric in
            UIAction(title: Strings.TeamActivity.metric(metric), state: metric == self.metric ? .on : .off) { [weak self] _ in self?.count(metric) }
        }))
        return sections
    }

    /// Everyone listed, named as Members names them, by name.
    private func people(_ read: MemberActivityRead) -> [(id: String, name: String)] {
        read.members.map { (id: $0.userId, name: read.names[$0.userId].flatMap { $0.isEmpty ? nil : $0 } ?? $0.userId) }
            .sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }

    func select(_ person: String?) {
        selected = person
        show()
    }

    func count(_ metric: ActivityMetric) {
        self.metric = metric
        show()
    }

    // MARK: Showing

    private func show() {
        guard isViewLoaded else { return }
        let today = UsageDates.day(now(), in: timeZone)
        let read = read
        // One who can see only their own is them.
        let person = read.flatMap { $0.team ? selected : $0.members.first?.userId }
        let activity = read.map { HappyCore.TeamActivity.build($0.members, selected: person, metric: metric, today: today, timeZone: timeZone) }
        self.activity = activity
        let hasAny = read?.members.contains { $0.daily.contains { $0.messages > 0 || $0.tokens > 0 } } ?? false
        if read == nil, failure == nil { spinner.startAnimating() } else { spinner.stopAnimating() }
        let empty = !hasAny && (read != nil || failure != nil)
        emptyTitle.text = empty ? (failure == nil ? Strings.TeamActivity.emptyTitle : Strings.TeamActivity.failedTitle) : nil
        emptyBody.text = empty ? (failure ?? Strings.TeamActivity.emptyBody) : nil
        emptyTitle.isHidden = !empty
        emptyBody.isHidden = !empty
        let shown = hasAny && activity != nil
        for subview in titles + subtitles + cards { subview.isHidden = !shown }
        if shown, let activity, let read {
            typealias Text = Strings.TeamActivity
            let name = person.flatMap { id in people(read).first { $0.id == id }?.name } ?? Text.everyone
            titles[0].text = name
            subtitles[0].text = Text.metric(metric)
            var values: [(label: String, value: String)] = [
                (Text.today, Text.amount(activity.today, metric)),
                (Text.thisWeek, Text.amount(activity.week, metric)),
                (Text.activeDays, Text.share(activity.activeDays)),
            ]
            if let active = activity.activeThisWeek { values.append((Text.activeThisWeek, Text.share(active))) }
            else { values.append((Text.lastActive, Text.lastActive(activity.lastActive, today: today))) }
            stats.show(values)
            for (index, month) in activity.months.enumerated() where index < months.count {
                titles[index + 1].text = Text.month(month.first)
                subtitles[index + 1].text = Text.unit(month.total, metric)
                months[index].show(month, metric: metric)
            }
        }
        view.setNeedsLayout()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        scroll.frame = view.bounds
        let width = scroll.readableColumn(width: view.bounds.width)
        let inner = UsagePageLayout.innerWidth(width)
        let padding = 2 * UsageMetrics.padding
        let blocks = [stats.height(width: inner)] + months.map { $0.height(width: inner) }
        let page = UsagePageLayout(width: width, sections: blocks.map {
            .init(title: ceil(UsageType.title.lineHeight), subtitle: ceil(UsageType.subtitle.lineHeight), blocks: [$0 + padding])
        })
        let views: [UIView] = [stats] + months
        for (index, section) in page.sections.enumerated() {
            titles[index].setLayoutFrame(section.title)
            if let subtitle = section.subtitle { subtitles[index].setLayoutFrame(subtitle) }
            cards[index].setLayoutFrame(section.card)
            if let block = section.blocks.first {
                views[index].setLayoutFrame(block.insetBy(dx: 0, dy: UsageMetrics.padding))
            }
        }
        scroll.contentSize = CGSize(width: width, height: titles[0].isHidden ? 0 : page.contentHeight)

        let insets = LayoutInsets(view.safeAreaInsets)
        let bodyWidth = max(0, view.bounds.width - 2 * UsageMetrics.emptySide)
        let body = ceil((emptyBody.text as NSString? ?? "").boundingRect(with: CGSize(width: bodyWidth, height: .greatestFiniteMagnitude), options: [.usesLineFragmentOrigin, .usesFontLeading], attributes: [.font: UsageType.emptyBody], context: nil).height)
        let empty = UsageEmptyLayout(size: view.bounds.size, insets: insets, title: UsageType.size(emptyTitle.text ?? "", UsageType.emptyTitle), body: CGSize(width: bodyWidth, height: body))
        emptyTitle.setLayoutFrame(empty.title)
        emptyBody.setLayoutFrame(empty.body)
        spinner.center = CGPoint(x: view.bounds.midX, y: insets.top + (view.bounds.height - insets.top - insets.bottom) / 2)
    }

    // MARK: For the tests

    /// Every word the page shows, top to bottom.
    var shownTexts: [String] {
        if !emptyTitle.isHidden { return [emptyTitle.text, emptyBody.text].compactMap { $0 } }
        guard !titles[0].isHidden else { return [] }
        return [titles[0].text, subtitles[0].text].compactMap { $0 } + stats.texts
            + zip(titles.dropFirst(), subtitles.dropFirst()).flatMap { [$0.text, $1.text].compactMap { $0 } }
    }

    var filterTitles: [String] { filterMenu().compactMap { $0 as? UIMenu }.flatMap(\.children).compactMap { ($0 as? UIAction)?.title } }
}

/// The four numbers: each label over its value, two a row.
final class ActivityStatsView: UIView {
    private var labels: [UILabel] = []
    private var values: [UILabel] = []
    private static let label = Fonts.ui(.regular, size: ActivityStatsLayout.Metrics.labelSize)
    private static let value = Fonts.tabular(Fonts.ui(.semiBold, size: ActivityStatsLayout.Metrics.valueSize))

    func show(_ stats: [(label: String, value: String)]) {
        while labels.count < stats.count {
            let label = UILabel()
            label.font = Self.label
            label.textColor = UIColor(Palette.settingsSecondary)
            let value = UILabel()
            value.font = Self.value
            value.textColor = UIColor(Palette.settingsText)
            value.adjustsFontSizeToFitWidth = true
            value.minimumScaleFactor = 0.7
            addSubview(label)
            addSubview(value)
            labels.append(label)
            values.append(value)
        }
        while labels.count > stats.count {
            labels.removeLast().removeFromSuperview()
            values.removeLast().removeFromSuperview()
        }
        for (index, stat) in stats.enumerated() {
            labels[index].text = stat.label
            values[index].text = stat.value
            values[index].accessibilityLabel = "\(stat.label): \(stat.value)"
            labels[index].isAccessibilityElement = false
        }
        setNeedsLayout()
    }

    private func layout(_ width: CGFloat) -> ActivityStatsLayout {
        ActivityStatsLayout(width: width, count: labels.count, label: ceil(Self.label.lineHeight), value: ceil(Self.value.lineHeight))
    }

    func height(width: CGFloat) -> CGFloat { layout(width).height }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = layout(bounds.width)
        for (label, frame) in zip(labels, layout.labels) { label.setLayoutFrame(frame) }
        for (value, frame) in zip(values, layout.values) { value.setLayoutFrame(frame) }
    }

    var texts: [String] { zip(labels, values).flatMap { [$0.text ?? "", $1.text ?? ""] } }
}

/// One month as a calendar: each day a square with its date, shaded by its
/// level; today ringed, days still to come only outlined, the days of the
/// months beside it left empty.
final class ActivityMonthView: UIView {
    private(set) var month: HappyCore.TeamActivity.Month?
    private var metric: ActivityMetric = .messages
    private static let weekday = Fonts.ui(.regular, size: ActivityMonthLayout.Metrics.weekdaySize)
    private static let date = Fonts.tabular(Fonts.ui(.regular, size: ActivityMonthLayout.Metrics.dateSize))

    override init(frame: CGRect) {
        super.init(frame: frame)
        isOpaque = false
        backgroundColor = .clear
        contentMode = .redraw
        isAccessibilityElement = true
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self]) { (self: Self, _) in self.setNeedsDisplay() }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func show(_ month: HappyCore.TeamActivity.Month, metric: ActivityMetric) {
        guard month != self.month || metric != self.metric else { return }
        self.month = month
        self.metric = metric
        accessibilityLabel = "\(Strings.TeamActivity.month(month.first)), \(Strings.TeamActivity.unit(month.total, metric))"
        accessibilityValue = month.weeks.joined().filter { !$0.outside && !$0.future && $0.value > 0 }
            .map { Strings.TeamActivity.day($0.date, $0.value, metric) }.joined(separator: ", ")
        setNeedsDisplay()
    }

    private func layout(_ width: CGFloat) -> ActivityMonthLayout {
        ActivityMonthLayout(width: width, weeks: month?.weeks.count ?? 0, weekday: ceil(Self.weekday.lineHeight))
    }

    func height(width: CGFloat) -> CGFloat { layout(width).height }

    override func draw(_ rect: CGRect) {
        guard let month else { return }
        let layout = layout(bounds.width)
        let accent = UIColor(Palette.usageActivity).resolvedColor(with: traitCollection)
        let none = UIColor(Palette.usageActivityNone).resolvedColor(with: traitCollection)
        let text = UIColor(Palette.settingsText).resolvedColor(with: traitCollection)
        let secondary = UIColor(Palette.settingsSecondary).resolvedColor(with: traitCollection)
        let center = NSMutableParagraphStyle()
        center.alignment = .center
        for (name, frame) in zip(Strings.TeamActivity.weekdays, layout.weekdays) {
            (name as NSString).draw(in: frame, withAttributes: [.font: Self.weekday, .foregroundColor: secondary, .paragraphStyle: center])
        }
        let radius = ActivityMonthLayout.Metrics.cellRadius
        for (week, frames) in zip(month.weeks, layout.cells) {
            for (cell, frame) in zip(week, frames) where !cell.outside {
                let path = UIBezierPath(roundedRect: frame, cornerRadius: radius)
                if cell.future {
                    none.setStroke()
                    let outline = UIBezierPath(roundedRect: frame.insetBy(dx: 0.5, dy: 0.5), cornerRadius: radius)
                    outline.lineWidth = 1
                    outline.stroke()
                } else {
                    (cell.level == 0 ? none : accent.withAlphaComponent(UsageMetrics.levelAlpha[min(4, cell.level)])).setFill()
                    path.fill()
                }
                if cell.today {
                    text.setStroke()
                    let ring = UIBezierPath(roundedRect: frame.insetBy(dx: 1, dy: 1), cornerRadius: radius - 1)
                    ring.lineWidth = 2
                    ring.stroke()
                }
                let number = "\(Int(cell.date.suffix(2)) ?? 0)" as NSString
                let color = cell.level >= 3 ? UIColor.white : cell.future ? secondary : text
                let height = ceil(Self.date.lineHeight)
                number.draw(in: CGRect(x: frame.minX, y: frame.midY - height / 2, width: frame.width, height: height),
                            withAttributes: [.font: Self.date, .foregroundColor: color, .paragraphStyle: center])
            }
        }
    }
}
#endif
