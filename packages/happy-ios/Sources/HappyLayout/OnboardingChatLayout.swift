import Foundation

/// The onboarding chat uses ChatScreenLayout for the transcript and composer. These
/// controls scroll in its newest row, in the same column as a message, 8 pt apart.
public struct OnboardingChatLayout: Equatable, Sendable {
    public let frames: [CGRect]
    public let height: CGFloat

    public init(width: CGFloat, maxContentWidth: CGFloat, sizes: [CGSize]) {
        let available = Self.measure(width: width, maxContentWidth: maxContentWidth)
        var y: CGFloat = 0
        frames = sizes.map { size in
            let w = min(max(size.width, 280), available)
            let frame = CGRect(x: (width - w) / 2, y: y + 8, width: w, height: ceil(size.height))
            y = frame.maxY
            return frame
        }
        height = y
    }

    public static func measure(width: CGFloat, maxContentWidth: CGFloat) -> CGFloat {
        max(0, min(width, maxContentWidth) - 32)
    }
}

/// The same card's compact header row in chat. A 40pt icon, 12pt gaps and the setup pill.
public struct ConnectionRowLayout: Equatable, Sendable {
    public static let height: CGFloat = 68
    public let logo, title, button: CGRect
    public init(width: CGFloat, buttonWidth: CGFloat) {
        let w = min(max(0, width - 140), buttonWidth)
        logo = CGRect(x: 12, y: 14, width: 40, height: 40)
        button = CGRect(x: width - w - 12, y: 18, width: w, height: 32)
        title = CGRect(x: 64, y: 14, width: max(0, button.minX - 76), height: 40)
    }
}
