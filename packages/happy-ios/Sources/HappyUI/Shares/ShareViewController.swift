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

/// Where Share… and Share Link… are offered, and what they open.
@MainActor
enum ShareActions {
    /// Share… is offered: the server shares (`capabilities.shares`) and
    /// says the person may share this one.
    static func offered(_ session: Session, canShare: Bool?) -> Bool {
        canShare == true && session.home.serves(Shares.capability)
    }

    /// The people picker for `item`, over `host`.
    static func present(_ item: Shares.Item, title: String, session: Session, from host: UIViewController) {
        let picker = ShareViewController(session: session, item: item, title: title)
        let navigation = UINavigationController(rootViewController: picker)
        HeaderBar.apply(to: navigation.navigationBar)
        navigation.modalPresentationStyle = .formSheet
        (host.presentedViewController == nil ? host : host.presentedViewController!).present(navigation, animated: true)
    }

    /// The link of what's on screen, if it has one: a Space's (live or its
    /// draft) or an automaton's conversation.
    static func link(_ item: Shares.Item, preview: Bool = false, agentId: String? = nil, session: Session) -> String? {
        switch item {
        case .space(let id):
            let spaceLink = HappyLink(.reference(.init(kind: .space, id: id, preview: preview)), instanceId: session.instanceId)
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
        host.present(sheet, animated: true)
    }

    /// Share… and Share Link… as menu items, each where it is offered.
    static func menuItems(_ item: Shares.Item, title: String, canShare: Bool?, preview: Bool = false, agentId: String? = nil, session: Session, from host: UIViewController,
                          source: UIView? = nil) -> [MenuItem] {
        var items: [MenuItem] = []
        if offered(session, canShare: canShare) {
            items.append(MenuItem(title: Strings.Shares.share, icon: "person-add-outline") { [weak host, weak session] in
                guard let host, let session else { return }
                present(item, title: title, session: session, from: host)
            })
        }
        if let link = link(item, preview: preview, agentId: agentId, session: session) {
            items.append(MenuItem(title: Strings.Shares.shareLink, icon: "share-outline") { [weak host] in
                guard let host else { return }
                shareLink(link, from: host, view: source)
            })
        }
        return items
    }

    /// The same, as UIKit menu actions.
    static func actions(_ item: Shares.Item, title: String, canShare: Bool?, preview: Bool = false, agentId: String? = nil, session: Session, from host: UIViewController,
                        source: UIView? = nil) -> [UIAction] {
        menuItems(item, title: title, canShare: canShare, preview: preview, agentId: agentId, session: session, from: host, source: source).map { menuItem in
            UIAction(title: menuItem.title, image: Glyphs.image(menuItem.icon, size: 20)) { _ in menuItem.run() }
        }
    }
}
#endif
