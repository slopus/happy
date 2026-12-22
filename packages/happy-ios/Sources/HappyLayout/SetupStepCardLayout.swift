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
///     [ Claude Max  on Ann's Mac        Use ]  (the AI step's finds, a row each)
///     [ Primary action          ]  Later       (or what it came to, in the same box)
///
/// Its height depends on its width and its words alone, never on the
/// phase: the foot is one 44 pt box that holds the actions while the step
/// is open and its result once it is over, so a card turns into its
/// finished state where it is and nothing around it moves.
public struct SetupStepCardLayout: Equatable, Sendable {
    public enum Metrics {
        public static let padding: CGFloat = 14
        /// The bubbles' own corners.
        public static let radius: CGFloat = OnboardingChatLayout.Metrics.radius
        public static let tile: CGFloat = 40
        public static let tileRadius: CGFloat = 12
        public static let tileGap: CGFloat = 12
        public static let titleLine: CGFloat = 22
        public static let statusLine: CGFloat = 18
        public static let bodyLine: CGFloat = 20
        /// The body at its longest; more is cut with an ellipsis.
        public static let bodyLines = 3
        public static let bodyGap: CGFloat = 10
        public static let footGap: CGFloat = 12
        public static let foot: CGFloat = 44
        /// Between the primary action and the one beside it.
        public static let gap: CGFloat = 0
        /// The second action is a word: it keeps this much around it.
        public static let secondaryPadding: CGFloat = RoundButtonMetrics.of(.normal).paddingHorizontal
        /// The result's glyph, and its inset in the foot.
        public static let resultGlyph: CGFloat = 18
        public static let resultInset: CGFloat = 14
        public static let resultGap: CGFloat = 8
        public static let resultLongLine: CGFloat = 16
        /// A found sign-in's row: its name over where it was, and its action at the end.
        public static let row: CGFloat = 48
        public static let rowGap: CGFloat = 8
        public static let rowInset: CGFloat = 14
        public static let rowTitleLine: CGFloat = 20
        public static let rowDetailLine: CGFloat = 16
        /// The row's action: a word, or the spinner or glyph in its place.
        public static let rowAction: CGFloat = 72
    }

    public let size: CGSize
    public let tile, title, status, body, foot: CGRect
    /// The open step's actions, in `foot`; `secondary` is nil without one.
    public let primary: CGRect
    public let secondary: CGRect?
    /// A second word after `secondary`, at the foot's end (Skip beside the
    /// AI step's Other); nil without one.
    public let tertiary: CGRect?
    /// The finished step's result, in `foot`.
    public let resultGlyph, resultText: CGRect
    /// The result when it is too long for one line: two smaller ones, in the same box.
    public let resultLong: CGRect
    /// The found sign-ins' rows, between the body and the foot.
    public let rows: [CGRect]
    /// In a row's own coordinates: its name, where it was, and its action.
    public let rowTitle, rowDetail, rowAction: CGRect

    /// A step whose words are in the agent's own message (the computer's
    /// numbered instructions): only the foot, `width` wide, under that
    /// message. The same 44 pt box in every phase, as a card's.
    public static func foot(width: CGFloat, secondary words: CGFloat? = nil) -> SetupStepCardLayout {
        SetupStepCardLayout(width: width, body: 0, secondary: words, bare: true)
    }

    /// How wide the body's words may be in a card `width` wide.
    public static func bodyWidth(_ width: CGFloat) -> CGFloat { max(0, width - 2 * Metrics.padding) }

    /// `body`: the body's height at `bodyWidth` (at most `bodyLines` of
    /// it show). `secondary`: the second action's words' width, the widest
    /// it has in any phase, so the primary beside it never changes either;
    /// nil: none, and the primary takes the foot. `found`: how many found
    /// sign-ins it lists, a row each over the foot. `tertiary`: a second
    /// word's width after the first, at the foot's end.
    public init(width: CGFloat, body bodyHeight: CGFloat, secondary words: CGFloat? = nil, tertiary third: CGFloat? = nil, found: Int = 0) {
        self.init(width: width, body: bodyHeight, secondary: words, tertiary: third, bare: false, found: found)
    }

