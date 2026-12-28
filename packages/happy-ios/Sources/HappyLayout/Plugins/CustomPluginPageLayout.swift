import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The page of a plugin made on the server, inside a plugin page's margins:
///
///     |20| icon |16| name, centred on it …… |20|
///     |20| a paragraph each ……………………………………… |20|
///     the links (`PluginLinksLayout`), the page's whole width
public struct CustomPluginPageLayout: Equatable, Sendable {
    public enum Metrics {
        /// Between two paragraphs, and from the head to the first.
        public static let gap: CGFloat = 16
        public static let linksGap: CGFloat = 20
        public static let bottom: CGFloat = 24
    }

    public var icon: CGRect
    public var title: CGRect
    public var paragraphs: [CGRect]
    public var links: CGRect
    public var contentHeight: CGFloat

    public init(width: CGFloat, title: Measurable, paragraphs: [Measurable], linksHeight: CGFloat) {
        typealias M = Metrics
        typealias H = PluginHeaderLayout.Metrics
        let width = max(0, width)
        let inner = max(0, width - 2 * H.margin)
        let textX = H.margin + H.icon + H.gap
        let textWidth = max(0, width - H.margin - textX)
        let titleHeight = title.height(fitting: textWidth)
        // A name taller than the icon sets the head's height.
        let head = max(H.icon, titleHeight)
        icon = CGRect(x: H.margin, y: H.top + (head - H.icon) / 2, width: H.icon, height: H.icon)
        self.title = CGRect(x: textX, y: H.top + (head - titleHeight) / 2, width: textWidth, height: titleHeight)
        var y = H.top + head
        self.paragraphs = paragraphs.map { paragraph in
            let frame = CGRect(x: H.margin, y: y + M.gap, width: inner, height: paragraph.height(fitting: inner))
            y = frame.maxY
            return frame
        }
        links = CGRect(x: 0, y: y + M.linksGap, width: width, height: linksHeight)
        contentHeight = links.maxY + M.bottom
    }
}
