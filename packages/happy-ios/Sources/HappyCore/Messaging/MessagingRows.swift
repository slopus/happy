import Foundation
import HappyWire

/// Home's two Happy Messaging sections, as desktop's sidebar lists them:
/// "Channels", a "# name" row each (its "#" in the mark's lane, a lock
/// there for a private one); "Direct messages", a row each with the other
/// people's names and the first one's face. Each heading's "+" adds
/// channels or starts a message (`Row.add`), as every section's heading
/// makes what it holds.
/// A row with unread messages is bold with their count, emphasised when
/// one mentions the person; one only marked unread wears a dot in the
/// mention badge's red.
public enum MessagingRows {
    public static let channelsSection = "messaging:channels"
    public static let directSection = "messaging:dms"
    /// The row kind home opens a channel or DM for.
    public static let channelKind = "channel"

    public struct Labels: Equatable, Sendable {
        public var channels: String
        public var directMessages: String

        public init(channels: String = AppLocalization.text.native_messagingRows_channels, directMessages: String = AppLocalization.text.native_messagingRows_directMessages) {
            self.channels = channels
            self.directMessages = directMessages
        }
    }

    /// A row's ID for the channel or DM `id`.
    public static func rowId(_ channelId: String) -> String { "channel:\(channelId)" }

    /// The rows for `channels`, nil-free: empty when messaging isn't
    /// offered. `names` names the people, `photos` their pictures' ThumbHashes.
    /// What the person hid from their list has no row: the server's layout
    /// never places it, so it would stand on top of the recents for good.
    public static func make(_ channels: [MessagingWire.JoinedChannel], me: String?, names: [String: String], photos: [String: String?],
                            labels: Labels = Labels()) -> [Row] {
        var rows: [Row] = []
        let list = MessagingRules.sorted(channels.filter { !$0.membership.hidden })
        var channelsHeading = Row(id: channelsSection, nodeId: channelsSection, kind: .section, label: labels.channels)
        channelsHeading.add = .channel
        rows.append(channelsHeading)
        for joined in list where joined.channel.kind == .channel {
            rows.append(row(joined, me: me, names: names, photos: photos))
        }
        var directHeading = Row(id: directSection, nodeId: directSection, kind: .section, label: labels.directMessages)
        directHeading.add = .directMessage
        rows.append(directHeading)
        for joined in list where joined.channel.kind == .dm {
            rows.append(row(joined, me: me, names: names, photos: photos))
        }
        return rows
    }

    /// What the screen `row` opens is called, before the screen has read
    /// its channel: "# name" for a channel, whose row draws the hash as its
    /// mark, and the people of a DM as the row names them.
    public static func screenTitle(_ row: Row) -> String {
        if row.isChannel { return "# " + row.label }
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
            // "# name", the lock in the hash's place for a private one, and
            // its own icon in place of either.
            label = channel.name ?? ""
            mark = AgentWire.Avatar.icon(channel.avatar, path: EntityIconTarget.channel(channel.id).path)
                ?? .glyph(channel.visibility == .private ? "lock-closed-outline" : "hash")
        case .dm:
            label = MessagingRules.title(channel, me: me, names: names)
            let face = MessagingRules.others(channel, me: me).first ?? me ?? channel.id
            if let photo = photos[face], let photo { mark = .image(path: TeamUser.photoPath(face), thumbhash: photo) }
            else { mark = .placeholder(seed: face) }
        }
        var row = Row(id: id, nodeId: id, kind: .space, label: label, mark: mark, unread: badge != .none, targetKind: channelKind)
        row.targetId = channel.id
        row.isChannel = channel.kind == .channel
        row.memberCount = channel.memberCount > 0 ? channel.memberCount : nil
        row.ownIcon = row.isChannel && channel.avatar?.isOwn == true
        row.builtInIcon = row.isChannel ? channel.avatar?.builtIn : nil
        row.customIconColor = row.isChannel && channel.avatar?.isCustomIcon == true ? channel.avatar?.iconColor : nil
        row.avatarPick = row.isChannel ? channel.avatar?.pick : nil
        row.channelAdmin = joined.membership.role == .admin
        row.canEdit = row.isChannel ? channel.canEdit : false
        row.badge = badge
        if joined.read.mentions > 0, let message = joined.read.firstMentionId { row.mentionAt = Row.MentionAt(agentId: nil, messageId: message) }
        row.mentions = joined.read.mentions
        row.activityTime = channel.lastMessageAt
        return row
    }
}
