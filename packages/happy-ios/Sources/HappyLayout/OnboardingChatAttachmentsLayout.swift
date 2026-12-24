import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The onboarding chat's v2 pieces (onboarding-chat-v2-spec.md): what an
/// agent's message attaches, under its words, and options that are ticked
/// several at a time or carry a picture.
///
///     agent bubble
///      6
///     ┌ picture ┐ ┌ picture ┐     pictures, recordings and YouTube's players in one flow, as a message's photos (`MediaFlow.message`)
///      8
///     [🔗 Terms of use      ]     a row for each link or file, 6 apart
///     [   happy.engineering ]
///
///     ┌───────── glass ─────────┐ options with a picture: square tiles, the label under each
///     │ [pic]   [pic]   [pic]   │
///     │ Calm    Bold    Warm    │
///     └─────────────────────────┘
///      8
///     (Try again) (Skip)          the plain ones, pills as always
///      12
///     (        Continue       )   where several are ticked
extension OnboardingChatLayout {
    public enum Attachment {
        /// Between the pictures' flow and the rows under it.
        public static let gap: CGFloat = 8
        /// A link's or file's row: its chip, its title over its host.
        public static let row: CGFloat = 56
        public static let rowGap: CGFloat = 6
        public static let chip: CGFloat = 32
        public static let inset: CGFloat = 12
        public static let chipGap: CGFloat = 10
        public static let title: CGFloat = 20
        public static let host: CGFloat = 16
        /// A recording's shape before its first frame says otherwise.
        public static let videoRatio: CGFloat = 16 / 9
        /// YouTube's embedded player: 16:9 whatever the video (it letterboxes
        /// its own), as wide as a recording's tile, so the thumbnail that
        /// stands in for it until it loads is the same box.
        public static let youTube = MediaFlow.Image(width: 1280, height: 720)
    }

    /// What an agent's message attaches, as one block `width` wide from its
    /// origin: `visuals` (its pictures and recordings, in order) in one flow
    /// as a message's photos are drawn, then `links` rows (its links and
    /// files), each across the block.
    public static func attachments(visuals: [MediaFlow.Image], links: Int, width: CGFloat) -> (size: CGSize, media: [CGRect], links: [CGRect]) {
        typealias A = Attachment
        var media: [CGRect] = []
        var y: CGFloat = 0
        if !visuals.isEmpty {
            let measure = min(width, MediaFlow.messageMaxWidth)
            let placed = MediaFlow.geometry(MediaFlow.justifiedPlan(visuals, limits: MediaFlow.message), measure: measure)
            media = visuals.indices.map { index in placed.frames[index].map(Self.pixelled) ?? .zero }
            y = placed.height.rounded(.up)
        }
        var rows: [CGRect] = []
        for index in 0..<max(0, links) {
            y += index == 0 ? (visuals.isEmpty ? 0 : A.gap) : A.rowGap
            rows.append(CGRect(x: 0, y: y, width: width, height: A.row))
            y += A.row
        }
        return (CGSize(width: width, height: y), media, rows)
    }

    /// Inside a link's row of `size`: its chip, its title and its host.
    public static func linkRow(_ size: CGSize) -> (chip: CGRect, title: CGRect, host: CGRect) {
        typealias A = Attachment
        let chip = CGRect(x: A.inset, y: ((size.height - A.chip) / 2).rounded(), width: A.chip, height: A.chip)
        let x = chip.maxX + A.chipGap
        let w = max(0, size.width - x - A.inset)
        let top = ((size.height - A.title - A.host) / 2).rounded()
        return (chip, CGRect(x: x, y: top, width: w, height: A.title), CGRect(x: x, y: top + A.title, width: w, height: A.host))
    }

    static func pixelled(_ rect: CGRect) -> CGRect {
        CGRect(x: rect.minX.rounded(), y: rect.minY.rounded(), width: rect.width.rounded(), height: rect.height.rounded())
    }

    public enum Choice {
        /// The widest a picture's tile is drawn.
        public static let tile: CGFloat = 96
        /// Between tiles, across and down.
        public static let gap: CGFloat = 10
        /// Under the tiles' glass, before the pills; before Continue.
        public static let pillsGap: CGFloat = 8
        /// A ticked tile's tick, in its picture's corner.
        public static let tick: CGFloat = 24
        public static let tickInset: CGFloat = 6
    }

    /// The options the agent waits on, as one block `width` wide from its
    /// origin: those with a picture (`tiles` of them) as square tiles on one
    /// glass ground, at most three across (four go two by two), each the
    /// picture with its label under it, as the theme picker's looks are;
    /// then the plain ones (`pills`, their labels' sizes) as pills that wrap;
    /// then, where several are ticked (`multiple`), Continue across the block.
    public static func choices(tiles: Int, pills: [CGSize], multiple: Bool, width: CGFloat)
        -> (size: CGSize, ground: CGRect?, cells: [CGRect], pictures: [CGRect], names: [CGRect], pills: [CGRect], confirm: CGRect?) {
        typealias T = Metrics.Theme
        typealias C = Choice
        var y: CGFloat = 0
        var ground: CGRect?
        var cells: [CGRect] = [], pictures: [CGRect] = [], names: [CGRect] = []
        if tiles > 0 {
            let columns = tiles <= 3 ? tiles : tiles == 4 ? 2 : 3
            let inner = max(0, width - 2 * T.padding)
            let cell = ((inner - CGFloat(columns - 1) * C.gap) / CGFloat(columns)).rounded(.down)
            let side = min(C.tile, cell)
            let height = side + T.nameGap + T.name
            let rows = (tiles + columns - 1) / columns
            for index in 0..<tiles {
                let row = index / columns, column = index % columns
                // A short last row is centred, as the rows over it are.
                let inRow = row == rows - 1 ? tiles - row * columns : columns
                let used = CGFloat(inRow) * cell + CGFloat(inRow - 1) * C.gap
                let x0 = T.padding + ((inner - used) / 2).rounded(.down)
                let frame = CGRect(x: x0 + CGFloat(column) * (cell + C.gap), y: T.padding + CGFloat(row) * (height + C.gap), width: cell, height: height)
                cells.append(frame)
                pictures.append(CGRect(x: (frame.midX - side / 2).rounded(), y: frame.minY, width: side, height: side))
                names.append(CGRect(x: frame.minX, y: frame.minY + side + T.nameGap, width: cell, height: T.name))
            }
            let bottom = (cells.map(\.maxY).max() ?? T.padding) + T.padding
            ground = CGRect(x: 0, y: 0, width: width, height: bottom)
            y = bottom
        }
        var pillFrames: [CGRect] = []
        if !pills.isEmpty {
            if ground != nil { y += C.pillsGap }
            let placed = inlineOptions(pills, width: width)
            pillFrames = placed.frames.map { $0.offsetBy(dx: 0, dy: y) }
            y += placed.size.height
        }
        var confirm: CGRect?
        if multiple {
            if y > 0 { y += T.pickGap }
            confirm = CGRect(x: 0, y: y, width: width, height: Metrics.optionHeight)
            y += Metrics.optionHeight
        }
        return (CGSize(width: width, height: y), ground, cells, pictures, names, pillFrames, confirm)
    }

    /// A ticked tile's tick, in the top right of its `picture`.
    public static func tick(in picture: CGRect) -> CGRect {
        CGRect(x: picture.maxX - Choice.tickInset - Choice.tick, y: picture.minY + Choice.tickInset, width: Choice.tick, height: Choice.tick)
    }
}
