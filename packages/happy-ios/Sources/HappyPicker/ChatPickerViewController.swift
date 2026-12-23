#if canImport(UIKit)
import HappyCore
import HappyDrawing
import HappyLayout
import UIKit

/// Picks one chat: the person's own sidebar, what is pinned and then the
/// rest, each with its last message; a search over every chat they are in
/// and the teammates they have none with. A tap chooses. It knows nothing
/// of what is sent there, and runs in the app and in the share extension,
/// so nothing here may need `UIApplication.shared`.
public final class ChatPickerViewController: UIViewController, UITableViewDataSource, UITableViewDelegate, UISearchResultsUpdating, UISearchBarDelegate {
    public typealias Choose = @MainActor (ChatPicker.Chat) -> Void

    /// A button over the list (Share's Copy link and Share…), given the
    /// button tapped: to say what it did, or to anchor a sheet.
    public struct Action {
        public var title: String
        public var image: UIImage?
        public var identifier: String
        public var run: @MainActor (UIButton) -> Void

        public init(title: String, image: UIImage?, identifier: String, run: @escaping @MainActor (UIButton) -> Void) {
            self.title = title
            self.image = image
            self.identifier = identifier
            self.run = run
        }
    }

    /// Set before it shows: a row of them at the top, the search under
    /// it, then the list.
    public var actions: [Action] = []
    private var header: UIView?

    private let excluding: ChatPicker.Destination?
    private let images: Images?
    private let choose: Choose
    private let close: @MainActor () -> Void
    private let table = UITableView(frame: .zero, style: .insetGrouped)
    private let nothing = UILabel()
    private var picker: ChatPicker?
    private var query = ""
    private var sections: [ChatPicker.Section] = []
    private var chosen = false
    /// The clock the rows' times are said by.
    private let now: Date

