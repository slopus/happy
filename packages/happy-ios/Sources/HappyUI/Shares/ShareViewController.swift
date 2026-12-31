#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// Share…: the people on the server to share a Space, an automaton, a
/// sidebar folder or a private document with, searchable, a switch each
/// (`POST /v0/shares`). Each recipient gets access where it was private
/// and finds it in their Recent, marked new. The bar's Share sends; once
/// the server took it the page says with how many and closes, and a
/// refusal says why and stays.
///
/// A folder's and a document's ("Share folder", "Share document") turns it
/// into a shared one: it names who has it already, whom a document's owner
/// may take it back from, and carries no message. A Space's and an
/// automaton's takes an optional one.
final class ShareViewController: SettingsPageViewController, UISearchResultsUpdating {
    private typealias W = Strings.Shares
    private let session: Session
    private let item: Shares.Item
    private var everyone: [(id: String, name: String)]?
    private(set) var chosen: [String] = []
    private(set) var message = ""
    private var query = ""
    private var working = false
    private var sharedCount: Int?
    /// Who has the folder or document already (`capabilities.sharePeople`);
    /// nil until read, and where the server doesn't say.
    private var holding: Shares.People?
    private var holdingFailed = false
    /// Everyone's name, the person's own among them.
    private var names: [String: String] = [:]
    /// Hears the share land, with the people it went to.
    var onShared: ((Int) -> Void)?

    init(session: Session, item: Shares.Item, title: String) {
        self.session = session
        self.item = item
        let named = switch item {
        case .folder: W.shareFolder
        case .document: W.shareDocument
        case .space, .automaton: W.title
        }
        super.init(title: named)
        navigationItem.prompt = title.isEmpty ? nil : title
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "share-picker"
        let search = UISearchController(searchResultsController: nil)
        search.searchResultsUpdater = self
        search.obscuresBackgroundDuringPresentation = false
        search.hidesNavigationBarDuringPresentation = false
        search.searchBar.placeholder = W.search
        navigationItem.searchController = search
        navigationItem.hidesSearchBarWhenScrolling = false
        navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .cancel, primaryAction: UIAction { [weak self] _ in self?.close() })
        navigationItem.rightBarButtonItem = UIBarButtonItem(title: W.send, style: .done, target: self, action: #selector(send))
        navigationItem.rightBarButtonItem?.accessibilityIdentifier = "share-send"
        updateSend()
        read()
        readHolding()
    }

    /// A folder or a document: shared with people, never sent to a chat.
    private var isPeopleOnly: Bool {
        switch item {
        case .folder, .document: true
        case .space, .automaton: false
        }
    }

    private var asksHolding: Bool { isPeopleOnly && session.home.serves(Shares.peopleCapability) }

    /// Whom it can't be shared with again.
    private var holders: [String] { holding?.holders(of: item) ?? [] }

    /// The person may let people in: until the server says not.
    private var mayShare: Bool { holding?.canShare ?? true }

    /// How many more may be picked at once: a document holds 64 in all.
    private var limit: Int {
        guard case .document = item else { return Shares.maxPeople }
        return max(0, Shares.maxPeople - (holding?.people.count ?? 0))
    }

