#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// What a Share button shares: something with a link (`target`, made the
/// way Copy Link makes one, or `link` as made already), and for a Space or
/// an automaton the item the server shares with people too
/// (`POST /v0/shares`). `title` names it in the picker and in the message.
struct ShareSubject {
    var target: HappyLink.Target?
    var role: HappyShareLink.Role?
    var title: String
    var item: Shares.Item?
    var canShare: Bool?
    var link: String?

    init(_ target: HappyLink.Target?, as role: HappyShareLink.Role? = nil, title: String, item: Shares.Item? = nil, canShare: Bool? = nil, link: String? = nil) {
        self.target = target
        self.role = role
        self.title = title
        self.item = item
        self.canShare = canShare
        self.link = link
    }
}

/// Send to People: the people on the server, searchable, a switch each,
/// and an optional message. Each person picked gets a direct message with
/// the message and the item's link under its name (`[Title](link)`), in
/// the DM with them, found or opened (Happy Messaging); a Space or an
/// automaton is also shared with them where it was private
/// (`POST /v0/shares`), and they find it in their Recent, marked new. The
/// bar's Share sends; once it went the page says to how many and closes,
/// and a refusal says why and stays. Trying again never sends twice: each
/// person's message keeps its IDs, and whoever has it is skipped.
final class ShareViewController: SettingsPageViewController, UISearchResultsUpdating {
    private typealias W = Strings.Shares
    private let session: Session
    private let subject: ShareSubject
    private let link: String?
    private let shares: Bool
    private var everyone: [(id: String, name: String)]?
    private(set) var chosen: [String] = []
    private(set) var message = ""
    private var query = ""
    private var working = false
    private var sharedCount: Int?
    /// The share, made once: one mutation however often it is tried.
    private let shareMutation = ClientID.make()
    private var shareDone = false
    /// Each person's message, by user: its ID and mutation ID, and whether it went.
    private var posts: [String: (id: String, mutation: String)] = [:]
    private var posted: Set<String> = []
    /// Hears the share land, with the people it went to.
    var onShared: ((Int) -> Void)?

    init(session: Session, subject: ShareSubject) {
        self.session = session
        self.subject = subject
        link = ShareActions.link(subject, session: session)
        shares = subject.item != nil && ShareActions.offered(session, canShare: subject.canShare)
        super.init(title: W.title)
        navigationItem.prompt = subject.title.isEmpty ? nil : subject.title
    }

    convenience init(session: Session, item: Shares.Item, title: String) {
        self.init(session: session, subject: ShareSubject(nil, title: title, item: item, canShare: true))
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
    }

