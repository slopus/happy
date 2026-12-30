import Foundation
import HappyWire

/// The places the chat picker lists, as the person's sidebar has them, for
/// whoever sends something somewhere: a message forwarded in the app, or
/// what another app shared. It knows neither. Codable, so the app can keep
/// one for the share extension to show at once.
public struct ChatPicker: Codable, Equatable, Sendable {
    /// Where a row leads.
    public enum Destination: Codable, Hashable, Sendable {
        case channel(String)
        /// A bot's, task's or automaton's conversation, by its agent.
        case agent(String)
        /// A teammate with no DM yet: choosing them makes it.
        case person(String)
    }

    public enum Kind: String, Codable, Sendable { case channel, directMessage, bot, task, automaton, person }

    public struct Chat: Codable, Equatable, Sendable, Identifiable {
        public var destination: Destination
        public var kind: Kind
        /// Its name and mark, as the sidebar's row has them.
        public var title: String
        public var mark: Row.Mark
        /// Its last message on one line; nil while it isn't known.
        public var line: String?
        /// When that was written, in ms.
        public var time: Double?
        /// The name is a placeholder's ("New Tab").
        public var isPlaceholder: Bool

        public var id: Destination { destination }

        public init(destination: Destination, kind: Kind, title: String, mark: Row.Mark, line: String? = nil, time: Double? = nil, isPlaceholder: Bool = false) {
            self.destination = destination
            self.kind = kind
            self.title = title
            self.mark = mark
            self.line = line
            self.time = time
            self.isPlaceholder = isPlaceholder
        }

        /// The sidebar's row it reads as, for what draws one's mark.
        public var row: Row {
            let target = switch kind {
            case .channel, .directMessage, .person: MessagingRows.channelKind
            case .bot: "bot"
            case .task: "task"
            case .automaton: "automaton"
            }
            return Row(id: "picker", nodeId: "picker", kind: .space, label: title, mark: mark, targetKind: target)
        }
    }

    /// Pinned in the sidebar's shown space, in its order.
    public var pinned: [Chat]
    /// The rest of that space, in its order; without a layout, everything
    /// by its last word.
    public var recent: [Chat]
    /// What the sidebar doesn't show, hidden or in another space: only
    /// found by searching.
    public var others: [Chat]
    /// The teammates the person has no DM with: only found by searching.
    public var people: [Chat]
    /// What the server calls members' own agents (`ChannelAgent`), kept for
    /// the share extension, which holds no home; nil where it isn't known.
    public var agentName: String?

    public init(pinned: [Chat] = [], recent: [Chat] = [], others: [Chat] = [], people: [Chat] = [], agentName: String? = nil) {
        self.pinned = pinned
        self.recent = recent
        self.others = others
        self.people = people
        self.agentName = agentName
    }

    public var isEmpty: Bool { pinned.isEmpty && recent.isEmpty && others.isEmpty && people.isEmpty }

    // MARK: Making

