import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// Rows of a plugin's page that open a page of their own (its Policies),
/// inside the page's margins with a hairline between two:
///
///     |20| title ………………………………………………………… › |20|
public struct PluginLinksLayout: Equatable, Sendable {
    public enum Metrics {
        public static let margin = PluginPageLayout.Metrics.margin
        public static let row: CGFloat = 48
        public static let padding: CGFloat = 12
        public static let chevron: CGFloat = 14
        public static let gap: CGFloat = 8
    }

    public struct Row: Equatable, Sendable {
        /// The page's whole width, for the finger; the rest is in its space.
        public var frame: CGRect
        public var title: CGRect
        public var chevron: CGRect
        public var separator: CGRect?
    }

    public var rows: [Row]
    public var height: CGFloat

    public init(width: CGFloat, titles: [Measurable], hairline: CGFloat) {
        typealias M = Metrics
        let width = max(0, width)
        let right = max(M.margin, width - M.margin)
        let titleWidth = max(0, right - M.chevron - M.gap - M.margin)
        var y: CGFloat = 0
        rows = titles.enumerated().map { index, title in
            let text = title.height(fitting: titleWidth)
            let height = max(M.row, text + 2 * M.padding)
            defer { y += height }
            return Row(frame: CGRect(x: 0, y: y, width: width, height: height),
                       title: CGRect(x: M.margin, y: (height - text) / 2, width: titleWidth, height: text),
                       chevron: CGRect(x: right - M.chevron, y: (height - M.chevron) / 2, width: M.chevron, height: M.chevron),
                       separator: index == titles.count - 1 ? nil : CGRect(x: M.margin, y: height - hairline, width: right - M.margin, height: hairline))
        }
        height = y
    }
}
