#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// What a channel's message opens with inside its bubble, measured and
/// drawn: where a forwarded message came from, and the quote of the
/// message it answers (`MessageLead`), in the bubble's inks.
struct ChannelLead {
    let lead: MessageLead
    private let forwarded: MeasuredText?
    private let author: MeasuredText?
    private let words: MeasuredText?
    private let quote: ChatItem.ReplyQuote?
    private let source: ChatItem.Forwarded?
    private let accent: ColorToken
    private let fill: ColorToken
    /// What VoiceOver reads for it, before the message's own words.
    let labels: [String]

    /// Nil where `item` neither answers nor was forwarded. `filled`: on the
    /// reader's own blue bubble, all of it white. `marksAI`: the message
    /// shows no time ("with AI" stands by it), so its mark leads it here.
    init?(_ item: ChatItem, people: ChatPeople?, filled: Bool, marksAI: Bool = false, in environment: TextEnvironment?) {
        let mark = marksAI && item.withAI ? Strings.WithAI.mark : nil
        guard item.replyTo != nil || item.forwarded != nil || mark != nil else { return nil }
        let quiet = filled ? Palette.ownBubbleQuiet : Palette.textSecondary
        func line(_ words: String, _ style: ChatTextStyle, _ ink: ColorToken, cut: NSLineBreakMode = .byTruncatingTail) -> MeasuredText {
            MeasuredText(style.string(words, color: ink, lineBreakMode: cut, in: environment), maxLines: 1)
        }
        var labels: [String] = []
        source = item.forwarded
        let origin = item.forwarded.map { source in
            let named = source.agentName ?? Strings.Messaging.quoted(people?.name(source.author) ?? Strings.Messaging.someone, byAgent: source.byAgent)
            let name = source.withAI ? Strings.WithAI.name(named) : named
            let words = source.task.map { Strings.Messaging.forwardedFrom(task: $0.name) }
                ?? Strings.Messaging.forwardedFrom(name, channel: source.channelName ?? source.channelId.flatMap { people?.channels[$0] })
            labels.append(words)
            return words
        }
        let said = [mark, origin].compactMap { $0 }.joined(separator: "\n")
        // One line, cut at its end; with a mark in it, as many as it takes,
        // so the mark is never what is cut.
        forwarded = said.isEmpty ? nil : mark == nil && item.forwarded?.withAI != true ? line(said, ChatTextStyles.replyQuote, quiet)
            : MeasuredText(ChatTextStyles.replyQuote.string(said, color: quiet, in: environment))
        quote = item.replyTo
        if let quote {
            let name = quote.author.map { id in
                if quote.byAgent, people?.messaging != true { return quote.agentName ?? Strings.Messaging.happy }
                let person = id == people?.me && !quote.byAgent ? Strings.Messaging.you : people?.name(id) ?? Strings.Messaging.someone
                let named = Strings.Messaging.quoted(person, byAgent: quote.byAgent)
                return quote.withAI ? Strings.WithAI.name(named) : named
            }
            let tone = quote.byAgent ? Palette.agentName : Palette.personName(hue: MessagingRules.nameHue(quote.author ?? ""))
            // One that is gone, or isn't here, is only that, quietly.
            accent = filled ? Palette.ownBubbleInk : quote.author == nil ? Palette.textSecondary : tone
            fill = filled ? Palette.ownLinkCard : quote.byAgent ? Palette.replyQuoteFill : Palette.otherLinkCard
            author = name.map { line($0, ChatTextStyles.personName, filled ? Palette.ownBubbleInk : tone, cut: quote.withAI ? .byTruncatingMiddle : .byTruncatingTail) }
            let said = quote.deleted ? Strings.Messaging.deletedMessage : quote.author == nil ? Strings.Messaging.earlierMessage : quote.text
            words = line(said, ChatTextStyles.replyQuote, quiet)
            labels.append(name.map { Strings.Messaging.inReplyTo($0, words: said) } ?? said)
        } else {
            (accent, fill, author, words) = (quiet, Palette.ownLinkCard, nil, nil)
        }
        self.labels = labels
        let content = words.map { [author] in ReplyQuoteLayout.Content(author: author?.measurable, words: $0.measurable, showsThumbnail: item.replyTo?.media != nil) }
        guard let lead = MessageLead(forwarded: forwarded?.measurable, quote: content) else { return nil }
        self.lead = lead
    }

    /// Its line and its quote where the bubble's layout put them.
    func items(forwarded frame: CGRect?, quote layout: ReplyQuoteLayout?) -> [ChatDrawItem] {
        typealias T = MessagingMetrics
        var items: [ChatDrawItem] = []
        if let forwarded, let frame { items.append(.text(forwarded.layout(for: frame), frame)) }
        guard let layout, let words else { return items }
        items.append(.box(ChatBox(frame: layout.box, fill: fill, radius: T.quoteRadius)))
        items.append(.box(ChatBox(frame: layout.bar, fill: accent, radius: layout.bar.width / 2)))
        if let media = quote?.media, let frame = layout.thumbnail {
            items.append(.media(.thumbnail(media), frame: frame))
        }
        if let author, let frame = layout.author { items.append(.text(author.layout(for: frame), frame)) }
        items.append(.text(words.layout(for: layout.words), layout.words))
        return items
    }

    /// The quote goes to what it quotes, unless that was deleted; the line
    /// to the original, where it was in a public channel or an open task.
    func hits(forwarded frame: CGRect?, quote layout: ReplyQuoteLayout?) -> [ChatHit] {
        var hits: [ChatHit] = []
        if let quote, !quote.deleted, let layout {
            hits.append(ChatHit(frame: layout.box.insetBy(dx: 0, dy: -2), action: .openReply(messageId: quote.messageId)))
        }
        if let channelId = source?.channelId, let messageId = source?.messageId, let frame {
            hits.append(ChatHit(frame: frame.insetBy(dx: -4, dy: -4), action: .openForwarded(channelId: channelId, messageId: messageId)))
        } else if let agentId = source?.task?.agentId, let messageId = source?.task?.messageId, let frame {
            hits.append(ChatHit(frame: frame.insetBy(dx: -4, dy: -4), action: .openForwardedTask(agentId: agentId, messageId: messageId)))
        }
        return hits
    }
}
#endif
