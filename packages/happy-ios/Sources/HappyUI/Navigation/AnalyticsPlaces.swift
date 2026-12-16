#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import ObjectiveC
import UIKit

// Where a person is in accounts, Settings and configuration, and how they
// leave it, for analytics (docs/product-analytics.md): each listed screen,
// sheet and dialog as it arrives (`screen_viewed`), back as the person
// pops it (the bar's button or the edge swipe), a sheet swiped down, and
// the place under a sheet arriving again as it closes. A screen calls
// `placeAppeared` from `viewDidAppear`, `placeWillDisappear` from
// `viewWillDisappear` and `placeDisappeared` from `viewDidDisappear`.

/// A screen, sheet or dialog the catalog names: what the place under a
/// closing sheet says it is.
@MainActor
protocol AnalyticsPlaced: UIViewController {
    var analyticsScreen: AnalyticsEvent.Screen? { get }
}

extension UIViewController {
    /// What a place remembers between its arrival and its leaving: the
    /// screen under it in its stack, whether the leaving is a finger's
    /// (an edge swipe, a sheet pulled down), and the screen it was
    /// presented over.
    private final class PlaceMarks {
        weak var below: UIViewController?
        weak var under: UIViewController?
        var interactive = false
        var dismissing = false
        var back = false
        /// The leaving is a control of the screen's own, which said itself.
        var told = false
    }

    private static var placeMarksKey: UInt8 = 0

    private var placeMarks: PlaceMarks {
        if let marks = objc_getAssociatedObject(self, &Self.placeMarksKey) as? PlaceMarks { return marks }
        let marks = PlaceMarks()
        objc_setAssociatedObject(self, &Self.placeMarksKey, marks, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
        return marks
    }

    /// `screen` came on top: every arrival counts.
    func placeAppeared(_ screen: AnalyticsEvent.Screen?) {
        guard let screen else { return }
        Analytics.shared.screenViewed(screen)
        markBelow()
    }

    /// A getting-in step came on top (its `onboarding_step_viewed` is its
    /// own): what it is popped to is read now.
    func stepAppeared() {
        markBelow()
    }

    private func markBelow() {
        let stack = navigationController?.viewControllers ?? []
        placeMarks.below = stack.firstIndex(of: self).flatMap { $0 > 0 ? stack[$0 - 1] : nil }
    }

    /// Before it goes: whether a finger is taking it away, whether it is
    /// popped to the screen under it, and what it was presented over.
    func placeWillDisappear() {
        let marks = placeMarks
        marks.interactive = transitionCoordinator?.isInteractive == true
        // Popped to the screen under it, by the bar's back or an edge swipe.
        marks.back = isMovingFromParent && marks.below != nil && navigationController?.topViewController === marks.below
        marks.dismissing = isBeingDismissed || navigationController?.isBeingDismissed == true
        marks.under = marks.dismissing ? (navigationController ?? self).presentingViewController : nil
    }

    /// The screen's own control (Change email, a sheet's Cancel) is taking
    /// it away and has said so: its pop or dismissal is no `back` or
    /// `swipe_dismiss` too.
    func placeLeavesByOwnControl() {
        placeMarks.told = true
    }

    /// How the person took it away, if they did: back, or a sheet pulled
    /// down. A pop or dismissal the app made itself (after a save) is
    /// none of theirs; a close button says its own `close`.
    private func leaving() -> AnalyticsEvent.LeftHow? {
        let marks = placeMarks
        defer { marks.dismissing = false; marks.interactive = false; marks.back = false; marks.told = false }
        if marks.back { return .back }
        if marks.dismissing, let under = marks.under {
            defer { marks.under = nil }
            Self.placeReturned(under)
        }
        return marks.dismissing && marks.interactive ? .swipeDismiss : nil
    }

    /// It went: its back or swipe down, and the place under a closed sheet
    /// arriving again.
    func placeDisappeared(_ screen: AnalyticsEvent.Screen?) {
        let told = placeMarks.told
        guard let how = leaving(), let screen, !told else { return }
        Analytics.shared.controlUsed(how == .back ? .back : .swipeDismiss, on: screen)
    }

    /// A getting-in step went: back or swiped away is leaving it unfinished.
    func stepDisappeared(_ step: AnalyticsEvent.OnboardingStep?) {
        let told = placeMarks.told
        guard let how = leaving(), let step else { return }
        if !told { Analytics.shared.controlUsed(how == .back ? .back : .swipeDismiss, on: .step(step)) }
        Analytics.shared.onboardingLeft(step, how: how)
    }

    /// A sheet over `presenter` closed: the place shown under it arrives again.
    static func placeReturned(_ presenter: UIViewController) {
        var top = presenter
        while true {
            if let navigation = top as? UINavigationController, let shown = navigation.topViewController { top = shown; continue }
            if let tabs = top as? UITabBarController, let shown = tabs.selectedViewController { top = shown; continue }
            break
        }
        if let screen = (top as? AnalyticsPlaced)?.analyticsScreen { Analytics.shared.screenViewed(screen) }
    }
}

/// A sheet's own swipe down, for a sheet whose controller doesn't track its
/// place itself (an alert's or a system picker's host): told by the sheet's
/// presentation controller.
@MainActor
final class SheetSwipeWatch: NSObject, UIAdaptivePresentationControllerDelegate {
    private let screen: AnalyticsEvent.Screen
    private let gate: AnalyticsEvent.OnboardingGate?
    private let dismissed: () -> Void

    init(screen: AnalyticsEvent.Screen, gate: AnalyticsEvent.OnboardingGate? = nil, dismissed: @escaping () -> Void = {}) {
        self.screen = screen
        self.gate = gate
        self.dismissed = dismissed
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        Analytics.shared.controlUsed(.swipeDismiss, on: screen, gate: gate)
        dismissed()
    }
}
#endif
