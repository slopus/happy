import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// An announcement at the top of home (`AnnouncementCardView`): something
/// new the person can act on ("@acme Happy Cloud server is ready for
/// you"), a tap on the card doing it, the × putting it away. A card of
/// home's own rows' fill, flat, inline above the list, which moves down
/// for it (`room`).
///
///     ┌──────┬───────────────────────────────┬────┐
///     │ ☁︎    │ @acme Happy Cloud server is   │ ✕  │
///     │      │ ready for you                 │    │
///     │      │ You're off the waitlist. …    │    │
///     └──────┴───────────────────────────────┴────┘
///
/// 8 under the safe area's top (which includes the bar), 16 in from its
/// sides, at most 440 wide, centred. An icon, when there is one, 16 in and
/// twice a row's mark (60), centred down the card; the title and body 12
/// after it, 2 apart, each wrapping to the lines it needs, centred down
/// too; the close button a 48 square at the top right.
public struct AnnouncementCardLayout: Equatable, Sendable {
    public enum Metrics {
        public static let top: CGFloat = 8
        public static let side: CGFloat = 16
        public static let maxWidth: CGFloat = 440
        public static let paddingH: CGFloat = 16
        public static let paddingV: CGFloat = 12
        public static let gap: CGFloat = 2
        /// An icon: twice a bot's or task's mark in a row.
        public static let icon: CGFloat = 2 * HappyLayout.Metrics.mark
        public static let iconGap: CGFloat = 12
        /// The close button's touch square, and the least height.
        public static let close: CGFloat = 48
        public static let closeGlyph: CGFloat = 18
        public static let radius: CGFloat = 20
    }

    /// In the screen.
    public var frame: CGRect
    /// In the card; empty without one.
    public var icon: CGRect
    public var title: CGRect
    public var body: CGRect
    /// In the card: the touch square.
    public var close: CGRect

    /// How far the screen's content moves down to clear it: its height and
    /// the gap under it, so the first row starts where it did, below it.
    public var room: CGFloat { frame.height + Metrics.top }

    /// `safeArea` includes the bar. `title` and `body` measure the words at a width.
    public init(size: CGSize, safeArea: LayoutInsets, hasIcon: Bool = false, title: Measurable, body: Measurable) {
        typealias M = Metrics
        let band = safeArea.sides(of: size)
        let width = min(M.maxWidth, max(0, band.width - 2 * M.side))
        let textX = M.paddingH + (hasIcon ? M.icon + M.iconGap : 0)
        let textWidth = max(0, width - textX - M.close)
        let titleHeight = ceil(title.size(fitting: textWidth).height)
        let bodyHeight = ceil(body.size(fitting: textWidth).height)
        let words = titleHeight + (bodyHeight > 0 ? M.gap + bodyHeight : 0)
        let height = max(M.close, max(words, hasIcon ? M.icon : 0) + 2 * M.paddingV)
        frame = CGRect(x: band.minX + (band.width - width) / 2, y: safeArea.top + M.top, width: width, height: height)
        icon = hasIcon ? CGRect(x: M.paddingH, y: (height - M.icon) / 2, width: M.icon, height: M.icon) : .zero
        let top = (height - words) / 2
        self.title = CGRect(x: textX, y: top, width: textWidth, height: titleHeight)
        self.body = CGRect(x: textX, y: top + titleHeight + (bodyHeight > 0 ? M.gap : 0), width: textWidth, height: bodyHeight)
        close = CGRect(x: width - M.close, y: 0, width: M.close, height: M.close)
    }
}

extension TextStyles {
    /// An announcement's title: semibold, a line of the screen's text.
    public static let announcementTitle = TextStyle(.semiBold, size: 15, lineHeight: 20, maxScale: 1.6)
    /// Its body, what the tap does: regular, the same size.
    public static let announcementBody = TextStyle(.regular, size: 15, lineHeight: 20, maxScale: 1.6)
}