    private func readHolding() {
        guard asksHolding else { return }
        let (client, item) = (session.client, item)
        Task { @MainActor [weak self] in
            let found = try? await client.sharePeople(item)
            guard let self else { return }
            holdingFailed = found == nil
            if let found { holding = found }
            let held = Set(holders)
            chosen.removeAll { held.contains($0) }
            // A reader has nothing to send: the sheet only names who has it.
            if !mayShare {
                navigationItem.rightBarButtonItem = nil
                navigationItem.searchController = nil
                navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .done, primaryAction: UIAction { [weak self] _ in self?.close() })
                title = W.peopleWithAccess
            }
            updateSend()
            reload()
        }
    }

    /// The server's members, the person left out; the team the account
    /// knows when they can't be read.
    private func read() {
        let (client, me, engine) = (session.client, session.home.userId, session.engine)
        Task { @MainActor [weak self] in
            var found: [(id: String, name: String)]
            let known = await engine.teammates()
            var names = known.mapValues(\.name)
            if let members = try? await client.members() {
                for member in members { if let id = member.userId, let name = member.name { names[id] = name } }
                found = members.compactMap { member in
                    guard let id = member.userId, id != me else { return nil }
                    return (id, member.name ?? known[id]?.name ?? Strings.Messaging.someone)
                }
            } else {
                found = known.values.filter { $0.id != me }.map { ($0.id, $0.name) }
            }
            self?.names = names
            self?.everyone = found.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
            self?.reload()
        }
    }

    func updateSearchResults(for searchController: UISearchController) {
        let next = searchController.searchBar.text ?? ""
        guard next != query else { return }
        query = next
        reload()
    }

    /// The people shown: those `query` names, best first, everyone picked
    /// staying in the list.
    private var shown: [(id: String, name: String)] {
        guard let all = everyone else { return [] }
        let held = Set(holders)
        let everyone = all.filter { !held.contains($0.id) }
        guard !query.trimmingCharacters(in: .whitespaces).isEmpty else { return everyone }
        let matched = HappyCore.Search.ranked(everyone, query: query, limit: .max) { $0.name }
        let ids = Set(matched.map(\.id))
        return matched + everyone.filter { chosen.contains($0.id) && !ids.contains($0.id) }
    }

    override func makeRows() -> [[SettingsRow]] {
        if let sharedCount {
            return [[SettingsRow(id: "shared", title: W.shared(sharedCount), icon: ("checkmark", .green), accessory: .none)]]
        }
        guard !isPeopleOnly else { return peopleOnlyRows() }
        var messageRow = SettingsRow(id: "message", title: W.message, value: message.isEmpty ? W.messageNone : nil, accessory: .chevron,
                                     action: { [weak self] in self?.editMessage() })
        if !message.isEmpty {
            messageRow.subtitle = message
            messageRow.subtitleLines = 3
            messageRow.subtitleCutsTail = true
        }
        guard let everyone else { return [[messageRow], [SettingsRow(id: "loading", title: W.loading, accessory: .none, dimmed: true)]] }
        guard !everyone.isEmpty else { return [[messageRow], [SettingsRow(id: "empty", title: W.empty, accessory: .none, dimmed: true)]] }
        let list = shown
        guard !list.isEmpty else { return [[messageRow], [SettingsRow(id: "none", title: W.noMatches, accessory: .none, dimmed: true)]] }
        return [[messageRow], pickRows(list)]
    }

    private func pickRows(_ list: [(id: String, name: String)]) -> [SettingsRow] {
        var rows = list.map { person in
            let selected = chosen.contains(person.id)
            return SettingsRow(id: "person-\(person.id)", title: person.name, icon: ("person-outline", .gray), accessory: .toggle, isOn: selected,
                               toggled: { [weak self] on in self?.set(person.id, on) }, dimmed: !selected && chosen.count >= limit)
        }
        if !rows.isEmpty { rows[0].header = W.people }
        return rows
    }

    // MARK: A folder's or a document's

    /// Whom to add, then who has it.
    private func peopleOnlyRows() -> [[SettingsRow]] {
        var groups: [[SettingsRow]] = []
        if mayShare, asksHolding ? holding != nil || holdingFailed : true, let everyone {
            let list = shown
            var rows = pickRows(list)
            if everyone.isEmpty {
                rows = [SettingsRow(id: "empty", title: W.empty, accessory: .none, dimmed: true)]
            } else if list.isEmpty, !query.trimmingCharacters(in: .whitespaces).isEmpty {
                rows = [SettingsRow(id: "none", title: W.noMatches, accessory: .none, dimmed: true)]
            } else if list.isEmpty {
                rows = [SettingsRow(id: "everyone", title: W.everyoneHasIt, accessory: .none, dimmed: true)]
            }
            if case .document = item { rows[rows.count - 1].footer = W.documentNote }
            groups.append(rows)
        } else if mayShare {
            groups.append([SettingsRow(id: "loading", title: W.loading, accessory: .none, dimmed: true)])
        }
        // Looking for someone to add: those who have it stay out of the way.
        if query.trimmingCharacters(in: .whitespaces).isEmpty {
            let held = holdingRows()
            if !held.isEmpty { groups.append(held) }
        }
        return groups
    }

    private func holdingRows() -> [SettingsRow] {
        guard asksHolding else { return [] }
        guard let holding else {
            guard holdingFailed else { return [] }
            var row = SettingsRow(id: "holding-failed", title: W.failed, accessory: .none, action: { [weak self] in self?.readHolding() }, dimmed: true)
            row.header = W.peopleWithAccess
            return [row]
        }
        let me = session.home.userId
        var rows = holders.map { id in
            let name = names[id] ?? Strings.Messaging.someone
            var row = SettingsRow(id: "holder-\(id)", title: name, icon: ("person-outline", .gray), value: id == me ? Strings.Messaging.you : nil, accessory: .none)
            guard case .document = item else { return row }
            if id == holding.ownerUserId {
                row.value = Strings.Members.owner
            } else if holding.canRemove || id == me {
                row.value = id == me ? Strings.Messaging.leave : Strings.Messaging.remove
                row.action = { [weak self] in self?.remove(id, name: name) }
            }
            return row
        }
        if !rows.isEmpty, mayShare { rows[0].header = W.peopleWithAccess }
        return rows
    }

    /// Takes a document back from someone, asked first; or the person
    /// leaves one shared with them.
    private func remove(_ id: String, name: String) {
        guard !working else { return }
        let mine = id == session.home.userId
        Task { @MainActor [weak self] in
            guard let self, await Alerts.confirm(Strings.Spaces.memberPrompt(name, remove: true, replacesServer: false), nil, confirmTitle: mine ? Strings.Messaging.leave : Strings.Messaging.remove, destructive: true, on: self) else { return }
            working = true
            updateSend()
            defer { working = false; updateSend() }
            do {
                try await session.client.unshare(item, from: id)
                guard !mine else { return close() }
                holding?.people.removeAll { $0.userId == id }
                reload()
            } catch {
                Alerts.show(Strings.Messaging.failed, W.failure(error as? Shares.Failure ?? .other), on: self)
            }
        }
    }

    private func set(_ id: String, _ on: Bool) {
        if on, !chosen.contains(id) {
            guard chosen.count < limit else {
                reload()
                return Alerts.show(W.failedTitle, W.tooMany(Shares.maxPeople), on: self)
            }
            chosen.append(id)
        }
        if !on { chosen.removeAll { $0 == id } }
        updateSend()
    }

    private func editMessage() {
        let alert = UIAlertController(title: W.message, message: nil, preferredStyle: .alert)
        alert.addTextField { [message] field in
            field.text = message
            field.placeholder = W.messagePlaceholder
            field.autocapitalizationType = .sentences
            field.accessibilityIdentifier = "share-message"
        }
        alert.addAction(UIAlertAction(title: Strings.Common.cancel, style: .cancel))
        alert.addAction(UIAlertAction(title: Strings.Common.ok, style: .default) { [weak self, weak alert] _ in
            let text = (alert?.textFields?.first?.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            self?.message = String(text.prefix(Shares.maxMessage))
            self?.reload()
        })
        present(alert, animated: true)
    }

    private func updateSend() {
        navigationItem.rightBarButtonItem?.isEnabled = !chosen.isEmpty && !working && sharedCount == nil
    }

    private func close() {
        navigationItem.searchController?.isActive = false
        dismiss(animated: true)
    }

    @objc private func send() {
        guard !chosen.isEmpty, !working, sharedCount == nil else { return }
        working = true
        updateSend()
        let spinner = UIActivityIndicatorView(style: .medium)
        spinner.startAnimating()
        let button = navigationItem.rightBarButtonItem
        navigationItem.rightBarButtonItem = UIBarButtonItem(customView: spinner)
        let (client, item, people, message) = (session.client, item, chosen, message)
        Task { @MainActor [weak self] in
            do {
                let outcome = try await client.share(item, with: people, message: message)
                guard let self else { return }
                let count = outcome.shared.isEmpty ? people.count : outcome.shared.count
                sharedCount = count
                navigationItem.rightBarButtonItem = button
                working = false
                updateSend()
                navigationItem.searchController?.isActive = false
                reload()
                UINotificationFeedbackGenerator().notificationOccurred(.success)
                UIAccessibility.post(notification: .announcement, argument: W.shared(count))
                onShared?(count)
                try? await Task.sleep(for: .milliseconds(900))
                if presentingViewController != nil { dismiss(animated: true) }
            } catch {
                guard let self else { return }
                navigationItem.rightBarButtonItem = button
                working = false
                updateSend()
                Alerts.show(W.failedTitle, W.failure(error as? Shares.Failure ?? .other), on: presentedViewController == nil ? self : navigationController ?? self)
            }
        }
    }
}

