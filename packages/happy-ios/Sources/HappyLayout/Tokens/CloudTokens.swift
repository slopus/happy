import Foundation

// Happy Cloud's welcome: its four sign-in buttons are the first screen's
// two styles (Apple's filled as Start, the rest Scan QR code's glass); the
// accounts service's pill colours (`choose` in happy-accounts' pages.rs,
// `--pill*`) are the first screen's toggle's track.

extension Palette {
    /// White at 80% on the light gradient, #18152C at 82% on the dark.
    public static let cloudPill = ColorToken("#FFFFFFCC", "#18152CD1")
    /// Its 1 border: the ink at 18%, white at 20%.
    public static let cloudPillLine = ColorToken("#14112E2E", "#FFFFFF33")
    /// Sign in with Apple's pill, by Apple's rules for a custom button (a
    /// black fill with white logo and words, or a white with black), in
    /// Start's two: black on the light sky, white on the dark.
    public static let cloudApplePill = ColorToken("#000000", "#FFFFFF")
    public static let cloudApplePillPressed = ColorToken("#333333", "#E5E5E5")
    public static let cloudAppleInk = ColorToken("#FFFFFF", "#000000")
    /// The "G"'s four colours, the same on both themes.
    public static let googleBlue = ColorToken("#4285F4")
    public static let googleGreen = ColorToken("#34A853")
    public static let googleYellow = ColorToken("#FBBC05")
    public static let googleRed = ColorToken("#EA4335")
    /// The "Last used" badge on the last sign-in's pill: the gradient's
    /// text as its fill, the words in the pill's colour.
    public static let cloudBadge = ColorToken("#14112E", "#FFFFFF")
    public static let cloudBadgeInk = ColorToken("#FFFFFF", "#14112E")

    public static let cloud: [ColorToken] = [
        cloudPill, cloudPillLine, cloudApplePill, cloudApplePillPressed, cloudAppleInk, googleBlue, googleGreen, googleYellow, googleRed,
        cloudBadge, cloudBadgeInk,
    ]
}

extension TextStyles {
    /// The "Last used" badge's words.
    public static let cloudBadge = TextStyle(.semiBold, size: 12, lineHeight: 16)
    /// The last sign-in's email under the welcome's buttons, beside Forget.
    public static let cloudRemembered = TextStyle(.regular, size: 15, lineHeight: 20)
}
