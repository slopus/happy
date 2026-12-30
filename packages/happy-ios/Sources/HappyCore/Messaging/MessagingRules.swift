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

    // MARK: Files

    /// The largest file a message carries, and the largest photo, as the
    /// server and desktop have them.
    public static let maxFileBytes = 500 * 1024 * 1024
    public static let maxPhotoBytes = 50 * 1024 * 1024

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
            guard !others.isEmpty else { return L.native_messagingRules_you }
            return others.map { name(of: $0, in: names) }.joined(separator: ", ")
        }
    }

    /// A person's name as last read, else a short stand-in for their ID.
    public static func name(of userId: String, in names: [String: String]) -> String {
        if let name = names[userId], !name.isEmpty { return name }
        return L.native_messagingRules_someone
    }

    /// The other people a DM is with, in its sorted order.
    public static func others(_ channel: MessagingWire.Channel, me: String?) -> [String] {
        (channel.dmUserIds ?? []).filter { $0 != me }
    }

    /// The one other person a DM is with; nil for a channel, a DM of
    /// several, and one with only oneself.
    public static func partner(_ channel: MessagingWire.Channel, me: String?) -> String? {
        guard channel.kind == .dm, let ids = channel.dmUserIds, ids.count == 2, let me, ids.contains(me) else { return nil }
        return ids.first { $0 != me }
    }

    // MARK: Unread

    /// What a row wears for its unread messages: a count (emphasised when
    /// some mention the person) over a plain dot for one marked unread.
    public enum Badge: Equatable, Sendable {
        case none
        case dot
        case count(Int, mentions: Bool)
        /// Unread mentions of the person, "@N" in the mention red: an
        /// agent conversation's, or a folded folder's.
        case mentions(Int)

        /// A badge drawn as a capsule at the row's end.
        public var isCapsule: Bool {
            switch self {
            case .count, .mentions: true
            case .none, .dot: false
            }
        }
    }

    public static func badge(_ read: MessagingWire.ReadState) -> Badge {
        if read.unread > 0 { return .count(read.unread, mentions: read.mentions > 0) }
        return read.markedUnread ? .dot : .none
    }

    /// Counts cover exactly (readSeq, lastSeq]. A late acknowledgement can
    /// advance the read position but knows nothing about messages after its
    /// own lastSeq. Keep the live counts until the detail refresh arrives.
    static func mergeRead(_ incoming: MessagingWire.ReadState, into held: MessagingWire.ReadState,
                          allowRewind: Bool = false) -> MessagingWire.ReadState {
        guard incoming.updatedAt >= held.updatedAt else { return held }
        if incoming.readSeq < held.readSeq, !allowRewind,
           incoming.updatedAt == held.updatedAt || incoming.lastSeq < held.lastSeq { return held }
        guard incoming.lastSeq < held.lastSeq else { return incoming }
        var result = held
        result.readSeq = incoming.readSeq
        result.markedUnread = incoming.markedUnread
        result.updatedAt = incoming.updatedAt
        return result
    }

    static func snapshot(_ incoming: MessagingWire.JoinedChannel, over held: MessagingWire.JoinedChannel?) -> MessagingWire.JoinedChannel {
        guard let held else { return incoming }
        var result = incoming
        result.read = mergeRead(incoming.read, into: held.read)
        result.channel = mergeChannel(incoming.channel, into: held.channel)
        result.lastMessage = lastMessage(incoming.lastMessage, held.lastMessage, lastSeq: result.channel.lastSeq)
        result.followDefault()
        return result
    }

    /// The channel's last message, of two copies of it: the later one, the
    /// newer copy of the same one; nil where neither is at `lastSeq`.
    static func lastMessage(_ incoming: MessagingWire.Message?, _ held: MessagingWire.Message?, lastSeq: Int) -> MessagingWire.Message? {
        [held, incoming].compactMap { $0 }.filter { $0.seq >= lastSeq }.reduce(nil) { best, next in
            guard let best else { return next }
            return next.seq != best.seq ? (next.seq > best.seq ? next : best) : newer(next, than: best) ? next : best
        }
    }

    static func mergeChannel(_ incoming: MessagingWire.Channel, into held: MessagingWire.Channel) -> MessagingWire.Channel {
        var result = incoming.updatedAt < held.updatedAt ? held : incoming
        result.lastSeq = max(incoming.lastSeq, held.lastSeq)
        result.lastMessageAt = incoming.lastSeq < held.lastSeq ? held.lastMessageAt : incoming.lastMessageAt
        // Who is at work is as the newest word said, whatever the version.
        result.agentsWorking = incoming.agentsWorking ?? held.agentsWorking
        return result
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
        /// Both: the list as far as the event says, and that channel read
        /// for the rest.
        case changedReading([MessagingWire.JoinedChannel], channel: String)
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
            next[index].channel = mergeChannel(channel, into: next[index].channel)
            next[index].followDefault()
            guard next[index] != list[index] else { return .none }
            return .changed(sorted(next))
        case "messaging.member.updated":
            guard let channelId = payload["channelId"]?.stringValue, let userId = payload["userId"]?.stringValue else { return .reread }
            let index = next.firstIndex { $0.id == channelId }
            guard userId == me else { return .none }
            if payload["member"] == .null {
                guard let index else { return .none }
                next.remove(at: index)
                return .changed(next)
            }
            guard let index else { return .readChannel(channelId) }
            if let membership = decode(payload["membership"], MessagingWire.Membership.self) {
                next[index].membership = membership
            } else if let member = decode(payload["member"], MessagingWire.Member.self) {
                // Older servers omit the personal settings from the event.
                guard next[index].membership.role != member.role else { return .readChannel(channelId) }
                next[index].membership.role = member.role
            } else { return .readChannel(channelId) }
            guard next[index] != list[index] else { return .none }
            return .changed(next)
        case "messaging.message.created":
            guard let message = decode(payload["message"], MessagingWire.Message.self) else { return .reread }
            guard let index = next.firstIndex(where: { $0.id == message.channelId }) else { return .readChannel(message.channelId) }
            var joined = next[index]
            joined.lastMessage = lastMessage(message, joined.lastMessage, lastSeq: max(joined.channel.lastSeq, message.seq))
            guard message.seq > joined.read.lastSeq || message.seq > joined.channel.lastSeq else {
                guard joined != next[index] else { return .none }
                next[index] = joined
                return .changed(next)
            }
            joined.channel.lastSeq = max(joined.channel.lastSeq, message.seq)
            joined.channel.lastMessageAt = max(joined.channel.lastMessageAt ?? 0, message.createdAt)
            guard message.seq > joined.read.lastSeq else {
                joined.membership.hidden = false
                next[index] = joined
                return .changed(sorted(next))
            }
            joined.read.lastSeq = message.seq
            // A new message shows a hidden channel again to every member.
            joined.membership.hidden = false
            if message.isOwn(me) {
                // What their agent wrote as them is no unread news to them,
                // and says nothing of what they have read.
                guard message.viaAgent == nil else {
                    next[index] = joined
                    return .changed(sorted(next))
                }
                // Posting reads the channel up to the message and clears a mark.
                joined.read.readSeq = max(joined.read.readSeq, message.seq)
                joined.read.unread = 0
                joined.read.mentions = 0
                joined.read.markedUnread = false
            } else if message.status == .active, !message.isService, message.seq > joined.read.readSeq {
                joined.read.unread = min(100, joined.read.unread + 1)
                if let me, message.mentions(me) { joined.read.mentions = min(100, joined.read.mentions + 1) }
            }
            next[index] = joined
            return .changed(sorted(next))
        case "messaging.message.updated":
            guard let message = decode(payload["message"], MessagingWire.Message.self) else { return .reread }
            guard let index = next.firstIndex(where: { $0.id == message.channelId }) else { return .none }
            let joined = next[index]
            next[index].lastMessage = lastMessage(message, joined.lastMessage, lastSeq: joined.channel.lastSeq)
            let changed = next[index] != joined
            // An unread message deleted, or a mention edited in or out:
            // the counts are the server's to say.
            if message.seq > joined.read.readSeq, !message.isOwn(me), !message.isService {
                return changed ? .changedReading(next, channel: message.channelId) : .readChannel(message.channelId)
            }
            return changed ? .changed(next) : .none
        case "messaging.agent_working":
            guard let channelId = payload["channelId"]?.stringValue, let agentId = payload["agentId"]?.stringValue,
                  let owner = payload["ownerUserId"]?.stringValue, let working = payload["working"]?.boolValue else { return .none }
            guard let index = next.firstIndex(where: { $0.id == channelId }) else { return .none }
            let at = payload["at"]?.numberValue ?? 0
            next[index].channel.agentsWorking = Self.working(next[index].channel.working, agentId: agentId, owner: owner, working: working,
                                                              since: at, replyToId: payload["replyToId"]?.stringValue)
            guard next[index] != list[index] else { return .none }
            return .changed(next)
        case "messaging.read.updated":
            guard let channelId = payload["channelId"]?.stringValue, let read = decode(payload["read"], MessagingWire.ReadState.self) else { return .reread }
            guard let index = next.firstIndex(where: { $0.id == channelId }) else { return .readChannel(channelId) }
            let held = next[index].read
            if read.lastSeq < held.lastSeq, read.readSeq > held.readSeq, read.updatedAt >= held.updatedAt {
                return .readChannel(channelId)
            }
            next[index].read = mergeRead(read, into: held)
            guard next[index].read != held else { return .none }
            return .changed(next)
        default:
            return .none
        }
    }

    /// The channel whose new message rings the "human" sound, from a
    /// `messaging.message.created` laid over `list` before it: another
    /// person's live message, new to the list, in a channel the reader
    /// hears everything from, or hears mentions from and is mentioned in.
    /// Not a muted one, not their own, and not one written more than a
    /// minute before `now` (ms), which a reconnect's replay brings.
    public static func chimes(_ envelope: JSONValue, in list: [MessagingWire.JoinedChannel], me: String?, now: Double) -> String? {
        guard envelope["type"]?.stringValue == "messaging.message.created", let me,
              let value = envelope["payload"]?["message"], let data = try? JSONEncoder().encode(value),
              let message = try? JSONDecoder().decode(MessagingWire.Message.self, from: data),
              !message.isOwn(me), message.status == .active, !message.isService, now - message.createdAt <= 60_000,
              let joined = list.first(where: { $0.id == message.channelId }),
              message.seq > joined.read.lastSeq, message.seq > joined.read.readSeq else { return nil }
        // The reader's own agent answers them: it rings unless they hear nothing.
        if message.agent?.ownerUserId == me { return joined.membership.notify == .none ? nil : message.channelId }
        switch joined.membership.notify {
        case .all: return message.channelId
        case .mentions: return message.mentions(me) ? message.channelId : nil
        case .none: return nil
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

    /// The channels a `#` names (never a DM, never archived): the joined
    /// ones, then every other public one on the server, each once.
    public static func mentionable(_ state: MessagingLibrary.State) -> [MessagingWire.Channel] {
        var seen: Set<String> = []
        let all = state.channels.map(\.channel) + state.browsed
        return all.filter { $0.kind == .channel && $0.archivedAt == nil && !($0.name ?? "").isEmpty && seen.insert($0.id).inserted }
    }

    /// The channels a link can name in a message, by ID, as named.
    public static func channelNames(_ state: MessagingLibrary.State) -> [String: String] {
        Dictionary(mentionable(state).compactMap { channel in channel.name.map { (channel.id, $0) } }, uniquingKeysWith: { first, _ in first })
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

    // MARK: @channel

    /// The token that mentions every member of a channel but its writer.
    public static let channelToken = "@channel"

    /// Whether a draft whose `@channel` was picked (`picked`) still says
    /// it, standalone: the flag its send carries. The text alone never
    /// mentions everyone.
    public static func mentionsChannel(in text: String, picked: Bool) -> Bool {
        picked && !channelRanges(in: text).isEmpty
    }

    /// Where `text` says `@channel` standalone, as the composer writes it.
    public static func channelRanges(in text: String) -> [NSRange] {
        guard text.contains(channelToken) else { return [] }
        return channelPattern.matches(in: text, range: NSRange(location: 0, length: (text as NSString).length)).map { $0.range(at: 2) }
    }

    nonisolated(unsafe) private static let channelPattern = try! NSRegularExpression(pattern: "(^|[^\\w@.])(@channel)\\b")

    // MARK: @happy

    /// The token that summons the poster's own agent, and its chip.
    public static let happyToken = "@happy"

    /// Where `text` says `@happy` standalone, any case
    /// (`(?i)(^|[^\w@.])@happy\b`, as the server reads it): each one is
    /// drawn as a mention chip, whether or not it summoned.
    public static func happyRanges(in text: String) -> [NSRange] {
        guard text.range(of: happyToken, options: .caseInsensitive) != nil else { return [] }
        let units = text as NSString
        return happyPattern.matches(in: text, range: NSRange(location: 0, length: units.length)).map { $0.range(at: 2) }
    }

    nonisolated(unsafe) private static let happyPattern = try! NSRegularExpression(pattern: "(^|[^\\w@.])(@happy)\\b", options: [.caseInsensitive])

    /// `held` after an agent started (`working`) or stopped on a summons.
    static func working(_ held: [MessagingWire.AgentWorking], agentId: String, owner: String, working: Bool, since: Double, replyToId: String?) -> [MessagingWire.AgentWorking] {
        var next = held.filter { $0.agentId != agentId }
        if working {
            let started = held.first { $0.agentId == agentId }?.since ?? since
            next.append(.init(agentId: agentId, ownerUserId: owner, since: started, replyToId: replyToId))
        }
        return next
    }

    // MARK: Service messages

    /// What a service message says: a type this client knows about a
    /// person it knows, in its own words with their name as it is now
    /// ("Ann Lee joined the server."); anything else, the server's `text`.
    public static func serviceText(_ message: MessagingWire.Message, names: [String: String]) -> String {
        guard let (_, name, rest) = known(message, names: names) else { return message.text }
        return name + rest
    }

    /// The person a service line names and where their name is in its
    /// words (`serviceText`), which a tap opens; nil for a line in the
    /// server's words.
    public static func serviceSubject(_ message: MessagingWire.Message, names: [String: String]) -> (userId: String, range: NSRange)? {
        guard let (userId, name, _) = known(message, names: names) else { return nil }
        return (userId, NSRange(location: 0, length: (name as NSString).length))
    }

    /// A service message this client says its own way: its person, their
    /// name, and what follows it.
    private static func known(_ message: MessagingWire.Message, names: [String: String]) -> (userId: String, name: String, rest: String)? {
        guard let service = message.service, let userId = service.userId, let name = names[userId], !name.isEmpty else { return nil }
        switch service.type {
        case "member.joined": return (userId, name, L.native_messagingRules_joinedTheServer)
        case "member.left": return (userId, name, L.native_messagingRules_leftTheServer)
        default: return nil
        }
    }

    /// Messages by the same author within five minutes are one run: the
    /// author's name on the first, their face beside the last.
    public static let groupWindow: Double = 5 * 60 * 1000

    /// Whether `message` starts a run of its own after `previous`: another
    /// author's, one more than five minutes later, or either a service
    /// message or a call, which never joins a run. ("New messages" breaks a
    /// run too, where the transcript puts it.)
    public static func startsGroup(_ message: MessagingWire.Message, after previous: MessagingWire.Message?) -> Bool {
        guard let previous, !previous.isService, !message.isService, !previous.isCall, !message.isCall else { return true }
        // A member's agent is not the member: its messages are a run of their own.
        return previous.authorUserId != message.authorUserId || previous.isAgent != message.isAgent || message.createdAt - previous.createdAt > groupWindow
    }

    /// The day a message was written on, as a channel's pill names it:
    /// today, yesterday, a weekday within the last week, else its date,
    /// with its year when that isn't this one.
    public enum Day: Equatable, Sendable {
        case today
        case yesterday
        /// 1 is Sunday, as `Calendar` counts.
        case weekday(Int)
        case date(month: Int, day: Int, year: Int?)
    }

    /// The day `milliseconds` falls on, seen from `now` in `calendar`.
    public static func day(_ milliseconds: Double, now: Date, calendar: Calendar) -> Day {
        let date = Date(timeIntervalSince1970: milliseconds / 1000)
        let start = calendar.startOfDay(for: date)
        let today = calendar.startOfDay(for: now)
        let days = calendar.dateComponents([.day], from: start, to: today).day ?? 0
        let parts = calendar.dateComponents([.year, .month, .day, .weekday], from: date)
        switch days {
        case 0: return .today
        case 1: return .yesterday
        case 2..<7: return .weekday(parts.weekday ?? 1)
        default:
            let year = parts.year == calendar.component(.year, from: now) ? nil : parts.year
            return .date(month: parts.month ?? 1, day: parts.day ?? 1, year: year)
        }
    }

    /// Whether two messages were written on one day in `calendar`: a
    /// channel's day pill goes between two that weren't.
    public static func sameDay(_ a: Double, _ b: Double, calendar: Calendar) -> Bool {
        calendar.isDate(Date(timeIntervalSince1970: a / 1000), inSameDayAs: Date(timeIntervalSince1970: b / 1000))
    }

    /// Whether a conversation names its messages' authors and shows their
    /// faces: a channel and a DM of several people do; a DM with one other
    /// person (or oneself) doesn't, as a one-to-one chat needs neither.
    public static func showsAuthors(_ channel: MessagingWire.Channel) -> Bool {
        channel.kind == .channel || (channel.dmUserIds ?? []).count > 2
    }

    /// How many colours a person's name can have (`nameHue`).
    public static let nameHues = 7

    /// Which colour a person's name has, 0..<`nameHues`: the same on every
    /// client, so it is their rule to the letter. FNV-1a, 32 bits, over
    /// the user ID's UTF-8 bytes (offset 0x811C9DC5, prime 0x01000193),
    /// unsigned, modulo seven.
    public static func nameHue(_ userId: String) -> Int {
        var hash: UInt32 = 0x811C_9DC5
        for byte in userId.utf8 { hash = (hash ^ UInt32(byte)) &* 0x0100_0193 }
        return Int(hash % UInt32(nameHues))
    }

    /// The first message the person hadn't read when the channel opened:
    /// someone else's, not a service message, after `readSeq`. Nil when everything was read.
    public static func firstUnread(_ messages: [MessagingWire.Message], readSeq: Int, me: String?) -> String? {
        messages.first { $0.seq > readSeq && !$0.isOwn(me) && $0.status == .active && !$0.isService }?.id
    }
}
