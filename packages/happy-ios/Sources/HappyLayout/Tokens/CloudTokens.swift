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
    /// Sign in with Apple's pill, by Apple's rules for a custom button
    /// (a white fill, the logo and words black): white on both skies, with
    /// the pills' border, pressed too.
    public static let cloudApplePill = ColorToken("#FFFFFF")
    public static let cloudAppleInk = ColorToken("#000000")
    /// The "G"'s four colours, the same on both themes.
    public static let googleBlue = ColorToken("#4285F4")
    public static let googleGreen = ColorToken("#34A853")
    public static let googleYellow = ColorToken("#FBBC05")
    public static let googleRed = ColorToken("#EA4335")
    /// The "Last used" badge on the last sign-in's pill: the gradient's
    /// text as its fill, the words in the pill's colour.
    public static let cloudBadge = ColorToken("#14112E", "#FFFFFF")
    public static let cloudBadgeInk = ColorToken("#FFFFFF", "#14112E")
    /// The Connect choice's Happy Cloud, filled as a RoundButton is
    /// (`roundButtonFill`): its line in the button's words at 80%, and its
    /// Beta tag a tint of them.
    public static let connectChoiceFilledSubtitle = ColorToken("#FFFFFFCC", "#111111CC")
    public static let connectChoiceTag = ColorToken("#FFFFFF33", "#1111111F")

    public static let cloud: [ColorToken] = [
        cloudPill, cloudPillLine, cloudPillPressed, cloudPillLinePressed, cloudApplePill, cloudAppleInk, googleBlue, googleGreen, googleYellow, googleRed,
        cloudBadge, cloudBadgeInk, connectChoiceFilledSubtitle, connectChoiceTag,
    ]
}

extension TextStyles {
    /// The "Last used" badge's words.
    public static let cloudBadge = TextStyle(.semiBold, size: 12, lineHeight: 16)
    /// The last sign-in's email under the welcome's buttons, beside Forget.
    public static let cloudRemembered = TextStyle(.regular, size: 15, lineHeight: 20)
    /// The Connect choice's ways: the name as a sign-in pill's words, the
    /// line under it as the remembered email.
    public static let connectChoiceTitle = cloudProviderButton
    public static let connectChoiceSubtitle = cloudRemembered
}
