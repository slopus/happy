#if canImport(UIKit)
import UIKit

/// A screen taken off one stack to go on on another, as a window narrows or
/// widens. It may hear that it disappeared as one that is closed does: what
/// it follows is let go of only where it is gone for good. And its keyboard
/// goes with it, which who wants it back asks for (`typedIn`).
@MainActor
enum ScreenMoves {
    private(set) static var underway = false
    private static weak var typing: UIView?
    private static var typedAt: ContinuousClock.Instant?

    /// Moves screens in `view` between stacks: both hear of it before this returns.
    static func perform(in view: UIView, _ move: () -> Void) {
        if let typing = view.typedIn {
            Self.typing = typing
            typedAt = .now
        }
        let within = underway
        underway = true
        defer { underway = within }
        move()
    }

    /// In `viewDidDisappear`: whether `screen` left its stack to be closed.
    static func closes(_ screen: UIViewController) -> Bool {
        !underway && (screen.isMovingFromParent || screen.navigationController == nil)
    }

    /// What had the keyboard as the screens moved, until a moment after.
    static var typedIn: UIView? {
        guard let typedAt, typedAt.duration(to: .now) < .seconds(1) else { return nil }
        return typing
    }

    /// The keyboard was given back.
    static func resumed() {
        typing = nil
        typedAt = nil
    }
}

extension UIView {
    /// What in it has the keyboard.
    var typedIn: UIView? {
        if isFirstResponder { return self }
        for view in subviews { if let typed = view.typedIn { return typed } }
        return nil
    }
}
#endif