/// What a Share button shares: something with a link (`target`, made the
/// way Copy Link makes one, or `link` as made already). `title` names it,
/// in the sheet and in the composer it is sent to.
struct ShareSubject {
    var target: HappyLink.Target?
    var role: HappyShareLink.Role?
    var title: String
    var link: String?

    init(_ target: HappyLink.Target?, as role: HappyShareLink.Role? = nil, title: String, link: String? = nil) {
        self.target = target
        self.role = role
        self.title = title
        self.link = link
    }
}

/// Every Share, the same on every platform: one Share… (a screen's Share
/// button, or one item in a held row's or a menu's) that opens Share's
/// sheet (`ShareSending.share`): Copy link, Share… (the system's sheet)
/// and the chats to send the link to. The link is what Copy Link copies
/// (`CopyLinkItem`): a Happy Cloud server's web address, a share link on
/// link.happy.page elsewhere, or a settings page's `happy://settings/<page>`.
@MainActor
enum ShareActions {
    /// Share… (who may open a Space or an automaton) is offered: the
    /// server shares (`capabilities.shares`) and says the person may.
    static func offered(_ session: Session, canShare: Bool?) -> Bool {
        canShare == true && session.home.serves(Shares.capability)
    }

    /// Share…'s people picker for `item`, over `host`.
    static func present(_ item: Shares.Item, title: String, session: Session, from host: UIViewController) {
        let picker = ShareViewController(session: session, item: item, title: title)
        let navigation = UINavigationController(rootViewController: picker)
        HeaderBar.apply(to: navigation.navigationBar)
        navigation.modalPresentationStyle = .formSheet
        (host.presentedViewController == nil ? host : host.presentedViewController!).present(navigation, animated: true)
    }