    /// The server's members, the person left out; the team the account
    /// knows when they can't be read.
    private func read() {
        let (client, me, engine) = (session.client, session.home.userId, session.engine)
        Task { @MainActor [weak self] in
            var found: [(id: String, name: String)]
            let known = await engine.teammates()
            if let members = try? await client.members() {
                found = members.compactMap { member in
                    guard let id = member.userId, id != me else { return nil }
                    return (id, member.name ?? known[id]?.name ?? Strings.Messaging.someone)
                }
            } else {
                found = known.values.filter { $0.id != me }.map { ($0.id, $0.name) }
            }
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
        guard let everyone else { return [] }
        guard !query.trimmingCharacters(in: .whitespaces).isEmpty else { return everyone }
        let matched = HappyCore.Search.ranked(everyone, query: query, limit: .max) { $0.name }
        let ids = Set(matched.map(\.id))
        return matched + everyone.filter { chosen.contains($0.id) && !ids.contains($0.id) }
    }

    override func makeRows() -> [[SettingsRow]] {
        if let sharedCount {
            return [[SettingsRow(id: "shared", title: W.shared(sharedCount), icon: ("checkmark", .green), accessory: .none)]]
        }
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
        var rows = list.map { person in
            let selected = chosen.contains(person.id)
            return SettingsRow(id: "person-\(person.id)", title: person.name, icon: ("person-outline", .gray), accessory: .toggle, isOn: selected,
                               toggled: { [weak self] on in self?.set(person.id, on) }, dimmed: !selected && chosen.count >= Shares.maxPeople)
        }
        rows[0].header = W.people
        return [[messageRow], rows]
    }

    private func set(_ id: String, _ on: Bool) {
        if on, !chosen.contains(id) {
            guard chosen.count < Shares.maxPeople else { return Alerts.show(W.failedTitle, W.tooMany(Shares.maxPeople), on: self) }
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

    /// What each person's DM says: the message, then the link under the
    /// item's name, which every client draws as a card of what it names.
    static func text(note: String, title: String, link: String) -> String {
        // The chat's Markdown has no escapes: what would end the words goes.
        let words = title.replacingOccurrences(of: "[", with: "(").replacingOccurrences(of: "]", with: ")")
            .components(separatedBy: .newlines).joined(separator: " ").trimmingCharacters(in: .whitespaces)
        let linked = "[\(words)](\(link))"
        return note.isEmpty ? linked : note + "\n\n" + linked
    }

    @objc private func send() {
        guard !chosen.isEmpty, !working, sharedCount == nil else { return }
        working = true
        updateSend()
        let spinner = UIActivityIndicatorView(style: .medium)
        spinner.startAnimating()
        let button = navigationItem.rightBarButtonItem
        navigationItem.rightBarButtonItem = UIBarButtonItem(customView: spinner)
        let (client, messaging, people, message) = (session.client, session.engine.messaging, chosen, message)
        Task { @MainActor [weak self] in
            guard let self else { return }
            do {
                var count = people.count
                if shares, !shareDone, let item = subject.item {
                    let outcome = try await client.share(item, with: people, message: message, mutationId: shareMutation)
                    shareDone = true
                    if !outcome.shared.isEmpty { count = outcome.shared.count }
                }
                if let link {
                    let text = Self.text(note: message, title: subject.title, link: link)
                    for person in people where !posted.contains(person) {
                        let ids = posts[person] ?? (ClientID.make(), ClientID.make())
                        posts[person] = ids
                        let dm = try await messaging.openDM(userIds: [person])
                        _ = try await client.postMessage(dm.id, id: ids.id, text: text, mentions: [], mentionsChannel: false, attachments: [],
                                                         replyToId: nil, mutationId: ids.mutation)
                        posted.insert(person)
                    }
                    count = people.count
                }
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
                navigationItem.rightBarButtonItem = button
                working = false
                updateSend()
                let said = (error as? Shares.Failure).map(W.failure) ?? (shareDone || subject.item == nil ? Store.describe(error) : W.failure(.other))
                Alerts.show(W.failedTitle, said, on: presentedViewController == nil ? self : navigationController ?? self)
            }
        }
    }
}

/// Every Share button's one sheet (desktop's and Android's "Share
/// anything"): Copy Link, Share Link… (the system's sheet with the link),
/// and Send to People… (`ShareViewController`), each where it is offered.
/// The link is what Copy Link copies (`CopyLinkItem`): a share link on
/// link.happy.page, a Happy Cloud server's web address, or a settings
/// page's `happy://settings/<page>`.
@MainActor
enum ShareActions {
    /// The server shares this one with people (`capabilities.shares`) and
    /// says the person may.
    static func offered(_ session: Session, canShare: Bool?) -> Bool {
        canShare == true && session.home.serves(Shares.capability)
    }

    /// Send to People… is offered: a link to send where the person is a
    /// team's user (Happy Messaging is theirs), or a share the server takes.
    static func sendOffered(_ subject: ShareSubject, session: Session) -> Bool {
        let sends = session.home.userId != nil && link(subject, session: session) != nil
        return sends || (subject.item != nil && offered(session, canShare: subject.canShare))
    }

    /// The people picker for `subject`, over `host`.
    static func present(_ subject: ShareSubject, session: Session, from host: UIViewController) {
        let picker = ShareViewController(session: session, subject: subject)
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
            return CopyLinkItem.link(.reference(.init(kind: .agent, id: agentId)), in: session)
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

    /// Copy Link, Share Link… and Send to People…, each where it is offered.
    static func menuItems(_ subject: ShareSubject, session: Session, from host: UIViewController, source: UIView? = nil,
                          item barItem: UIBarButtonItem? = nil) -> [MenuItem] {
        var items: [MenuItem] = []
        if let link = link(subject, session: session) {
            items.append(MenuItem(title: Strings.Shares.copyLink, icon: "link-outline") { CopyLinkItem.copy(link) })
            items.append(MenuItem(title: Strings.Shares.shareLink, icon: "share-outline") { [weak host, weak barItem] in
                guard let host else { return }
                shareLink(link, from: host, item: barItem, view: source)
            })
        }
        if sendOffered(subject, session: session) {
            items.append(MenuItem(title: Strings.Shares.sendToPeople, icon: "paper-plane-outline") { [weak host, weak session] in
                guard let host, let session else { return }
                present(subject, session: session, from: host)
            })
        }
        return items
    }

    /// The same, as UIKit menu actions.
    static func actions(_ subject: ShareSubject, session: Session, from host: UIViewController, source: UIView? = nil,
                        item barItem: UIBarButtonItem? = nil) -> [UIAction] {
        menuItems(subject, session: session, from: host, source: source, item: barItem).map { menuItem in
            UIAction(title: menuItem.title, image: Glyphs.image(menuItem.icon, size: 20)) { _ in menuItem.run() }
        }
    }

    /// A screen's Share button: its menu is the sheet; nil where nothing is offered.
    static func barItem(_ subject: ShareSubject, session: Session, from host: UIViewController, identifier: String) -> UIBarButtonItem? {
        let item = UIBarButtonItem(image: .icon(.ionicons("share-outline"), size: 22), menu: nil)
        let made = Self.actions(subject, session: session, from: host, item: item)
        guard !made.isEmpty else { return nil }
        item.menu = UIMenu(title: subject.title, children: made)
        item.accessibilityLabel = Strings.Shares.title
        item.accessibilityIdentifier = identifier
        return item
    }

    /// The same, for a screen whose subject changes while it is up (a
    /// renamed task): what it shares is asked when the menu opens.
    static func barItem(identifier: String, session: Session, from host: UIViewController, subject: @escaping @MainActor () -> ShareSubject?) -> UIBarButtonItem {
        let item = UIBarButtonItem(image: .icon(.ionicons("share-outline"), size: 22), menu: nil)
        item.menu = UIMenu(children: [UIDeferredMenuElement.uncached { [weak host, weak item, weak session] done in
            guard let host, let session, let subject = subject() else { return done([]) }
            done(actions(subject, session: session, from: host, item: item))
        }])
        item.accessibilityLabel = Strings.Shares.title
        item.accessibilityIdentifier = identifier
        return item
    }

    /// A held row's or message's Share…: the sheet as an action sheet,
    /// for menus that hold no submenu.
    static func holdItem(_ subject: ShareSubject, session: Session, from host: UIViewController) -> MenuItem? {
        guard !menuItems(subject, session: session, from: host).isEmpty else { return nil }
        return MenuItem(title: Strings.Shares.share, icon: "share-outline") { [weak host, weak session] in
            guard let host, let session else { return }
            sheet(subject, session: session, from: host)
        }
    }

    /// The sheet as an action sheet over `host`.
    static func sheet(_ subject: ShareSubject, session: Session, from host: UIViewController, source: UIView? = nil) {
        let top = host.presentedViewController ?? host
        let sheet = UIAlertController(title: subject.title.isEmpty ? nil : subject.title, message: nil, preferredStyle: .actionSheet)
        for item in menuItems(subject, session: session, from: top, source: source) {
            sheet.addAction(UIAlertAction(title: item.title, style: .default) { _ in item.run() })
        }
        sheet.addAction(UIAlertAction(title: Strings.Common.cancel, style: .cancel))
        if let popover = sheet.popoverPresentationController {
            popover.sourceView = source ?? top.view
            popover.sourceRect = source?.bounds ?? CGRect(x: top.view.bounds.midX, y: top.view.bounds.midY, width: 0, height: 0)
        }
        top.present(sheet, animated: true)
    }

    // MARK: A Space's or an automaton's

    private static func subject(_ item: Shares.Item, title: String, canShare: Bool?, preview: Bool, agentId: String?, session: Session) -> ShareSubject {
        ShareSubject(nil, title: title, item: item, canShare: canShare, link: link(item, preview: preview, agentId: agentId, session: session))
    }

    /// A Space's or an automaton's sheet, as menu items.
    static func menuItems(_ item: Shares.Item, title: String, canShare: Bool?, preview: Bool = false, agentId: String? = nil, session: Session, from host: UIViewController,
                          source: UIView? = nil) -> [MenuItem] {
        menuItems(subject(item, title: title, canShare: canShare, preview: preview, agentId: agentId, session: session), session: session, from: host, source: source)
    }

    /// The same, as UIKit menu actions.
    static func actions(_ item: Shares.Item, title: String, canShare: Bool?, preview: Bool = false, agentId: String? = nil, session: Session, from host: UIViewController,
                        source: UIView? = nil) -> [UIAction] {
        actions(subject(item, title: title, canShare: canShare, preview: preview, agentId: agentId, session: session), session: session, from: host, source: source)
    }
}
#endif
