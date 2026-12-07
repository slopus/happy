import Foundation
import HappyWire

/// Happy Messaging's rules, pure: names, what a row says of its unread
/// messages, the order rows go in, what an event does to the list the
/// person is in, how two copies of a message merge, and how a transcript
/// groups. `MessagingLibrary` and `ChannelFeed` keep state and run them.
public enum MessagingRules {
    // MARK: Names

    public static let nameLimit = 80
    public static let topicLimit = 250

    /// What a channel name typed becomes: lowercase, spaces and other
    /// separators as `-`, everything outside `[a-z0-9_-]` dropped, at most
    /// 80 characters. "Design Review!" is `design-review`.
    public static func normalizedName(_ typed: String) -> String {
        var out = ""
        var lastDash = false
        let folded = typed.folding(options: [.diacriticInsensitive, .caseInsensitive, .widthInsensitive], locale: Locale(identifier: "en_US_POSIX")).lowercased()
        for scalar in folded.unicodeScalars {
            let character = Character(scalar)
            if ("a"..."z").contains(character) || ("0"..."9").contains(character) || character == "_" {
                out.append(character)
                lastDash = false
            } else if character == "-" || character.isWhitespace || character == "." || character == "/" {
                // Runs of separators are one dash; none leads.
                if !lastDash, !out.isEmpty { out.append("-") }
                lastDash = true
            }
        }
        return String(out.prefix(nameLimit))
    }

    /// A finished name: trailing dashes go, as they do when the field is left.
    public static func finishedName(_ typed: String) -> String {
        var name = normalizedName(typed)
        while name.hasSuffix("-") { name.removeLast() }
        return name
    }

    /// "# name" for a channel; for a DM the other people in it, by name,
    /// "You" for a DM with only the person.
    public static func title(_ channel: MessagingWire.Channel, me: String?, names: [String: String]) -> String {
        switch channel.kind {
        case .channel:
            return "# " + (channel.name ?? "")
        case .dm:
            let others = (channel.dmUserIds ?? []).filter { $0 != me }
            guard !others.isEmpty else { return "You" }
            return others.map { name(of: $0, in: names) }.joined(separator: ", ")
        }
    }

    /// A person's name as last read, else a short stand-in for their ID.
    public static func name(of userId: String, in names: [String: String]) -> String {
        if let name = names[userId], !name.isEmpty { return name }
        return "Someone"
    }

    /// The other people a DM is with, in its sorted order.
    public static func others(_ channel: MessagingWire.Channel, me: String?) -> [String] {
        (channel.dmUserIds ?? []).filter { $0 != me }
    }

    // MARK: Unread

    /// What a row wears for its unread messages: a count (emphasised when
    /// some mention the person) over a plain dot for one marked unread.
    public enum Badge: Equatable, Sendable {
        case none
        case dot
        case count(Int, mentions: Bool)
    }

    public static func badge(_ read: MessagingWire.ReadState) -> Badge {
        if read.unread > 0 { return .count(read.unread, mentions: read.mentions > 0) }
        return read.markedUnread ? .dot : .none
    }

    /// A count as a badge says it: "99+" past 99.
    public static func countText(_ count: Int) -> String { count > 99 ? "99+" : String(max(0, count)) }

    // MARK: Order

    /// Channels by name, the server's default channel first; DMs with the
    /// newest message first.
    public static func sorted(_ list: [MessagingWire.JoinedChannel]) -> [MessagingWire.JoinedChannel] {
        list.sorted { a, b in
            if a.channel.kind != b.channel.kind { return a.channel.kind == .channel }
            if a.channel.kind == .channel {
                if a.channel.isDefault != b.channel.isDefault { return a.channel.isDefault }
                let (x, y) = (a.channel.name ?? "", b.channel.name ?? "")
                return x != y ? x < y : a.id < b.id
            }
            let (x, y) = (a.channel.lastMessageAt ?? a.channel.createdAt, b.channel.lastMessageAt ?? b.channel.createdAt)
            return x != y ? x > y : a.id < b.id
        }
    }

    // MARK: Events

    public static let eventPrefix = "messaging."

    /// What an event does to the list the person is in.
    public enum Change: Equatable, Sendable {
        /// Nothing kept changes.
        case none
        case changed([MessagingWire.JoinedChannel])
        /// Something this list can't apply alone: read it again.
        case reread
        /// The channel's own state is unknown here: read that channel.
        case readChannel(String)
    }

