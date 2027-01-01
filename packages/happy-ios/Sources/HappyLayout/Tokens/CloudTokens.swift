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
    /// Onboarding's AI step draws its providers' marks on white tiles in
    /// both themes, so their ink is black in both; Claude's is Anthropic's
    /// orange (`AssistantMark`).
    public static let assistantInk = ColorToken("#000000")
    public static let assistantClaude = ColorToken("#D97757")
    /// The "Last used" badge on the last sign-in's pill: the gradient's
    /// text as its fill, the words in the pill's colour.
    public static let cloudBadge = ColorToken("#14112E", "#FFFFFF")
    public static let cloudBadgeInk = ColorToken("#FFFFFF", "#14112E")

    /// The waitlist's name check, quiet on the gradient's own palette (no
    /// bright green or red): a free handle in its deep violet, one that
    /// isn't in a muted rose. Android's.
    public static let cloudWaitlistGood = ColorToken("#5B21B6", "#C4B5FD")
    public static let cloudWaitlistBad = ColorToken("#9F3A5C", "#F0A3BC")

    public static let cloud: [ColorToken] = [
        cloudPill, cloudPillLine, cloudApplePill, cloudApplePillPressed, cloudAppleInk, googleBlue, googleGreen, googleYellow, googleRed,
        assistantInk, assistantClaude, cloudBadge, cloudBadgeInk, cloudWaitlistGood, cloudWaitlistBad,
    ]
}

extension TextStyles {
    /// The "Last used" badge's words.
    public static let cloudBadge = TextStyle(.semiBold, size: 12, lineHeight: 16)
    /// The waitlist's sign-off beside Kirill's picture.
    public static let cloudWaitlistNote = TextStyle(.regular, size: 15, lineHeight: 20, maxScale: CloudStageLayout.Metrics.bodyMaxScale)
    /// What the name check says under the handle, and the joined line
    /// over Email me.
    public static let cloudWaitlistStatus = TextStyle(.regular, size: 14, lineHeight: 18, maxScale: CloudStageLayout.Metrics.bodyMaxScale)
    /// Email me's words, and "Secured" at the joined field's end.
    public static let cloudWaitlistButton = TextStyle(.semiBold, size: 15, lineHeight: 20, maxScale: CloudStageLayout.Metrics.bodyMaxScale)
}