    /// From what the app holds. `agents`: agent conversations are places
    /// too; `subtasks`: those under a task as well (Send to…'s).
    /// `plain`: a message's words as they read, tags and links named.
    public static func make(home: HomeSnapshot, messaging: MessagingLibrary.State, teammates: [TeamUser], agents: Bool, subtasks: Bool = false, plain: (String) -> String = { $0 }) -> ChatPicker {
        let me = home.userId
        var people = messaging.people
        for user in teammates where people[user.id] == nil { people[user.id] = user }
        let names = people.mapValues(\.name)
        let photos: [String: String?] = people.compactMapValues { person in person.photo.map { $0.thumbhash } }
        var chats: [Destination: Chat] = [:]
        // By their last word, for a sidebar without a layout.
        var all: [(chat: Chat, at: Double)] = []
        func hold(_ chat: Chat, at time: Double?) {
            guard chats[chat.id] == nil else { return }
            chats[chat.id] = chat
            all.append((chat, time ?? 0))
        }
        for joined in messaging.channels where joined.channel.archivedAt == nil {
            hold(chat(joined, me: me, names: names, photos: photos, agent: home.chiefOfStaffName, plain: plain), at: joined.channel.lastMessageAt ?? joined.channel.createdAt)
        }
        let arranged = (home.arranged ?? []).filter { $0.depth == 0 && $0.arranged != nil }
        if agents {
            for row in home.allRows + arranged.flatMap({ [$0] + $0.tiles }) where row.depth == 0 || subtasks {
                guard let chat = chat(row, archiving: home.archivingTasks) else { continue }
                // An archived automaton takes no messages.
                if let agentId = row.agentId, home.automataArchived[agentId] != nil { continue }
                hold(chat, at: row.activityTime)
            }
            // Every automaton takes messages, though the sidebar has a row
            // for few of them.
            for automaton in home.automataListed ?? [] where automaton.archivedAt == nil {
                guard let agentId = automaton.agentId else { continue }
                let name = automaton.name.isEmpty ? automaton.username ?? "" : automaton.name
                let mark = automaton.mark
                hold(Chat(destination: .agent(agentId), kind: .automaton, title: name, mark: mark, time: automaton.status?.updatedAt), at: automaton.status?.updatedAt)
            }
        }
        var picker = ChatPicker(agentName: home.chiefOfStaffName)
        if home.arranged != nil {
            var placed: Set<Destination> = []
            for row in arranged {
                // A split is its two items, tiles each their own.
                for item in row.kind == .tiles || row.kind == .split ? row.tiles : [row] {
                    // A split can stand among tiles only as one of its items.
                    guard let id = destination(item), let chat = chats[id], placed.insert(id).inserted else { continue }
                    if row.arranged?.widgetId != nil { picker.pinned.append(chat) } else { picker.recent.append(chat) }
                }
            }
            picker.others = all.map(\.chat).filter { !placed.contains($0.id) }
        } else {
            let hidden = Set(messaging.channels.filter(\.membership.hidden).map { Destination.channel($0.id) })
            let latest = all.enumerated().sorted { ($0.element.at, -$0.offset) > ($1.element.at, -$1.offset) }.map(\.element.chat)
            picker.recent = latest.filter { !hidden.contains($0.id) }
            picker.others = latest.filter { hidden.contains($0.id) }
        }
        let known = Set(messaging.channels.flatMap { joined -> [String] in
            let others = MessagingRules.others(joined.channel, me: me)
            return joined.channel.kind == .dm && others.count == 1 ? others : []
        })
        picker.people = teammates.filter { $0.id != me && !known.contains($0.id) && !$0.name.isEmpty }
            .sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
            .map { user in
                let mark: Row.Mark = user.photo.map { .image(path: TeamUser.photoPath(user.id), thumbhash: $0.thumbhash) } ?? .placeholder(seed: user.id)
                return Chat(destination: .person(user.id), kind: .person, title: user.name, mark: mark)
            }
        return picker
    }

    /// What `row` leads to; nil for a page, a Space, a widget or a project.
    private static func destination(_ row: Row) -> Destination? {
        guard row.kind == .space, row.openSpace == nil else { return nil }
        switch row.targetKind {
        case MessagingRows.channelKind: return row.targetId.map(Destination.channel)
        case "bot", "task", "automaton": return row.agentId.map(Destination.agent)
        default: return nil
        }
    }

    private static func chat(_ row: Row, archiving: Set<String>) -> Chat? {
        guard case .agent(let agentId)? = destination(row), let kind = row.targetKind.flatMap(Kind.init(rawValue:)) else { return nil }
        // Its agent is cleaning up before the archive: nobody writes to it.
        if kind == .task, let id = row.targetId, archiving.contains(id) { return nil }
        return Chat(destination: .agent(agentId), kind: kind, title: row.label, mark: row.mark, line: row.detail, time: row.activityTime, isPlaceholder: row.isPlaceholder)
    }

    private static func chat(_ joined: MessagingWire.JoinedChannel, me: String?, names: [String: String], photos: [String: String?], agent: String?, plain: (String) -> String) -> Chat {
        let row = MessagingRows.row(joined, me: me, names: names, photos: photos)
        return Chat(destination: .channel(joined.id), kind: row.isChannel ? .channel : .directMessage, title: row.label, mark: row.mark,
                    line: joined.lastMessage.map { line($0, me: me, names: names, agent: agent, plain: plain) }, time: joined.lastMessage?.createdAt)
    }