    /// `excluding` is left out of the list and still found by a search.
    public init(title: String, excluding: ChatPicker.Destination? = nil, images: Images?, now: Date = Date(), close: @escaping @MainActor () -> Void, choose: @escaping Choose) {
        self.excluding = excluding
        self.images = images
        self.now = now
        self.close = close
        self.choose = choose
        super.init(nibName: nil, bundle: nil)
        self.title = title
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    public override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "chat-picker"
        view.backgroundColor = UIColor(Palette.groupedGround)
        table.backgroundColor = .clear
        table.separatorColor = UIColor(Palette.groupedSeparator)
        table.dataSource = self
        table.delegate = self
        table.keyboardDismissMode = .onDrag
        table.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 0, leading: GroupedSidebarMetrics.side, bottom: 0, trailing: GroupedSidebarMetrics.side)
        table.register(ChatPickerCell.self, forCellReuseIdentifier: ChatPickerCell.identifier)
        table.accessibilityIdentifier = "chat-picker-list"
        view.addSubview(table)
        nothing.text = AppLocalization.text.native_chatPicker_nothingFound
        nothing.textColor = UIColor(Palette.settingsSecondary)
        nothing.textAlignment = .center
        nothing.numberOfLines = 0
        nothing.accessibilityIdentifier = "chat-picker-nothing"
        setContentScrollView(table, for: .top)
        if !actions.isEmpty { makeHeader() } else { makeSearch() }
        let cancel = UIBarButtonItem(systemItem: .cancel, primaryAction: UIAction { [weak self] _ in self?.close() })
        cancel.accessibilityIdentifier = "chat-picker-cancel"
        navigationItem.leftBarButtonItem = cancel
        applyTextSize()
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (self: Self, _) in self.applyTextSize() }
        reload()
    }

    private func makeSearch() {
        let search = UISearchController(searchResultsController: nil)
        search.searchResultsUpdater = self
        search.obscuresBackgroundDuringPresentation = false
        search.hidesNavigationBarDuringPresentation = false
        search.searchBar.placeholder = AppLocalization.text.native_messaging_searchChats
        navigationItem.searchController = search
        navigationItem.hidesSearchBarWhenScrolling = false
        navigationItem.preferredSearchBarPlacement = .stacked
        definesPresentationContext = true
    }

    /// The actions in a row, each an icon over its words, and a search bar under them.
    private func makeHeader() {
        let row = UIStackView()
        row.axis = .horizontal
        row.distribution = .fillEqually
        row.spacing = 12
        for action in actions {
            var configuration = UIButton.Configuration.gray()
            configuration.image = action.image
            configuration.title = action.title
            configuration.imagePlacement = .top
            configuration.imagePadding = 6
            configuration.cornerStyle = .large
            configuration.titleLineBreakMode = .byTruncatingTail
            configuration.baseForegroundColor = .label
            let button = UIButton(configuration: configuration)
            button.accessibilityIdentifier = action.identifier
            button.addAction(UIAction { [weak button] _ in
                guard let button else { return }
                action.run(button)
            }, for: .primaryActionTriggered)
            row.addArrangedSubview(button)
        }
        let search = UISearchBar()
        search.searchBarStyle = .minimal
        search.placeholder = AppLocalization.text.native_messaging_searchChats
        search.delegate = self
        let stack = UIStackView(arrangedSubviews: [row, search])
        stack.axis = .vertical
        stack.spacing = 8
        stack.isLayoutMarginsRelativeArrangement = true
        stack.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 8, leading: GroupedSidebarMetrics.side, bottom: 0, trailing: GroupedSidebarMetrics.side - 8)
        row.heightAnchor.constraint(equalToConstant: 72).isActive = true
        header = stack
    }

    public func searchBar(_ searchBar: UISearchBar, textDidChange searchText: String) {
        guard searchText != query else { return }
        query = searchText
        reload()
        if !sections.isEmpty { table.scrollToRow(at: IndexPath(row: 0, section: 0), at: .bottom, animated: false) }
    }

    public func searchBarSearchButtonClicked(_ searchBar: UISearchBar) { searchBar.resignFirstResponder() }

    public override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        table.frame = view.bounds
        // The header as wide as the list, as tall as it needs.
        if let header {
            let size = header.systemLayoutSizeFitting(CGSize(width: table.bounds.width, height: 0), withHorizontalFittingPriority: .required,
                                                      verticalFittingPriority: .fittingSizeLevel)
            if table.tableHeaderView !== header || header.frame.size != size {
                header.frame = CGRect(origin: .zero, size: size)
                table.tableHeaderView = header
            }
        }
    }

    private func applyTextSize() {
        table.rowHeight = ChatPickerCell.height(traitCollection)
        nothing.font = Fonts.ui(.regular, size: ChatPickerLayout.Metrics.titleSize * TextEnvironment(traitCollection).scale.multiplier)
        table.reloadData()
    }

    /// The chats, or what is newly known of them: those shown stay where they are.
    public func show(_ next: ChatPicker) {
        let picked = picker?.refreshed(by: next) ?? next
        guard picked != picker else { return }
        picker = picked
        reload()
    }

    private func reload() {
        guard isViewLoaded else { return }
        sections = picker?.sections(query: query, excluding: excluding) ?? []
        table.backgroundView = picker != nil && sections.isEmpty ? nothing : nil
        table.reloadData()
    }

    public func updateSearchResults(for searchController: UISearchController) {
        let next = searchController.searchBar.text ?? ""
        guard next != query else { return }
        query = next
        reload()
        // Other rows than before start at their top.
        if !sections.isEmpty { table.scrollToRow(at: IndexPath(row: 0, section: 0), at: .bottom, animated: false) }
    }

    /// Choosing failed (a DM that couldn't be made): the list takes a tap again.
    public func chooseAgain() { chosen = false }

    // MARK: Table

    public func numberOfSections(in tableView: UITableView) -> Int { sections.count }
    public func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { sections[section].chats.count }

    public func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? {
        switch sections[section].title {
        case .pinned: AppLocalization.text.native_chatPicker_pinned
        case .recent: AppLocalization.text.native_chatPicker_recent
        case .people: AppLocalization.text.native_messaging_people
        case nil: nil
        }
    }

    public func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: ChatPickerCell.identifier, for: indexPath)
        let chat = sections[indexPath.section].chats[indexPath.row]
        (cell as? ChatPickerCell)?.show(chat, time: chat.time.map { Self.time($0, now: now) }, images: images)
        return cell
    }

    public func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        // One tap, one chat, however fast the second comes.
        guard !chosen else { return }
        chosen = true
        choose(sections[indexPath.section].chats[indexPath.row])
    }

    /// Today's time, "Yesterday", the weekday within a week, else the date.
    static func time(_ milliseconds: Double, now: Date, calendar: Calendar = .current) -> String {
        let date = Date(timeIntervalSince1970: milliseconds / 1000)
        let locale = AppLocalization.locale
        switch MessagingRules.day(milliseconds, now: now, calendar: calendar) {
        case .today: return date.formatted(Date.FormatStyle(date: .omitted, time: .shortened).locale(locale))
        case .yesterday: return AppLocalization.text.native_messaging_day_yesterday
        case .weekday: return date.formatted(.dateTime.weekday(.abbreviated).locale(locale))
        case .date(_, _, nil): return date.formatted(.dateTime.month(.abbreviated).day().locale(locale))
        case .date: return date.formatted(.dateTime.year().month(.abbreviated).day().locale(locale))
        }
    }
}
#endif
