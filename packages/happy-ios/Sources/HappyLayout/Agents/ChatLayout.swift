import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// MakeStuffView.tsx's intro, the first row of new work's conversation: the
/// 64px mark centred over one line, 16 apart and 16 inside the row
/// (`.happy-make-stuff__empty`, `__lead`). Once the conversation has begun
/// (`settled`) the line keeps its place, hidden, and the row ends right
/// under it (`[data-settled] { padding-bottom: 0 }`), where the first
/// message lands.
public struct MakeStuffIntroLayout: Equatable, Sendable {
    public enum Metrics {
        public static let inset: CGFloat = 16
        public static let mark: CGFloat = 64
        public static let gap: CGFloat = 16
    }

    public var size: CGSize
    public var mark: CGRect
    public var line: CGRect

    /// `line` is centred text wrapping inside the row.
    public init(width: CGFloat, line: Measurable, settled: Bool = false) {
        typealias M = Metrics
        let measure = max(0, width - 2 * M.inset)
        let lineSize = line.size(fitting: measure)
        mark = CGRect(x: (width - M.mark) / 2, y: M.inset, width: M.mark, height: M.mark)
        self.line = CGRect(x: M.inset, y: mark.maxY + M.gap, width: measure, height: lineSize.height)
        size = CGSize(width: max(0, width), height: self.line.maxY + (settled ? 0 : M.inset))
    }
}

/// The conversation screen: the transcript under the bar, and the composer
/// card 8 in from the sides and 8 above the keyboard, or above the safe
/// area while the keyboard is down.
public struct ChatScreenLayout: Equatable, Sendable {
    public enum Metrics {
        public static let paddingH: CGFloat = 8
        public static let paddingBottom: CGFloat = 8
        /// Room between the newest row and the card.
        public static let listGap: CGFloat = 8
    }

    /// Where the card stands: `sides` in from the column's edges, `gap`
    /// above the keyboard and, with the keyboard down, `rest` above the
    /// safe area's foot, or `fromBottom` above the screen's (the glass
    /// card, down into the home indicator's band as the system's bars
    /// are). A tab bar or a meter under the card keeps the safe area.
    public struct CardPlacement: Equatable, Sendable {
        public var sides: CGFloat
        public var gap: CGFloat
        public var fromBottom: CGFloat?

        public init(sides: CGFloat, gap: CGFloat, fromBottom: CGFloat? = nil) {
            self.sides = sides
            self.gap = gap
            self.fromBottom = fromBottom
        }

        public static let standard = CardPlacement(sides: Metrics.paddingH, gap: Metrics.paddingBottom)
        /// The agent chat's glass card: its sides on the bubbles' line
        /// (`MessageLayout.Metrics.faceInset`, where the person's own end),
        /// 12 over the keyboard, 24 over the screen's foot.
        public static let glass = CardPlacement(sides: MessageLayout.Metrics.faceInset, gap: 12, fromBottom: 24)
    }

    public var card: CGRect
    /// The context meter's row under the card, its bar under send
    /// (`ContextMeterLayout`); nil without one.
    public var meter: CGRect?
    public var headerScrim: CGRect
    /// The transcript: the screen top to bottom, less the sides' safe
    /// area, so a phone held sideways keeps its messages off the camera.
    /// Both sides give up the deeper one's inset (`LayoutInsets.evenSides`),
    /// so the transcript and the card stay centred on the screen beside an
    /// iPhone Duo's vertical bar.
    public var list: CGRect
    /// The transcript's insets inside the whole screen.
    public var listTop: CGFloat
    public var listBottom: CGFloat
    /// The height between those insets, which short content rests at the foot of.
    public var viewport: CGFloat

    /// `keyboardTop` is the keyboard guide's top in the screen. The
    /// header's scrim is the header's own edge (`HeaderScrim`): from the
    /// top of the screen, easing out through the bar's foot and gone
    /// `HeaderScrim.barOverhang` under it.
    ///
    /// With a `meter`, its row takes the 8 under the card and 12 more, so
    /// the card stands 20 above the keyboard and the bar 8 under the card.
    ///
    /// The card keeps to the transcript's column, `maxContentWidth` wide
    /// and centred (`ChatColumn`), so on a wide iPad window the two line up.
    /// Both keep inside the safe area's sides; the scrims run edge to edge.
    ///
    /// With a `tabBar` (the pages' tab bar, its height from the screen's
    /// foot), the card stands on it while the keyboard is down; the
    /// keyboard, up, covers it and the card rides the keyboard as before.
    public init(size: CGSize, safeArea: LayoutInsets, keyboardTop: CGFloat, meter: Bool = false, maxContentWidth: CGFloat = .greatestFiniteMagnitude, tabBar: CGFloat = 0, placement: CardPlacement = .standard, cardHeight: (CGFloat) -> CGFloat) {
        typealias M = Metrics
        list = Self.transcript(size: size, safeArea: safeArea)
        let column = ChatColumn(rowWidth: size.width, maxContentWidth: maxContentWidth, sides: Self.sides(size: size, safeArea: safeArea))
        let width = max(0, column.width - 2 * placement.sides)
        let height = cardHeight(width)
        let below = meter ? ContextMeterLayout.Metrics.height : placement.gap
        var rest = size.height - max(safeArea.bottom, tabBar) - below
        if let fromBottom = placement.fromBottom, !meter, tabBar == 0 { rest = size.height - fromBottom }
        // A keyboard guide at the safe area's foot is no keyboard (as a swipe
        // back starts, the guide is read there): the card keeps its rest,
        // which the glass's stands lower than the guide.
        let keyboardUp = keyboardTop < size.height - safeArea.bottom - 0.5
        let bottom = keyboardUp ? min(keyboardTop - below, rest) : rest
        card = CGRect(x: column.x + placement.sides, y: bottom - height, width: width, height: height)
        self.meter = meter ? CGRect(
            x: card.maxX - ContextMeterLayout.Metrics.trailingInset - ContextMeterLayout.Metrics.width,
            y: card.maxY,
            width: ContextMeterLayout.Metrics.width,
            height: ContextMeterLayout.Metrics.height
        ) : nil
        headerScrim = HeaderScrim.frame(width: size.width, barFoot: safeArea.top)
        listTop = safeArea.top
        listBottom = max(0, size.height - card.minY + M.listGap)
        viewport = max(0, size.height - listTop - listBottom)
    }

    /// Where the transcript stands in a screen `size` with `safeArea`
    /// (`list`): what its rows are planned at.
    public static func transcript(size: CGSize, safeArea: LayoutInsets) -> CGRect {
        sides(size: size, safeArea: safeArea).sides(of: size)
    }

