import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// Link your computer, a Status step (docs/full-screen-steps.md): the TV
/// and title where the screen before it (Open Happy on your computer) had
/// its own, the computer's name and the question as the step's line, the
/// four emoji under them, one status line under those, and the two answers
/// on every step's bottom line. The answers are equal pills side by side,
/// Don't match on the left, stacked when they don't fit: the one pair of
/// actions where neither leads.
///
///     title
///     12
///     name                4 over the question
///     question            its longest kept
///     32
///     emoji
///     8
///     status              one line kept
///     24 at least
///     answers             on the bottom line
///
/// Room is kept for the question, the emoji, the answers and the status
/// whether they show or not, so moving from one state to the next moves
/// nothing. What doesn't fit scrolls, answers and all.
public struct AgentPairingLayout: Equatable, Sendable {
    public enum Metrics {
        public static let titleToName: CGFloat = CloudStageLayout.Metrics.titleGap
        public static let nameToQuestion: CGFloat = 4
        public static let questionToEmoji: CGFloat = CloudStageLayout.Metrics.bodyGap
        public static let emojiToStatus: CGFloat = 8
        public static let statusToAnswers: CGFloat = CloudStageLayout.Metrics.actionsGap
        public static let answerGap: CGFloat = 12
        public static let statusLineGap: CGFloat = 8
        /// A checkmark or a spinner, in a square this wide.
        public static let mark: CGFloat = 20
        public static let markGap: CGFloat = 8
        /// Status lines kept: one, a hint, Pairing… or Paired.
        public static let keptStatusLines = 1
    }

    /// The TV and the title of the screen before, where that one had them.
    public struct Hero {
        public var art: CGRect
        public var titleTop: CGFloat
        public var title: Measurable

        public init(art: CGRect, titleTop: CGFloat, title: Measurable) {
            self.art = art; self.titleTop = titleTop; self.title = title
        }
    }

    public struct Input {
        public var size: CGSize
        /// Includes the navigation bar at the top and the home indicator at
        /// the bottom.
        public var safeArea: LayoutInsets
        /// The computer's name.
        public var name: Measurable
        public var question: Measurable
        /// The longest question any state shows, for its kept room.
        public var questionRoom: Measurable
        public var emoji: Measurable
        /// One line of emoji, for its kept room.
        public var emojiRoom: Measurable
        /// The answers' labels on one line each.
        public var decline: Measurable
        public var accept: Measurable
        /// The status lines' labels, top to bottom.
        public var status: [Measurable]
        /// One status line, for the kept room.
        public var statusRoom: Measurable
        /// The lines have a checkmark or spinner before them; false: a plain
        /// hint, centred alone.
        public var statusMarked: Bool
        /// Nothing is asked yet (connecting): the status takes the
        /// question's place, under the name.
        public var asks: Bool
        public var hero: Hero

        public init(size: CGSize, safeArea: LayoutInsets, name: Measurable, question: Measurable, questionRoom: Measurable,
                    emoji: Measurable, emojiRoom: Measurable, decline: Measurable, accept: Measurable,
                    status: [Measurable], statusRoom: Measurable, statusMarked: Bool = true, asks: Bool = true, hero: Hero) {
            self.hero = hero
            self.size = size
            self.safeArea = safeArea
            self.name = name
            self.question = question
            self.questionRoom = questionRoom
            self.emoji = emoji
            self.emojiRoom = emojiRoom
            self.decline = decline
            self.accept = accept
            self.status = status
            self.statusRoom = statusRoom
            self.statusMarked = statusMarked
            self.asks = asks
        }
    }

    public struct StatusLine: Equatable, Sendable {
        public var mark: CGRect
        public var label: CGRect
    }

    /// In the scroll view, which covers the screen.
    public var contentSize: CGSize
    public var art, title: CGRect
    /// The computer's name.
    public var name: CGRect
    public var question: CGRect
    public var emoji: CGRect
    public var decline: CGRect
    public var accept: CGRect
    /// The answers sit side by side; false: stacked, Emoji match first.
    public var sideBySide: Bool
    /// One action on the bottom line in their place (Back, once pairing
    /// has ended), as wide as every step's.
    public var single: CGRect
    /// The block of lines is centred; its lines start at one x, so their
    /// marks line up.
    public var status: [StatusLine]

