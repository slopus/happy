import Foundation

/// The personal browser's screen: the computer's Chrome, drawn from its
/// frames in the area between the header and the toolbar, or the keyboard
/// when that is higher. The frame shows a page of the frame header's
/// `viewportWidth` × `viewportHeight` CSS pixels, scaled to fit that area
/// whole and centred: exactly the area while this phone drives the page
/// (its viewport is the area), letterboxed while a computer with another
/// shape does. Touches map back by the same rectangle. The note about who
/// is in control floats at the area's top, over the picture's letterbox,
/// and the state page (starting, stopped, in a window) covers the area.
public struct PersonalBrowserLayout: Equatable, Sendable {
    /// Where the browser is drawn: what the header, the toolbar, the
    /// keyboard and the screen's rounded sides leave.
    public let area: CGRect
    /// The frame's picture, the page fitted into `area`.
    public let page: CGRect
    public let banner: CGRect
    public let state: CGRect
    /// The keyboard's hidden field: a point at the picture's corner, so
    /// VoiceOver finds it where typing goes.
    public let keyInput: CGRect

    /// `insets` are the header's bottom, the toolbar's or the keyboard's
    /// top from the bottom, and the safe area's sides. `pageSize` is the
    /// last frame's page in CSS pixels, nil before one. `banner` is the
    /// note's measured size, nil while there is none.
    public init(size: CGSize, insets: LayoutInsets, pageSize: CGSize?, banner: CGSize?) {
        let width = max(0, size.width - insets.left - insets.right)
        let top = min(max(0, insets.top), max(0, size.height))
        let height = max(0, size.height - top - max(0, insets.bottom))
        area = CGRect(x: insets.left, y: top, width: width, height: height)
        page = Self.fit(pageSize, in: area)
        state = area
        keyInput = CGRect(x: page.minX, y: page.minY, width: 1, height: 1)
        if let banner {
            let margin = PersonalBrowserMetrics.bannerMargin
            let bannerWidth = min(banner.width, max(0, area.width - margin * 2))
            self.banner = CGRect(x: area.midX - bannerWidth / 2, y: area.minY + margin, width: bannerWidth, height: banner.height)
        } else {
            self.banner = CGRect(x: area.midX, y: area.minY, width: 0, height: 0)
        }
    }

    /// The address field's width in a header `bar` wide: the bar less the
    /// back button's room on both sides, so it stays centred.
    public static func addressWidth(bar: CGFloat) -> CGFloat {
        max(0, bar - PersonalBrowserMetrics.addressSideRoom * 2)
    }

    /// The widest the note may be, to measure it at.
    public var bannerRoom: CGFloat { max(0, area.width - PersonalBrowserMetrics.bannerMargin * 2) }

    /// `content` scaled to fit `area` whole, centred; `area` itself when
    /// there's nothing to fit.
    static func fit(_ content: CGSize?, in area: CGRect) -> CGRect {
        guard let content, content.width > 0, content.height > 0, area.width > 0, area.height > 0 else { return area }
        // The side that binds takes the area's length exactly.
        let fitted = area.width * content.height <= area.height * content.width
            ? CGSize(width: area.width, height: content.height * area.width / content.width)
            : CGSize(width: content.width * area.height / content.height, height: area.height)
        return CGRect(x: area.minX + (area.width - fitted.width) / 2, y: area.minY + (area.height - fitted.height) / 2,
                      width: fitted.width, height: fitted.height)
    }

    /// The viewport this phone reports for `area`: its size in whole
    /// points, within what the daemon takes (100–7680 by 100–4320, scale
    /// 0.5–4). Nil before the area has any size.
    public static func viewport(area: CGSize, scale: CGFloat) -> (width: Int, height: Int, scale: Double)? {
        guard area.width >= 1, area.height >= 1, scale > 0 else { return nil }
        let width = min(max(Int(area.width.rounded(.down)), 100), 7680)
        let height = min(max(Int(area.height.rounded(.down)), 100), 4320)
        return (width, height, Double(min(max(scale, 0.5), 4)))
    }

