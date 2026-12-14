import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The context ring in the composer's action row, after the model and
/// effort chips: desktop's ContextMeter as a circle, the share of the window spent
/// as an arc from twelve o'clock, clockwise, the compaction point a tick on
/// the track. In a square slot the card's row makes room for, so it never
/// moves the card.
public struct ContextRingLayout: Equatable, Sendable {
    public enum Metrics {
        /// The slot in the row: a finger's width, the ring centred in it.
        public static let slot: CGFloat = 28
        public static let diameter: CGFloat = 13
        public static let stroke: CGFloat = 1.5
        /// The whole ring's opacity: light beside the chip, fuller once it warns.
        public static let quiet: CGFloat = 0.5
        public static let warning: CGFloat = 0.8
    }

    /// The ring's circle, through the stroke's middle, in the slot.
    public var circle: CGRect
    /// The arc's end as a share of the turn, from twelve o'clock.
    public var end: CGFloat
    /// The compaction tick across the stroke, from inside to out; nil with none.
    public var tick: (from: CGPoint, to: CGPoint)?

    public static func == (a: Self, b: Self) -> Bool {
        a.circle == b.circle && a.end == b.end && a.tick?.from == b.tick?.from && a.tick?.to == b.tick?.to
    }

    public init(slot: CGSize, fraction: CGFloat, compactFraction: CGFloat?) {
        typealias M = Metrics
        let inset = M.stroke / 2
        let side = M.diameter - 2 * inset
        circle = CGRect(x: (slot.width - side) / 2, y: (slot.height - side) / 2, width: side, height: side)
        end = min(1, max(0, fraction))
        if let share = compactFraction, share > 0, share < 1 {
            let angle = -CGFloat.pi / 2 + share * 2 * .pi
            let radius = side / 2, reach = M.stroke / 2 + 0.5
            let centre = CGPoint(x: circle.midX, y: circle.midY)
            tick = (CGPoint(x: centre.x + cos(angle) * (radius - reach), y: centre.y + sin(angle) * (radius - reach)),
                    CGPoint(x: centre.x + cos(angle) * (radius + reach), y: centre.y + sin(angle) * (radius + reach)))
        } else {
            tick = nil
        }
    }
}
