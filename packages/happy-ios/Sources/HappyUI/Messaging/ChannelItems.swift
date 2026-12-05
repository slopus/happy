#if canImport(UIKit)
import Foundation
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// What a channel's transcript is derived from, captured off the feeds and
/// on the main thread (the width, the text size, the theme).
struct ChannelInput: Sendable {
    var feed = ChannelFeed.State()
    var people: [String: TeamUser] = [:]
    var me: String?
    /// The first message unread when the channel opened, kept while it shows.
    var firstUnread: String?
    /// Where "New messages" goes is decided: with the feed loaded, the
    /// first apply of this input places the list.
    var dividerDecided = false
    var width: CGFloat = 0
    var maxWidth: CGFloat = .greatestFiniteMagnitude
    var scale: CGFloat = 1
    var displayScale: CGFloat = 2
    var dark = false
    var calendar = Calendar.current
}

/// A channel's transcript as card items, made off the main thread in
/// `MessageRowLayout`: each group under its author's face and name, the
/// person's own on a tint, mentions lit (theirs the strongest), "New
/// messages" over the first they hadn't read, and what is on its way
/// under the rest with how it stands.
enum ChannelItems {
    static let avatarKind = "message-face"
    static let fileKind = "message-file"
    static let dividerId = "divider"
    static let olderId = "older"
    static let emptyId = "empty"

    static func messageId(_ id: String) -> String { "m:" + id }
    static func pendingId(_ id: String) -> String { "p:" + id }

    /// The message a row stands for: (`m` or `p`, its ID).
    static func target(of rowId: String) -> (pending: Bool, id: String)? {
        if rowId.hasPrefix("m:") { return (false, String(rowId.dropFirst(2))) }
        if rowId.hasPrefix("p:") { return (true, String(rowId.dropFirst(2))) }
        return nil
    }

    nonisolated static func items(_ input: ChannelInput) -> [CardItem] {
        let env = PipelineCardEnvironment(width: input.width, maxWidth: input.maxWidth, scale: input.scale, displayScale: input.displayScale, dark: input.dark)
        let feed = input.feed
        var items: [CardItem] = []
        if feed.loadingOlder || feed.hasOlder {
            items.append(PipelineRows.note(olderId, Strings.Messaging.loadingOlder, env))
        }
        if !feed.loaded {
            return [PipelineRows.note(emptyId, Strings.Messaging.loading, env)]
        }
        if feed.messages.isEmpty, feed.pending.isEmpty {
            return [PipelineRows.note(emptyId, feed.failed ? Strings.Messaging.loadFailed : "No messages yet. Say hello.", env)]
        }
        let names = input.people.mapValues(\.name)
        var previous: MessagingWire.Message?
        for message in feed.messages {
            if message.id == input.firstUnread { items.append(divider(input)); previous = nil }
            let header = MessagingRules.startsGroup(message, after: previous)
            items.append(row(id: messageId(message.id), author: message.authorUserId, text: message.status == .deleted ? Strings.Messaging.deleted : message.text,
                             deleted: message.status == .deleted, mentions: message.status == .deleted ? [] : message.mentions, time: message.createdAt,
                             edited: message.editedAt != nil && message.status == .active, status: nil, header: header, names: names, input: input, env: env,
                             files: message.status == .active ? message.attachments : []))
            previous = message
        }
        // On its way: after the rest, under the person's name when it starts a group.
        var lastAuthor = previous?.authorUserId
        var lastTime = previous?.createdAt ?? 0
        for pending in feed.pending {
            let header = lastAuthor != input.me || pending.createdAt - lastTime > MessagingRules.groupWindow
            items.append(row(id: pendingId(pending.id), author: input.me ?? "", text: pending.text, deleted: false, mentions: pending.mentions, time: pending.createdAt,
                             edited: false, status: pending.failed ? Strings.Messaging.notSent : Strings.Messaging.sending, header: header, names: names, input: input, env: env,
                             drafts: pending.files ?? []))
            lastAuthor = input.me
            lastTime = pending.createdAt
        }
        return items
    }

    nonisolated static func divider(_ input: ChannelInput) -> CardItem {
        let font = CardFont(.semiBold, MessagingMetrics.dividerSize, scale: input.scale)
        let label = CardText.measure(Strings.Messaging.newMessages, font: font, width: input.width, maxLines: 1, scale: input.displayScale)
        let layout = NewMessagesDividerLayout(width: input.width, maxWidth: input.maxWidth, label: label, hairline: 1 / max(1, input.displayScale))
        var drawing = CardDrawing(dark: input.dark, displayScale: input.displayScale)
        drawing.rule(layout.leftRule, Palette.newMessages)
        drawing.rule(layout.rightRule, Palette.newMessages)
        drawing.text(Strings.Messaging.newMessages, font, Palette.newMessages, layout.label)
        var item = CardItem(id: dividerId, kind: .heading, size: layout.size, drawing: drawing)
        item.accessibilityLabel = Strings.Messaging.newMessages
        return item
    }

    nonisolated static func time(_ ms: Double, calendar: Calendar) -> String {
        let date = Date(timeIntervalSince1970: ms / 1000)
        let formatter = DateFormatter()
        formatter.locale = Locale.current
        formatter.calendar = calendar
        if calendar.isDateInToday(date) { formatter.timeStyle = .short; formatter.dateStyle = .none }
        else { formatter.setLocalizedDateFormatFromTemplate("MMMd jmm") }
        return formatter.string(from: date)
    }