    /// Below this width (a phone, an iPhone Duo folded) the transcript and
    /// the card fill what the safe area leaves; at or above it (the Duo
    /// open, an iPad) both sides give up the deeper one's inset, so they
    /// stay centred on the screen.
    public static let evenSidesFrom: CGFloat = 700

    /// The sides the transcript and the card keep inside, the same for both
    /// so the card lines up with the messages.
    public static func sides(size: CGSize, safeArea: LayoutInsets) -> LayoutInsets {
        size.width >= evenSidesFrom ? safeArea.evenSides : safeArea
    }

    /// The least transcript the full card may leave; under it the card is
    /// compact (`AgentInputCardLayout.Input.compact`). A threshold, not
    /// what compact gives: on a phone held sideways with the keyboard up,
    /// that is about 58 points to the full card's 16.
    public static let compactBelow: CGFloat = 120

    /// Whether the card goes compact, decided from `restingCardHeight`: the
    /// full card's height with one line of text at a width. Never from the
    /// card as it is, so going compact (or typing) can't undo itself.
    public static func compacts(size: CGSize, safeArea: LayoutInsets, keyboardTop: CGFloat, meter: Bool = false, maxContentWidth: CGFloat = .greatestFiniteMagnitude, tabBar: CGFloat = 0, placement: CardPlacement = .standard, restingCardHeight: (CGFloat) -> CGFloat) -> Bool {
        ChatScreenLayout(size: size, safeArea: safeArea, keyboardTop: keyboardTop, meter: meter, maxContentWidth: maxContentWidth, tabBar: tabBar, placement: placement, cardHeight: restingCardHeight).viewport < compactBelow
    }

    /// A screen whose shorter side is at least this (an iPad, an iPhone
    /// Duo open, either way up) keeps the full card at rest.
    public static let largeFrom: CGFloat = 600

    public static func isLarge(_ size: CGSize) -> Bool {
        min(size.width, size.height) >= largeFrom
    }

    /// How far past the newest row the person must scroll for the card to
    /// fold back to one row; more than the card grows by opening.
    public static let scrolledAway: CGFloat = 160

    /// Whether the card is the one-row card: on a phone, while it is left
    /// alone (not focused, no text, no pictures) and the transcript hasn't
    /// been scrolled back to its newest row since it was left; and on any
    /// screen whenever the room calls for it (`short`, from `compacts`).
    /// A `large` screen (an iPad) keeps the full card otherwise. There is
    /// no button between the two.
    public static func compactCard(short: Bool, large: Bool = false, focused: Bool, hasContent: Bool, scrolledBack: Bool = false) -> Bool {
        short || !large && !focused && !hasContent && !scrolledBack
    }

    /// Whether the meter's row shows: whenever there is a meter, except
    /// under the compact card, where the transcript needs every point.
    public static func showsMeter(hasGauge: Bool, compact: Bool) -> Bool {
        hasGauge && !compact
    }

    /// Whether the chat hides its navigation bar: only a phone held
    /// sideways (`sideways`: a compact height on a phone), with the
    /// keyboard up and the card compact. Steve's OK for this one case,
    /// 2026-10-30 (AGENTS.md rule 9); everywhere else the bar shows.
    public static func hidesBar(compact: Bool, sideways: Bool, keyboardUp: Bool) -> Bool {
        compact && sideways && keyboardUp
    }
}

/// The parts of a row that are views, as desktop's virtualised list keeps
/// only what is near the screen (Message.tsx's overscan): every part's
/// frame is planned, but a long row has views only for the parts within a
/// screen of the one shown. A row comes in a screen away
/// (`mount`) and goes only two screens away (`keep`), so one near the edge
/// doesn't come and go as the scroll wavers.
public struct ChatMountedRows: Equatable, Sendable {
    public enum Metrics {
        /// Past each edge of what shows, in screens: where rows come in.
        public static let mount: CGFloat = 1
        /// Where rows already there go.
        public static let keep: CGFloat = 2
    }

    /// The rows to be views now.
    public var mount: Range<Int>
    /// The rows that, already views, stay.
    public var keep: Range<Int>

    /// `frames` top to bottom, as `LegacyChatStackLayout` stacks them;
    /// `top` and `height`: the band of content on screen.
    public init(frames: [CGRect], top: CGFloat, height: CGFloat) {
        typealias M = Metrics
        let bottom = top + height
        mount = Self.rows(frames, from: top - height * M.mount, to: bottom + height * M.mount)
        keep = Self.rows(frames, from: top - height * M.keep, to: bottom + height * M.keep)
    }

    /// The rows reaching into `from..<to`: those ending below `from` and
    /// starting above `to`, found by halving, as the frames only go down.
    static func rows(_ frames: [CGRect], from: CGFloat, to: CGFloat) -> Range<Int> {
        func first(_ past: (CGRect) -> Bool) -> Int {
            var low = 0
            var high = frames.count
            while low < high {
                let middle = (low + high) / 2
                if past(frames[middle]) { high = middle } else { low = middle + 1 }
            }
            return low
        }
        let start = first { $0.maxY > from }
        let end = first { $0.minY >= to }
        return start..<max(start, end)
    }
}

/// A tall row cut into chunks, each drawn by a view of its own, so that
/// only the chunks near the screen have views (`ChatMountedRows`
/// within the row), as a long reply is read a screen at a time. A cut
/// falls between two of the row's marks, in drawing order, where nothing
/// drawn before it reaches below the top of anything drawn after it, once a
/// chunk is at least `height` tall: no mark is ever split or outside its
/// chunk's band, and every chunk draws over the ones before it as the row's
/// marks did.
public struct ChatChunks: Equatable, Sendable {
    public enum Metrics {
        /// A chunk's least height; rows up to twice it aren't cut.
        public static let height: CGFloat = 1024
    }

    public struct Chunk: Equatable, Sendable {
        /// Its marks, by their place in the row's drawing order.
        public var items: Range<Int>
        /// The band of the row they cover, the row's width wide.
        public var frame: CGRect

        public init(items: Range<Int>, frame: CGRect) {
            self.items = items
            self.frame = frame
        }
    }

    public var chunks: [Chunk]

