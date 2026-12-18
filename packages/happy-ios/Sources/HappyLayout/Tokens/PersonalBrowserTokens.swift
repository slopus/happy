import Foundation

/// The personal browser's sizes.
public enum PersonalBrowserMetrics {
    /// The note's distance from the area's top and sides.
    public static let bannerMargin: CGFloat = 8
    /// The note's least height: one line and its button.
    public static let bannerHeight: CGFloat = 44
    /// Between the note's capsule and its words, across.
    public static let bannerPadding: CGFloat = 16
    /// Above and below the note's words when they wrap.
    public static let bannerTextInset: CGFloat = 10
    /// Between the words and the button.
    public static let bannerGap: CGFloat = 12
    /// The address field's height in the header.
    public static let addressHeight: CGFloat = 36
    public static let addressRadius: CGFloat = 18
    /// Before the address, when it runs from the leading edge.
    public static let addressInset: CGFloat = 12
    /// The back button and its margins, kept clear at each end of the bar.
    public static let addressSideRoom: CGFloat = 68
}

extension TextStyles {
    /// The note over the picture: "MacBook is in control".
    public static let personalBrowserBanner = TextStyle(.regular, size: 15, lineHeight: 20, letterSpacing: -0.24)
}

extension Palette {
    /// Around the letterboxed picture: the page's own white reads as the
    /// page, this as the phone.
    public static let personalBrowserGround = ColorToken("#E5E5EA", "#1C1C1E")
}
