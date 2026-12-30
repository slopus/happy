import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// A setup step's card in Happy Cloud's onboarding chat: a bigger bubble of
/// the agent's, on the same glass with the same corners, under the words
/// that offered it. One anatomy for every step and every phase (pending,
/// working, done, skipped):
///
///     [tile]  Title
///             Status line
///     What the step's one tap does, in a line or two.
///     [ (mark) Claude Max on Ann's Mac  Use ]  (the AI step's finds, a row each)
///     Skip  [          Primary action       ]  (or what it came to, in the same box)
///
/// Its height depends on its width and its words alone, never on the
/// phase: the foot is one 44 pt box that holds the actions while the step
/// is open and its result once it is over, so a card turns into its
/// finished state where it is and nothing around it moves.
///
/// The computer's card has two long actions, which don't fit side by side:
/// its foot stacks them (`Stack`), the quiet one over the pill, each the
/// foot's whole width and as tall as its words need. Its result is the box
/// every other step's is, in the middle of the room the two took.
public struct SetupStepCardLayout: Equatable, Sendable {
    public enum Metrics {
        public static let padding: CGFloat = OnboardingChatLayout.Metrics.cardPadding
        /// The bubbles' own corners.
        public static let radius: CGFloat = OnboardingChatLayout.Metrics.radius
        public static let tile: CGFloat = 40
        public static let tileRadius: CGFloat = 12
        /// The glyph on the tile.
        public static let glyph: CGFloat = 20
        public static let tileGap: CGFloat = 12
        public static let titleLine: CGFloat = 22
        public static let statusLine: CGFloat = 18
        public static let bodyLine: CGFloat = 18
        /// The body at its longest; more is cut with an ellipsis.
        public static let bodyLines = 3
        /// Between one band of the card and the next: the header, the body, the rows, the foot.
        public static let band: CGFloat = 12
        public static let foot: CGFloat = 44
        /// The second action is a word: it keeps this much around it, so
        /// the main one has the room for its own.
        public static let secondaryPadding: CGFloat = 12
        /// Between the two actions of a foot that stacks them.
        public static let stackGap: CGFloat = 2
        /// The result's glyph, and its inset in the foot.
        public static let resultGlyph: CGFloat = 18
        public static let resultInset: CGFloat = 16
        public static let resultGap: CGFloat = 8
        /// The result's words on one line, and on two smaller ones.
        public static let resultLine: CGFloat = 20
        public static let resultLongLine: CGFloat = 18
        /// A row, a found sign-in's here and a link's in an attachment: its
        /// mark, its name over where it is, and one box at its end.
        public static let row: CGFloat = 56
        public static let rowRadius: CGFloat = tileRadius
        public static let rowGap: CGFloat = 8
        public static let rowInset: CGFloat = 12
        public static let rowMark: CGFloat = 32
        public static let rowMarkRadius: CGFloat = 8
        public static let rowTitleLine: CGFloat = 20
        public static let rowDetailLine: CGFloat = 18
        /// The row's action: a word, or the spinner or glyph in its place.
        public static let rowAction: CGFloat = 72
    }

    /// The heights of a stacked foot's two actions, by the words they have
    /// while the step is open, in every phase.
    public struct Stack: Equatable, Sendable {
        public var primary: CGFloat
        /// Nil: the step has none, and the foot holds no room for one.
        public var secondary: CGFloat?
        public init(primary: CGFloat, secondary: CGFloat? = nil) { self.primary = primary; self.secondary = secondary }
        var height: CGFloat { over + primary }
        /// The secondary and the gap under it, over the primary.
        var over: CGFloat { secondary.map { $0 + Metrics.stackGap } ?? 0 }
    }

    public let size: CGSize
    public let tile, title, status, body, foot: CGRect
    /// The open step's actions, in `foot`: the primary always last, at its
    /// end; `secondary`, a word at its start, is nil without one.
    public let primary: CGRect
    public let secondary: CGRect?
    /// A second word after `secondary` (Skip after the AI step's Other); nil without one.
    public let tertiary: CGRect?
    /// The finished step's result, in `foot`.
    public let resultGlyph, resultText: CGRect
    /// The result when it is too long for one line: two smaller ones, in the same box.
    public let resultLong: CGRect
    /// The found sign-ins' rows, between the body and the foot.
    public let rows: [CGRect]
    /// In a row's own coordinates: its mark, its name, where it was, and its action.
    public let rowMark, rowTitle, rowDetail, rowAction: CGRect

