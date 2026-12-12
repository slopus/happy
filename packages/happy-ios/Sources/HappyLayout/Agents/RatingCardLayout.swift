import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// A centred card. Its viewport scrolls only when the words outgrow the available height.
public struct RatingCardLayout: Equatable, Sendable {
    public static let art: CGFloat = 146
    public static func width(in safeArea: CGRect) -> CGFloat { min(342, max(0, safeArea.width - 32)) }
    public static func viewport(in safeArea: CGRect, height: CGFloat) -> CGRect {
        let width = width(in: safeArea)
        let visible = min(height, max(0, safeArea.height - 32))
        return CGRect(x: safeArea.midX - width / 2, y: safeArea.midY - visible / 2, width: width, height: visible)
    }

    public static func textWidth(_ width: CGFloat) -> CGFloat { max(0, width - 44) }
    public let gradient: CGRect
    public let sparkles: [CGRect]
    public let boba: CGRect
    public let title: CGRect
    public let no: CGRect
    public let yes: CGRect
    public let size: CGSize

    public init(width: CGFloat, titleHeight: CGFloat, yesHeight: CGFloat, noHeight: CGFloat) {
        let text = Self.textWidth(width)
        gradient = CGRect(x: 0, y: 0, width: width, height: 167)
        boba = CGRect(x: (width - Self.art) / 2, y: 11, width: Self.art, height: Self.art)
        sparkles = [(0.17, 76, 14), (0.28, 38, 9), (0.31, 115, 7), (0.72, 57, 17), (0.84, 91, 8)].map { x, y, side in
            CGRect(x: width * CGFloat(x) - CGFloat(side) / 2, y: CGFloat(y), width: CGFloat(side), height: CGFloat(side))
        }
        title = CGRect(x: 22, y: gradient.maxY, width: text, height: max(32, titleHeight))
        yes = CGRect(x: 22, y: title.maxY + 24, width: text, height: max(54, yesHeight + 20))
        no = CGRect(x: 22, y: yes.maxY, width: text, height: max(63, noHeight + 20))
        size = CGSize(width: width, height: no.maxY)
    }
}
