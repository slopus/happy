import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// Connect Agent's pairing screen: the computer's name and the question
/// over the four emoji, the two answers as equal pills (Don't match on the
/// left, Emoji match on the right, stacked when they don't fit), and a
/// status line under them. The emoji's room is centred on the screen, the
/// name and question over it and the rest under it; when the name and
/// question don't fit over the middle, the emoji move down below them, and
/// the screen scrolls when it doesn't fit.
///
/// Room is kept for the question, the emoji, the answers and the status
/// whether they show or not, so moving from one state to the next moves
/// nothing.
///
/// With a `Hero` (Link your computer, after Open Happy on your computer)
/// the screen reads as the one before it: its TV in that screen's square
/// and its title where that one's title starts, in the same type, the
/// computer's name right under the title, and the question, the emoji,
/// the answers and the status following down from there, scrolling when
/// they don't fit (large text).
///
/// With `answersAtBottom` (Link your computer) the answers stand apart from
/// the emoji, as every emoji question's do: stacked, They Match over
/// Don't Match, as wide as the first screen's Scan QR code, at the
/// bottom as a step's actions are (16 over the bottom inset, at least 16
/// from the edge), the status line straight under the emoji instead.
public struct AgentPairingLayout: Equatable, Sendable {
    public enum Metrics {
        public static let maxWidth: CGFloat = 440
        public static let sidePadding: CGFloat = 24
        /// Under the safe area's top and over its bottom, at least.
        public static let edgePadding: CGFloat = 24
        public static let titleToQuestion: CGFloat = 12
        /// A hero's title to the computer's name under it.
        public static let heroTitleToName: CGFloat = 4
        public static let questionToEmoji: CGFloat = 16
        public static let emojiToAnswers: CGFloat = 32
        public static let answerGap: CGFloat = 12
        public static let answersToStatus: CGFloat = 24
        public static let statusLineGap: CGFloat = 8
        /// A checkmark or a spinner, in a square this wide.
        public static let mark: CGFloat = 20
        public static let markGap: CGFloat = 8
        /// Status lines kept: one, a hint, Pairing… or Paired.
        public static let keptStatusLines = 1
        /// Answers at the bottom: over the bottom inset, at least
        /// `bottomPadding` from the edge, by `bottomPadding`
        /// (`CloudStageLayout`'s), as wide as Scan QR code at least.
        public static let bottomPadding: CGFloat = 16
        public static let bottomAnswerWidth: CGFloat = StartLayout.Metrics.buttonMinWidth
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
        public var title: Measurable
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
        /// The TV and title over the name; nil: the name and question over
        /// the emoji, centred.
        public var hero: Hero?
        /// The answers stacked at the bottom, apart from the emoji.
        public var answersAtBottom: Bool

