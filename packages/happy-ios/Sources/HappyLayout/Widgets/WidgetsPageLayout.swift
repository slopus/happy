import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The Widgets page (desktop's): "Create a widget" first, a quiet card
/// that asks the Chief of Staff for one, then every widget newest updated
/// first, each its name, its description, its live card and its buttons
/// (Add to sidebar or Remove from sidebar, and Delete where allowed), on one
/// column `side` in from the screen's edges and no wider than `maxWidth`.
public enum WidgetsPageLayout {
    public enum Metrics {
        /// From the screen's edges to the column.
        public static let side: CGFloat = 16
        /// Inside the placeholder card.
        public static let padding: CGFloat = 16
        /// The placeholder's glyph, and from it to its words.
        public static let glyph: CGFloat = 28
        public static let glyphGap: CGFloat = 12
        /// Between the placeholder's title and its detail.
        public static let detailGap: CGFloat = 4
        public static let placeholderRadius: CGFloat = 14
        /// Between the placeholder and the first widget, and between widgets.
        public static let sectionGap: CGFloat = 28
        /// Between a widget's name and its description.
        public static let descriptionGap: CGFloat = 2
        /// From the name and description to the card.
        public static let headGap: CGFloat = 8
        /// The buttons' row under the card.
        public static let actionsGap: CGFloat = 4
        public static let actionsHeight: CGFloat = 44
        /// Between two buttons in the row.
        public static let buttonGap: CGFloat = 20
    }

    /// One widget's measured parts: its name's and description's heights at
    /// the column's width (0: no description), its card's at the same
    /// width, and its buttons' widths.
    public struct Section: Equatable, Sendable {
        public var title: CGFloat
        public var description: CGFloat
        public var card: CGFloat
        public var buttons: [CGFloat]

        public init(title: CGFloat, description: CGFloat, card: CGFloat, buttons: [CGFloat]) {
            self.title = title
            self.description = description
            self.card = card
            self.buttons = buttons
        }
    }

    public struct Placed: Equatable, Sendable {
        public var title: CGRect
        /// Nil without a description.
        public var description: CGRect?
        public var card: CGRect
        public var buttons: [CGRect]
    }

    public struct Result: Equatable, Sendable {
        public var placeholder: CGRect
        public var placeholderGlyph: CGRect
        public var placeholderTitle: CGRect
        public var placeholderDetail: CGRect
        public var sections: [Placed]
        public var contentHeight: CGFloat
    }

    /// The column: where it starts and how wide it is.
    public static func column(width: CGFloat, maxWidth: CGFloat) -> (x: CGFloat, width: CGFloat) {
        let room = max(0, width - 2 * Metrics.side)
        let column = min(room, maxWidth)
        return (((width - column) / 2).rounded(.down), column)
    }

    /// The width the placeholder's words wrap at, in a column `column` wide.
    public static func placeholderTextWidth(column: CGFloat) -> CGFloat {
        max(0, column - 2 * Metrics.padding - Metrics.glyph - Metrics.glyphGap)
    }

    /// `placeholderTitle` and `placeholderDetail`: the placeholder's words'
    /// heights at `placeholderTextWidth`.
    public static func layout(width: CGFloat, maxWidth: CGFloat, top: CGFloat, bottom: CGFloat, placeholderTitle: CGFloat, placeholderDetail: CGFloat,
                              sections: [Section]) -> Result {
        typealias M = Metrics
        let (x, column) = column(width: width, maxWidth: maxWidth)
        var y = top
        let words = placeholderTitle + M.detailGap + placeholderDetail
        let inner = max(words, M.glyph)
        let placeholder = CGRect(x: x, y: y, width: column, height: inner + 2 * M.padding)
        let glyph = CGRect(x: x + M.padding, y: y + M.padding + ((inner - M.glyph) / 2).rounded(.down), width: M.glyph, height: M.glyph)
        let textX = glyph.maxX + M.glyphGap
        let textWidth = placeholderTextWidth(column: column)
        let textTop = y + M.padding + ((inner - words) / 2).rounded(.down)
        let title = CGRect(x: textX, y: textTop, width: textWidth, height: placeholderTitle)
        let detail = CGRect(x: textX, y: title.maxY + M.detailGap, width: textWidth, height: placeholderDetail)
        y = placeholder.maxY
        var placed: [Placed] = []
        for section in sections {
            y += M.sectionGap
            let name = CGRect(x: x, y: y, width: column, height: section.title)
            y = name.maxY
            var description: CGRect?
            if section.description > 0 {
                let frame = CGRect(x: x, y: y + M.descriptionGap, width: column, height: section.description)
                description = frame
                y = frame.maxY
            }
            let card = CGRect(x: x, y: y + M.headGap, width: column, height: section.card)
            y = card.maxY
            var buttons: [CGRect] = []
            if !section.buttons.isEmpty {
                let row = y + M.actionsGap
                var left = x
                for buttonWidth in section.buttons {
                    let fitted = min(buttonWidth, max(0, x + column - left))
                    buttons.append(CGRect(x: left, y: row, width: fitted, height: M.actionsHeight))
                    left += fitted + M.buttonGap
                }
                y = row + M.actionsHeight
            }
            placed.append(Placed(title: name, description: description, card: card, buttons: buttons))
        }
        return Result(placeholder: placeholder, placeholderGlyph: glyph, placeholderTitle: title, placeholderDetail: detail, sections: placed,
                      contentHeight: y + bottom)
    }
}
