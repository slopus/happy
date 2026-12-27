import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The sheet that asks whether an agent may do something in the app: the
/// question, a card with the conversation asking and what it asked for,
/// a note, and the answers. The answers stay at the sheet's foot; a
/// request taller than the sheet scrolls above them.
public struct ClientToolPromptLayout: Equatable, Sendable {
    public enum Metrics {
        public static let side: CGFloat = 20
        public static let maxWidth: CGFloat = 520
        public static let top: CGFloat = 8
        public static let titleToCard: CGFloat = 16
        public static let cardRadius: CGFloat = 16
        public static let cardPadding: CGFloat = 14
        public static let labelToValue: CGFloat = 2
        public static let rowGap: CGFloat = 14
        public static let cardToNote: CGFloat = 12
        /// Under the scrolling request, over the answers.
        public static let footTop: CGFloat = 16
        public static let buttonGap: CGFloat = 8
        public static let footBottom: CGFloat = 12
    }

    /// One argument's label and value, by height at `rowWidth`.
    public struct Row: Equatable, Sendable {
        public var label: CGFloat
        public var value: CGFloat
        public init(label: CGFloat, value: CGFloat) { self.label = label; self.value = value }
    }

    public struct RowFrames: Equatable, Sendable {
        public var label: CGRect
        public var value: CGRect
        public init(label: CGRect, value: CGRect) { self.label = label; self.value = value }
    }

    /// Where the request scrolls, in the sheet.
    public var scroll: CGRect
    /// The rest but the buttons, in the scroll's content.
    public var title: CGRect
    public var card: CGRect
    /// In the card.
    public var rows: [RowFrames]
    public var note: CGRect?
    public var contentHeight: CGFloat
    /// In the sheet.
    public var buttons: [CGRect]
    /// The sheet's height, bottom safe area left out, that shows it all.
    public var fittingHeight: CGFloat

    /// The column's left edge and width in a sheet `width` wide.
    public static func column(width: CGFloat, safeArea: LayoutInsets) -> (x: CGFloat, width: CGFloat) {
        let room = max(0, width - safeArea.left - safeArea.right - 2 * Metrics.side)
        let column = min(room, Metrics.maxWidth)
        return (safeArea.left + Metrics.side + (room - column) / 2, column)
    }

    /// How wide a row's words are.
    public static func rowWidth(width: CGFloat, safeArea: LayoutInsets) -> CGFloat {
        max(0, column(width: width, safeArea: safeArea).width - 2 * Metrics.cardPadding)
    }

    /// `title` and `note` are heights at the column's width; `safeArea`'s
    /// top is under the bar.
    public init(size: CGSize, safeArea: LayoutInsets, title: CGFloat, rows: [Row], note: CGFloat?, buttons: [CGFloat]) {
        typealias M = Metrics
        let column = Self.column(width: size.width, safeArea: safeArea)
        let rowWidth = Self.rowWidth(width: size.width, safeArea: safeArea)

        self.title = CGRect(x: column.x, y: M.top, width: column.width, height: title)
        var y = M.cardPadding
        var frames: [RowFrames] = []
        for (index, row) in rows.enumerated() {
            if index > 0 { y += M.rowGap }
            let label = CGRect(x: M.cardPadding, y: y, width: rowWidth, height: row.label)
            let value = CGRect(x: M.cardPadding, y: label.maxY + M.labelToValue, width: rowWidth, height: row.value)
            frames.append(RowFrames(label: label, value: value))
            y = value.maxY
        }
        self.rows = frames
        card = CGRect(x: column.x, y: self.title.maxY + M.titleToCard, width: column.width, height: rows.isEmpty ? 0 : y + M.cardPadding)
        self.note = note.map { [card] in CGRect(x: column.x, y: card.maxY + M.cardToNote, width: column.width, height: $0) }
        contentHeight = self.note?.maxY ?? card.maxY

        let foot = M.footTop + buttons.reduce(0, +) + M.buttonGap * CGFloat(max(0, buttons.count - 1)) + M.footBottom
        let footY = max(safeArea.top, size.height - safeArea.bottom - foot)
        var top = footY + M.footTop
        self.buttons = buttons.map { height in
            defer { top += height + M.buttonGap }
            return CGRect(x: column.x, y: top, width: column.width, height: height)
        }
        scroll = CGRect(x: 0, y: safeArea.top, width: size.width, height: footY - safeArea.top)
        fittingHeight = safeArea.top + contentHeight + foot
    }
}