    /// `frames`: the row's marks in drawing order, in its coordinates.
    public init(frames: [CGRect], size: CGSize, height: CGFloat = Metrics.height) {
        guard size.height > height * 2, !frames.isEmpty else {
            chunks = [Chunk(items: frames.indices, frame: CGRect(origin: .zero, size: size))]
            return
        }
        // The top of each mark and all drawn after it: one drawn later may
        // stand higher, as words do whose bubbles are all drawn first.
        var tops = frames.map(\.minY)
        for index in tops.indices.dropLast().reversed() { tops[index] = min(tops[index], tops[index + 1]) }
        var chunks: [Chunk] = []
        var start = 0
        var top: CGFloat = 0
        var reach: CGFloat = 0
        for (index, frame) in frames.enumerated() {
            if index > start, tops[index] >= reach, reach - top >= height {
                chunks.append(Chunk(items: start..<index, frame: CGRect(x: 0, y: top, width: size.width, height: tops[index] - top)))
                start = index
                top = tops[index]
            }
            reach = max(reach, frame.maxY)
        }
        chunks.append(Chunk(items: start..<frames.count, frame: CGRect(x: 0, y: top, width: size.width, height: max(reach, size.height) - top)))
        self.chunks = chunks
    }
}

/// What a send does to the reader. A send is appended at the end like any
/// other row, and a reader at or near the end follows it there. Nothing is
/// lifted and no room is held for the reply, so a reader up in history is
/// not moved at all and one at the end moves only by what arrived.
///
/// Desktop lifts an idle send to 30% of the viewport and holds the reply's
/// room under it (Message.tsx's `sendLift`, `SEND_LIFT_TOP`). That was
/// ported here and taken out again: on a phone, where that share is a
/// couple of turns, it reads as the transcript jumping away on send.
///
/// Every send carries the reader to the end, as Telegram's does, from
/// wherever they were reading.
public struct SendFollow: Equatable, Sendable {
    public enum Metrics {
        /// Telegram's `shouldAnimateMessageTransition`: only a send made
        /// closer than this to the end flies in from the composer.
        public static let flight: CGFloat = 20
    }

    /// Whether the send flies in from the composer: only one made at the
    /// end. One made up in history arrives with the scroll down to it.
    public struct Send: Equatable, Sendable {
        public var flies: Bool

        public init(distanceFromEnd: CGFloat) {
            flies = distanceFromEnd < Metrics.flight
        }
    }
}

/// One message of a V2 conversation, as desktop's `Message` sets
/// it on a phone's width: 16 in from the sides and 8 above and below
/// (desktop's 20 and 16, scaled), the agent's markdown with its blocks 8
/// apart, the person's text in a bubble at the right, 10 above and below
/// its text and 12 beside it. The bubble reaches to 36 from the column's
/// left, as far as Telegram lets one on a phone. A person's message shows
/// whole: only a ludicrously long one, past `foldLines`, is cut there with
/// "Show full" under it (desktop cuts at ten lines; on a phone that hid
/// most of an ordinary paste behind a tap).
public struct MessageLayout: Equatable, Sendable {
    public enum Metrics {
        public static let marginH: CGFloat = 16
        public static let marginV: CGFloat = 8
        public static let blockGap: CGFloat = 8
        /// The least room left of a person's bubble, and of their pictures.
        public static let bubbleLeading: CGFloat = 16
        public static let bubblePaddingH: CGFloat = 12
        public static let bubblePaddingV: CGFloat = 10
        public static let bubbleRadius: CGFloat = 10
        /// A channel's and a DM's bubbles (`Bubbles.messaging`).
        public static let messagingPaddingH: CGFloat = 11
        public static let messagingPaddingV: CGFloat = 5.5
        public static let messagingRadius: CGFloat = 16
        public static let messagingTightRadius: CGFloat = 6
        public static let messagingMaxShare: CGFloat = 0.88
        public static let messagingMaxWidth: CGFloat = 480
        /// A channel's bubble as desktop's reference sets it, by its ink at
        /// 3x: a one-line bubble 35 tall, its last baseline 12 over its foot.
        /// Figtree 16 on 24 has its baseline 4.67 over the line's foot here
        /// (TextKit gives the extra room to the top), so the words sit 11/3
        /// under the top and 22/3 over the foot: 5.5 each, lifted 11/6. The
        /// caps' top is then 11 under the bubble's, as the ink is 11 in at
        /// the sides.
        public static let messagingLift: CGFloat = 11 / 6
        /// A channel's time: 12 after the last line's words; its box's foot
        /// 32/3 over the bubble's, its 11-point baseline 4/3 over that, on
        /// the words' baseline 12 up; a point into the right padding, so its
        /// ink ends 11 from the edge as the words' starts 11 in.
        public static let messagingTimeGap: CGFloat = 12
        public static let messagingTimeBottom: CGFloat = 32 / 3
        public static let messagingTimeOverhang: CGFloat = 1
        /// The name's cap top 11 under the bubble's, as the words' is (its
        /// 13-point semibold has its caps 5 under its 18-point line's top),
        /// and the words' caps 25.8 under its line's top, as desktop's are
        /// 20 + 5.8: the words' line 2/3 under the name's.
        public static let messagingNameTop: CGFloat = 6
        public static let messagingNameGap: CGFloat = 2 / 3
        /// Another person's face this far in from the column's start.
        public static let faceInset: CGFloat = 12
        /// Bubbles' inset from the sides where no faces show.
        public static let plainEdge: CGFloat = 20
        /// A person's message past this many lines shows only them until
        /// opened: a pasted log or file, never an ordinary message. Fixed,
        /// from the text alone, so a row's height never follows the screen;
        /// it also keeps a folded row short enough to draw in tiles.
        public static let foldLines = 70
        /// Between the text and its Show full / Show less line.
        public static let foldGap: CGFloat = 8
        /// The status line under a person's message while it is on its way.
        public static let statusGap: CGFloat = 2
        public static let statusHeight: CGFloat = 14
        /// How far in a quoted run sits: the agent's thinking under its line.
        public static let quoteIndent: CGFloat = 12
        /// Another person's face, at the row's start beside the last message
        /// of their run, and the room after it.
        public static let face: CGFloat = 28
        public static let faceGap: CGFloat = 8
        /// Another person's name inside their bubble, on the first message
        /// of a run: this far under the bubble's top, and this far over the words.
        public static let nameTop: CGFloat = 8
        public static let nameGap: CGFloat = 2
        /// Under the name where it heads pictures or a file sent alone: the
        /// bar it sits in ends this far under it, on the picture.
        public static let nameBarBottom: CGFloat = 6
        /// Between two bubbles of one run, and between two runs: a
        /// channel's only, an agent's conversation keeps `marginV`.
        public static let runGap: CGFloat = 2
        public static let runBreak: CGFloat = 8
    }

