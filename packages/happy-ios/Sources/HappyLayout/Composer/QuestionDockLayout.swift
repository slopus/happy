import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The question the agent waits on, docked above the composer's card so it
/// is answered with one thumb (Rex's "needs you" card):
///
///     ┌ hairline ──────────────────────────────── r 22 ┐
///     │ 14 "Needs you"                             14 │ 14 top
///     │    the agent's words above it, if any         │ 4 below the label
///     │    question text, every line                  │ 4 below the label, 8 below words
///     │    [ option ] 8 [ option ]                    │ 10 above, 40 tall
///     └────────────────────────────────────────────────┘ 14 bottom
///                                                       8 to the card
///
/// Two options go side by side; three or four go one under another, each
/// as wide as the card. Any other question (several prompts, many ticks,
/// more options) isn't docked: it is answered where it was asked. Nor is
/// one whose words above it (`context`) are long: the dock stays a few
/// lines over the composer, and the transcript has room for them.
/// Frames are in the dock's bounds; the dock is as wide as the card under
/// it and sits on it, `gap` above.
public struct QuestionDockLayout: Equatable, Sendable {
    public enum Metrics {
        public static let radius: CGFloat = 22
        public static let padding: CGFloat = 14
        public static let labelGap: CGFloat = 4
        /// Between the agent's words and the question.
        public static let contextGap: CGFloat = 8
        public static let buttonsGap: CGFloat = 10
        public static let buttonHeight: CGFloat = 40
        public static let buttonRadius: CGFloat = 12
        public static let buttonSpacing: CGFloat = 8
        /// Between the dock's foot and the composer's card.
        public static let gap: CGFloat = 8
        /// The most options shown as buttons, one under another.
        public static let maxStacked = 4
        /// The longest context a docked question carries, in characters
        /// and in lines as written.
        public static let maxContextCharacters = 280
        public static let maxContextLines = 4
    }

    public enum Buttons: Equatable, Sendable {
        /// Side by side, as Deny and Allow.
        case row(Int)
        /// One under another.
        case column(Int)
    }

    /// How a question's buttons go, by its prompts, whether one may tick
    /// several, and its options; nil when it isn't docked.
    /// `context`: what the agent wrote above it, which only a short one
    /// may have to be docked (no code block, table or long text).
    public static func buttons(prompts: Int, multiSelect: Bool, options: Int, context: String? = nil) -> Buttons? {
        guard prompts == 1, !multiSelect, options > 1, options <= Metrics.maxStacked, docks(context: context) else { return nil }
        return options == 2 ? .row(2) : .column(options)
    }

    static func docks(context: String?) -> Bool {
        guard let context = context?.trimmingCharacters(in: .whitespacesAndNewlines), !context.isEmpty else { return true }
        let lines = context.split(whereSeparator: \.isNewline)
        return context.count <= Metrics.maxContextCharacters && lines.count <= Metrics.maxContextLines
            && !context.contains("```") && !lines.contains { $0.trimmingCharacters(in: .whitespaces).hasPrefix("|") }
    }

    public var size: CGSize
    public var label: CGRect
    /// The agent's words above the question; nil without any.
    public var context: CGRect?
    public var question: CGRect
    public var buttons: [CGRect]

    /// `contextHeight`: the agent's words measured at `questionWidth`, 0 without any.
    public init(width: CGFloat, labelHeight: CGFloat, contextHeight: CGFloat = 0, questionHeight: CGFloat, buttons kind: Buttons) {
        typealias M = Metrics
        let width = max(0, width)
        let inner = max(0, width - 2 * M.padding)
        label = CGRect(x: M.padding, y: M.padding, width: inner, height: labelHeight)
        context = contextHeight > 0 ? CGRect(x: M.padding, y: label.maxY + M.labelGap, width: inner, height: contextHeight) : nil
        question = CGRect(x: M.padding, y: context.map { $0.maxY + M.contextGap } ?? label.maxY + M.labelGap, width: inner, height: questionHeight)
        let top = question.maxY + M.buttonsGap
        switch kind {
        case .row(let count):
            let each = max(0, (inner - CGFloat(count - 1) * M.buttonSpacing) / CGFloat(count))
            buttons = (0..<count).map { CGRect(x: M.padding + CGFloat($0) * (each + M.buttonSpacing), y: top, width: each, height: M.buttonHeight) }
        case .column(let count):
            buttons = (0..<count).map { CGRect(x: M.padding, y: top + CGFloat($0) * (M.buttonHeight + M.buttonSpacing), width: inner, height: M.buttonHeight) }
        }
        size = CGSize(width: width, height: (buttons.last?.maxY ?? question.maxY) + M.padding)
    }

    /// The question text's width at a dock `width`: measure it at this.
    public static func questionWidth(_ width: CGFloat) -> CGFloat { max(0, width - 2 * Metrics.padding) }
}
