import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

// The Plugin Store's colours, after the App Store's: a white page, grey pills
// with tinted ink, a black main button, an amber "needs setup".

extension Palette {
    /// The listing's and a page's ground.
    public static let storeGround = ColorToken("#ffffff", "#000000", role: .surface)
    /// A pill's fill (Install, Open) and the tool chips'.
    public static let storePill = ColorToken("#eeeef0", "#2c2c2e", role: .surfaceSelected)
    public static let storePillInk = ColorToken("#007aff", "#0a84ff", role: .textLink)
    /// Configure's pill: amber, as "needs setup" is.
    public static let storeSetupPill = ColorToken("#fff1dc", "#3a2a12")
    public static let storeSetupInk = ColorToken("#b25e00", "#ffb340")
    /// The page's main button.
    public static let storePrimary = ColorToken("#000000", "#ffffff")
    public static let storePrimaryInk = ColorToken("#ffffff", "#000000")
    /// "One step left": its card and glyph.
    public static let storeBanner = ColorToken("#fff6e8", "#2a2112")
    public static let storeSuccess = ColorToken("#248a3d", "#30d158")
    /// Under a group's glyph, and the cards behind "What agents can do".
    public static let storeTile = ColorToken("#f2f2f7", "#1c1c1e", role: .grouppedBackground)
    public static let storeCard = ColorToken("#f6f6f8", "#141416", role: .surfaceHigh)
    /// An icon with no picture yet: the shape it will fill.
    public static let storeIconEmpty = ColorToken("#e5e5ea", "#2c2c2e")
    public static let storeHairline = ColorToken("#d1d1d6", "#38383a", role: .divider)
    /// A featured card's foot, over its picture.
    public static let storeFeaturedBar = ColorToken(light: RGBA(red: 0, green: 0, blue: 0, alpha: 0.28), dark: RGBA(red: 0, green: 0, blue: 0, alpha: 0.4))
}