    /// The room over and under a channel's message, by its place in its
    /// author's run, so bubbles of one run are `runGap` apart and two runs
    /// `runBreak`, each row keeping half of it. A bubble's depth reaches a
    /// point under it, so even inside a run there is that point.
    public static func runMargins(continues: Bool, endsRun: Bool) -> (top: CGFloat, bottom: CGFloat) {
        typealias M = Metrics
        return (continues ? M.runGap / 2 : M.runBreak / 2, endsRun ? M.runBreak / 2 : M.runGap / 2)
    }

    /// How a person's bubbles are set: the agent chat's (`chat`), or a
    /// channel's and a DM's as desktop draws them (`messaging`).
    public struct Bubbles: Equatable, Sendable {
        public var paddingH: CGFloat
        public var paddingV: CGFloat
        /// How far in from the column's start another person's bubble
        /// starts; nil: the agent chat's `marginH` past their face's lane.
        public var edge: CGFloat?
        /// How far in from the column's end the reader's own bubbles end,
        /// every one on that line; nil: the agent chat's `marginH`.
        public var ownEdge: CGFloat?
        /// The widest another person's bubble gets: this share of the
        /// column, never past `maxWidth` (the reader's own: as far as
        /// `bubbleLeading` from the far side, never past `maxWidth`); nil:
        /// every bubble as far as `bubbleLeading` from the far side.
        public var maxShare: CGFloat?
        public var maxWidth: CGFloat
        /// Between the bubble, the pictures and the files of one message.
        public var blockGap: CGFloat
        /// Desktop's time rule (`placeTime`): nil keeps the agent chat's
        /// (`MessageStatusLayout.place`).
        public var time: Time? = nil
        /// How far the words sit over the middle of their padding: TextKit
        /// gives a tall line's extra room to the top, so a line centred by
        /// its box reads low. Lifted this much, the cap band of one line is
        /// as far from the bubble's top as its baseline from the bottom.
        public var lift: CGFloat = 0
        /// The author's name this far under the bubble's top, and the words
        /// this far under it.
        public var nameTop: CGFloat = Metrics.nameTop
        public var nameGap: CGFloat = Metrics.nameGap

        /// The time in a bubble as desktop sets it: this far after the last
        /// line's words, its box's foot this far over the bubble's (which
        /// puts its baseline on the words'), and its box this far past the
        /// padding at the right (its glyphs' bearing, so its ink is as far
        /// in as the words' at the left).
        public struct Time: Equatable, Sendable {
            public var gap: CGFloat
            public var bottom: CGFloat
            public var overhang: CGFloat = 0
        }

        public static let chat = Bubbles(paddingH: Metrics.bubblePaddingH, paddingV: Metrics.bubblePaddingV, edge: nil, ownEdge: nil, maxShare: nil,
                                         maxWidth: .greatestFiniteMagnitude, blockGap: Metrics.blockGap)

        /// Desktop's: 11/3 over the words and 22/3 under (its 6 and 5, by
        /// the ink: `messagingLift`) and 11 beside them, another's
        /// bubble at most 88% of the column, the reader's own as far as 16
        /// from its start, and either at most 480 wide. Others' start 48
        /// in where faces show (12, the face's 28 and 8), 20 in a DM with
        /// one other person; the reader's own all end on one line 12 from
        /// the column's end, as the faces are 12 from its start.
        public static func messaging(faces: Bool) -> Bubbles {
            typealias M = Metrics
            return Bubbles(paddingH: M.messagingPaddingH, paddingV: M.messagingPaddingV,
                           edge: faces ? M.faceInset + M.face + M.faceGap : M.plainEdge, ownEdge: M.faceInset,
                           maxShare: M.messagingMaxShare, maxWidth: M.messagingMaxWidth, blockGap: M.runGap,
                           time: Time(gap: M.messagingTimeGap, bottom: M.messagingTimeBottom, overhang: M.messagingTimeOverhang),
                           lift: M.messagingLift, nameTop: M.messagingNameTop, nameGap: M.messagingNameGap)
        }
    }

    /// The radius of each corner of a bubble or picture.
    public struct Corners: Equatable, Sendable {
        public var topLeft: CGFloat
        public var topRight: CGFloat
        public var bottomLeft: CGFloat
        public var bottomRight: CGFloat

        public init(topLeft: CGFloat, topRight: CGFloat, bottomLeft: CGFloat, bottomRight: CGFloat) {
            self.topLeft = topLeft
            self.topRight = topRight
            self.bottomLeft = bottomLeft
            self.bottomRight = bottomRight
        }

        public init(_ radius: CGFloat) {
            self.init(topLeft: radius, topRight: radius, bottomLeft: radius, bottomRight: radius)
        }

        /// A channel's bubble in its author's run, as desktop rounds it: 16
        /// all round, but the corners on the author's side that face a
        /// bubble of the same run tighten to 6. Someone else's: top-left
        /// unless it `opens` the run, bottom-left unless it `closes` it;
        /// the reader's (`own`) mirrors that on the right.
        public static func run(own: Bool, opens: Bool, closes: Bool) -> Corners {
            typealias M = Metrics
            let top = opens ? M.messagingRadius : M.messagingTightRadius
            let bottom = closes ? M.messagingRadius : M.messagingTightRadius
            let round = M.messagingRadius
            return own ? Corners(topLeft: round, topRight: top, bottomLeft: round, bottomRight: bottom)
                : Corners(topLeft: top, topRight: round, bottomLeft: bottom, bottomRight: round)
        }

        /// The same, its top corners square: under a name's bar.
        public var squareTop: Corners { Corners(topLeft: 0, topRight: 0, bottomLeft: bottomLeft, bottomRight: bottomRight) }
        /// The same, its bottom corners square: a name's bar over a picture.
        public var squareBottom: Corners { Corners(topLeft: topLeft, topRight: topRight, bottomLeft: 0, bottomRight: 0) }
    }

    /// One run of an agent's message: Markdown, or pictures and videos.
    public enum Part {
        case markdown([MarkdownLayout.Block])
        /// Markdown quoted: `Metrics.quoteIndent` in from the column's
        /// left, with no bar beside it.
        case quote([MarkdownLayout.Block])
        /// A tool call's pictures and recordings; `columns` 0 is justified rows.
        case media([MediaLayout.Item], columns: Int)
        /// A layout the agent wrote for media it showed.
        case tree([MediaTreeLayout.Box])
        /// A document, file or artifact: one card across the column.
        case card
        /// The same card for a file the message holds: an attachment, which
        /// stands outside the agent's bubbles (`AgentReplyLayout`).
        case file
        /// An artifact's card (`ArtifactCardLayout`), as tall as the column's width makes it.
        case artifactCard
        /// A Gen UI tool call's document, across the column at its planned height.
        case page(height: CGFloat)
        /// A sidebar Prioritizing proposed, at the column's left.
        case proposal(SidebarProposalLayout.Input)
        /// A sticker, at the column's left, its picture's pixels.
        case sticker(CGSize)
    }

