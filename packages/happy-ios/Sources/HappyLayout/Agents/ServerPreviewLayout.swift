import Foundation

/// The preview button lives on the same leading edge as agent messages.
public struct ServerPreviewLayout: Equatable, Sendable {
    public let size: CGSize
    public let button: CGRect
    public let glyph: CGRect
    public let label: CGRect

    public init(width: CGFloat, maxContentWidth: CGFloat, text: CGSize) {
        let column = ChatColumn(rowWidth: width, maxContentWidth: maxContentWidth)
        let inset = MessageLayout.Metrics.marginH
        let available = max(0, column.width - 2 * inset)
        let height = max(44, ceil(text.height) + 16)
        let x = column.x + inset
        button = CGRect(x: x, y: 4, width: min(available, 54 + ceil(text.width)), height: height)
        glyph = CGRect(x: x + 14, y: button.midY - 8, width: 16, height: 16)
        label = CGRect(x: glyph.maxX + 8, y: button.midY - text.height / 2, width: max(0, button.width - 54), height: text.height)
        size = CGSize(width: width, height: height + 8)
    }
}