    /// The link `subject` goes out as; nil when it has none (an
    /// installation without an instance ID).
    static func link(_ subject: ShareSubject, session: Session) -> String? {
        if let link = subject.link { return link }
        return subject.target.flatMap { CopyLinkItem.link($0, as: subject.role, in: session) }
    }

    /// The link of a Space (live, or its draft as `happy://`) or an automaton's conversation.
    static func link(_ item: Shares.Item, preview: Bool = false, agentId: String? = nil, session: Session) -> String? {
        switch item {
        case .space(let id):
            let reference = HappyLink.Target.reference(.init(kind: .space, id: id, preview: preview))
            if !preview, let shared = CopyLinkItem.link(reference, in: session) { return shared }
            let spaceLink = HappyLink(reference, instanceId: session.instanceId)
            // A Happy Cloud server's is its web app's address.
            return HappyCloud.serverName(session.server).flatMap { CloudWebLink.format(spaceLink, server: $0) } ?? spaceLink.url
        case .automaton:
            guard let agentId else { return nil }
            return CopyLinkItem.link(.reference(.init(kind: .agent, id: agentId)), as: .bot, in: session)
        case .folder, .document:
            // Shared with people, not sent as a link.
            return nil
        }
    }

    /// The system share sheet with `link`, from `source` (a bar item or a view).
    static func shareLink(_ link: String, from host: UIViewController, item barItem: UIBarButtonItem? = nil, view source: UIView? = nil) {
        guard let url = URL(string: link) else { return }
        let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        if let popover = sheet.popoverPresentationController {
            if let barItem { popover.sourceItem = barItem }
            else if let source { popover.sourceView = source; popover.sourceRect = source.bounds }
            else { popover.sourceView = host.view; popover.sourceRect = CGRect(x: host.view.bounds.midX, y: host.view.bounds.midY, width: 0, height: 0) }
        }
        (host.presentedViewController == nil ? host : host.presentedViewController!).present(sheet, animated: true)
    }

    /// Share's sheet for `subject`, over `host`.
    static func open(_ subject: ShareSubject, session: Session, from host: UIViewController) {
        guard let link = link(subject, session: session) else { return }
        ShareSending.share(title: subject.title, link: link, session: session, from: host)
    }

    /// Share… in a menu, opening Share's sheet; none where `subject` has no link.
    static func menuItems(_ subject: ShareSubject, session: Session, from host: UIViewController) -> [MenuItem] {
        guard link(subject, session: session) != nil else { return [] }
        return [MenuItem(title: Strings.Shares.share, icon: "share-outline") { [weak host, weak session] in
            guard let host, let session else { return }
            open(subject, session: session, from: host)
        }]
    }

    /// The same, as UIKit menu actions.
    static func actions(_ subject: ShareSubject, session: Session, from host: UIViewController) -> [UIAction] {
        menuItems(subject, session: session, from: host).map(action)
    }

    private static func action(_ menuItem: MenuItem) -> UIAction {
        UIAction(title: menuItem.title, image: Glyphs.image(menuItem.icon, size: 20)) { _ in menuItem.run() }
    }

    /// A screen's Share button, opening Share's sheet; nil where there is no link.
    static func barItem(_ subject: ShareSubject, session: Session, from host: UIViewController, identifier: String) -> UIBarButtonItem? {
        guard link(subject, session: session) != nil else { return nil }
        return barItem(identifier: identifier, session: session, from: host) { subject }
    }