    public enum Placed: Equatable, Sendable {
        case markdown(MarkdownLayout, origin: CGPoint)
        /// One frame per item, in the items' order.
        case media([CGRect])
        case tree(MediaTreeLayout, origin: CGPoint)
        case card(CGRect)
        case page(CGRect)
        /// The card's frame; its insides are `layout`'s, from the frame's origin.
        case proposal(SidebarProposalLayout, frame: CGRect)
        case sticker(CGRect)

        func moved(dx: CGFloat, dy: CGFloat) -> Placed {
            func at(_ frame: CGRect) -> CGRect { frame.offsetBy(dx: dx, dy: dy) }
            func at(_ origin: CGPoint) -> CGPoint { CGPoint(x: origin.x + dx, y: origin.y + dy) }
            return switch self {
            case .markdown(let layout, let origin): .markdown(layout, origin: at(origin))
            case .media(let frames): .media(frames.map { at($0) })
            case .tree(let layout, let origin): .tree(layout, origin: at(origin))
            case .card(let frame): .card(at(frame))
            case .page(let frame): .page(at(frame))
            case .proposal(let layout, let frame): .proposal(layout, frame: at(frame))
            case .sticker(let frame): .sticker(at(frame))
            }
        }
    }

    public var size: CGSize
    public var parts: [Placed]
    public var bubble: CGRect?
    /// The person's text, drawn as written.
    public var text: CGRect?
    /// The text is its first `foldLines`, cut (`Fold.preview`).
    public var cut = false
    /// Show full, or Show less, under a long message's text.
    public var foldControl: CGRect?
    /// The pictures the person sent, under the bubble at the right.
    public var pictures: [CGRect]
    public var status: CGRect?
    /// The time and the delivery mark (`MessageStatusLayout`'s box): in
    /// the bubble at its foot, or on pictures sent alone in `deliveryPill`.
    public var delivery: CGRect? = nil
    public var deliveryPill: CGRect? = nil
    /// The files the person attached that are no picture or video, one
    /// card each under the pictures, at the right.
    public var cards: [CGRect] = []
    /// The card of the artifact the message links to, under everything
    /// else it shows (`ArtifactCardLayout`).
    public var artifactCard: CGRect? = nil
    /// The card of the first web link the message holds, where it links
    /// no artifact (`LinkPreviewCardLayout`): inside the bubble, under the
    /// words, the time under it.
    public var linkCard: LinkPreviewCardLayout? = nil
    /// Another person's message (`Author`): their name inside the bubble
    /// on the first of a run, and their face beside the last.
    public var name: CGRect? = nil
    public var face: CGRect? = nil
    /// Pictures or a file another person sent alone, under their name: the
    /// bubble that holds the name's bar and what is under it. The pictures
    /// under the bar have no round corners at their top.
    public var mediaBubble: CGRect? = nil
    /// Where a forwarded message came from, and the quote of the message
    /// it answers (`MessageLead`), under the name.
    public var forwarded: CGRect? = nil
    public var quote: ReplyQuoteLayout? = nil
    /// The message's reactions, the last thing in its bubble; nil without a bubble.
    public var reactions: BubbleReactionsLayout? = nil

    /// The first Markdown run, for an agent message that is only text.
    public var markdown: MarkdownLayout? {
        for part in parts { if case .markdown(let layout, _) = part { return layout } }
        return nil
    }

    public var markdownOrigin: CGPoint {
        for part in parts { if case .markdown(_, let origin) = part { return origin } }
        return .zero
    }

    public static func agent(width: CGFloat, maxContentWidth: CGFloat = .greatestFiniteMagnitude, blocks: [MarkdownLayout.Block]) -> MessageLayout {
        agent(width: width, maxContentWidth: maxContentWidth, parts: [.markdown(blocks)])
    }

    /// How wide an agent message's runs are in a row `width` wide.
    public static func agentInner(width: CGFloat, maxContentWidth: CGFloat = .greatestFiniteMagnitude) -> CGFloat {
        max(0, ChatColumn(rowWidth: width, maxContentWidth: maxContentWidth).width - 2 * Metrics.marginH)
    }

    /// The runs one under another, 8 apart, in the reading column, from
    /// `top` down, `bottom` left under the last.
    public static func agent(width: CGFloat, maxContentWidth: CGFloat = .greatestFiniteMagnitude, parts: [Part], top: CGFloat = Metrics.marginV, bottom: CGFloat = Metrics.marginV) -> MessageLayout {
        typealias M = Metrics
        let column = ChatColumn(rowWidth: width, maxContentWidth: maxContentWidth)
        let inner = agentInner(width: width, maxContentWidth: maxContentWidth)
        let left = column.x + M.marginH
        var y = top
        var placed: [Placed] = []
        for part in parts {
            if !placed.isEmpty { y += M.blockGap }
            switch part {
            case .markdown(let blocks):
                let markdown = MarkdownLayout(width: inner, blocks: blocks, gap: M.blockGap)
                placed.append(.markdown(markdown, origin: CGPoint(x: left, y: y)))
                y += markdown.size.height
            case .quote(let blocks):
                let markdown = MarkdownLayout(width: max(0, inner - M.quoteIndent), blocks: blocks, gap: M.blockGap)
                placed.append(.markdown(markdown, origin: CGPoint(x: left + M.quoteIndent, y: y)))
                y += markdown.size.height
            case .media(let items, let columns):
                let media = MediaLayout(width: inner, items: items, columns: columns)
                placed.append(.media(media.frames.map { $0.offsetBy(dx: left, dy: y) }))
                y += media.size.height
            case .tree(let boxes):
                let tree = MediaTreeLayout(width: inner, root: boxes)
                placed.append(.tree(tree, origin: CGPoint(x: left, y: y)))
                y += tree.size.height
            case .card, .file:
                placed.append(.card(CGRect(x: left, y: y, width: inner, height: ResultCardLayout.height)))
                y += ResultCardLayout.height
            case .artifactCard:
                let height = ArtifactCardLayout.height(width: inner)
                placed.append(.card(CGRect(x: left, y: y, width: inner, height: height)))
                y += height
            case .page(let height):
                placed.append(.page(CGRect(x: left, y: y, width: inner, height: height)))
                y += height
            case .proposal(let input):
                let proposal = SidebarProposalLayout(width: inner, input: input)
                placed.append(.proposal(proposal, frame: CGRect(origin: CGPoint(x: left, y: y), size: proposal.size)))
                y += proposal.size.height
            case .sticker(let pixels):
                let size = StickerLayout.size(width: pixels.width, height: pixels.height, available: inner)
                placed.append(.sticker(CGRect(origin: CGPoint(x: left, y: y), size: size)))
                y += size.height
            }
        }
        return MessageLayout(size: CGSize(width: max(0, width), height: y + bottom), parts: placed, bubble: nil, text: nil, pictures: [], status: nil)
    }

