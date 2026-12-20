import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

// A handbook page: a note over its text where it has unapplied changes or
// was never applied, then the page itself, to the screen's foot.
//
//     ───────────── the bar's foot (`top`)
//     |16| ● note, wrapping ……………………………… |16|      `bannerHeight`
//     ───────────── hairline
//     the page's text, scrolling

public enum HandbookPageMetrics {
    public static let side: CGFloat = 16
    public static let padding: CGFloat = 10
    public static let dot: CGFloat = 8
    public static let dotGap: CGFloat = 8
    public static let textSize: CGFloat = 13
}

public struct HandbookPageLayout: Equatable, Sendable {
    public var banner: CGRect?
    public var dot: CGRect?
    public var text: CGRect?
    public var rule: CGRect?
    public var content: CGRect

    /// `bounds` is the screen's view, `top` the bar's foot in it, `sides`
    /// the safe area's left and right; `note` the note's words measured at
    /// a width (nil for none), `line` one line of it, which the dot is
    /// centred on.
    public init(bounds: CGSize, top: CGFloat, left: CGFloat = 0, right: CGFloat = 0, maxWidth: CGFloat = .greatestFiniteMagnitude,
                hairline: CGFloat, note: Measurable?, line: CGFloat = 0, scale: CGFloat = 1) {
        typealias M = HandbookPageMetrics
        func pixel(_ value: CGFloat) -> CGFloat { (value * max(1, scale)).rounded() / max(1, scale) }
        guard let note else {
            content = CGRect(origin: .zero, size: bounds)
            return
        }
        let band = max(0, bounds.width - left - right)
        let column = min(band, maxWidth)
        let x = left + ((band - column) / 2).rounded(.down) + M.side
        let textX = x + M.dot + M.dotGap
        let textWidth = max(0, x + column - 2 * M.side - textX)
        let size = note.size(fitting: textWidth)
        let height = pixel(size.height + 2 * M.padding)
        banner = CGRect(x: 0, y: top, width: bounds.width, height: height)
        text = CGRect(x: textX, y: top + M.padding, width: textWidth, height: size.height)
        dot = CGRect(x: x, y: pixel(top + M.padding + (min(line, size.height) - M.dot) / 2), width: M.dot, height: M.dot)
        rule = CGRect(x: 0, y: top + height, width: bounds.width, height: hairline)
        content = CGRect(x: 0, y: top + height + hairline, width: bounds.width, height: max(0, bounds.height - top - height - hairline))
    }
}
