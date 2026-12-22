#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// "Forward to…": the person's channels and DMs, the latest first and
/// searchable, a switch each, and an optional message sent before the one
/// forwarded. The bar's Forward sends to every chat picked, each on its
/// own (`MessagingLibrary.forward`); once all of them took it the page says
/// so and closes. The chats that didn't stay picked and are named, and
/// Forward tries only those again, under the same IDs.
final class ForwardViewController: SettingsPageViewController, UISearchResultsUpdating, UITextFieldDelegate {
    private typealias W = Strings.Messaging
    private let library: MessagingLibrary
    private let me: String?
    private let source: MessagingWire.ForwardSource
    private let comment = UITextField()
    private var chats: [(id: String, title: String, glyph: String)]?
    private(set) var chosen: [String] = []
    private var query = ""
    private var working = false
    private var sent = false
    /// The last try, whose IDs the next keeps.
    private var forward: MessageForward?
    private var following: Task<Void, Never>?

    init(library: MessagingLibrary, me: String?, source: MessagingWire.ForwardSource) {
        self.library = library
        self.me = me
        self.source = source
        super.init(title: W.forwardTo)
    }

    // Not `isolated deinit` (see `Watch`).
    deinit { following?.cancel() }

    /// The picker for `source`, over `host`.
    static func present(_ source: MessagingWire.ForwardSource, session: Session, from host: UIViewController) {
        let picker = ForwardViewController(library: session.engine.messaging, me: session.home.userId, source: source)
        let navigation = UINavigationController(rootViewController: picker)
        HeaderBar.apply(to: navigation.navigationBar)
        navigation.modalPresentationStyle = .formSheet
        host.present(navigation, animated: true)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "forward-picker"
        scroll.keyboardDismissMode = .interactive
        let search = UISearchController(searchResultsController: nil)
        search.searchResultsUpdater = self
        search.obscuresBackgroundDuringPresentation = false
        search.hidesNavigationBarDuringPresentation = false
        search.searchBar.placeholder = W.searchChats
        navigationItem.searchController = search
        navigationItem.hidesSearchBarWhenScrolling = false
        navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .cancel, primaryAction: UIAction { [weak self] _ in self?.close() })
        navigationItem.rightBarButtonItem = UIBarButtonItem(title: W.forward, style: .done, target: self, action: #selector(send))
        navigationItem.rightBarButtonItem?.accessibilityIdentifier = "forward-send"
        comment.font = SettingsCardView.RowView.titleFont
        comment.textColor = UIColor(Palette.settingsText)
        comment.tintColor = UIColor(Palette.settingsPrimary)
        comment.placeholder = W.addMessage
        comment.clearButtonMode = .whileEditing
        comment.autocapitalizationType = .sentences
        comment.returnKeyType = .done
        comment.delegate = self
        comment.accessibilityIdentifier = "forward-message"
        scroll.addSubview(comment)
        updateSend()
        following = Task { [weak self, library] in
            for await state in await library.states() {
                guard let self, !Task.isCancelled else { return }
                show(state)
            }
        }
    }

    private func show(_ state: MessagingLibrary.State) {
        guard state.loaded else { return }
        let names = state.names
        chats = state.channels.filter { $0.channel.archivedAt == nil }
            .sorted { ($0.channel.lastMessageAt ?? $0.channel.createdAt) > ($1.channel.lastMessageAt ?? $1.channel.createdAt) }
            .map { joined in
                let channel = joined.channel
                let glyph = switch channel.kind {
                case .channel: channel.visibility == .private ? "lock-closed-outline" : "hash"
                case .dm: MessagingRules.others(channel, me: me).count > 1 ? "people-outline" : "person-outline"
                }
                // A channel's glyph says it is one: its name stands alone.
                return (joined.id, channel.kind == .channel ? channel.name ?? "" : MessagingRules.title(channel, me: me, names: names), glyph)
            }
        // One left or archived meanwhile can't be sent to.
        chosen.removeAll { id in chats?.contains { $0.id == id } != true }
        updateSend()
        reload()
    }

    func updateSearchResults(for searchController: UISearchController) {
        let next = searchController.searchBar.text ?? ""
        guard next != query else { return }
        query = next
        reload()
    }

