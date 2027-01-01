#if canImport(UIKit)
import HappyCore
import HappyWire
import UIKit

/// The person's inbox (sidebar-folders-mentions-presence 12): what
/// concerns them directly, newest first, the unread under New and the
/// rest under Earlier. A tap reads the entry and opens it: a message's
/// conversation on the message, lit.
/// Kept current by their `inbox.*` events while it is open. Only where
/// health's inbox flag is on.
final class InboxViewController: SettingsPageViewController {
    private let session: Session
    private var list = InboxList()
    private var failed = false
    private var readingOn = false
    private var following: Task<Void, Never>?
    /// The automations' names, by their conversation's agent: home has no
    /// row for one, which the inbox names all the same.
    private var automations: [String: String]
    private var watch: Watch?

    init(session: Session) {
        self.session = session
        automations = session.home.automata.mapValues(\.name)
        super.init(title: Strings.Inbox.title)
        watch = session.watchHome { [weak self] home in
            guard let self else { return }
            let names = home.automata.mapValues(\.name)
            guard names != automations else { return }
            automations = names
            reload()
        }
        session.viewerPeople.watch(self) { [weak self] in self?.reload() }
    }

    deinit { following?.cancel() }

    override func viewDidLoad() {
        super.viewDidLoad()
        sidebarVisited(.item("nav:inbox"), session: session)
        view.accessibilityIdentifier = "inbox"
        let readAll = UIBarButtonItem(image: Glyphs.image("checkmark-done-outline", size: 22), style: .plain, target: self, action: #selector(markAllRead))
        readAll.accessibilityLabel = Strings.Inbox.markAllRead
        readAll.accessibilityIdentifier = "inbox-read-all"
        navigationItem.rightBarButtonItem = readAll
        follow()
        readFirst()
    }

    private static var now: Double { Date().timeIntervalSince1970 * 1000 }

    // MARK: Reading

    /// The first page, read again: on opening, after a gap, and after a
    /// read made elsewhere (a conversation read past its messages).
    private func readFirst() {
        let client = session.client
        Task { @MainActor [weak self] in
            do {
                let page = try await client.inbox()
                self?.list.first(page)
                self?.failed = false
            } catch {
                self?.failed = true
            }
            self?.shown()
        }
    }

    private func readOn() {
        guard !readingOn, let before = list.nextBefore else { return }
        readingOn = true
        reload()
        let client = session.client
        Task { @MainActor [weak self] in
            let page = try? await client.inbox(before: before)
            guard let self else { return }
            readingOn = false
            if let page { list.next(page) }
            shown()
        }
    }

    private func follow() {
        guard following == nil else { return }
        let store = session.store
        following = Task { [weak self] in
            let events = await store.events(matching: [InboxList.created, InboxList.updated], onResume: true) { _ in true }
            for await event in events {
                guard let self else { return }
                switch event {
                case .event(let envelope):
                    let payload = envelope["payload"] ?? .null
                    if envelope["type"]?.stringValue == InboxList.created {
                        if list.created(payload) { shown() }
                    } else if let unread = payload["unread"]?.numberValue.flatMap({ Int(exactly: $0) }), unread != list.unread {
                        // Which ones were read isn't said: the first page says.
                        list.counted(unread)
                        readFirst()
                    }
                case .resync:
                    readFirst()
                }
            }
        }
    }

    private func shown() {
        session.viewerPeople.want(list.entries.filter { $0.actor.kind == "user" }.map(\.actor.id))
        reload()
    }

    // MARK: Acts

    @objc private func markAllRead() {
        guard list.unread > 0 || list.entries.contains(where: \.unread) else { return }
        Haptics.play(.pick)
        list.readAll(at: Self.now)
        reload()
        let client = session.client
        Task { @MainActor [weak self] in
            do {
                let unread = try await client.readInbox(all: true)
                self?.list.counted(unread)
            } catch {
                self?.readFirst()
            }
        }
    }

    private func open(_ entry: InboxEntry) {
        if entry.unread {
            list.read([entry.id], at: Self.now)
            list.counted(list.unread - 1)
            reload()
            let client = session.client
            Task { @MainActor [weak self] in
                if let unread = try? await client.readInbox([entry.id]) { self?.list.counted(unread) }
            }
        }
        switch entry.conversation {
        case .channel(let channelId):
            navigationController?.pushViewController(ChannelViewController(session: session, channelId: channelId, title: channelTitle(channelId), focusing: entry.messageId), animated: true)
        case .agent(let agentId, _, let automatonId):
            if let automatonId { session.namedAutomata[agentId] = .hint(id: automatonId, name: conversationTitle(agentId) ?? "", agentId: agentId) }
            session.warm.tap(agentId)
            navigationController?.pushViewController(ChatViewController(session: session, agentId: agentId, title: conversationTitle(agentId) ?? "", spaceId: nil, intro: nil,
                                                                        focusing: entry.messageId), animated: true)
        case nil: break
        }
    }

    // MARK: Words

    private var rowsByAgent: [String: Row] {
        var rows: [String: Row] = [:]
        for row in session.home.allRows where row.kind != .section {
            if let agentId = row.agentId, rows[agentId] == nil { rows[agentId] = row }
        }
        return rows
    }

    private func actorName(_ actor: InboxEntry.Actor, agents: [String: Row]) -> String {
        if actor.kind == "user" {
            return session.viewerPeople.user(actor.id).map { $0.name.isEmpty ? Strings.Viewers.someone : $0.name } ?? Strings.Viewers.someone
        }
        return agents[actor.id]?.label ?? automations[actor.id] ?? Strings.Inbox.anAgent
    }

    private func channelTitle(_ channelId: String) -> String? {
        session.home.allRows.first { $0.targetKind == MessagingRows.channelKind && $0.targetId == channelId }.map(MessagingRows.screenTitle)
    }

    private func conversationTitle(_ agentId: String) -> String? {
        rowsByAgent[agentId]?.label ?? automations[agentId]
    }

    private func place(_ entry: InboxEntry, agents: [String: Row]) -> String? {
        switch entry.conversation {
        // "#design" in a sentence, the bar's "# design" closed up.
        case .channel(let channelId): channelTitle(channelId).map { $0.hasPrefix("# ") ? "#" + $0.dropFirst(2) : $0 }
        case .agent(let agentId, _, _): agents[agentId]?.label ?? automations[agentId]
        case nil: nil
        }
    }

    private func row(_ entry: InboxEntry, agents: [String: Row], now: Double) -> SettingsRow {
        let who = actorName(entry.actor, agents: agents)
        let title = switch entry.kind {
        case .mention: Strings.Inbox.mentioned(who, in: place(entry, agents: agents))
        case .reaction: Strings.Inbox.reacted(who, entry.emoji ?? "", in: place(entry, agents: agents))
        case .pin: Strings.Inbox.pinned(who, in: place(entry, agents: agents))
        }
        let glyph = switch entry.kind {
        case .mention: "at"
        case .reaction: "happy-outline"
        case .pin: "pin-outline"
        }
        // When at a glance, as a run's is: "now", "5m", "3h", a weekday, a date.
        let when = Strings.Pipelines.ago(Date(timeIntervalSince1970: entry.createdAt / 1000), now: Date(timeIntervalSince1970: now / 1000), calendar: .current)
        // A mention's link reads as its "@Name".
        let excerpt = entry.excerpt.map { Mentions.shown($0, home: session.mentionHome).text.split(whereSeparator: \.isNewline).joined(separator: " ") }
        var row = SettingsRow(id: "inbox-\(entry.id)", title: title, icon: (glyph, entry.unread ? .blue : .gray), value: when, subtitle: excerpt,
                              action: { [weak self] in self?.open(entry) })
        row.subtitleLines = 2
        row.wrapsText = true
        row.spoken = [entry.unread ? Strings.Inbox.unread : nil, title, excerpt, when].compactMap { $0 }.joined(separator: ", ")
        return row
    }

    override func makeRows() -> [[SettingsRow]] {
        guard list.loaded else {
            return [[SettingsRow(id: "loading", title: failed ? Strings.Inbox.failed : Strings.Inbox.loading, accessory: .none, dimmed: true)]]
        }
        guard !list.entries.isEmpty else { return [[SettingsRow(id: "empty", title: Strings.Inbox.empty, accessory: .none, dimmed: true)]] }
        let agents = rowsByAgent
        let now = Self.now
        var fresh = list.entries.filter(\.unread).map { row($0, agents: agents, now: now) }
        var earlier = list.entries.filter { !$0.unread }.map { row($0, agents: agents, now: now) }
        if !fresh.isEmpty { fresh[0].header = Strings.Inbox.new }
        if !earlier.isEmpty { earlier[0].header = Strings.Inbox.earlier }
        var more: [SettingsRow] = []
        if list.nextBefore != nil {
            var row = SettingsRow(id: "inbox-more", title: readingOn ? Strings.Inbox.loading : Strings.Inbox.more, accessory: .none, action: { [weak self] in self?.readOn() })
            row.dimmed = readingOn
            more = [row]
        }
        return [fresh, earlier, more].filter { !$0.isEmpty }
    }
}
#endif
