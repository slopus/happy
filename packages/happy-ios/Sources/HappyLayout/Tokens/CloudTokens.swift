import Foundation

// Happy Cloud's welcome: its four sign-in buttons are the accounts
// service's pills (`choose` in happy-accounts' pages.rs, `--pill*`), one
// look for all of them on the gradient, the words in `startText`.

extension Palette {
    /// White at 80% on the light gradient, #18152C at 82% on the dark.
    public static let cloudPill = ColorToken("#FFFFFFCC", "#18152CD1")
    /// Its 1 border: the ink at 18%, white at 20%.
    public static let cloudPillLine = ColorToken("#14112E2E", "#FFFFFF33")
    /// Pressed, the web's hover.
    public static let cloudPillPressed = ColorToken("#FFFFFF", "#2C284AEB")
    public static let cloudPillLinePressed = ColorToken("#14112E66", "#FFFFFF70")
    /// Sign in with Apple's pill, by Apple's rules for a custom button: a
    /// black or white fill, the logo and words the other, with the pills'
    /// border, which on the dark sky keeps the black one in sight.
    public static let cloudApplePill = ColorToken("#FFFFFF", "#000000")
    public static let cloudAppleInk = ColorToken("#000000", "#FFFFFF")
    /// The "G"'s four colours, the same on both themes.
    public static let googleBlue = ColorToken("#4285F4")
    public static let googleGreen = ColorToken("#34A853")
    public static let googleYellow = ColorToken("#FBBC05")
    public static let googleRed = ColorToken("#EA4335")

    public static let cloud: [ColorToken] = [
        cloudPill, cloudPillLine, cloudPillPressed, cloudPillLinePressed, cloudApplePill, cloudAppleInk, googleBlue, googleGreen, googleYellow, googleRed,
    ]
}
