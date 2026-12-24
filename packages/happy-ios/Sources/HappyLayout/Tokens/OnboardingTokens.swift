import Foundation

// Happy Cloud onboarding's AI step: a connected provider's line, and its sheet.
extension Palette {
    /// "✓ 2 accounts" and the sheet's check: desktop's ok tone.
    public static let onboardingConnected = ColorToken("#157A3D", "#4ADE80")
    /// The provider sheet's ground, a shade off the gradient's.
    public static let onboardingSheet = ColorToken("#FBFAFF", "#1C1A2E")
    /// A field and the command's box in the sheet.
    public static let onboardingField = ColorToken("#FFFFFF", "#2A2740")
}

// Meet your Chief of Staff: its points, a step's line in its title's weight.
extension TextStyles {
    public static let onboardingPoint = TextStyle(.semiBold, size: 17, lineHeight: 24, maxScale: CloudStageLayout.Metrics.bodyMaxScale)
}