    /// A touch on the picture as the daemon's frame coordinates: 0 to 1
    /// across the last frame. Nil outside the picture, unless `clamped`,
    /// which holds a drag that left it to its edge.
    public static func framePoint(_ point: CGPoint, page: CGRect, clamped: Bool = false) -> (x: Double, y: Double)? {
        guard page.width > 0, page.height > 0 else { return nil }
        let x = Double((point.x - page.minX) / page.width)
        let y = Double((point.y - page.minY) / page.height)
        if clamped { return (min(max(x, 0), 1), min(max(y, 0), 1)) }
        guard (0...1).contains(x), (0...1).contains(y) else { return nil }
        return (x, y)
    }

    /// A finger's travel on the picture as a scroll in CSS pixels: the
    /// other way, as content follows the finger.
    public static func scrollDelta(_ translation: CGPoint, page: CGRect, pageSize: CGSize) -> (x: Double, y: Double) {
        guard page.width > 0, page.height > 0 else { return (0, 0) }
        return (Double(-translation.x * pageSize.width / page.width), Double(-translation.y * pageSize.height / page.height))
    }
}

/// The note over the picture: its words, and a button after them when it
/// has one, in a capsule as wide as they need, up to `maxWidth`.
public struct PersonalBrowserBannerLayout: Equatable, Sendable {
    public let size: CGSize
    public let text: CGRect
    public let button: CGRect

    public init(maxWidth: CGFloat, text: Measurable, button: CGSize?) {
        let padding = PersonalBrowserMetrics.bannerPadding
        let gap = button == nil ? 0 : PersonalBrowserMetrics.bannerGap
        let buttonSize = button ?? .zero
        let textWidth = max(0, maxWidth - padding * 2 - gap - buttonSize.width)
        let measured = text.size(fitting: textWidth)
        let textSize = CGSize(width: min(measured.width, textWidth), height: measured.height)
        let height = max(PersonalBrowserMetrics.bannerHeight, textSize.height + PersonalBrowserMetrics.bannerTextInset * 2, buttonSize.height)
        size = CGSize(width: padding * 2 + textSize.width + gap + buttonSize.width, height: height)
        self.text = CGRect(x: padding, y: (height - textSize.height) / 2, width: textSize.width, height: textSize.height)
        self.button = CGRect(x: self.text.maxX + gap, y: (height - buttonSize.height) / 2, width: buttonSize.width, height: buttonSize.height)
    }
}

/// The page keeps scrolling after a fling, slowing as a scroll view does
/// at its normal rate, until it is slower than `stop` points a second.
/// Sent as scrolls, since the page is the computer's and only it moves.
public struct PersonalBrowserMomentum: Equatable, Sendable {
    /// Points a second, the finger's direction.
    public private(set) var velocity: CGPoint
    /// What is left of the velocity after a millisecond
    /// (`UIScrollView.DecelerationRate.normal`).
    public static let rate: Double = 0.998
    public static let stop: CGFloat = 30

    public init(velocity: CGPoint) { self.velocity = velocity }

    public var moving: Bool { hypot(velocity.x, velocity.y) >= Self.stop }

    /// The finger's travel `elapsed` seconds more add, the velocity decayed
    /// over them; nil once it has stopped.
    public mutating func step(_ elapsed: Double) -> CGPoint? {
        guard moving, elapsed > 0 else { return nil }
        let decay = pow(Self.rate, elapsed * 1000)
        // ∫ v·rateᵗ dt over the step, t in milliseconds, in seconds.
        let travel = CGFloat((decay - 1) / log(Self.rate) / 1000)
        let moved = CGPoint(x: velocity.x * travel, y: velocity.y * travel)
        velocity = CGPoint(x: velocity.x * CGFloat(decay), y: velocity.y * CGFloat(decay))
        return moved
    }
}