    public init(_ input: Input) {
        typealias M = Metrics
        let size = input.size
        let insets = input.safeArea
        let width = CloudStageLayout.column(size: size, safeArea: insets)
        let x = insets.left + (max(0, size.width - insets.horizontal) - width) / 2

        art = input.hero.art
        title = CGRect(x: x, y: input.hero.titleTop, width: width, height: input.hero.title.height(fitting: width))
        name = CGRect(x: x, y: title.maxY + M.titleToName, width: width, height: input.name.height(fitting: width))
        question = CGRect(x: x, y: name.maxY + M.nameToQuestion, width: width, height: input.question.height(fitting: width))
        let questionRoom = max(question.height, input.questionRoom.height(fitting: width))
        let emojiHeight = input.emoji.height(fitting: width)
        let emojiRoom = max(emojiHeight, input.emojiRoom.height(fitting: width))
        let emojiTop = question.minY + questionRoom + M.questionToEmoji
        // Centred in its room, so one line of emoji or two keep one middle.
        emoji = CGRect(x: x, y: emojiTop + (emojiRoom - emojiHeight) / 2, width: width, height: emojiHeight)

        let askedStatusTop = emojiTop + emojiRoom + M.emojiToStatus
        let markRoom = input.statusMarked ? M.mark + M.markGap : 0
        let labelWidth = max(0, width - markRoom)
        let labels = input.status.map { $0.size(fitting: labelWidth) }
        let blockWidth = markRoom + (labels.map(\.width).max() ?? 0)
        let statusX = x + (width - blockWidth) / 2
        // A mark is centred on its label's first line.
        let oneLine = input.statusRoom.height(fitting: labelWidth)
        let roomLine = max(M.mark, oneLine)
        let statusTop = input.asks ? askedStatusTop : question.minY
        var lines: [StatusLine] = []
        var y = statusTop
        for label in labels {
            lines.append(StatusLine(
                mark: CGRect(x: statusX, y: y + max(0, (oneLine - M.mark) / 2), width: M.mark, height: M.mark),
                label: CGRect(x: statusX + markRoom, y: y + max(0, (M.mark - oneLine) / 2), width: label.width, height: label.height)
            ))
            y += max(roomLine, label.height + max(0, (M.mark - oneLine) / 2)) + M.statusLineGap
        }
        status = lines
        let keptStatus = CGFloat(M.keptStatusLines) * roomLine + CGFloat(M.keptStatusLines - 1) * M.statusLineGap
        // Placed as if asking, so nothing moves when the emoji come.
        let statusBottom = askedStatusTop + max(keptStatus, y - statusTop - (labels.isEmpty ? 0 : M.statusLineGap))

        let pill = RoundButtonMetrics.of(.large)
        let declineLabel = input.decline.size(fitting: .greatestFiniteMagnitude)
        let acceptLabel = input.accept.size(fitting: .greatestFiniteMagnitude)
        let widest = max(declineLabel.width, acceptLabel.width) + pill.paddingHorizontal * 2
        let half = max(0, (width - M.answerGap) / 2)
        let pillHeight = max(pill.height, declineLabel.height, acceptLabel.height)
        sideBySide = widest <= half
        let answersHeight = sideBySide ? pillHeight : 2 * pillHeight + M.answerGap
        let bottomLine = CloudStageLayout.bottomLine(safeBottom: insets.bottom)
        let answersTop = max(statusBottom + M.statusToAnswers, size.height - bottomLine - answersHeight)
        let one = min(width, max(StartLayout.Metrics.buttonMinWidth, widest))
        let oneX = x + (width - one) / 2
        if sideBySide {
            decline = CGRect(x: x, y: answersTop, width: half, height: pillHeight)
            accept = CGRect(x: x + width - half, y: answersTop, width: half, height: pillHeight)
        } else {
            accept = CGRect(x: oneX, y: answersTop, width: one, height: pillHeight)
            decline = CGRect(x: oneX, y: accept.maxY + M.answerGap, width: one, height: pillHeight)
        }
        single = CGRect(x: oneX, y: answersTop + answersHeight - pillHeight, width: one, height: pillHeight)
        contentSize = CGSize(width: size.width, height: max(size.height, answersTop + answersHeight + bottomLine))
    }
}