    private init(width: CGFloat, body bodyHeight: CGFloat, secondary words: CGFloat?, tertiary third: CGFloat? = nil, bare: Bool, found: Int = 0) {
        typealias M = Metrics
        let inner = bare ? max(0, width) : max(0, width - 2 * M.padding)
        if bare {
            tile = .zero; title = .zero; status = .zero; body = .zero
            foot = CGRect(x: 0, y: 0, width: inner, height: M.foot)
        } else {
            tile = CGRect(x: M.padding, y: M.padding, width: M.tile, height: M.tile)
            let textX = tile.maxX + M.tileGap
            let textWidth = max(0, width - M.padding - textX)
            title = CGRect(x: textX, y: M.padding, width: textWidth, height: M.titleLine)
            status = CGRect(x: textX, y: title.maxY, width: textWidth, height: M.statusLine)
            let lines = min(CGFloat(M.bodyLines), max(1, (bodyHeight / M.bodyLine).rounded(.up)))
            body = CGRect(x: M.padding, y: tile.maxY + M.bodyGap, width: inner, height: lines * M.bodyLine)
            let top = body.maxY + M.footGap
            foot = CGRect(x: M.padding, y: top + CGFloat(max(0, found)) * (M.row + M.rowGap), width: inner, height: M.foot)
        }
        let first = body.maxY + M.footGap
        rows = bare ? [] : (0..<max(0, found)).map { CGRect(x: M.padding, y: first + CGFloat($0) * (M.row + M.rowGap), width: inner, height: M.row) }
        let action = min(M.rowAction, (inner * 0.4).rounded(.down))
        let named = max(0, inner - M.rowInset - action)
        let namedTop = ((M.row - M.rowTitleLine - M.rowDetailLine) / 2).rounded()
        rowTitle = CGRect(x: M.rowInset, y: namedTop, width: named, height: M.rowTitleLine)
        rowDetail = CGRect(x: M.rowInset, y: namedTop + M.rowTitleLine, width: named, height: M.rowDetailLine)
        rowAction = CGRect(x: inner - action, y: 0, width: action, height: M.row)
        // Each word beside the pill at most 40% of the foot, or 30% where there are two.
        let share = third == nil ? 0.4 : 0.3
        func room(_ words: CGFloat) -> CGFloat { min((words + 2 * M.secondaryPadding).rounded(.up), (inner * share).rounded(.down)) }
        let last = third.map(room) ?? 0
        tertiary = third == nil ? nil : CGRect(x: foot.maxX - last, y: foot.minY, width: last, height: M.foot)
        if let words {
            let second = room(words)
            secondary = CGRect(x: foot.maxX - last - second, y: foot.minY, width: second, height: M.foot)
            primary = CGRect(x: foot.minX, y: foot.minY, width: max(0, inner - last - second - M.gap), height: M.foot)
        } else {
            secondary = nil
            primary = CGRect(x: foot.minX, y: foot.minY, width: max(0, inner - last - (third == nil ? 0 : M.gap)), height: M.foot)
        }
        // In the foot's own coordinates.
        resultGlyph = CGRect(x: M.resultInset, y: (M.foot - M.resultGlyph) / 2, width: M.resultGlyph, height: M.resultGlyph)
        resultText = CGRect(x: resultGlyph.maxX + M.resultGap, y: (M.foot - M.bodyLine) / 2,
                            width: max(0, inner - M.resultInset - resultGlyph.maxX - M.resultGap), height: M.bodyLine)
        resultLong = CGRect(x: resultText.minX, y: (M.foot - 2 * M.resultLongLine) / 2, width: resultText.width, height: 2 * M.resultLongLine)
        size = CGSize(width: width, height: bare ? foot.maxY : foot.maxY + M.padding)
    }
}