    /// The same, for a screen whose subject changes while it is up (a
    /// renamed task): what it shares is asked when it is tapped.
    static func barItem(identifier: String, session: Session, from host: UIViewController, subject: @escaping @MainActor () -> ShareSubject?) -> UIBarButtonItem {
        let item = UIBarButtonItem(image: .icon(.ionicons("share-outline"), size: 22), primaryAction: UIAction { [weak host, weak session] _ in
            guard let host, let session, let subject = subject() else { return }
            open(subject, session: session, from: host)
        })
        item.accessibilityLabel = Strings.Shares.title
        item.accessibilityIdentifier = identifier
        return item
    }

    /// A held row's or message's Share…; nil where there is no link.
    static func holdItem(_ subject: ShareSubject, session: Session, from host: UIViewController) -> MenuItem? {
        menuItems(subject, session: session, from: host).first
    }

    // MARK: A private document's

    /// Whether `row` is a private document, which is shared with people
    /// (`ShareViewController`) and has no link to send.
    static func isPrivateDocument(_ row: Row?) -> Bool { row?.isPrivate == true && row?.about?.kind == .document }

    /// What the person may do about who has the private document of `row`:
    /// its owner's Share…, or who has it for whoever it is shared with;
    /// none where the server shares no documents, or before it is published.
    static func documentItem(_ row: Row, session: Session, from host: UIViewController) -> MenuItem? {
        guard sharesDocument(row, session: session), let taskId = row.targetId else { return nil }
        let owns = owns(row, session: session)
        return MenuItem(title: owns ? Strings.SidebarArrangement.shareFolder : Strings.Shares.access, icon: "person-add-outline") { [weak host, weak session] in
            guard let host, let session else { return }
            present(.document(taskId), title: row.label, session: session, from: host)
        }
    }

    private static func owns(_ row: Row, session: Session) -> Bool {
        row.forwardOwnerUserId == nil || row.forwardOwnerUserId == session.home.userId
    }

    private static func sharesDocument(_ row: Row, session: Session) -> Bool {
        isPrivateDocument(row) && !row.isDraft && row.targetId != nil && session.home.serves(Shares.documentsCapability)
            && (owns(row, session: session) || session.home.serves(Shares.peopleCapability))
    }

    /// Whether the conversation of `row` has a Share button: its link's, or
    /// a private document's people where the server shares documents.
    static func offersConversation(_ row: Row, session: Session) -> Bool {
        !isPrivateDocument(row) || sharesDocument(row, session: session)
    }

    /// The same, as a screen's Share button.
    static func documentBarItem(_ row: Row, session: Session, from host: UIViewController, identifier: String) -> UIBarButtonItem? {
        guard let item = documentItem(row, session: session, from: host) else { return nil }
        let button = UIBarButtonItem(image: .icon(.ionicons(item.icon), size: 22), primaryAction: UIAction { _ in item.run() })
        button.accessibilityLabel = item.title
        button.accessibilityIdentifier = identifier
        return button
    }

    /// "Shared with 2 people" on what the person shares; "Shared by Ada"
    /// on what someone shares with them. Nil for a row nobody else has.
    static func words(_ row: Row, session: Session) -> String? {
        guard row.isShared else { return nil }
        if let owner = row.forwardOwnerUserId, owner != session.home.userId { return Strings.Shares.sharedBy(row.sharedByName) }
        return Strings.Shares.shared(row.sharedWith.count)
    }

    // MARK: A Space's or an automaton's

    /// A Space's or an automaton's Share…, then People with Access… where the person may
    /// let people in (`POST /v0/shares`, its own page, as before).
    static func menuItems(_ item: Shares.Item, title: String, canShare: Bool?, preview: Bool = false, agentId: String? = nil, session: Session, from host: UIViewController) -> [MenuItem] {
        let subject = ShareSubject(nil, title: title, link: link(item, preview: preview, agentId: agentId, session: session))
        var items = menuItems(subject, session: session, from: host)
        if offered(session, canShare: canShare) {
            items.append(MenuItem(title: Strings.Shares.access, icon: "person-add-outline") { [weak host, weak session] in
                guard let host, let session else { return }
                present(item, title: title, session: session, from: host)
            })
        }
        return items
    }

    /// The same, as UIKit menu actions.
    static func actions(_ item: Shares.Item, title: String, canShare: Bool?, preview: Bool = false, agentId: String? = nil, session: Session, from host: UIViewController) -> [UIAction] {
        menuItems(item, title: title, canShare: canShare, preview: preview, agentId: agentId, session: session, from: host).map(action)
    }
}
#endif