    /// "Olga: See you there", "You: Photo", "Happy: Done" by what the server
    /// calls the agent (`agent`); a line of the
    /// server's, and a deleted message's, on its own.
    static func line(_ message: MessagingWire.Message, me: String?, names: [String: String], agent: String? = nil, plain: (String) -> String) -> String {
        if message.isService { return MessagingRules.serviceText(message, names: names) }
        let words = MessageExcerpt(message, plain: plain).words
        guard message.status == .active else { return words }
        let name: String
        if message.isAgent { name = ChannelAgent(name: agent).name }
        else if message.isOwn(me) { name = L.native_messaging_you }
        else {
            let whole = MessagingRules.name(of: message.authorUserId, in: names)
            name = whole.split(whereSeparator: \.isWhitespace).first.map(String.init) ?? whole
        }
        return words.isEmpty ? name : L.native_chatPicker_line(name: name, words: words)
    }

    /// This list with its channels and DMs as the server lists them now, for
    /// the share extension, which holds no home: the order stands, what is
    /// gone goes, a new one is found by searching, and agents stay as the
    /// app left them.
    public func updated(channels: [MessagingWire.JoinedChannel], members: [TeamUser], me: String?, plain: (String) -> String = { $0 }) -> ChatPicker {
        var home = HomeSnapshot(), messaging = MessagingLibrary.State()
        home.userId = me
        home.chiefOfStaffName = agentName
        messaging.channels = channels
        let next = Self.make(home: home, messaging: messaging, teammates: members, agents: false, plain: plain)
        // A server never opened in the app yet: by their last word.
        guard !isEmpty else { return next }
        let now = Dictionary((next.recent + next.others).map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        func fresh(_ chats: [Chat]) -> [Chat] {
            chats.compactMap { chat in
                guard case .channel = chat.id else { return chat }
                return now[chat.id].map { next in
                    var next = marked(next, as: chat)
                    // The same last message: the app named more in it than can be here.
                    if next.time == chat.time, let line = chat.line { next.line = line }
                    return next
                }
            }
        }
        // The members' list has no photos: the ones the app knew stay.
        func marked(_ chat: Chat, as kept: Chat?) -> Chat {
            guard let kept, case .placeholder = chat.mark else { return chat }
            var chat = chat
            chat.mark = kept.mark
            return chat
        }
        let faces = Dictionary(people.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        var result = ChatPicker(pinned: fresh(pinned), recent: fresh(recent), others: fresh(others), people: next.people.map { marked($0, as: faces[$0.id]) }, agentName: agentName)
        let held = Set((result.pinned + result.recent + result.others).map(\.id))
        result.others += (next.recent + next.others).filter { !held.contains($0.id) }
        return result
    }

    // MARK: Showing

    public struct Section: Equatable, Sendable {
        public enum Title: Equatable, Sendable { case pinned, recent, people }
        /// Nil over what a search found among the chats.
        public var title: Title?
        public var chats: [Chat]
    }

    /// The sections shown for `query`, empty ones left out.
    public func sections(query: String = "") -> [Section] {
        let sections: [Section]
        if query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            sections = [Section(title: .pinned, chats: pinned), Section(title: .recent, chats: recent)]
        } else {
            sections = [Section(title: nil, chats: Search.ranked(pinned + recent + others, query: query, limit: .max, title: \.title)),
                        Section(title: .people, chats: Search.ranked(people, query: query, limit: .max, title: \.title))]
        }
        return sections.filter { !$0.chats.isEmpty }
    }

    /// This list with what `next` says of its chats: each stays where it
    /// is, so nothing moves under a finger. One that is gone goes; a new
    /// one is only found by searching.
    public func refreshed(by next: ChatPicker) -> ChatPicker {
        let now = Dictionary((next.pinned + next.recent + next.others).map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        var result = ChatPicker(pinned: pinned.compactMap { now[$0.id] }, recent: recent.compactMap { now[$0.id] }, people: next.people, agentName: next.agentName)
        let shown = Set((result.pinned + result.recent).map(\.id))
        result.others = (next.pinned + next.recent + next.others).filter { !shown.contains($0.id) }
        return result
    }
}