        public init(size: CGSize, safeArea: LayoutInsets, title: Measurable, question: Measurable, questionRoom: Measurable,
                    emoji: Measurable, emojiRoom: Measurable, decline: Measurable, accept: Measurable,
                    status: [Measurable], statusRoom: Measurable, statusMarked: Bool = true, asks: Bool = true, hero: Hero? = nil, answersAtBottom: Bool = false) {
            self.hero = hero
            self.answersAtBottom = answersAtBottom
            self.size = size
            self.safeArea = safeArea
            self.title = title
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
    /// The hero's TV and title; zero without one.
    public var art: CGRect = .zero
    public var heroTitle: CGRect = .zero
    /// The computer's name.
    public var title: CGRect
    public var question: CGRect
    public var emoji: CGRect
    public var decline: CGRect
    public var accept: CGRect
    /// The answers sit side by side; false: stacked, Emoji match first.
    public var sideBySide: Bool
    /// One action across the answers' row in their place (Back, once
    /// pairing has ended).
    public var single: CGRect
    /// The block of lines is centred; its lines start at one x, so their
    /// marks line up.
    public var status: [StatusLine]

    public init(_ input: Input) {
        typealias M = Metrics
        let size = input.size
        let insets = input.safeArea
        let bodyWidth = max(0, size.width - insets.horizontal)
        let width = max(0, min(M.maxWidth, bodyWidth - M.sidePadding * 2))
        let x = insets.left + (bodyWidth - width) / 2

        // The name and question at y = 0 first, then moved down so the
        // emoji's room is centred on the screen.
        var title = CGRect(x: x, y: 0, width: width, height: input.title.height(fitting: width))
        var question = CGRect(x: x, y: title.maxY + M.titleToQuestion, width: width, height: input.question.height(fitting: width))
        let questionRoom = max(question.height, input.questionRoom.height(fitting: width))
        let emojiHeight = input.emoji.height(fitting: width)
        let emojiRoom = max(emojiHeight, input.emojiRoom.height(fitting: width))
        let emojiTop = question.minY + questionRoom + M.questionToEmoji
        // Centred in its room, so one line of emoji or two keep one middle.
        var emoji = CGRect(x: x, y: emojiTop + (emojiRoom - emojiHeight) / 2, width: width, height: emojiHeight)

        let pill = RoundButtonMetrics.of(.large)
        let declineLabel = input.decline.size(fitting: .greatestFiniteMagnitude)
        let acceptLabel = input.accept.size(fitting: .greatestFiniteMagnitude)
        let half = max(0, (width - M.answerGap) / 2)
        let pillHeight = max(pill.height, declineLabel.height, acceptLabel.height)
        let bottom = input.answersAtBottom
        sideBySide = !bottom && max(declineLabel.width, acceptLabel.width) + pill.paddingHorizontal * 2 <= half
        let answersTop = emojiTop + emojiRoom + M.emojiToAnswers
        var decline: CGRect
        var accept: CGRect
        if bottom {
            // Placed at the bottom once the rest is; here only their sizes.
            let answerWidth = min(width, max(M.bottomAnswerWidth, max(declineLabel.width, acceptLabel.width) + pill.paddingHorizontal * 2))
            let answerX = x + ((width - answerWidth) / 2).rounded()
            accept = CGRect(x: answerX, y: 0, width: answerWidth, height: pillHeight)
            decline = CGRect(x: answerX, y: pillHeight + M.answerGap, width: answerWidth, height: pillHeight)
        } else if sideBySide {
            decline = CGRect(x: x, y: answersTop, width: half, height: pillHeight)
            accept = CGRect(x: x + width - half, y: answersTop, width: half, height: pillHeight)
        } else {
            accept = CGRect(x: x, y: answersTop, width: width, height: pillHeight)
            decline = CGRect(x: x, y: accept.maxY + M.answerGap, width: width, height: pillHeight)
        }
        var single = bottom ? decline : CGRect(x: x, y: answersTop, width: width, height: pillHeight)

        let askedStatusTop = bottom ? answersTop - M.emojiToAnswers + M.answersToStatus : max(accept.maxY, decline.maxY) + M.answersToStatus
        let statusTop = input.asks ? askedStatusTop : question.minY
        let markRoom = input.statusMarked ? M.mark + M.markGap : 0
        let labelWidth = max(0, width - markRoom)
        let labels = input.status.map { $0.size(fitting: labelWidth) }
        let blockWidth = markRoom + (labels.map(\.width).max() ?? 0)
        let statusX = x + (width - blockWidth) / 2
        // A mark is centred on its label's first line.
        let oneLine = input.statusRoom.height(fitting: labelWidth)
        let roomLine = max(M.mark, oneLine)
        var status: [StatusLine] = []
        var y = statusTop
        for label in labels {
            status.append(StatusLine(
                mark: CGRect(x: statusX, y: y + max(0, (oneLine - M.mark) / 2), width: M.mark, height: M.mark),
                label: CGRect(x: statusX + markRoom, y: y + max(0, (M.mark - oneLine) / 2), width: label.width, height: label.height)
            ))
            y += max(roomLine, label.height + max(0, (M.mark - oneLine) / 2)) + M.statusLineGap
        }
        let keptStatus = CGFloat(M.keptStatusLines) * roomLine + CGFloat(M.keptStatusLines - 1) * M.statusLineGap
        let statusHeight = max(keptStatus, y - statusTop - (labels.isEmpty ? 0 : M.statusLineGap))
        // Placed as if asking, so nothing moves when the emoji come.
        let blockHeight = askedStatusTop + statusHeight

        let middle = size.height / 2 - (emojiTop + emojiRoom / 2)
        var offset = max(insets.top + M.edgePadding, middle)
        if let hero = input.hero {
            art = hero.art
            heroTitle = CGRect(x: x, y: hero.titleTop, width: width, height: hero.title.height(fitting: width))
            offset = heroTitle.maxY + M.heroTitleToName
        }
        title.origin.y += offset
        question.origin.y += offset
        emoji.origin.y += offset
        var lowest = offset + blockHeight + M.edgePadding
        if bottom {
            // The answers' stack ends over the bottom inset, under the rest.
            let stack = decline.maxY
            let resting = size.height - max(insets.bottom, M.bottomPadding) - M.bottomPadding
            let top = max(resting - stack, offset + blockHeight + M.answersToStatus)
            decline.origin.y += top
            accept.origin.y += top
            single.origin.y += top
            lowest = top + stack + M.bottomPadding
        } else {
            decline.origin.y += offset
            accept.origin.y += offset
            single.origin.y += offset
        }
        for index in status.indices {
            status[index].mark.origin.y += offset
            status[index].label.origin.y += offset
        }
        self.title = title
        self.question = question
        self.emoji = emoji
        self.decline = decline
        self.accept = accept
        self.single = single
        self.status = status
        contentSize = CGSize(width: size.width, height: max(size.height, lowest + insets.bottom))
    }
}
