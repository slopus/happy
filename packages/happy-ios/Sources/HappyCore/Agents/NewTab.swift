import Foundation

/// The rows of the channel and DM pickers the New Tab page opens
/// (`NewTabLayout`).
public enum NewTab {
    /// What a row opens.
    public enum Target: Equatable, Sendable {
        /// A channel the person is in.
        case channel(id: String, name: String)
        /// A DM the person is in, by its people's names.
        case dm(id: String, title: String)
        /// Someone they have no DM with yet: opening it makes it.
        case person(id: String, name: String)
    }

    /// One row of a picker.
    public enum Item: Equatable, Sendable {
        /// "New channel" or "New group DM".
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

    /// The channel picker's rows: "New channel" where the person `creates`
    /// them, then the channels the
    /// person is in, the newest first, under "Recent". Typing filters them
    /// by name; a name no channel has is offered as "Create #name" first.
    public static func channelItems(query: String, channels: [MessagingWire.JoinedChannel], creates: Bool = true) -> [Item] {
        let recent = channels.filter { $0.channel.kind == .channel && $0.channel.archivedAt == nil }
            .sorted(by: newestFirst)
            .map { Item.target(.channel(id: $0.id, name: $0.channel.name ?? "")) }
        let typed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !typed.isEmpty else { return (creates ? [.new] : []) + (recent.isEmpty ? [] : [.section(.recent)] + recent) }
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
        let create: [Item] = !creates || name.isEmpty || exact ? [] : [.create(name: name)]
        return create + found
    }

    // MARK: DM

    /// The DM picker's rows: "New group DM", then their DMs, the newest
    /// first, under "Recent", and under "People" the teammates they have
    /// none with alone; typing filters both by name. People only: an
    /// agent's or a bot's conversation is a thread.
    public static func dmItems(query: String, channels: [MessagingWire.JoinedChannel], me: String?, names: [String: String],
                               people: [(id: String, name: String)]) -> [Item] {
        let dms = channels.filter { $0.channel.kind == .dm && $0.channel.archivedAt == nil }.sorted(by: newestFirst)
        let alone = Set(dms.compactMap { joined -> String? in
            let others = MessagingRules.others(joined.channel, me: me)
            return others.count == 1 ? others[0] : nil
        })
        let typed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let matches = { (title: String) in typed.isEmpty || title.localizedCaseInsensitiveContains(typed) }
        let recent = dms.map { Target.dm(id: $0.id, title: MessagingRules.title($0.channel, me: me, names: names)) }
            .filter { if case .dm(_, let title) = $0 { return matches(title) }; return false }
        let others = people.filter { $0.id != me && !alone.contains($0.id) && matches($0.name) }
            .map { Target.person(id: $0.id, name: $0.name) }
        var items: [Item] = typed.isEmpty ? [.new] : []
        if !recent.isEmpty { items += [.section(.recent)] + recent.map(Item.target) }
        if !others.isEmpty { items += [.section(.people)] + others.map(Item.target) }
        return items
    }

    private static func newestFirst(_ a: MessagingWire.JoinedChannel, _ b: MessagingWire.JoinedChannel) -> Bool {
        let (x, y) = (a.channel.lastMessageAt ?? a.channel.createdAt, b.channel.lastMessageAt ?? b.channel.createdAt)
        return x != y ? x > y : a.id < b.id
    }
}
