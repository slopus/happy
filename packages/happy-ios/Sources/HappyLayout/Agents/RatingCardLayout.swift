import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// The rating link above Settings’ About group. All three labels can wrap.
public struct RatingCardLayout: Equatable, Sendable {
    public static let art: CGFloat = 86
    public static func textWidth(_ width: CGFloat) -> CGFloat { max(0, width - 40) }
    public static func buttonTextWidth(_ width: CGFloat) -> CGFloat { max(0, textWidth(width) - 40) }

    public let boba: CGRect
    public let title: CGRect
    public let detail: CGRect
    public let button: CGRect
    public let size: CGSize

    public init(width: CGFloat, titleHeight: CGFloat, detailHeight: CGFloat, buttonText: CGSize) {
        let text = Self.textWidth(width)
        let buttonWidth = min(text, max(204, buttonText.width + 40))
        boba = CGRect(x: (width - Self.art) / 2, y: 16, width: Self.art, height: Self.art)
        title = CGRect(x: 20, y: boba.maxY + 8, width: text, height: titleHeight)
        detail = CGRect(x: 20, y: title.maxY + 6, width: text, height: detailHeight)
        button = CGRect(x: (width - buttonWidth) / 2, y: detail.maxY + 18, width: buttonWidth, height: max(48, buttonText.height + 24))
        size = CGSize(width: width, height: button.maxY + 22)
    }
}
