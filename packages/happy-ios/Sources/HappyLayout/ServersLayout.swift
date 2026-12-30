import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// Your servers (`ServersViewController`): a list from under the bar over
/// two buttons, pinned in the window where Connect's are. What scrolls
/// fades out under the bar and over the buttons.
///
///     8
///     Your servers
///     12
///     Open any server your account is on.   left out while there are none
///     24
///     card                           an account's (`CloudAccountSectionLayout`)
///     16
///     card
///     24 over the buttons at its end
public struct ServersLayout: Equatable, Sendable {
    public enum Metrics {
        public static let top: CGFloat = CloudStageLayout.Metrics.raisedTop
        public static let messageGap: CGFloat = CloudStageLayout.Metrics.titleGap
        /// Between the line and the first card: every list's.
        public static let listGap: CGFloat = CloudStageLayout.Metrics.raisedContentGap
        /// Between one card and the next: further apart than anything
        /// inside one, as the tools step's cards.
        public static let cardGap: CGFloat = OnboardingToolCardLayout.Metrics.gap
    }

    /// In the window: they never scroll.
    public let primary, secondary: CGRect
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
        (primary, secondary) = start.pinned(size: size, safeArea: safeArea)
        self.title = centred(title.size(fitting: column), barBottom + M.top)
        self.message = message.map { [title = self.title] in centred($0.size(fitting: column), title.maxY + M.messageGap) } ?? .zero
        var y = max(self.title.maxY, self.message.maxY)
        cards = heights.enumerated().map { index, height in
            let card = centred(CGSize(width: column, height: height), y + (index == 0 ? M.listGap : M.cardGap))
            y = card.maxY
            return card
        }
        contentHeight = max(size.height, y + CloudStageLayout.Metrics.actionsGap + size.height - primary.minY)
        fade = ScrollFade.stops(height: size.height, contentHeight: contentHeight, barBottom: barBottom, buttonsTop: primary.minY)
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
