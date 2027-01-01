#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// Which channel, or whom, a message is for: what the New Tab page's
/// Channel and DM open. A search field over plain rows (`NewTab`): New
/// channel (Create a channel's page), the channels the person is in, and
/// "Create #name" for a typed name none has; or New group DM (the people
/// picker), the DMs they are in, and the people they have none with. A tap
/// opens the channel or DM in this screen's place, made first where there
/// is none, its row turning meanwhile and nothing else to be tapped.
final class MessagingPickerViewController: UITableViewController, UISearchResultsUpdating, ComposeStep {
    enum Kind { case channel, dm }

    private let session: Session
    private let kind: Kind
    private let search = UISearchController(searchResultsController: nil)
    private let nothing = UILabel()
    private var messaging: MessagingLibrary.State
    private var people: [(id: String, name: String)]?
    private(set) var items: [NewTab.Item] = []
    private var following: Task<Void, Never>?
    private var accessWatch: Watch?
    /// The row whose channel is being made or opened.
    private var working: NewTab.Item?
    /// The channel being made: the same name again, after a failure, is the
    /// same request, so none is made twice.
    private var creation: (name: String, mutationId: String)?

    init(session: Session, kind: Kind) {
        self.session = session
        self.kind = kind
        messaging = session.engine.messaging.latest
        super.init(style: .plain)
        title = kind == .channel ? Strings.NewTab.channel : Strings.NewTab.dm
        navigationItem.largeTitleDisplayMode = .never
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    deinit { following?.cancel() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = kind == .channel ? "channel-picker" : "dm-picker"
        tableView.backgroundColor = UIColor(Palette.surface)
        tableView.separatorStyle = .none
        tableView.keyboardDismissMode = .onDrag
        tableView.register(MessagingPickerCell.self, forCellReuseIdentifier: "item")
        HeaderBar.edge(tableView, in: self)
        search.searchResultsUpdater = self
        search.obscuresBackgroundDuringPresentation = false
        search.hidesNavigationBarDuringPresentation = false
        search.searchBar.placeholder = kind == .channel ? Strings.NewTab.findChannel : Strings.NewTab.findPerson
        search.searchBar.autocapitalizationType = .none
        search.searchBar.autocorrectionType = .no
        search.searchBar.searchTextField.accessibilityIdentifier = "new-tab-find"
        navigationItem.searchController = search
        navigationItem.hidesSearchBarWhenScrolling = false
        navigationItem.preferredSearchBarPlacement = .stacked
        if #available(iOS 26.0, *) { navigationItem.searchBarPlacementAllowsToolbarIntegration = false }
        definesPresentationContext = true
        nothing.textColor = UIColor(Palette.textSecondary)
        nothing.textAlignment = .center
        nothing.numberOfLines = 0
        nothing.accessibilityIdentifier = "messaging-picker-nothing"
        tableView.backgroundView = nothing
        let library = session.engine.messaging
        following = Task { [weak self] in
            for await state in await library.states() {
                guard let self else { return }
                messaging = state
                showItems()
            }
        }
        accessWatch = session.watchAccess { [weak self] in self?.showItems() }
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (self: Self, _) in self.tableView.reloadData() }
        if kind == .dm { readPeople() }
        showItems()
    }

    // MARK: Rows

    private var query: String { search.searchBar.text ?? "" }

    func updateSearchResults(for searchController: UISearchController) { showItems() }

    private func showItems() {
        let next = switch kind {
        case .channel: NewTab.channelItems(query: query, channels: messaging.channels, creates: session.gate.allows(.messagingChannelsCreate))
        case .dm: NewTab.dmItems(query: query, channels: messaging.channels, me: session.home.userId, names: names, people: people ?? [])
        }
        nothing.font = NewTabRow.detailFont(at: TextEnvironment(traitCollection).scale)
        nothing.text = !next.isEmpty ? nil : kind == .dm && people == nil ? Strings.Messaging.loadingPeople : Strings.Handbook.noResults
        guard next != items else { return }
        items = next
        tableView.reloadData()
    }

    private var names: [String: String] {
        var names = messaging.names
        for person in people ?? [] where names[person.id] == nil { names[person.id] = person.name }
        return names
    }

    /// The server's people, as the people picker reads them; the team the
    /// account knows where they can't be read.
    private func readPeople() {
        let (client, engine) = (session.client, session.engine)
        Task { [weak self] in
            var found: [(id: String, name: String)] = []
            let known = await engine.teammates()
            if let members = try? await client.members() {
                for member in members {
                    guard let id = member.userId else { continue }
                    found.append((id, member.name ?? known[id]?.name ?? Strings.Messaging.someone))
                }
            } else {
                found = known.values.map { (id: $0.id, name: $0.name) }
            }
            guard let self else { return }
            people = found.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
            showItems()
        }
    }

    // MARK: Table

    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { items.count }

    override func tableView(_ tableView: UITableView, heightForRowAt indexPath: IndexPath) -> CGFloat {
        let scale = TextEnvironment(traitCollection).scale
        if case .section = items[indexPath.row] { return NewTabLayout.sectionHeight(line: NewTabRow.sectionFont(at: scale).lineHeight) }
        return NewTabRow.height(at: scale)
    }

