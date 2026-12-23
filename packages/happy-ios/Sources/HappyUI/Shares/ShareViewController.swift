#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// Share…: the people on the server to share a Space or an automaton
/// with, searchable, a switch each, and an optional message
/// (`POST /v0/shares`). Each recipient gets access where it was private
/// and finds it in their Recent, marked new. The bar's Share sends; once
/// the server took it the page says with how many and closes, and a
/// refusal says why and stays.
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
    /// Hears the share land, with the people it went to.
    var onShared: ((Int) -> Void)?

    init(session: Session, item: Shares.Item, title: String) {
        self.session = session
        self.item = item
        super.init(title: W.title)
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

/// Every Share's one menu (desktop's and Android's "Share anything"):
/// Copy link, Send to… (`ShareSending`), which opens one chat with the
/// link at the end of its draft for the person to send, and Share… (the
/// system's sheet with the link). The link is what Copy Link
/// copies (`CopyLinkItem`): a Happy Cloud server's web address, a share
/// link on link.happy.page elsewhere, or a settings page's
/// `happy://settings/<page>`.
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

    /// The Share menu, everywhere the same: Copy link, Send to… and
    /// Share… (the system's sheet), where `subject` has a link. The link
    /// itself is never shown.
    static func menuItems(_ subject: ShareSubject, session: Session, from host: UIViewController, source: UIView? = nil,
                          item barItem: UIBarButtonItem? = nil) -> [MenuItem] {
        guard let link = link(subject, session: session) else { return [] }
        return [
            MenuItem(title: Strings.Shares.copyLink, icon: "link-outline") { CopyLinkItem.copy(link, said: true) },
            MenuItem(title: Strings.Shares.sendTo, icon: "paper-plane-outline") { [weak host, weak session] in
                guard let host, let session else { return }
                ShareSending.start(.sharedLink(title: subject.title, link: link), session: session, from: host)
            },
            MenuItem(title: Strings.Shares.share, icon: "share-outline") { [weak host, weak barItem] in
                guard let host else { return }
                shareLink(link, from: host, item: barItem, view: source)
            },
        ]
    }

    /// The same, as UIKit menu actions.
    static func actions(_ subject: ShareSubject, session: Session, from host: UIViewController, source: UIView? = nil,
                        item barItem: UIBarButtonItem? = nil) -> [UIAction] {
        menuItems(subject, session: session, from: host, source: source, item: barItem).map(action)
    }

    private static func action(_ menuItem: MenuItem) -> UIAction {
        UIAction(title: menuItem.title, image: Glyphs.image(menuItem.icon, size: 20)) { _ in menuItem.run() }
    }

    /// A screen's Share button: its menu is the sheet; nil where nothing is offered.
    static func barItem(_ subject: ShareSubject, session: Session, from host: UIViewController, identifier: String) -> UIBarButtonItem? {
        let item = UIBarButtonItem(image: .icon(.ionicons("share-outline"), size: 22), menu: nil)
        let made = Self.actions(subject, session: session, from: host, item: item)
        guard !made.isEmpty else { return nil }
        item.menu = UIMenu(children: made)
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

    /// A held row's or message's Share: one item whose submenu is the
    /// Share menu; nil where there is no link. `share` stands in for
    /// Share… (a photo's or file's, which shares the file itself).
    static func holdItem(_ subject: ShareSubject, session: Session, from host: UIViewController, share: MenuItem? = nil) -> MenuItem? {
        var items = menuItems(subject, session: session, from: host)
        guard !items.isEmpty else { return nil }
        if let share { items[items.count - 1] = share }
        return MenuItem(title: Strings.Shares.title, icon: "share-outline", children: items)
    }

    /// A held photo's or file's Share in its action sheet: the Share
    /// menu as a sheet of its own, Share… sharing the file itself.
    static func sheetAction(_ item: MenuItem, shareFile: @escaping @MainActor () -> Void, from host: UIViewController, source: UIView, rect: CGRect) -> UIAlertAction {
        UIAlertAction(title: item.title, style: .default) { [weak host, weak source] _ in
            guard let host, let source else { return }
            let menu = UIAlertController(title: nil, message: nil, preferredStyle: .actionSheet)
            for (index, child) in item.children.enumerated() {
                let last = index == item.children.count - 1
                menu.addAction(UIAlertAction(title: child.title, style: .default) { _ in last ? shareFile() : child.run() })
            }
            menu.addAction(UIAlertAction(title: Strings.Common.cancel, style: .cancel))
            menu.popoverPresentationController?.sourceView = source
            menu.popoverPresentationController?.sourceRect = rect
            (host.presentedViewController ?? host).present(menu, animated: true)
        }
    }

    // MARK: A Space's or an automaton's

    /// A Space's or an automaton's Share menu, then People with Access… where the person may
    /// let people in (`POST /v0/shares`, its own page, as before).
    static func menuItems(_ item: Shares.Item, title: String, canShare: Bool?, preview: Bool = false, agentId: String? = nil, session: Session, from host: UIViewController,
                          source: UIView? = nil) -> [MenuItem] {
        let subject = ShareSubject(nil, title: title, link: link(item, preview: preview, agentId: agentId, session: session))
        var items = menuItems(subject, session: session, from: host, source: source)
        if offered(session, canShare: canShare) {
            items.append(MenuItem(title: Strings.Shares.access, icon: "person-add-outline") { [weak host, weak session] in
                guard let host, let session else { return }
                present(item, title: title, session: session, from: host)
            })
        }
        return items
    }

    /// The same, as UIKit menu actions.
    static func actions(_ item: Shares.Item, title: String, canShare: Bool?, preview: Bool = false, agentId: String? = nil, session: Session, from host: UIViewController,
                        source: UIView? = nil) -> [UIAction] {
        menuItems(item, title: title, canShare: canShare, preview: preview, agentId: agentId, session: session, from: host, source: source).map(action)
    }
}
#endif
