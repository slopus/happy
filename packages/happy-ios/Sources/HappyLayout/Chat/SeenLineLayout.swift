import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// "Seen by Ann · 5 min ago" under the reader's newest message, as
/// Android's seen row: one line of 12 on 16, 2 under the message (or its
/// reactions), against the message's edge, cut to the room the column
/// leaves it.
public struct SeenLineLayout: Equatable, Sendable {
    public enum Metrics {
        public static let textSize: CGFloat = 12
        public static let lineHeight: CGFloat = 16
        public static let top: CGFloat = 2
        public static let bottom: CGFloat = 4
        /// In from the message's edge, as its own words are.
        public static let inset: CGFloat = 6
    }

    /// The words, in the row's coordinates.
    public var label: CGRect
    /// How much taller the row is for it.
    public var height: CGFloat

    /// `edge`: the message's leading (or, `trailing`, right) edge; `top`:
    /// where the row ended before it.
    public init(label: CGSize, edge: CGFloat, room: CGFloat, trailing: Bool, top: CGFloat) {
        typealias M = Metrics
        let width = min(ceil(label.width), max(0, room - M.inset))
        let x = trailing ? edge - M.inset - width : edge + M.inset
        self.label = CGRect(x: x, y: top + M.top, width: width, height: M.lineHeight)
        height = M.top + M.lineHeight + M.bottom
    }
}