    override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "item", for: indexPath)
        let item = items[indexPath.row]
        (cell as? MessagingPickerCell)?.show(item, kind: kind, working: working == item)
        return cell
    }

    override func tableView(_ tableView: UITableView, shouldHighlightRowAt indexPath: IndexPath) -> Bool {
        if case .section = items[indexPath.row] { return false }
        return working == nil
    }

    override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        pick(items[indexPath.row])
    }

    // MARK: Opening

    func pick(_ item: NewTab.Item) {
        guard working == nil, let navigation = navigationController, navigation.topViewController === self, navigation.transitionCoordinator == nil else { return }
        let (session, library) = (session, session.engine.messaging)
        switch item {
        case .section:
            return
        case .new where kind == .channel:
            navigation.pushViewController(CreateChannelViewController(session: session), animated: true)
        case .new:
            let picker = PeoplePickerViewController(session: session, title: Strings.Messaging.pickPeople, action: Strings.Messaging.start, maximum: 8) { _ in }
            picker.openChannel = { ids in
                ChannelViewController(session: session, channelId: try await library.openDM(userIds: ids).id)
            }
            navigation.pushViewController(picker, animated: true)
        case .target(.channel(let id, _)), .target(.dm(let id, _)):
            show(id)
        case .target(.person(let id, _)):
            make(item) { try await library.openDM(userIds: [id]).id }
        case .create(let name):
            if creation?.name != name { creation = (name, ClientID.make()) }
            guard let mutationId = creation?.mutationId else { return }
            make(item) { try await library.create(name: name, topic: "", visibility: .public, userIds: [], mutationId: mutationId).id }
        }
    }

    private func make(_ item: NewTab.Item, _ channel: @escaping () async throws -> String) {
        working = item
        tableView.reloadData()
        Task { @MainActor [weak self] in
            do {
                let id = try await channel()
                Haptics.play(.newWork)
                self?.show(id)
            } catch {
                if let self, view.window != nil { Alerts.show(Strings.Messaging.failed, Store.describe(error), on: self) }
            }
            self?.working = nil
            self?.tableView.reloadData()
        }
    }

    private func show(_ channelId: String) {
        search.searchBar.resignFirstResponder()
        MessagingScreens.replace(self, with: ChannelViewController(session: session, channelId: channelId))
    }
}

/// A picker's row, drawn as the New Tab page's: a glyph, a name and the
/// chevron, or a spinner while it opens; or a section's words.
private final class MessagingPickerCell: UITableViewCell {
    private let column = UIView()
    private let glyph = UIImageView()
    private let name = UILabel()
    private let chevron = NewTabRow.makeChevron()
    private let spinner = UIActivityIndicatorView(style: .medium)
    private let separator = UIView()
    private var isSection = false

    override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
        super.init(style: style, reuseIdentifier: reuseIdentifier)
        backgroundColor = .clear
        selectedBackgroundView = UIView()
        selectedBackgroundView?.backgroundColor = UIColor(Palette.surfacePressedOverlay)
        glyph.contentMode = .center
        name.lineBreakMode = .byTruncatingTail
        separator.backgroundColor = UIColor(Palette.itemDivider)
        contentView.addSubview(column)
        for view in [glyph, name, chevron, spinner, separator] { column.addSubview(view) }
        isAccessibilityElement = true
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func show(_ item: NewTab.Item, kind: MessagingPickerViewController.Kind, working: Bool) {
        let icon: String?
        isSection = false
        var makes = false
        switch item {
        case .new:
            (name.text, icon, makes) = (kind == .dm ? Strings.NewTab.newGroupDM : Strings.NewTab.newChannel, "add", true)
            accessibilityIdentifier = "new-tab-item-new"
        case .create(let channel):
            (name.text, icon, makes) = (Strings.NewTab.createChannel(channel), "add", true)
            accessibilityIdentifier = "new-tab-item-create"
        case .section(let section):
            (name.text, icon, isSection) = (section == .recent ? Strings.NewTab.recent : Strings.NewTab.people, nil, true)
            accessibilityIdentifier = "new-tab-section"
        case .target(.channel(let id, let title)):
            (name.text, icon) = (title, "hash")
            accessibilityIdentifier = "new-tab-item-\(id)"
        case .target(.dm(let id, let title)):
            (name.text, icon) = (title, "chatbubbles-outline")
            accessibilityIdentifier = "new-tab-item-\(id)"
        case .target(.person(let id, let title)):
            (name.text, icon) = (title, "person-outline")
            accessibilityIdentifier = "new-tab-item-person-\(id)"
        }
        accessibilityLabel = name.text
        accessibilityTraits = isSection ? .header : .button
        glyph.image = icon.map { Glyphs.image($0, size: NewTabLayout.Metrics.glyph).withRenderingMode(.alwaysTemplate) }
        glyph.tintColor = UIColor(makes ? Palette.textLink : Palette.textSecondary)
        name.textColor = UIColor(makes ? Palette.textLink : isSection ? Palette.textSecondary : Palette.text)
        chevron.isHidden = isSection || working
        separator.isHidden = isSection
        if working { spinner.startAnimating() } else { spinner.stopAnimating() }
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let text = TextEnvironment(traitCollection)
        name.font = isSection ? NewTabRow.sectionFont(at: text.scale) : NewTabRow.nameFont(at: text.scale)
        contentView.frame = bounds
        var frame = NewTabLayout.column(width: bounds.width, sides: ChatScreenLayout.sides(size: bounds.size, safeArea: LayoutInsets(safeAreaInsets)))
        frame.size.height = bounds.height
        column.frame = frame
        selectedBackgroundView?.frame = frame
        let parts = NewTabLayout.row(size: frame.size, name: name.font.lineHeight, pixel: 1 / text.displayScale)
        name.frame = isSection ? NewTabLayout.section(size: frame.size, line: name.font.lineHeight) : parts.name
        glyph.frame = parts.glyph
        chevron.frame = parts.accessory
        spinner.frame = parts.accessory
        separator.frame = parts.separator
    }
}
#endif
