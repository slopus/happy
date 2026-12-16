import Foundation
import HappyWire

/// Home's two Happy Messaging sections, as desktop's sidebar lists them:
/// "Channels", a "# name" row each (its "#" in the mark's lane, a lock
/// there for a private one) and Add
/// channels at its foot; "Direct messages", a row each with the other
/// people's names and the first one's face, and New message at its foot.
/// A row with unread messages is bold with their count, emphasised when
/// one mentions the person; one only marked unread wears a dot in the
/// mention badge's red.
public enum MessagingRows {
    public static let channelsSection = "messaging:channels"
    public static let directSection = "messaging:dms"
    public static let addChannel = "messaging:add-channel"
    public static let newMessage = "messaging:new-dm"
    /// The row kinds home opens a channel or DM for, and the two actions.
    public static let channelKind = "channel"
    public static let actionKind = "messaging"

    public struct Labels: Equatable, Sendable {
        public var channels: String
        public var directMessages: String
        public var addChannel: String
        public var newMessage: String

        public init(channels: String = "Channels", directMessages: String = "Direct messages", addChannel: String = "Add channels", newMessage: String = "New message") {
            self.channels = channels
            self.directMessages = directMessages
            self.addChannel = addChannel
            self.newMessage = newMessage
        }
    }

    /// A row's ID for the channel or DM `id`.
    public static func rowId(_ channelId: String) -> String { "channel:\(channelId)" }

    /// The rows for `channels`, nil-free: empty when messaging isn't
    /// offered. `names` names the people, `photos` their pictures' ThumbHashes.
    public static func make(_ channels: [MessagingWire.JoinedChannel], me: String?, names: [String: String], photos: [String: String?],
                            labels: Labels = Labels()) -> [Row] {
        var rows: [Row] = []
        let list = MessagingRules.sorted(channels)
        rows.append(Row(id: channelsSection, nodeId: channelsSection, kind: .section, label: labels.channels))
        for joined in list where joined.channel.kind == .channel {
            rows.append(row(joined, me: me, names: names, photos: photos))
        }
        rows.append(action(addChannel, labels.addChannel))
        rows.append(Row(id: directSection, nodeId: directSection, kind: .section, label: labels.directMessages))
        for joined in list where joined.channel.kind == .dm {
            rows.append(row(joined, me: me, names: names, photos: photos))
        }
        rows.append(action(newMessage, labels.newMessage))
        return rows
    }

    static func action(_ id: String, _ label: String) -> Row {
        var row = Row(id: id, nodeId: id, kind: .space, label: label, mark: .glyph("add"), targetKind: actionKind)
        row.targetId = id
        return row
    }

    /// What the screen `row` opens is called, before the screen has read
    /// its channel: "# name" for a channel, whose row draws the hash as its
    /// mark, and the people of a DM as the row names them.
    public static func screenTitle(_ row: Row) -> String {
        if case .glyph = row.mark { return "# " + row.label }
        return row.label
    }

    public static func row(_ joined: MessagingWire.JoinedChannel, me: String?, names: [String: String], photos: [String: String?]) -> Row {
        let channel = joined.channel
        let id = rowId(channel.id)
        let badge = MessagingRules.badge(joined.read)
        let mark: Row.Mark
        let label: String
        switch channel.kind {
        case .channel:
            // "# name", the lock in the hash's place for a private one.
            label = channel.name ?? ""
            mark = .glyph(channel.visibility == .private ? "lock-closed-outline" : "hash")
        case .dm:
            label = MessagingRules.title(channel, me: me, names: names)
            let face = MessagingRules.others(channel, me: me).first ?? me ?? channel.id
            if let photo = photos[face], let photo { mark = .image(path: TeamUser.photoPath(face), thumbhash: photo) }
            else { mark = .placeholder(seed: face) }
        }
        var row = Row(id: id, nodeId: id, kind: .space, label: label, mark: mark, unread: badge != .none, targetKind: channelKind)
        row.targetId = channel.id
        row.badge = badge
        row.unreadAbove = UnreadAbove.Signal(joined)
        row.activityTime = channel.lastMessageAt
        return row
    }
}
