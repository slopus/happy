import Foundation

/// The browser screen. The page runs under the header and down to the
/// screen's bottom edge, under the home indicator: WebKit insets its
/// content by the safe area itself, so the frame never depends on the
/// header and nothing moves when it appears. The page is told the header
/// covers its top (`obscured`), so its fixed and sticky bars sit under the
/// header even when it asks for the whole screen (`viewport-fit=cover`);
/// the home indicator covers nothing and stays the page's safe area. The
/// loading bar sits on the header's bottom edge, and the error page covers
/// the page whole.
public struct BrowserLayout: Equatable, Sendable {
    public let web: CGRect
    public let progress: CGRect
    public let failure: CGRect
    /// What of the page the header covers (`WKWebView.obscuredContentInsets`),
    /// and the safe area's sides: without them a page beside controls at its
    /// left is narrowed for them but still starts under them.
    public let obscured: LayoutInsets
    /// An app's page where the screen has a bar: below it, none of it covered.
    public let underBar: CGRect

    public init(size: CGSize, top: CGFloat, sides: LayoutInsets = .zero) {
        let bounds = CGRect(origin: .zero, size: CGSize(width: max(0, size.width), height: max(0, size.height)))
        let top = min(max(0, top), bounds.height)
        web = bounds
        failure = bounds
        underBar = CGRect(x: 0, y: top, width: bounds.width, height: bounds.height - top)
        progress = CGRect(x: 0, y: top, width: bounds.width, height: BrowserMetrics.progressHeight)
        obscured = LayoutInsets(top: top, left: max(0, sides.left), right: max(0, sides.right))
    }

    /// The filled part of a loading bar of `bar`'s size at `value`, from
    /// the leading edge.
    public static func progressFill(bar: CGSize, value: Double) -> CGRect {
        let value = value.isFinite ? min(max(value, 0), 1) : 0
        return CGRect(x: 0, y: 0, width: max(0, bar.width) * CGFloat(value), height: max(0, bar.height))
    }
}

/// Spaces fill the whole window. The page can paint beneath the host's
/// Back button, its actions button at the other end and the viewers' slot
/// inside that, with an inset for content that needs to stay clear of them.
public struct SpacePageLayout: Equatable, Sendable {
    public let back: CGRect
    /// Share… and Share Link…, at the trailing end, level with Back.
    public let actions: CGRect
    /// Who else has the Space open, just inside the actions, centred on
    /// their line.
    public let viewers: CGRect
    public let insets: LayoutInsets

    public init(width: CGFloat, safe: LayoutInsets, rightToLeft: Bool) {
        func positive(_ n: CGFloat) -> CGFloat { n.isFinite ? max(0, n) : 0 }
        let left = positive(safe.left), right = positive(safe.right)
        let size: CGFloat = 44, margin: CGFloat = 8, side: CGFloat = 16
        let x = rightToLeft ? width - right - side - size : left + side
        back = CGRect(x: positive(x), y: positive(safe.top) + margin, width: size, height: size)
        let actionsX = rightToLeft ? left + side : width - right - side - size
        actions = CGRect(x: positive(actionsX), y: back.minY, width: size, height: size)
        let slot = CGSize(width: ViewersSlotLayout.Metrics.width, height: ViewersSlotLayout.Metrics.height)
        let viewersX = rightToLeft ? actions.maxX + margin : actions.minX - margin - slot.width
        viewers = CGRect(x: viewersX, y: back.midY - slot.height / 2, width: slot.width, height: slot.height)
        insets = LayoutInsets(top: back.maxY + margin, left: left, bottom: positive(safe.bottom), right: right)
    }
}

/// The error page's glyph, title, words and button, one under another,
/// centred across and a little above the middle of the area the header
/// and the home indicator leave. A block taller than that area starts at
/// its top.
public struct BrowserFailureLayout: Equatable, Sendable {
    public let icon: CGRect
    public let title: CGRect
    public let message: CGRect
    public let button: CGRect

    /// The width the title and message are measured at.
    public static func textWidth(size: CGSize, insets: LayoutInsets) -> CGFloat {
        let free = size.width - insets.left - insets.right - BrowserMetrics.failureMargin * 2
        return max(0, min(BrowserMetrics.failureTextWidth, free))
    }

    public init(size: CGSize, insets: LayoutInsets, title: Measurable, message: Measurable, button: CGSize) {
        let width = Self.textWidth(size: size, insets: insets)
        let titleSize = title.size(fitting: width)
        let messageSize = message.size(fitting: width)
        let iconSide = BrowserMetrics.failureIcon
        let height = iconSide + BrowserMetrics.failureIconToTitle + titleSize.height
            + (messageSize.height > 0 ? BrowserMetrics.failureTitleToMessage + messageSize.height : 0)
            + BrowserMetrics.failureMessageToButton + button.height
        let freeTop = insets.top
        let freeHeight = max(0, size.height - insets.top - insets.bottom)
        let centred = freeTop + (freeHeight - height) / 2 - BrowserMetrics.failureLift
        let top = max(freeTop, centred)
        let midX = insets.left + (size.width - insets.left - insets.right) / 2

        icon = CGRect(x: midX - iconSide / 2, y: top, width: iconSide, height: iconSide)
        self.title = CGRect(x: midX - width / 2, y: icon.maxY + BrowserMetrics.failureIconToTitle, width: width, height: titleSize.height)
        let messageTop = self.title.maxY + (messageSize.height > 0 ? BrowserMetrics.failureTitleToMessage : 0)
        self.message = CGRect(x: midX - width / 2, y: messageTop, width: width, height: messageSize.height)
        let buttonWidth = min(button.width, width)
        self.button = CGRect(x: midX - buttonWidth / 2, y: self.message.maxY + BrowserMetrics.failureMessageToButton, width: buttonWidth, height: button.height)
    }
}

/// A page waiting for its connection: the spinner where a loading
/// artifact's stands (`ArtifactMediaLayout.spinner`), so nothing moves as
/// the words come under it.
public struct ConnectionWaitLayout: Equatable, Sendable {
    public static let gap: CGFloat = 12

    public let spinner: CGRect
    public let text: CGRect

    public init(size: CGSize, insets: LayoutInsets, text: Measurable) {
        let width = BrowserFailureLayout.textWidth(size: size, insets: insets)
        spinner = ArtifactMediaLayout.spinner(size: size, safeArea: insets)
        self.text = CGRect(x: (spinner.midX - width / 2).rounded(), y: spinner.maxY + Self.gap, width: width, height: text.size(fitting: width).height)
    }
}
