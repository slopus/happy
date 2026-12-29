import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// Your servers (`ServersViewController`): a list from under the bar over
/// one button, pinned in the window where Connect's second button is, so
/// the list has the most room. What scrolls fades out under the bar and
/// over the button.
///
///     8
///     Your servers
///     6
///     Open any server your account is on.   left out while there are none
///     20
///     card                           an account's (`CloudAccountSectionLayout`)
///     20
///     card
public struct ServersLayout: Equatable, Sendable {
    public enum Metrics {
        public static let top: CGFloat = CloudStageLayout.Metrics.raisedTop
        public static let messageGap: CGFloat = 6
        /// Between the line and the first card, and one card and the next:
        /// further apart than anything inside one.
        public static let cardGap: CGFloat = 20
    }

    /// In the window: it never scrolls.
    public let button: CGRect
    /// In the scrolled content, as everything after it.
    public let title: CGRect
    public let message: CGRect
    public let cards: [CGRect]
    /// The scrolled content's height: the window's while it fits.
    public let contentHeight: CGFloat
    public let fade: [HeaderScrim.Stop]

    /// The column's width: the slides'.
    public static func column(size: CGSize, safeArea: LayoutInsets) -> CGFloat { CloudStageLayout.column(size: size, safeArea: safeArea) }

    /// `start`, `safeArea` and `barBottom` as `ConnectLayout`'s. `cards`:
    /// each account's card's height at the column's width (`column`).
    public init(size: CGSize, safeArea: LayoutInsets, barBottom: CGFloat, start: StartLayout, title: Measurable, message: Measurable?, cards heights: [CGFloat]) {
        typealias M = Metrics
        let width = max(0, size.width - safeArea.horizontal)
        let column = Self.column(size: size, safeArea: safeArea)
        func centred(_ size: CGSize, _ y: CGFloat) -> CGRect {
            CGRect(x: safeArea.left + (width - size.width) / 2, y: y, width: size.width, height: size.height)
        }
        button = start.pinned(size: size, safeArea: safeArea).secondary
        self.title = centred(title.size(fitting: column), barBottom + M.top)
        self.message = message.map { [title = self.title] in centred($0.size(fitting: column), title.maxY + M.messageGap) } ?? .zero
        var y = max(self.title.maxY, self.message.maxY)
        cards = heights.map { height in
            let card = centred(CGSize(width: column, height: height), y + M.cardGap)
            y = card.maxY
            return card
        }
        contentHeight = max(size.height, y + ConnectLayout.Metrics.margin + size.height - button.minY)
        fade = ScrollFade.stops(height: size.height, contentHeight: contentHeight, barBottom: barBottom, buttonsTop: button.minY)
    }
}

/// What is left of a scroll down its window, between a bar and pinned
/// buttons, while it is taller than the window; nothing fades while it fits.
public enum ScrollFade {
    public enum Metrics {
        /// Whole from this far under the bar.
        public static let top: CGFloat = 8
        /// Gone from this far over the buttons, from `room` over them on.
        public static let gap: CGFloat = 4
        public static let room: CGFloat = 32
    }

    public static func stops(height: CGFloat, contentHeight: CGFloat, barBottom: CGFloat, buttonsTop: CGFloat) -> [HeaderScrim.Stop] {
        guard contentHeight > height, height > 0 else { return [] }
        typealias M = Metrics
        let stops: [(CGFloat, Double)] = [(0, 0), (barBottom, 0), (barBottom + M.top, 1), (buttonsTop - M.room, 1), (buttonsTop - M.gap, 0), (height, 0)]
        var floor: CGFloat = 0
        return stops.map { y, alpha in
            // In order whatever the window, so a very short one is clear rather than drawn under the bar.
            floor = max(floor, min(height, max(0, y)))
            return .init(location: Double(floor / height), alpha: alpha)
        }
    }
}