    nonisolated static func row(id: String, author: String, text: String, deleted: Bool, mentions: [String], time ms: Double, edited: Bool, status: String?,
                                header: Bool, names: [String: String], input: ChannelInput, env: PipelineCardEnvironment,
                                files: [MessagingWire.File] = [], drafts: [MessagingDraftFile] = []) -> CardItem {
        typealias M = MessagingMetrics
        let own = author == input.me && !deleted
        let nameFont = CardFont(.semiBold, M.nameSize, scale: input.scale)
        let timeFont = CardFont(.regular, M.timeSize, scale: input.scale)
        let textFont = CardFont(.regular, M.textSize, scale: input.scale)
        let statusFont = CardFont(.regular, M.statusSize, scale: input.scale)
        let name = author == input.me ? Strings.Messaging.you : MessagingRules.name(of: author, in: names)
        let timeText = time(ms, calendar: input.calendar) + (edited ? " " + Strings.Messaging.edited : "")
        let shown = text.isEmpty ? " " : text
        let hasText = !text.isEmpty || files.isEmpty && drafts.isEmpty
        let timeSize = CardText.measure(timeText, font: timeFont, width: input.width / 2, maxLines: 1, scale: input.displayScale)
        let layout = MessageRowLayout(
            width: input.width, maxWidth: input.maxWidth,
            header: header ? (CardText.measurable(name, font: nameFont, maxLines: 1, scale: input.displayScale), timeSize) : nil,
            text: hasText ? CardText.measurable(shown, font: textFont, maxLines: 0, scale: input.displayScale) : Measurable { _ in .zero },
            attachments: files.map(attachmentKind) + drafts.map { _ in .upload },
            status: status.map { CardText.measurable($0, font: statusFont, maxLines: 0, scale: input.displayScale) },
            own: own, scale: input.displayScale
        )
        var drawing = CardDrawing(dark: input.dark, displayScale: input.displayScale)
        if let frame = layout.own { drawing.marks.append(.tile(frame, radius: M.ownRadius, Palette.messageOwn)) }
        if let frame = layout.name { drawing.text(name, nameFont, Palette.text, frame) }
        if let frame = layout.time { drawing.text(timeText, timeFont, Palette.settingsSecondary, frame) }
        let ranges = MessagingRules.mentionRanges(in: shown, mentions: mentions, names: names)
        if deleted {
            drawing.text(shown, textFont, Palette.settingsSecondary, layout.text, wraps: true)
        } else if ranges.isEmpty && hasText {
            drawing.text(shown, textFont, Palette.text, layout.text, wraps: true)
        } else if hasText {
            let highlights = ranges.map { found in
                CardDrawing.Highlight(location: found.range.location, length: found.range.length,
                                      ink: found.userId == input.me ? Palette.mentionMeInk : Palette.mentionInk,
                                      fill: found.userId == input.me ? Palette.mentionMeFill : Palette.mentionFill)
            }
            drawing.marks.append(.highlighted(shown, textFont, Palette.text, layout.text, highlights))
        }
        if let status, let frame = layout.status {
            drawing.text(status, statusFont, status == Strings.Messaging.notSent ? Palette.textDestructive : Palette.settingsSecondary, frame, wraps: true)
        }
        for (file, frame) in zip(drafts, layout.attachments) {
            let fraction = input.feed.uploads[file.id, default: 0]
            let label = "\(file.name)  ·  \(Int((fraction * 100).rounded()))%"
            let parts = MessageUploadTileLayout(frame: frame, progress: fraction)
            drawing.marks.append(.tile(frame, radius: 10, Palette.messageOwn))
            drawing.text(label, statusFont, Palette.text, parts.label)
            drawing.marks.append(.tile(parts.track, radius: 2, Palette.settingsSeparator))
            drawing.marks.append(.tile(parts.fill, radius: 2, Palette.rowNewDot))
        }
        var item = CardItem(id: id, kind: .row, size: layout.size, drawing: drawing)
        if let avatar = layout.avatar {
            item.overlays = [CardOverlay(kind: avatarKind, key: author, frame: avatar, radius: M.avatarRadius)]
        }
        for (index, pair) in zip(files, layout.attachments).enumerated() {
            let (file, frame) = pair
            let key = "\(index):\(file.digest):\(file.photo?.preview?.digest ?? file.video?.poster?.digest ?? "")"
            item.overlays.append(CardOverlay(kind: fileKind, key: key, frame: frame, radius: 10))
        }
        let caption = deleted ? Strings.Messaging.deleted : text.isEmpty && !files.isEmpty ? Strings.Messaging.files : text
        item.accessibilityLabel = ([header ? name : nil, caption] + drafts.map { "\($0.name) \(Int(input.feed.uploads[$0.id, default: 0] * 100))%" }).compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
        item.accessibilityValue = [timeText, status].compactMap { $0 }.joined(separator: ", ")
        return item
    }

    nonisolated private static func attachmentKind(_ file: MessagingWire.File) -> MessageAttachmentLayout.Kind {
        switch file.kind {
        case .photo: .photo(aspect: CGFloat(file.photo?.width ?? 1) / CGFloat(max(1, file.photo?.height ?? 1)))
        case .video: .video(aspect: CGFloat(file.video?.width ?? 16) / CGFloat(max(1, file.video?.height ?? 9)))
        case .document: .document
        }
    }
}
#endif
