import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

// Frames for a Gen UI form's fields (the cluster's `docs/genui/FORMS.md`,
// the `input` primitive). A field's height is fixed by its props and the
// text size alone: what is typed, picked, checked or sent never moves
// anything (RENDER.md M2). Typed text scrolls inside its box; the line
// under a field holds its help or, in its place, what is wrong with it.

public enum GenUIFormMetrics {
    /// A typed field's box, one line and several.
    public static let fieldHeight: CGFloat = 44
    public static let multilineHeight: CGFloat = 104
    public static let fieldRadius: CGFloat = 10
    public static let fieldPaddingH: CGFloat = 12
    public static let fieldPaddingV: CGFloat = 10
    /// Between a field's label and its control, and its control and the line under it.
    public static let labelGap: CGFloat = 8
    public static let noteGap: CGFloat = 6
    /// A list option: its row, the radio or check box, and the room after it.
    public static let optionHeight: CGFloat = 44
    public static let optionPaddingV: CGFloat = 11
    public static let indicator: CGFloat = 20
    public static let indicatorGap: CGFloat = 12
    /// A toggle's switch (UIKit's own size) and the room before it.
    public static let switchSize = CGSize(width: 51, height: 31)
    public static let switchGap: CGFloat = 12
    /// Chips: between them, across and down.
    public static let chipGap: CGFloat = 8
    /// Picture cards: between them, their words' inset, and where a row
    /// takes a third column.
    public static let cardGap: CGFloat = 10
    public static let cardPadding: CGFloat = 10
    public static let cardRadius: CGFloat = 12
    public static let threeCardsWidth: CGFloat = 520
    /// The ring around a picked option, card or chip.
    public static let pickedRing: CGFloat = 2
    /// The line under a form's card: its state, or why it wasn't sent.
    public static let statusGap: CGFloat = 8
}

/// A field: its label, its control, and the line under it, in a column.
public struct GenUIFieldLayout: Equatable, Sendable {
    public var label: CGRect
    public var control: CGRect
    /// Help or the field's error; zero height when the field has neither.
    public var note: CGRect
    public var size: CGSize

    /// `label` is the label's measured height (0 for a toggle, whose label
    /// sits in its row); `note` the line under it, 0 for none.
    public init(width: CGFloat, label: CGFloat, control: CGFloat, note: CGFloat) {
        typealias M = GenUIFormMetrics
        var y: CGFloat = 0
        self.label = CGRect(x: 0, y: 0, width: width, height: label)
        if label > 0 { y = label + M.labelGap }
        self.control = CGRect(x: 0, y: y, width: width, height: control)
        y += control
        if note > 0 { y += M.noteGap }
        self.note = CGRect(x: 0, y: y, width: width, height: note)
        y += note
        size = CGSize(width: width, height: y)
    }
}

/// A row with its words leading and a fixed control trailing: a toggle's
/// label and description beside its switch.
public struct GenUIToggleLayout: Equatable, Sendable {
    public var text: CGRect
    public var control: CGRect
    public var size: CGSize

    /// `text` measures the words at a width.
    public init(width: CGFloat, text: (CGFloat) -> CGFloat) {
        typealias M = GenUIFormMetrics
        let textWidth = max(0, width - M.switchSize.width - M.switchGap)
        let textHeight = text(textWidth)
        let height = max(textHeight, M.switchSize.height)
        self.text = CGRect(x: 0, y: (height - textHeight) / 2, width: textWidth, height: textHeight)
        control = CGRect(x: width - M.switchSize.width, y: (height - M.switchSize.height) / 2, width: M.switchSize.width, height: M.switchSize.height)
        size = CGSize(width: width, height: height)
    }

    public static func == (a: Self, b: Self) -> Bool { a.text == b.text && a.control == b.control && a.size == b.size }
}

/// A list option: radio or check box, its glyph when it has one, then its
/// words, at least a finger tall.
public struct GenUIOptionLayout: Equatable, Sendable {
    public var indicator: CGRect
    /// The option's own glyph; zero width without one.
    public var icon: CGRect
    public var text: CGRect
    public var size: CGSize

    /// `icon`: the side of the option's glyph, 0 for none.
    public init(width: CGFloat, icon: CGFloat = 0, text: (CGFloat) -> CGFloat) {
        typealias M = GenUIFormMetrics
        var x = M.indicator + M.indicatorGap
        let iconX = x
        if icon > 0 { x += icon + M.indicatorGap }
        let textHeight = text(max(0, width - x))
        let height = max(M.optionHeight, textHeight + 2 * M.optionPaddingV)
        self.text = CGRect(x: x, y: (height - textHeight) / 2, width: max(0, width - x), height: textHeight)
        indicator = CGRect(x: 0, y: (height - M.indicator) / 2, width: M.indicator, height: M.indicator)
        self.icon = CGRect(x: iconX, y: (height - icon) / 2, width: icon, height: icon)
        size = CGSize(width: width, height: height)
    }

    public static func == (a: Self, b: Self) -> Bool { a.indicator == b.indicator && a.icon == b.icon && a.text == b.text && a.size == b.size }
}

/// Picture cards: two to a row on a phone, three from `threeCardsWidth`,
/// each row as tall as its tallest card, so every picture lines up.
public struct GenUICardsLayout: Equatable, Sendable {
    public var columns: Int
    public var cardWidth: CGFloat
    public var frames: [CGRect]
    public var size: CGSize

    public static func columns(width: CGFloat) -> Int { width >= GenUIFormMetrics.threeCardsWidth ? 3 : 2 }

    /// `height` measures one card at the card width.
    public init(width: CGFloat, count: Int, height: (Int, CGFloat) -> CGFloat) {
        typealias M = GenUIFormMetrics
        let columns = Self.columns(width: width)
        let cardWidth = max(0, ((width - M.cardGap * CGFloat(columns - 1)) / CGFloat(columns)).rounded(.down))
        var frames: [CGRect] = []
        var y: CGFloat = 0
        var index = 0
        while index < count {
            let row = index..<min(count, index + columns)
            let tallest = row.map { height($0, cardWidth) }.max() ?? 0
            for (column, _) in row.enumerated() {
                frames.append(CGRect(x: CGFloat(column) * (cardWidth + M.cardGap), y: y, width: cardWidth, height: tallest))
            }
            y += tallest + M.cardGap
            index += columns
        }
        self.columns = columns
        self.cardWidth = cardWidth
        self.frames = frames
        size = CGSize(width: width, height: count == 0 ? 0 : y - M.cardGap)
    }

    /// A card's picture: the card's width, at the landscape ratio.
    public static func picture(width: CGFloat) -> CGSize {
        CGSize(width: width, height: (width * GenUIMetrics.ratio("landscape")).rounded())
    }

    public static func == (a: Self, b: Self) -> Bool { a.frames == b.frames && a.size == b.size && a.cardWidth == b.cardWidth }
}
