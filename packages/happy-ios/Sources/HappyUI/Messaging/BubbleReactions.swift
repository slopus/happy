#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// A message's reactions as its bubble holds them
/// (`BubbleReactionsLayout`): a pill for each emoji with its count, the
/// reader's own solid, each a tap that adds or takes back the reader's own.
struct BubbleReactions {
    private let messageId: String
    private let chips: [ChatItem.Reaction]
    private let emoji: [MeasuredText]
    private let counts: [MeasuredText]
    private let filled: Bool
    let labels: [BubbleReactionsLayout.Label]

    /// `filled`: on the reader's own blue bubble. Nil without reactions.
    init?(_ item: ChatItem, filled: Bool, in environment: TextEnvironment?) {
        guard !item.reactions.isEmpty, let messageId = item.reactionsOn else { return nil }
        typealias M = BubbleReactionsLayout.Metrics
        self.messageId = messageId
        self.filled = filled
        chips = item.reactions
        let ink = filled ? Palette.ownBubbleReactionText : Palette.bubbleReactionText
        let mine = filled ? Palette.ownBubbleReactionMineText : Palette.bubbleReactionMineText
        let face = ChatTextStyle(.system(.regular), size: M.emojiSize), count = ChatTextStyle(.system(.semibold), size: M.countSize)
        let figures = UIFont.monospacedDigitSystemFont(ofSize: environment.map { count.scaled($0.scale).size } ?? count.size, weight: .semibold)
        emoji = chips.map { MeasuredText(face.string($0.emoji, color: Palette.text, lineBreakMode: .byClipping, in: environment), maxLines: 1) }
        counts = chips.map { chip in
            MeasuredText(NSAttributedString(string: String(chip.count), attributes: count.attributes(color: UIColor(chip.mine ? mine : ink), font: figures, lineBreakMode: .byClipping, in: environment)), maxLines: 1)
        }
        labels = zip(emoji, counts).map { .init(emoji: $0.layout(width: Self.line).size, count: $1.layout(width: Self.line).size) }
    }

    /// Wide enough that no emoji or count wraps.
    private static let line: CGFloat = 1000

    func items(_ layout: BubbleReactionsLayout) -> [ChatDrawItem] {
        let fill = filled ? Palette.ownBubbleReaction : Palette.bubbleReaction
        let mine = filled ? Palette.ownBubbleReactionMine : Palette.bubbleReactionMine
        return zip(chips.indices, layout.chips).flatMap { index, chip -> [ChatDrawItem] in
            [
                .box(ChatBox(frame: chip.frame, fill: chips[index].mine ? mine : fill, radius: chip.frame.height / 2)),
                .text(emoji[index].layout(for: chip.emoji), chip.emoji),
                .text(counts[index].layout(for: chip.count), chip.count),
            ]
        }
    }

    func hits(_ layout: BubbleReactionsLayout) -> [ChatHit] {
        zip(chips, layout.chips).map { ChatHit(frame: $1.frame, action: .react(messageId: messageId, emoji: $0.emoji)) }
    }

    /// `label` with the reactions read after it.
    static func spoken(_ label: String?, _ chips: [ChatItem.Reaction]) -> String {
        [label, Strings.Chat.reactions(chips.map { "\($0.emoji) \($0.count)" }.joined(separator: ", "))].compactMap { $0 }.joined(separator: ". ")
    }
}
#endif