    /// A person's message that may be longer than `foldLines`.
    public struct Fold {
        /// The text cut to `foldLines`; shorter than the whole, it folds.
        public var preview: Measurable
        /// Show full, or, opened, Show less.
        public var control: Measurable
        public var opened: Bool
        /// The text's line height: no taller than `foldLines` of it, the
        /// preview is never measured.
        public var lineHeight: CGFloat

        public init(preview: Measurable, control: Measurable, opened: Bool, lineHeight: CGFloat) {
            self.preview = preview
            self.control = control
            self.opened = opened
            self.lineHeight = lineHeight
        }
    }

    /// Another person's message in a channel, at the left, as Telegram
    /// draws a group's: `lane` is the room their face takes at the row's
    /// start, kept on every one of their messages so a run lines up on one
    /// edge (0 where no faces show: a DM with one other person). `name`
    /// goes inside the bubble of the first message of a run, and the face
    /// (`showsFace`) beside the last, its foot level with the message's.
    public struct Author {
        public var name: Measurable?
        public var lane: CGFloat
        public var showsFace: Bool

        public init(name: Measurable?, lane: CGFloat = Metrics.face, showsFace: Bool = false) {
            self.name = name
            self.lane = lane
            self.showsFace = showsFace
        }
    }

    /// `showsStatus` keeps a line under the bubble for a refusal. `text` is
    /// nil for pictures sent alone; `pictures` are drawn as desktop draws a
    /// message's photos: justified, against the right, at most four.
    /// `delivery` is the time and mark to place at the bubble's foot, with
    /// `trailing` measuring the text's last line (its width, at a width);
    /// with no text, it goes on the last picture.
    /// `author` lays out another person's message, against the left.
    /// `lead` is what a channel's message opens with, over its words, or in
    /// a bar over pictures or a file sent alone, as another's name is.
    /// `reactions` go inside the bubble of its words, under all it holds,
    /// the time on their last line; without words there is no bubble for them.
    /// `top` and `bottom` are the room over and under the message
    /// (`runMargins` in a channel).
    public static func user(width: CGFloat, maxContentWidth: CGFloat = .greatestFiniteMagnitude, text: Measurable?, fold: Fold? = nil, pictures: [MediaFlow.Image] = [], cards: Int = 0,
                            artifactCard: Bool = false, linkCard: LinkPreviewCardLayout.Content? = nil, showsStatus: Bool, delivery: MessageStatusLayout? = nil, trailing: Measurable? = nil,
                            author: Author? = nil, lead: MessageLead? = nil, reactions: [BubbleReactionsLayout.Label] = [], bubbles: Bubbles = .chat, top: CGFloat = Metrics.marginV, bottom margin: CGFloat = Metrics.marginV) -> MessageLayout {
        typealias M = Metrics
        let column = ChatColumn(rowWidth: width, maxContentWidth: maxContentWidth)
        let inner = max(0, column.width - 2 * M.marginH)
        let lane = author.map { $0.lane > 0 ? $0.lane + M.faceGap : 0 } ?? 0
        let right = column.x + column.width - (bubbles.ownEdge ?? M.marginH)
        // Another person's message starts after their face's lane.
        let left = column.x + (bubbles.edge ?? M.marginH + lane)
        // The room the message's own side leaves: from its edge to the far side's.
        let room = author == nil ? right - column.x - (bubbles.edge ?? M.marginH) : column.x + column.width - (bubbles.ownEdge ?? M.marginH) - left
        // The reader's own reaches `bubbleLeading` from the far side, as in
        // the agent chat: a share of a phone's column wasted a third of it.
        let maxBubble = bubbles.maxShare.map { share in
            let reach = author == nil ? right - column.x - M.bubbleLeading : min(column.width * share, room)
            return max(0, min(reach, bubbles.maxWidth)).rounded(.down)
        }
            ?? max(0, column.width - M.marginH - M.bubbleLeading - lane)
        let (padH, padV) = (bubbles.paddingH, bubbles.paddingV)
        let (padTop, padBottom) = (padV - bubbles.lift, padV + bubbles.lift)
        func place(_ width: CGFloat) -> CGFloat { author == nil ? right - width : left }
        var bottom = top
        var head: MessageLead.Head?
        var bubble: CGRect?
        var textFrame: CGRect?
        var cut = false
        var foldControl: CGRect?
        var deliveryFrame: CGRect?
        var deliveryPill: CGRect?
        var linkFrame: LinkPreviewCardLayout?
        var reactionsFrame: BubbleReactionsLayout?
        if let text {
            let measure = max(0, maxBubble - 2 * padH)
            var textSize = text.size(fitting: measure)
            var contentWidth = textSize.width
            var controlSize: CGSize?
            if let fold, textSize.height > CGFloat(M.foldLines) * fold.lineHeight + 0.5 {
                let preview = fold.preview.size(fitting: measure)
                if preview.height < textSize.height {
                    // As wide cut as whole, as desktop clips it: opening
                    // it only grows it down. The cut line's ellipsis can
                    // be the widest.
                    textSize.width = max(textSize.width, preview.width)
                    if !fold.opened { textSize.height = preview.height; cut = true }
                    let control = fold.control.size(fitting: measure)
                    controlSize = control
                    contentWidth = max(textSize.width, control.width)
                }
            }
            var content = CGSize(width: contentWidth, height: textSize.height + (controlSize.map { M.foldGap + $0.height } ?? 0))
            // A web link's card closes the words inside the bubble, across
            // its column (a picture link's no wider than its picture); the
            // bubble is as wide as it, and the time goes under it.
            let card = artifactCard ? nil : linkCard.map { LinkPreviewCardLayout(content: $0, width: measure) }
            let cardTop = content.height + LinkPreviewCardLayout.above
            let chips = BubbleReactionsLayout(labels: reactions, available: measure)
            if let card {
                content.width = max(content.width, card.frame.width)
                content.height = cardTop + card.frame.height + (chips == nil ? LinkPreviewCardLayout.below : 0)
            }
            let chipsTop = content.height + BubbleReactionsLayout.Metrics.above
            // Under the content: less where chips end it, more where the time is under them.
            var foot = padBottom
            if let chips {
                content.width = max(content.width, chips.width)
                content.height = chipsTop + chips.height
                foot = BubbleReactionsLayout.Metrics.inset
            }
            var placedDelivery: CGRect?
            if let delivery, let rule = bubbles.time {
                // Desktop's: the words wrap alone; the time shares their last
                // line when it fits after it, else has its own under them.
                let last = chips?.lastLine ?? (card != nil ? measure : controlSize?.width ?? trailing?.size(fitting: measure).width ?? textSize.width)
                let extra = max(0, rule.gap - MessageStatusLayout.Metrics.gap)
                let time = delivery.size.width + extra
                let inline = last + time <= measure
                if !inline {
                    content.height += (chips == nil ? 0 : BubbleReactionsLayout.Metrics.timeGap) + delivery.size.height + rule.bottom - padBottom
                    foot = padBottom
                }
                content.width = max(content.width, inline ? last + time : time)
                placedDelivery = CGRect(x: 0, y: content.height + foot - rule.bottom - delivery.size.height, width: delivery.size.width, height: delivery.size.height)
            } else if let delivery {
                // The last line is Show full's when the text folds.
                let last = chips?.lastLine ?? (card != nil ? content.width : controlSize?.width ?? trailing?.size(fitting: textSize.width).width)
                let placement = delivery.place(text: content, trailing: last, available: measure)
                content = placement.content
                placedDelivery = placement.frame
            }
            // Their name and the lead head the bubble, which is never
            // narrower than they are; the time still ends at the bubble's
            // far edge.
            let headWidth = MessageLead.Head.width(name: author?.name, lead: lead, available: measure)
            if headWidth > content.width {
                placedDelivery = placedDelivery?.offsetBy(dx: headWidth - content.width, dy: 0)
                content.width = headWidth
            }
            if bubbles.time != nil {
                // Rounded up and a point over, so the words never wrap anew
                // in the box they were measured for; the time at its end.
                content.width = min(measure, content.width.rounded(.up) + 1)
                textSize.width = min(content.width, textSize.width.rounded(.up) + 1)
                if let box = placedDelivery {
                    placedDelivery = CGRect(x: content.width - box.width + (bubbles.time?.overhang ?? 0), y: box.minY, width: box.width, height: box.height)
                }
            }
            var over = MessageLead.Head(name: author?.name, lead: lead, width: content.width, padTop: padTop, nameTop: bubbles.nameTop, nameGap: bubbles.nameGap)
            let bubbleWidth = content.width + 2 * padH
            let frame = CGRect(x: place(bubbleWidth), y: bottom, width: bubbleWidth, height: over.next + content.height + foot)
            bubble = frame
            let placed = CGRect(x: frame.minX + padH, y: frame.minY + over.next, width: textSize.width, height: textSize.height)
            textFrame = placed
            reactionsFrame = chips?.offsetBy(dx: placed.minX, dy: placed.minY + chipsTop)
            linkFrame = card?.offsetBy(dx: placed.minX, dy: placed.minY + cardTop)
            deliveryFrame = placedDelivery?.offsetBy(dx: placed.minX, dy: placed.minY)
            if let controlSize {
                foldControl = CGRect(x: placed.minX, y: placed.maxY + M.foldGap, width: controlSize.width, height: controlSize.height)
            }
            over.offset(dx: frame.minX + padH, dy: frame.minY)
            head = over
            bottom = frame.maxY
        }
        // Sent with no words, their name and the lead are a bar over the
        // first of what was sent, the two one bubble.
        let hasBar = bubble == nil && (author?.name != nil || lead != nil)
        var mediaBubble: CGRect?
        func bar(over block: CGRect) -> CGFloat {
            var over = MessageLead.Head(name: author?.name, lead: lead, width: max(0, block.width - 2 * padH), padTop: padTop, nameTop: bubbles.nameTop, nameGap: bubbles.nameGap)
            let height = over.foot + M.nameBarBottom
            over.offset(dx: block.minX + padH, dy: block.minY)
            head = over
            mediaBubble = CGRect(x: block.minX, y: block.minY, width: block.width, height: height + block.height)
            return height
        }
        var pictureFrames: [CGRect] = []
        if !pictures.isEmpty {
            if bubble != nil { bottom += bubbles.blockGap }
            let measure = min(maxBubble, MediaFlow.messageMaxWidth)
            let items = pictures.prefix(MediaFlow.messageMax).map { MediaLayout.Item(isVideo: false, image: $0) }
            let media = MediaLayout(width: measure, items: items, columns: 0, limits: MediaFlow.message, alignEnd: author == nil)
            // The photos hug the bubble's edge as the bubble does.
            pictureFrames = media.frames.map { $0.offsetBy(dx: author == nil ? right - measure : left, dy: bottom) }
            if hasBar, !pictureFrames.isEmpty {
                let height = bar(over: pictureFrames.reduce(CGRect.null) { $0.union($1) })
                pictureFrames = pictureFrames.map { $0.offsetBy(dx: 0, dy: height) }
                bottom += height
            }
            bottom += media.size.height
            if bubble == nil, let delivery, let last = pictureFrames.last {
                let pill = delivery.pill(over: last)
                deliveryPill = pill.pill
                deliveryFrame = pill.frame
            }
        }
        var cardFrames: [CGRect] = []
        if cards > 0 {
            let measure = min(maxBubble, MediaFlow.messageMaxWidth)
            for _ in 0..<cards {
                if bubble != nil || !pictureFrames.isEmpty || !cardFrames.isEmpty { bottom += bubbles.blockGap }
                var frame = CGRect(x: author == nil ? right - measure : left, y: bottom, width: measure, height: ResultCardLayout.height)
                if hasBar, pictureFrames.isEmpty, cardFrames.isEmpty {
                    frame = frame.offsetBy(dx: 0, dy: bar(over: frame))
                }
                cardFrames.append(frame)
                bottom = frame.maxY
            }
        }
        // An artifact it links to closes it with its card, as wide as a
        // file's and as tall as its width makes it.
        var artifactFrame: CGRect?
        if artifactCard {
            let measure = min(maxBubble, MediaFlow.messageMaxWidth)
            if bubble != nil || !pictureFrames.isEmpty || !cardFrames.isEmpty { bottom += bubbles.blockGap }
            var frame = CGRect(x: author == nil ? right - measure : left, y: bottom, width: measure, height: ArtifactCardLayout.height(width: measure))
            if hasBar, pictureFrames.isEmpty, cardFrames.isEmpty {
                frame = frame.offsetBy(dx: 0, dy: bar(over: frame))
            }
            artifactFrame = frame
            bottom = frame.maxY
        }
        // Their face, beside the last of what the message shows.
        var faceFrame: CGRect?
        if let author, author.showsFace, author.lane > 0 {
            faceFrame = CGRect(x: column.x + (bubbles.edge == nil ? M.marginH : M.faceInset), y: max(top, bottom - author.lane), width: author.lane, height: author.lane)
            bottom = max(bottom, top + author.lane)
        }
        var status: CGRect?
        if showsStatus {
            status = CGRect(x: column.x + M.marginH, y: bottom + M.statusGap, width: inner, height: M.statusHeight)
            bottom += M.statusGap + M.statusHeight
        }
        return MessageLayout(
            size: CGSize(width: max(0, width), height: bottom + margin),
            parts: [], bubble: bubble, text: textFrame, cut: cut, foldControl: foldControl, pictures: pictureFrames, status: status,
            delivery: deliveryFrame, deliveryPill: deliveryPill, cards: cardFrames, artifactCard: artifactFrame, linkCard: linkFrame, name: head?.name, face: faceFrame, mediaBubble: mediaBubble,
            forwarded: head?.forwarded, quote: head?.quote, reactions: reactionsFrame
        )
    }
}