    /// A step whose words are in the agent's own message (the computer's
    /// numbered instructions): only the foot, `width` wide, under that
    /// message. The same 44 pt box in every phase, as a card's.
    public static func foot(width: CGFloat, secondary words: CGFloat? = nil) -> SetupStepCardLayout {
        SetupStepCardLayout(width: width, body: 0, secondary: words, bare: true)
    }

    /// How wide the body's words may be in a card `width` wide.
    public static func bodyWidth(_ width: CGFloat) -> CGFloat { max(0, width - 2 * Metrics.padding) }

    /// How wide the title is in a card `width` wide.
    public static func titleWidth(_ width: CGFloat) -> CGFloat { max(0, width - 2 * Metrics.padding - Metrics.tile - Metrics.tileGap) }

    /// `body`: the body's height at `bodyWidth` (at most `bodyLines` of
    /// it show). `secondary`: the second action's words' width, the widest
    /// it has in any phase, so the primary beside it never changes either;
    /// nil: none, and the primary takes the foot. `found`: how many found
    /// sign-ins it lists, a row each over the foot. `tertiary`: a second
    /// word's width after the first, before the primary.
    /// `title`: the title's height, more than its one line where it wraps.
    /// `whole`: the body shows in full, however many lines (the agent's own).
    /// `stack`: the foot's actions one over the other, `secondary` and
    /// `tertiary` left out.
    public init(width: CGFloat, title: CGFloat = Metrics.titleLine, body bodyHeight: CGFloat, whole: Bool = false,
                secondary words: CGFloat? = nil, tertiary third: CGFloat? = nil, stack: Stack? = nil, found: Int = 0) {
        self.init(width: width, title: title, body: bodyHeight, whole: whole, secondary: words, tertiary: third, stack: stack, bare: false, found: found)
    }