    /// `messaging.*` laid over `list`. Events are delivery hints: what
    /// can't be applied with certainty reads again.
    public static func apply(_ envelope: JSONValue, to list: [MessagingWire.JoinedChannel], me: String?) -> Change {
        guard let type = envelope["type"]?.stringValue, type.hasPrefix(eventPrefix) else { return .none }
        let payload = envelope["payload"] ?? .null
        func decode<T: Decodable>(_ value: JSONValue?, _: T.Type) -> T? {
            guard let value, value != .null, let data = try? JSONEncoder().encode(value) else { return nil }
            return try? JSONDecoder().decode(T.self, from: data)
        }
        var next = list
        switch type {
        case "messaging.channel.updated":
            guard let channel = decode(payload["channel"], MessagingWire.Channel.self) else { return .reread }
            guard let index = next.firstIndex(where: { $0.id == channel.id }) else { return .none }
            if channel.archivedAt != nil {
                next.remove(at: index)
                return .changed(next)
            }
            guard next[index].channel != channel else { return .none }
            // A later message moved it meanwhile: its own sequence stays.
            var kept = channel
            kept.lastSeq = max(channel.lastSeq, next[index].channel.lastSeq)
            next[index].channel = kept
            return .changed(sorted(next))
        case "messaging.member.updated":
            guard let channelId = payload["channelId"]?.stringValue, let userId = payload["userId"]?.stringValue else { return .reread }
            let index = next.firstIndex { $0.id == channelId }
            guard userId == me else { return .none }
            let member = decode(payload["member"], MessagingWire.Member.self)
            if member == nil {
                guard let index else { return .none }
                next.remove(at: index)
                return .changed(next)
            }
            guard let index, let member else { return .readChannel(channelId) }
            guard next[index].membership.role != member.role else { return .none }
            next[index].membership.role = member.role
            return .changed(next)
        case "messaging.message.created":
            guard let message = decode(payload["message"], MessagingWire.Message.self) else { return .reread }
            guard let index = next.firstIndex(where: { $0.id == message.channelId }) else { return .readChannel(message.channelId) }
            var joined = next[index]
            guard message.seq > joined.read.lastSeq || message.seq > joined.channel.lastSeq else { return .none }
            joined.channel.lastSeq = max(joined.channel.lastSeq, message.seq)
            joined.channel.lastMessageAt = max(joined.channel.lastMessageAt ?? 0, message.createdAt)
            joined.read.lastSeq = max(joined.read.lastSeq, message.seq)
            if message.authorUserId == me {
                // Posting reads the channel up to the message and clears a mark.
                joined.read.readSeq = max(joined.read.readSeq, message.seq)
                joined.read.unread = 0
                joined.read.mentions = 0
                joined.read.markedUnread = false
            } else if message.status == .active, message.seq > joined.read.readSeq {
                joined.read.unread = min(100, joined.read.unread + 1)
                if let me, message.mentions.contains(me) { joined.read.mentions = min(100, joined.read.mentions + 1) }
            }
            next[index] = joined
            return .changed(sorted(next))
        case "messaging.message.updated":
            guard let message = decode(payload["message"], MessagingWire.Message.self) else { return .reread }
            guard let joined = next.first(where: { $0.id == message.channelId }) else { return .none }
            // An unread message deleted, or a mention edited in or out:
            // the counts are the server's to say.
            if message.seq > joined.read.readSeq, message.authorUserId != me { return .readChannel(message.channelId) }
            return .none
        case "messaging.read.updated":
            guard let channelId = payload["channelId"]?.stringValue, let read = decode(payload["read"], MessagingWire.ReadState.self) else { return .reread }
            guard let index = next.firstIndex(where: { $0.id == channelId }) else { return .readChannel(channelId) }
            guard read.updatedAt >= next[index].read.updatedAt, next[index].read != read else { return .none }
            next[index].read = read
            return .changed(next)
        default:
            return .none
        }
    }

    /// The channel `id`'s event, for whoever follows that channel.
    public static func channelId(of envelope: JSONValue) -> String? {
        let payload = envelope["payload"]
        return payload?["channelId"]?.stringValue ?? payload?["message"]?["channelId"]?.stringValue ?? payload?["channel"]?["id"]?.stringValue
    }