/// Desktop's ResultCard: one thing an agent produced, as a 64-tall card
/// across its container. A 40 chip 12 in carries the kind's glyph, the
/// title (20 tall) over a detail line (18) beside it, and a chevron at the
/// right when it opens.
public struct ResultCardLayout: Equatable, Sendable {
    public static let height: CGFloat = 64
    public static let radius: CGFloat = 8
    public static let chip: CGFloat = 40
    public static let chipRadius: CGFloat = 6
    public static let glyph: CGFloat = 20
    public static let chevron: CGFloat = 20
    public static let padding: CGFloat = 12
    public static let gap: CGFloat = 12
    public static let titleHeight: CGFloat = 20
    public static let detailHeight: CGFloat = 18
    public static let buttonHeight: CGFloat = 28
    public static let buttonPadding: CGFloat = 12

    public var chip: CGRect
    public var glyph: CGRect
    public var title: CGRect
    public var detail: CGRect
    public var chevron: CGRect?
    /// A named action ("Open") in place of the chevron, and its words.
    public var button: CGRect?
    public var buttonLabel: CGRect?

    /// `button`: the width of the words of an action shown in place of the chevron.
    public init(frame: CGRect, opens: Bool, button words: CGFloat? = nil) {
        typealias C = ResultCardLayout
        chip = CGRect(x: frame.minX + C.padding, y: frame.minY + (frame.height - C.chip) / 2, width: C.chip, height: C.chip)
        glyph = CGRect(x: chip.midX - C.glyph / 2, y: chip.midY - C.glyph / 2, width: C.glyph, height: C.glyph)
        let textX = chip.maxX + C.gap
        var right = frame.maxX - C.padding
        if let words {
            let width = words.rounded(.up) + C.buttonPadding * 2
            let box = CGRect(x: right - width, y: frame.minY + (frame.height - C.buttonHeight) / 2, width: width, height: C.buttonHeight)
            button = box
            buttonLabel = box.insetBy(dx: C.buttonPadding, dy: 0)
            right -= width + C.gap
        } else if opens {
            chevron = CGRect(x: right - C.chevron, y: frame.minY + (frame.height - C.chevron) / 2, width: C.chevron, height: C.chevron)
            right -= C.chevron + C.gap
        }
        let top = frame.minY + (frame.height - C.titleHeight - C.detailHeight) / 2
        title = CGRect(x: textX, y: top, width: max(0, right - textX), height: C.titleHeight)
        detail = CGRect(x: textX, y: top + C.titleHeight, width: max(0, right - textX), height: C.detailHeight)
    }
}

