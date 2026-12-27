import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// A message that is a sticker (or several, one under another): no bubble,
/// the reader's own on the line their bubbles end on, anyone else's on the
/// line theirs start on, their name over the first of a run and their face
/// beside the last. What it answers, or where it was forwarded from, is in
/// a small bubble over it, on the same side. The time and the mark sit in a pill at the last one's
/// foot, as on pictures sent alone.
public struct StickerMessageLayout: Equatable, Sendable {
    public var size: CGSize
    public var stickers: [CGRect]
    public var name: CGRect?
    /// The bubble over it, and what is in it.
    public var lead: CGRect?
    public var forwarded: CGRect?
    public var quote: ReplyQuoteLayout?
    public var face: CGRect?
    public var pill: CGRect?
    public var delivery: CGRect?
    /// Everything of the message itself, its line and shadow too: what
    /// lifts, and what a hold lands on.
    public var frame: CGRect

    /// The widest a name over a sticker gets.
    public static func nameWidth(width: CGFloat, maxContentWidth: CGFloat = .greatestFiniteMagnitude, faces: Bool) -> CGFloat {
        let (left, right) = edges(width: width, maxContentWidth: maxContentWidth, faces: faces)
        return max(0, right - left)
    }

    /// `sizes`: each picture's pixels, as the message says them. `faces`:
    /// others' faces show here, so theirs start past the lane. `delivery`:
    /// nil without a time.
    public init(width: CGFloat, maxContentWidth: CGFloat = .greatestFiniteMagnitude, sizes: [CGSize], own: Bool, faces: Bool, name: CGSize? = nil, lead: MessageLead? = nil, showsFace: Bool = false,
                delivery status: MessageStatusLayout? = nil, top: CGFloat, bottom: CGFloat) {
        typealias M = MessageLayout.Metrics
        typealias S = StickerMetrics
        let (left, right) = Self.edges(width: width, maxContentWidth: maxContentWidth, faces: faces)
        // Its line and shadow reach past it, and the row clips what leaves it.
        let first = max(top, name == nil && lead == nil ? S.outset : top)
        var y = first
        if let name {
            self.name = CGRect(x: left, y: y, width: min(name.width, max(0, right - left)), height: name.height)
            y += name.height + S.nameGap
        } else {
            self.name = nil
        }
        if let lead {
            let room = max(0, min(S.leadWidth, right - left) - 2 * S.leadPadding.width)
            let inner = min(room, MessageLead.Head.width(name: nil, lead: lead, available: room).rounded(.up))
            var head = MessageLead.Head(name: nil, lead: lead, width: inner, padTop: S.leadPadding.height - MessagingMetrics.quoteVertical, nameTop: S.leadPadding.height, nameGap: MessagingMetrics.quoteVertical)
            let box = CGRect(x: own ? right - inner - 2 * S.leadPadding.width : left, y: y, width: inner + 2 * S.leadPadding.width, height: head.foot + S.leadPadding.height)
            head.offset(dx: box.minX + S.leadPadding.width, dy: y)
            self.lead = box
            forwarded = head.forwarded
            quote = head.quote
            y = box.maxY + S.leadGap
        } else {
            self.lead = nil
            forwarded = nil
            quote = nil
        }
        var frames: [CGRect] = []
        for pixels in sizes {
            if !frames.isEmpty { y += S.gap }
            let size = StickerLayout.size(width: pixels.width, height: pixels.height, available: max(0, right - left))
            frames.append(CGRect(x: own ? right - size.width : left, y: y, width: size.width, height: size.height))
            y += size.height
        }
        stickers = frames
        var frame = frames.map(StickerLayout.drawing).reduce(CGRect.null) { $0.union($1) }
        if let status, let last = frames.last {
            var placed = status.pill(over: last)
            // A narrow one is narrower than the pill, which then starts on
            // the sticker's own side.
            let shift = max(0, left - placed.pill.minX)
            placed.pill.origin.x += shift
            placed.frame.origin.x += shift
            pill = placed.pill
            delivery = placed.frame
            frame = frame.union(placed.pill)
        } else {
            pill = nil
            delivery = nil
        }
        if let box = self.lead { frame = frame.union(box) }
        if showsFace {
            let column = ChatColumn(rowWidth: width, maxContentWidth: maxContentWidth)
            face = CGRect(x: column.x + M.faceInset, y: max(first, y - M.face), width: M.face, height: M.face)
            y = max(y, first + M.face)
        } else {
            face = nil
        }
        self.frame = frame.isNull ? CGRect(x: left, y: first, width: 0, height: 0) : frame
        size = CGSize(width: max(0, width), height: y + max(bottom, S.outset))
    }

    /// Where others' start and the reader's own end, as their bubbles do
    /// (`MessageLayout.Bubbles.messaging`).
    static func edges(width: CGFloat, maxContentWidth: CGFloat, faces: Bool) -> (left: CGFloat, right: CGFloat) {
        typealias M = MessageLayout.Metrics
        let column = ChatColumn(rowWidth: width, maxContentWidth: maxContentWidth)
        let bubbles = MessageLayout.Bubbles.messaging(faces: faces)
        return (column.x + (bubbles.edge ?? M.plainEdge), column.x + column.width - (bubbles.ownEdge ?? M.faceInset))
    }
}