    /// The person's read state after reading up to `seq`, as the server
    /// sets it: never back, never past the last message.
    public static func reading(_ read: MessagingWire.ReadState, to seq: Int) -> MessagingWire.ReadState {
        var next = read
        next.readSeq = max(read.readSeq, min(seq, read.lastSeq))
        if next.readSeq >= read.lastSeq {
            next.unread = 0
            next.mentions = 0
        }
        next.markedUnread = false
        return next
    }

    // MARK: Messages

    /// Whether `incoming` is a newer copy of the message than `held`: a
    /// deletion stays, then the later edit wins; the same moment, the copy
    /// that came last.
    public static func newer(_ incoming: MessagingWire.Message, than held: MessagingWire.Message) -> Bool {
        if held.status == .deleted, incoming.status != .deleted { return false }
        if incoming.status == .deleted, held.status != .deleted { return true }
        if incoming.version == held.version, incoming == held { return false }
        return (incoming.editedAt ?? incoming.createdAt) >= (held.editedAt ?? held.createdAt)
    }

    /// `incoming` merged into `held`, by seq; nil when nothing changed.
    public static func merge(_ incoming: [MessagingWire.Message], into held: [MessagingWire.Message]) -> [MessagingWire.Message]? {
        guard !incoming.isEmpty else { return nil }
        var byId = Dictionary(held.map { ($0.id, $0) }, uniquingKeysWith: { _, last in last })
        var changed = false
        for message in incoming {
            if let old = byId[message.id] {
                guard newer(message, than: old), old != message else { continue }
            }
            byId[message.id] = message
            changed = true
        }
        guard changed else { return nil }
        return byId.values.sorted { $0.seq != $1.seq ? $0.seq < $1.seq : $0.id < $1.id }
    }

    /// How a mention of someone named `name` reads in a message: "@" and
    /// their name, as the composer writes it when they are picked.
    public static func mentionToken(_ name: String) -> String { "@" + HappyReferences.label(name) }

    /// The mentions a draft still carries: the people picked (by name)
    /// whose "@Name" is still in the text, deduplicated and sorted, at most
    /// 50. The text is never read for anyone not picked.
    public static func mentions(in text: String, picked: [String: String]) -> [String] {
        let ids = picked.compactMap { id, name in text.contains(mentionToken(name)) ? id : nil }
        return Array(Set(ids).sorted().prefix(50))
    }

    /// Where each mention of `mentions` shows in `text`: "@Name" for each
    /// person named, longest names first so one doesn't cut another.
    public static func mentionRanges(in text: String, mentions: [String], names: [String: String]) -> [(range: NSRange, userId: String)] {
        let units = text as NSString
        var taken = IndexSet()
        var found: [(NSRange, String)] = []
        let people = mentions.compactMap { id in names[id].map { (id, mentionToken($0)) } }.sorted { $0.1.count > $1.1.count }
        for (id, token) in people where token.count > 1 {
            var search = NSRange(location: 0, length: units.length)
            while search.length > 0 {
                let range = units.range(of: token, options: [], range: search)
                guard range.location != NSNotFound else { break }
                if !taken.intersects(integersIn: range.location..<(range.location + range.length)) {
                    taken.insert(integersIn: range.location..<(range.location + range.length))
                    found.append((range, id))
                }
                let next = range.location + range.length
                search = NSRange(location: next, length: units.length - next)
            }
        }
        return found.sorted { $0.0.location < $1.0.location }
    }

    /// Messages by the same author within five minutes go under one name.
    public static let groupWindow: Double = 5 * 60 * 1000

    /// Whether `message` starts a group of its own after `previous`.
    public static func startsGroup(_ message: MessagingWire.Message, after previous: MessagingWire.Message?) -> Bool {
        guard let previous else { return true }
        return previous.authorUserId != message.authorUserId || message.createdAt - previous.createdAt > groupWindow || previous.status == .deleted
    }

    /// The first message the person hadn't read when the channel opened:
    /// someone else's, after `readSeq`. Nil when everything was read.
    public static func firstUnread(_ messages: [MessagingWire.Message], readSeq: Int, me: String?) -> String? {
        messages.first { $0.seq > readSeq && $0.authorUserId != me && $0.status == .active }?.id
    }
}
