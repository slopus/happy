import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The page a person writes their status on, under the bar: one card with
/// the emoji at its start and the words after it, "Clear Status" in a card
/// of its own while there is one to clear, and the emoji to pick from
/// filling the rest.
///
///     ┌ 🌴  On holiday ────────┐
///     ┌ Clear Status ──────────┐
///     Smileys & People
///     😀 😃 😄 😁 😆 …
public struct StatusEditorLayout: Equatable, Sendable {
    public enum Metrics {
        public static let top: CGFloat = 16
        /// The emoji's box: a finger's.
        public static let emoji: CGFloat = 44
        public static let emojiInset: CGFloat = 6
        public static let gap: CGFloat = 6
        public static let gridGap: CGFloat = 12
    }

    /// The card with the emoji and the words.
    public var card: CGRect
    public var emoji: CGRect
    public var field: CGRect
    public var clear: SettingsLayout.Card?
    /// Down to the page's foot, under the home indicator too.
    public var grid: CGRect

    /// The readable column of a page `size` big, at most `maxWidth` wide,
    /// under the bar and centred in what the safe area's sides leave: the
    /// system stands its own controls at a side (iPhone Duo).
    public init(size: CGSize, safeArea: LayoutInsets, maxWidth: CGFloat = .greatestFiniteMagnitude, clears: Bool) {
        typealias M = Metrics
        typealias S = SettingsLayout.Metrics
        let column = ChatColumn(rowWidth: size.width, maxContentWidth: maxWidth, sides: safeArea)
        let cardWidth = max(0, column.width - 2 * S.side)
        card = CGRect(x: column.x + S.side, y: safeArea.top + M.top, width: cardWidth, height: S.row)
        emoji = CGRect(x: card.minX + M.emojiInset, y: card.minY + ((S.row - M.emoji) / 2).rounded(), width: M.emoji, height: M.emoji)
        field = CGRect(x: emoji.maxX + M.gap, y: card.minY, width: max(0, card.maxX - S.trailing - emoji.maxX - M.gap), height: S.row)
        var foot = card.maxY
        if clears {
            let row = SettingsLayout.row(.init(hasIcon: false, accessory: .none), y: 0, width: cardWidth, last: true)
            let frame = CGRect(x: card.minX, y: foot + S.cardGap, width: cardWidth, height: S.row)
            clear = SettingsLayout.Card(frame: frame, rows: [row])
            foot = frame.maxY
        }
        grid = CGRect(x: column.x, y: foot + M.gridGap, width: column.width, height: max(0, size.height - foot - M.gridGap))
    }
}
