import Foundation

// The first screen (StartViewController, Android's ui/start): words straight
// on the Grain Gradient, in its palette.

extension Palette {
    /// The gradient's text: #14112E over the light tints, white over the
    /// dark colours (AA or better on every one of them).
    public static let startText = ColorToken("#14112E", "#FFFFFF")
    /// A slide's line under its title: the text at 87%, still AA (4.6:1
    /// at least) on every colour of the gradient.
    public static let startTextSecondary = ColorToken("#14112EDE", "#FFFFFFDE")
    /// The "or" between Start and Scan QR code: the text at 50%, quiet, so
    /// the two read as equal ways in rather than a choice that matters.
    public static let startTextFaint = ColorToken("#14112E80", "#FFFFFF80")
    /// The quiet notes under an action (the first screen's Happy Cloud
    /// lines, Join waitlist's): the text at 72%, as desktop's.
    public static let startTextQuiet = ColorToken("#14112EB8", "#FFFFFFB8")
    /// The toggle's Waitlist tag, astride its edge over Happy Cloud's half:
    /// apart from the thumb and the track in both modes, white words on
    /// it at 5.7:1.
    public static let connectToggleTag = ColorToken("#7C3AED", "#7C3AED")
    public static let connectToggleTagInk = ColorToken("#FFFFFF", "#FFFFFF")
    /// The dots of the slides not showing.
    public static let startDot = ColorToken("#14112E40", "#FFFFFF4D")
}

extension TextStyles {
    /// A slide's title: onboarding's title, capped at 1.2 as it is.
    public static let startSlideTitle = TextStyles.onboardingTitle
    /// A slide's line: grown no further than keeps its title the larger
    /// (`CloudStageLayout.Metrics.bodyMaxScale`).
    public static let startSlideBody = TextStyle(.regular, size: 17, lineHeight: 24, maxScale: CloudStageLayout.Metrics.bodyMaxScale)
    /// The "or" between Start and Scan QR code.
    public static let startSeparator = TextStyle(.regular, size: 15, lineHeight: 20)
    /// A quiet note under an action: desktop's 13. Grown no further than
    /// the slides' lines, so its kept room stays small.
    public static let startNote = TextStyle(.regular, size: 13, lineHeight: 18, maxScale: CloudStageLayout.Metrics.bodyMaxScale)
    /// A Happy Cloud step's lines: a slide's, and what the step asks for
    /// stays in sight.
    public static let cloudStageBody = startSlideBody
    /// A sign-in button's words on Happy Cloud's welcome: the accounts
    /// service's 17 semibold on 22.
    public static let cloudProviderButton = TextStyle(.semiBold, size: 17, lineHeight: 22)
}