    private init(width: CGFloat, title titleHeight: CGFloat = Metrics.titleLine, body bodyHeight: CGFloat, whole: Bool = false,
                 secondary words: CGFloat?, tertiary third: CGFloat? = nil, stack: Stack? = nil, bare: Bool, found: Int = 0) {
        typealias M = Metrics
        let inner = bare ? max(0, width) : max(0, width - 2 * M.padding)
        if bare {
            tile = .zero; title = .zero; status = .zero; body = .zero
            foot = CGRect(x: 0, y: 0, width: inner, height: M.foot)
        } else {
            tile = CGRect(x: M.padding, y: M.padding, width: M.tile, height: M.tile)
            let textX = tile.maxX + M.tileGap
            let textWidth = max(0, width - M.padding - textX)
            title = CGRect(x: textX, y: M.padding, width: textWidth, height: max(M.titleLine, titleHeight.rounded(.up)))
            status = CGRect(x: textX, y: title.maxY, width: textWidth, height: M.statusLine)
            let lines = min(CGFloat(M.bodyLines), max(1, (bodyHeight / M.bodyLine).rounded(.up)))
            body = CGRect(x: M.padding, y: max(tile.maxY, status.maxY) + M.band, width: inner,
                          height: whole ? max(M.bodyLine, bodyHeight.rounded(.up)) : lines * M.bodyLine)
            let top = body.maxY + M.band
            foot = CGRect(x: M.padding, y: top + Self.rowsRoom(found), width: inner,
                          height: stack?.height ?? M.foot)
        }
        let first = body.maxY + M.band
        rows = bare ? [] : (0..<max(0, found)).map { CGRect(x: M.padding, y: first + CGFloat($0) * (M.row + M.rowGap), width: inner, height: M.row) }
        let action = min(M.rowAction, (inner * 0.4).rounded(.down))
        let row = Self.row(width: inner, end: action)
        rowMark = row.mark
        rowTitle = row.title
        rowDetail = row.detail
        rowAction = CGRect(x: inner - action, y: 0, width: action, height: M.row)
        // Each word beside the pill at most 40% of the foot, or 30% where there are two.
        let share = third == nil ? 0.4 : 0.3
        func room(_ words: CGFloat) -> CGFloat { min((words + 2 * M.secondaryPadding).rounded(.up), (inner * share).rounded(.down)) }
        if let stack {
            let box = foot
            secondary = stack.secondary.map { CGRect(x: box.minX, y: box.minY, width: inner, height: $0) }
            primary = CGRect(x: box.minX, y: box.minY + stack.over, width: inner, height: stack.primary)
            tertiary = nil
        } else {
            // The first word starts level with the card's own words, its room for a finger reaching past them.
            let box = foot
            var x = bare || words == nil ? box.minX : box.minX - M.secondaryPadding
            func word(_ words: CGFloat) -> CGRect {
                let frame = CGRect(x: x, y: box.minY, width: room(words), height: M.foot)
                x = frame.maxX
                return frame
            }
            secondary = words.map { word($0) }
            tertiary = third.map { word($0) }
            primary = CGRect(x: x, y: foot.minY, width: max(0, foot.maxX - x), height: M.foot)
        }
        // In the foot's own coordinates.
        resultGlyph = CGRect(x: M.resultInset, y: (M.foot - M.resultGlyph) / 2, width: M.resultGlyph, height: M.resultGlyph)
        resultText = CGRect(x: resultGlyph.maxX + M.resultGap, y: (M.foot - M.resultLine) / 2,
                            width: max(0, inner - M.resultInset - resultGlyph.maxX - M.resultGap), height: M.resultLine)
        resultLong = CGRect(x: resultText.minX, y: (M.foot - 2 * M.resultLongLine) / 2, width: resultText.width, height: 2 * M.resultLongLine)
        size = CGSize(width: width, height: bare ? foot.maxY : foot.maxY + M.padding)
    }

    /// Inside a row `width` wide: its mark, and its name over where it is,
    /// as far as the box at its end (`end` wide).
    public static func row(width: CGFloat, end: CGFloat) -> (mark: CGRect, title: CGRect, detail: CGRect) {
        typealias M = Metrics
        let mark = CGRect(x: M.rowInset, y: (M.row - M.rowMark) / 2, width: M.rowMark, height: M.rowMark)
        let x = mark.maxX + M.tileGap
        let top = (M.row - M.rowTitleLine - M.rowDetailLine) / 2
        let named = max(0, width - end - x)
        return (mark, CGRect(x: x, y: top, width: named, height: M.rowTitleLine), CGRect(x: x, y: top + M.rowTitleLine, width: named, height: M.rowDetailLine))
    }

    /// What `count` rows add between the body and the foot: the rows, and the band under them.
    static func rowsRoom(_ count: Int) -> CGFloat {
        count > 0 ? CGFloat(count) * Metrics.row + CGFloat(count - 1) * Metrics.rowGap + Metrics.band : 0
    }

    /// The result in a stacked foot: its box in the card's coordinates, the
    /// 44 pt one of every step in the middle of the foot, taller only for
    /// words that need more lines, never than the foot; its glyph and words
    /// in the box's own. `text`: the words' size at a width.
    public func stackedResult(_ text: Measurable) -> (box: CGRect, glyph: CGRect, text: CGRect) {
        typealias M = Metrics
        let words = text.size(fitting: resultText.width).height.rounded(.up)
        let height = min(foot.height, max(M.foot, words + M.foot - M.resultLine))
        let box = CGRect(x: foot.minX, y: foot.minY + ((foot.height - height) / 2).rounded(), width: foot.width, height: height)
        let shown = min(height, words)
        return (box,
                CGRect(x: resultGlyph.minX, y: (height - M.resultGlyph) / 2, width: M.resultGlyph, height: M.resultGlyph),
                CGRect(x: resultText.minX, y: (height - shown) / 2, width: resultText.width, height: shown))
    }
}
