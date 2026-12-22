#if canImport(CoreGraphics)
import CoreGraphics
#endif
import Foundation

/// One 3D model on its own screen (desktop's `ModelViewer`): the stage it is
/// drawn on fills the screen, under the header and the tool bar, so it turns
/// in the whole of it; the tool bar (its pickers, the turntable and the
/// circling lights, Reset view) is a glass bar across the foot over the safe
/// area, with the model's size stated just above its leading end; a notice
/// (opening, failed, no preview) stands in the middle of what is left.
public struct ModelViewerLayout: Equatable, Sendable {
    public enum Metrics {
        public static let barHeight: CGFloat = 52
        public static let barInset: CGFloat = 12
        public static let barRadius: CGFloat = 26
        public static let statsGap: CGFloat = 8
        public static let noticePadding: CGFloat = 24
        public static let maxBarWidth: CGFloat = 520
        public static let button: CGFloat = 44
        public static let barPadding: CGFloat = 4
        public static let statsPaddingH: CGFloat = 10
        public static let statsPaddingV: CGFloat = 5
    }

    public var stage: CGRect
    public var bar: CGRect
    /// The bar's buttons, in the bar's own coordinates: each in the middle
    /// of an equal share of it.
    public var buttons: [CGRect]
    /// The pill the model's size is stated in, and its words in the pill.
    public var stats: CGRect
    public var statsText: CGRect
    public var notice: CGRect

    /// `stats` is the measured size of the model's size's words; `notice`
    /// measures the notice at the width between its padding.
    public init(size: CGSize, safeArea: LayoutInsets, buttons count: Int, stats: CGSize, notice: (CGFloat) -> CGSize) {
        typealias M = Metrics
        stage = CGRect(origin: .zero, size: size)
        let room = max(0, size.width - safeArea.horizontal - 2 * M.barInset)
        let width = min(room, M.maxBarWidth)
        let barY = size.height - max(safeArea.bottom, M.barInset) - M.barHeight
        bar = CGRect(x: safeArea.left + M.barInset + ((room - width) / 2).rounded(), y: barY, width: width, height: M.barHeight)
        let share = count > 0 ? max(0, width - 2 * M.barPadding) / CGFloat(count) : 0
        let side = min(M.button, share)
        buttons = (0..<max(0, count)).map { index in
            CGRect(x: (M.barPadding + share * CGFloat(index) + (share - side) / 2).rounded(), y: ((M.barHeight - side) / 2).rounded(), width: side, height: side)
        }
        let textWidth = min(stats.width, max(0, width - 2 * M.barInset - 2 * M.statsPaddingH))
        let pill = CGSize(width: textWidth + 2 * M.statsPaddingH, height: stats.height + 2 * M.statsPaddingV)
        self.stats = CGRect(x: bar.minX + M.barInset, y: bar.minY - M.statsGap - pill.height, width: pill.width, height: pill.height)
        statsText = CGRect(x: M.statsPaddingH, y: M.statsPaddingV, width: textWidth, height: stats.height)
        let noticeWidth = max(0, size.width - safeArea.horizontal - 2 * M.noticePadding)
        let measured = notice(noticeWidth)
        let top = safeArea.top
        let bottom = bar.minY
        self.notice = CGRect(
            x: safeArea.left + M.noticePadding + ((noticeWidth - min(measured.width, noticeWidth)) / 2).rounded(),
            y: (top + max(0, bottom - top - measured.height) / 2).rounded(),
            width: min(measured.width, noticeWidth), height: measured.height
        )
    }
}