    /// The chats shown: those `query` names, best first, the picked ones
    /// staying in the list.
    private var shown: [(id: String, title: String, glyph: String)] {
        guard let chats else { return [] }
        guard !query.trimmingCharacters(in: .whitespaces).isEmpty else { return chats }
        let matched = HappyCore.Search.ranked(chats, query: query, limit: .max) { $0.title }
        let ids = Set(matched.map(\.id))
        return matched + chats.filter { chosen.contains($0.id) && !ids.contains($0.id) }
    }

    override func makeRows() -> [[SettingsRow]] {
        if sent { return [[SettingsRow(id: "forwarded", title: W.forwarded, icon: ("checkmark", .green), accessory: .none)]] }
        // Its words are the field over it.
        let field = SettingsRow(id: "message", title: "", accessory: .none, action: { [weak self] in self?.comment.becomeFirstResponder() })
        func only(_ id: String, _ title: String) -> [[SettingsRow]] { [[field], [SettingsRow(id: id, title: title, accessory: .none, dimmed: true)]] }
        guard let chats else { return only("loading", W.loadingChannels) }
        guard !chats.isEmpty else { return only("empty", W.noChats) }
        let list = shown
        guard !list.isEmpty else { return only("none", W.noChatsMatch) }
        return [[field], list.map { chat in
            SettingsRow(id: "chat-\(chat.id)", title: chat.title, icon: (chat.glyph, .gray), accessory: .toggle, isOn: chosen.contains(chat.id),
                        toggled: { [weak self] on in self?.set(chat.id, on) })
        }]
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        comment.isHidden = sent
        comment.frame = titleFrame("message") ?? .zero
        scroll.bringSubviewToFront(comment)
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        textField.resignFirstResponder()
        return true
    }

    private func set(_ id: String, _ on: Bool) {
        if on, !chosen.contains(id) { chosen.append(id) }
        if !on { chosen.removeAll { $0 == id } }
        updateSend()
    }

    private func updateSend() {
        navigationItem.rightBarButtonItem?.isEnabled = !chosen.isEmpty && !working && !sent
    }

    /// Closed by what presented it: `dismiss` here would close only the
    /// search presented over it, or an alert.
    private func close() {
        (navigationController ?? self).presentingViewController?.dismiss(animated: true)
    }

    @objc private func send() {
        guard !chosen.isEmpty, !working, !sent else { return }
        working = true
        comment.isEnabled = false
        let button = navigationItem.rightBarButtonItem
        let spinner = UIActivityIndicatorView(style: .medium)
        spinner.startAnimating()
        navigationItem.rightBarButtonItem = UIBarButtonItem(customView: spinner)
        let words = comment.text ?? ""
        let going = forward?.again(comment: words, to: chosen) ?? MessageForward(source: source, comment: words, to: chosen)
        Task { @MainActor [weak self, library] in
            // Carried through though the sheet is closed meanwhile.
            let done = await library.forward(going)
            guard let self else { return }
            working = false
            comment.isEnabled = true
            navigationItem.rightBarButtonItem = button
            forward = done
            guard done.failed.isEmpty else { return failed(done) }
            sent = true
            updateSend()
            navigationItem.searchController?.isActive = false
            comment.resignFirstResponder()
            reload()
            Haptics.play(.send)
            UIAccessibility.post(notification: .announcement, argument: W.forwarded)
            try? await Task.sleep(for: .milliseconds(900))
            close()
        }
    }

    /// The chats it didn't reach stay picked, and are named.
    private func failed(_ done: MessageForward) {
        let left = done.failed.map(\.channelId)
        chosen = left
        updateSend()
        reload()
        let host = presentedViewController == nil ? self : navigationController ?? self
        if done.failed.contains(where: { $0.failure == .sourceDeleted }) {
            return Alerts.show(W.failed, W.forwardSourceDeleted, on: host)
        }
        let names = left.map { id in chats?.first { $0.id == id }.map { $0.glyph == "hash" || $0.glyph == "lock-closed-outline" ? "#" + $0.title : $0.title } ?? "" }
        Alerts.show(W.forwardFailed(names), W.forwardFailedBody, on: host)
    }
}
#endif
