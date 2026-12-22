import Foundation

/// The New Tab page: new work's empty conversation, with what it starts
/// (Thread, Channel or DM) as cards over a slot that is the same size
/// whichever is picked (`NewTabLayout`). A thread is new work as ever; a
/// channel or a DM sends the composer's words there and opens it.
public enum NewTab {
    public enum Start: String, CaseIterable, Equatable, Sendable {
        case thread
        case channel
        case dm
    }

    /// The last Start picked on this device; Thread when none was.
    public static func savedStart(in defaults: UserDefaults = .standard) -> Start {
        defaults.string(forKey: startKey).flatMap(Start.init(rawValue:)) ?? .thread
    }

    public static func saveStart(_ start: Start, in defaults: UserDefaults = .standard) {
        defaults.set(start.rawValue, forKey: startKey)
    }

    static let startKey = "newTab.start"

    /// Where a channel or DM message goes: the "In:" or "To:" of the
    /// composer.
    public enum Target: Equatable, Sendable {
        /// A channel the person is in.
        case channel(id: String, name: String)
        /// A channel made on send, by its finished name.
        case newChannel(name: String)
        /// A DM the person is in, by its people's names.
        case dm(id: String, title: String)
        /// The people of a DM, opened (made, or found) on send.
        case people(ids: [String], title: String)

        public var isNew: Bool {
            if case .newChannel = self { return true }
            return false
        }
    }

    /// One row of the slot's finder.
    public enum Item: Equatable, Sendable {
        /// "+ New channel" or "+ New group DM".
        case new
        case section(Section)
        /// "Create #name" for a typed name no channel has.
        case create(name: String)
        case target(Target)
    }

    public enum Section: Equatable, Sendable {
        case recent
        case people
    }

    // MARK: Channel

    /// The channel finder's rows: "+ New channel", then the channels the
    /// person is in, the newest first, under "Recent". Typing filters them
    /// by name; a name no channel has is offered as "Create #name" first.
    public static func channelItems(query: String, channels: [MessagingWire.JoinedChannel]) -> [Item] {
        let recent = channels.filter { $0.channel.kind == .channel && $0.channel.archivedAt == nil }
            .sorted(by: newestFirst)
            .map { Item.target(.channel(id: $0.id, name: $0.channel.name ?? "")) }
        let typed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !typed.isEmpty else { return [.new] + (recent.isEmpty ? [] : [.section(.recent)] + recent) }
        let name = MessagingRules.finishedName(typed)
        let needle = typed.hasPrefix("#") ? String(typed.dropFirst()) : typed
        let found = recent.filter { item in
            guard case .target(.channel(_, let channelName)) = item else { return false }
            return channelName.localizedCaseInsensitiveContains(needle) || (!name.isEmpty && channelName.contains(name))
        }
        let exact = recent.contains { item in
            guard case .target(.channel(_, let channelName)) = item else { return false }
            return channelName == name
        }
        let create: [Item] = name.isEmpty || exact ? [] : [.create(name: name)]
        return create + found
    }

    // MARK: DM

    /// The DM finder's rows: "+ New group DM" where the person is in a
    /// group DM already, then their DMs, the newest first, under "Recent";
    /// typing filters them by name and adds, under "People", the teammates
    /// they have none with alone. People only: an agent's or a bot's
    /// conversation is a Thread's.
    public static func dmItems(query: String, channels: [MessagingWire.JoinedChannel], me: String?, names: [String: String],
                               people: [(id: String, name: String)]) -> [Item] {
        let dms = channels.filter { $0.channel.kind == .dm && $0.channel.archivedAt == nil }.sorted(by: newestFirst)
        let groups = dms.contains { MessagingRules.others($0.channel, me: me).count > 1 }
        let alone = Set(dms.compactMap { joined -> String? in
            let others = MessagingRules.others(joined.channel, me: me)
            return others.count == 1 ? others[0] : nil
        })
        let typed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let matches = { (title: String) in typed.isEmpty || title.localizedCaseInsensitiveContains(typed) }
        let recent = dms.map { Target.dm(id: $0.id, title: MessagingRules.title($0.channel, me: me, names: names)) }
            .filter { if case .dm(_, let title) = $0 { return matches(title) }; return false }
        // Teammates once something is typed: the list is for people, and
        // starts with the DMs already had.
        let others = typed.isEmpty ? [] : people.filter { $0.id != me && !alone.contains($0.id) && matches($0.name) }
            .map { Target.people(ids: [$0.id], title: $0.name) }
        var items: [Item] = typed.isEmpty && groups ? [.new] : []
        if !recent.isEmpty { items += [.section(.recent)] + recent.map(Item.target) }
        if !others.isEmpty { items += [.section(.people)] + others.map(Item.target) }
        return items
    }

    private static func newestFirst(_ a: MessagingWire.JoinedChannel, _ b: MessagingWire.JoinedChannel) -> Bool {
        let (x, y) = (a.channel.lastMessageAt ?? a.channel.createdAt, b.channel.lastMessageAt ?? b.channel.createdAt)
        return x != y ? x > y : a.id < b.id
    }
}