/// An artifact's card in a conversation, the Artifacts list's look made
/// big: a 16:9 slot across its top, inside its border (its picture, else
/// its kind's tile and glyph), and its title over its kind under it. Its
/// height follows from its width alone, so it never moves as the artifact
/// is read or its picture comes in.
public struct ArtifactCardLayout: Equatable, Sendable {
    public static let radius: CGFloat = 12
    public static let border: CGFloat = 1
    /// The slot's height over its width.
    public static let slotRatio: CGFloat = 9.0 / 16.0
    public static let glyph: CGFloat = 36
    public static let padding: CGFloat = 12
    public static let titleHeight: CGFloat = 22
    public static let lineGap: CGFloat = 2
    public static let detailHeight: CGFloat = 18

    public var slot: CGRect
    public var glyph: CGRect
    public var title: CGRect
    public var detail: CGRect

    static func slotHeight(width: CGFloat) -> CGFloat {
        (max(0, width - 2 * border) * slotRatio).rounded()
    }

    public static func height(width: CGFloat) -> CGFloat {
        border + slotHeight(width: width) + padding + titleHeight + lineGap + detailHeight + padding
    }

    /// `bordered`: false where the card has no border (`AgentCardLayout`):
    /// its slot reaches the card's edges, and nothing under it moves.
    public init(frame: CGRect, bordered: Bool = true) {
        typealias C = ArtifactCardLayout
        slot = CGRect(x: frame.minX + C.border, y: frame.minY + C.border, width: max(0, frame.width - 2 * C.border), height: C.slotHeight(width: frame.width))
        if !bordered { slot = CGRect(x: frame.minX, y: frame.minY, width: frame.width, height: slot.maxY - frame.minY) }
        glyph = CGRect(x: slot.midX - C.glyph / 2, y: slot.midY - C.glyph / 2, width: C.glyph, height: C.glyph)
        let textWidth = max(0, frame.width - 2 * C.padding)
        title = CGRect(x: frame.minX + C.padding, y: slot.maxY + C.padding, width: textWidth, height: C.titleHeight)
        detail = CGRect(x: title.minX, y: title.maxY + C.lineGap, width: textWidth, height: C.detailHeight)
    }
}
