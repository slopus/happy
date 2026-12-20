#if canImport(UIKit)
import UIKit
import UltraView

/// The chat's keyboard while its list renders with UltraList, through
/// UltraView's own keyboard integration (`KeyboardDismissalController`).
///
/// A finger that drags down from the list over the dock carries the
/// keyboard: the controller moves the keyboard and asks for the dock and
/// the list's newest inset in the same layout pass, and on release plays
/// the library's dismissal or return. Ordinary shows and hides come from
/// the keyboard's frame notifications, which the controller sees first,
/// and move the list on the library's keyboard transition. Where the
/// controller can't drive this keyboard (a smaller iPad window, or a
/// floating, split or undocked keyboard), the list keeps the system's
/// interactive dismissal.
///
/// It works only while the screen is shown: `activate()` on appearance
/// makes the library's controller, `deactivate()` once the screen has gone
/// drops it, so nothing a covered screen lays out or hears brings it back.
///
/// Both chats have one in every layout. The sessions' chat keeps its list
/// frame still under the iPad's dock, moving the newest inset with the
/// keyboard. A phone's floating dock keeps its full-height list in either
/// orientation. The agents' list runs under its card.
@MainActor
final class ChatUltraKeyboard: NSObject {
    /// The keyboard moved: the screen lays itself out again at once, the
    /// list moving on `transition`.
    struct Change {
        var transition: ListTransition
        /// Whether the rows move with the newest inset; nil for the
        /// list's usual rule.
        var compensates: Bool?
        /// The library's motion has ended: nothing may keep animating.
        var finishes = false
        /// Where the keyboard is headed, once it is no longer the
        /// finger's: away (`down`) or back up (`up`); nil while a finger
        /// tracks it, or for a move that is neither.
        var heading: Heading?

        enum Heading { case up, down }
    }

    /// Kept until this is dropped, even past a renderer switch, so what the
    /// list's motion carried can still be landed on it.
    let list: UltraListView
    private weak var view: UIView?
    private var dismissal: KeyboardDismissalController?
    private let accessoryHeight: () -> CGFloat
    private let hasInput: () -> Bool
    private let changed: (Change) -> Void
    /// How far the keyboard covers the bottom of `view`. Under the
    /// controller it drops below the resting edge as it leaves.
    private(set) var height: CGFloat = 0
    /// Read the layout guide at the next layout: the keyboard wasn't
    /// followed while the screen was away.
    private var resync = true
    /// Moves when the screen goes, with every notification and with every
    /// update of the controller's, so only the latest notification queued
    /// behind the list's pass applies, and none once the screen has gone or
    /// the controller has moved the keyboard since.
    private var generation: UInt64 = 0
    /// When the keyboard motion the last notification started ends.
    private var notifiedMotionEnd: CFTimeInterval = 0
    /// How far the last notification's keyboard covers `view`.
    private var notifiedHeight: CGFloat = 0

    private(set) var isActive = false
    /// The controller found a keyboard it can drive.
    var isAvailable: Bool { dismissal?.isAvailable ?? false }
    /// A finger or a release owns the keyboard.
    var isDriving: Bool { dismissal?.isDriving ?? false }

    init(list: UltraListView, view: UIView, accessoryHeight: @escaping () -> CGFloat,
         hasInput: @escaping () -> Bool, changed: @escaping (Change) -> Void) {
        self.list = list
        self.view = view
        self.accessoryHeight = accessoryHeight
        self.hasInput = hasInput
        self.changed = changed
        super.init()
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(keyboardWillChangeFrame(_:)), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        center.addObserver(self, selector: #selector(keyboardDidHide(_:)), name: UIResponder.keyboardDidHideNotification, object: nil)
    }

    /// Pushed while the keyboard comes up for it (`KeyboardPush`): the
    /// layout guide already says where the keyboard will rest, so the
    /// screen starts with it down and its notification brings it up.
    var startsDown = false

    /// The screen is appearing: the library's controller starts.
    func activate() {
        guard !isActive, let view else { return }
        isActive = true
        resync = !startsDown
        if startsDown { height = 0 }
        startsDown = false
        let accessoryHeight = accessoryHeight
        dismissal = KeyboardDismissalController(
            scrollView: list, coordinateView: view,
            accessoryHeight: { Double(accessoryHeight()) },
            restingHeight: { [weak view] in Double(view?.safeAreaInsets.bottom ?? 0) },
            hasInput: hasInput,
            update: { [weak self] update in self?.driven(update) }
        )
    }

    /// The screen has gone: the controller lets go of the keyboard, the
    /// window and the list, and is dropped.
    func deactivate() {
        guard isActive else { return }
        isActive = false
        generation &+= 1
        dismissal?.invalidate()
        dismissal = nil
    }

    /// The renderer changed or the screen is done with.
    func invalidate() {
        NotificationCenter.default.removeObserver(self)
        deactivate()
    }

    /// The keyboard's top in `view`. In the system's interactive dismissal
    /// only the layout guide follows the finger.
    func keyboardTop(guideTop: CGFloat) -> CGFloat {
        guard let view else { return guideTop }
        if !isAvailable, list.isTracking { return guideTop }
        return view.bounds.maxY - height
    }

    /// Before the screen's layout. With the keyboard down the guide rests
    /// on the safe area's bottom, which covers nothing: kept as a height, it
    /// would hold the dock up by the old safe area after a turn or a resized
    /// window.
    func prepareLayout(guideTop: CGFloat) {
        guard isActive, resync, let view, view.window != nil, !isDriving else { return }
        resync = false
        let covered = view.bounds.maxY - guideTop
        height = covered > view.safeAreaInsets.bottom + 0.5 ? covered : 0
    }

    /// A swipe back let go of: the keyboard came back with the screen,
    /// which its notifications meanwhile may not say (the hide the swipe
    /// started can end after the keyboard is back). The next layout reads
    /// where it rests off the layout guide, and nothing heard before
    /// applies after.
    func resyncWithGuide() {
        guard isActive else { return }
        generation &+= 1
        resync = true
    }

    /// After the screen's layout: the controller finds the keyboard and
    /// the window again.
    func refresh() {
        guard isActive else { return }
        dismissal?.refresh()
    }

    /// A navigation away while a finger or a release owns the keyboard:
    /// the keyboard goes at once.
    func dismissImmediately() {
        dismissal?.dismissImmediately()
    }

    /// The controller's update, applied before it returns, as its
    /// contract asks: the controller has already waited out the list's
    /// pass.
    private func driven(_ update: KeyboardDismissalUpdate) {
        guard isActive else { return }
        generation &+= 1
        // The finger moves the rows while it tracks; a release carries
        // them only when nothing else holds them. A released finger can
        // leave the rows coasting before its return arrives: moved against
        // that, they'd ride up with the composer and turn back.
        let held = list.isTracking || list.isDragging || list.isDecelerating
        take(CGFloat(update.height), Change(
            transition: update.transition, compensates: !held,
            finishes: update.transition.isImmediate && update.phase != .tracking,
            heading: update.phase == .dismissing ? .down : update.phase == .returning ? .up : nil
        ))
    }

    /// A notification's keyboard, once the list's current pass is done, so
    /// the dock joins the list's own transaction. A finger or a release
    /// that took the keyboard meanwhile keeps it.
    private func notified(height: CGFloat, _ change: Change) {
        generation &+= 1
        let generation = generation
        let apply: @MainActor @Sendable () -> Void = { [weak self] in
            guard let self, self.isActive, self.generation == generation, !self.isDriving else { return }
            self.take(height, change)
        }
        list.performAfterCurrentPass(apply)
    }

    private func take(_ height: CGFloat, _ change: Change) {
        guard abs(height - self.height) > 0.01 || change.finishes else { return }
        self.height = height
        changed(change)
    }

    /// A keyboard notification posted before the screen was in its window
    /// (`KeyboardPush` hands it on once it is).
    func hear(_ notification: Notification) {
        keyboardWillChangeFrame(notification)
    }

    @objc private func keyboardWillChangeFrame(_ notification: Notification) {
        guard isActive, dismissal?.handle(notification) != true, let view, view.window != nil,
              let frame = notification.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect else { return }
        let local = dismissal?.resolvedKeyboardFrame(frame) ?? view.convert(frame, from: nil)
        let duration = notification.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double ?? 0
        // An undocked keyboard covers nothing, as the layout guide reads it
        // with `followsUndockedKeyboard` off.
        let docked = local.maxY >= view.bounds.maxY - 1
        notifiedMotionEnd = CACurrentMediaTime() + max(0, duration)
        notifiedHeight = docked ? max(0, view.bounds.maxY - local.minY) : 0
        notified(height: notifiedHeight, Change(
            transition: duration > 0 ? .keyboard(duration) : .immediate,
            heading: duration > 0 ? (notifiedHeight > 0 ? .up : .down) : nil
        ))
    }

    @objc private func keyboardDidHide(_ notification: Notification) {
        guard isActive, dismissal?.handle(notification) != true, view?.window != nil else { return }
        // The input still has the keyboard and the last notification
        // brought it back: the hide this ends was undone, as a swipe back
        // let go of undoes the one it started.
        if hasInput(), notifiedHeight > 0 { return }
        // A phone on its side hears the hide as the keyboard starts to go:
        // its motion is landed once it has played, unless something has
        // moved the keyboard since.
        let remaining = notifiedMotionEnd - CACurrentMediaTime()
        guard remaining > 0 else {
            notified(height: 0, Change(transition: .immediate, finishes: true))
            return
        }
        let generation = generation
        DispatchQueue.main.asyncAfter(deadline: .now() + remaining) { [weak self] in
            guard let self, self.isActive, self.generation == generation, self.view?.window != nil else { return }
            self.notified(height: 0, Change(transition: .immediate, finishes: true))
        }
    }
}

/// Carry a chat's composer, suggestions and scrim on the exact motion
/// used by its list's viewport, rather than animating the two separately.
@MainActor
enum ChatComposerMotion {
    static func follow(list: UltraListView, riders: [UIView], scrim: UIView, finishes: Bool, layout: () -> Void) {
        // Positions, not frames: a rider's own change of size (the card's
        // fold, anchored at its foot) is no part of the ride.
        let drawn = riders.map { $0.layer.presentation()?.position.y ?? $0.layer.position.y }
        let scrimHeight = scrim.layer.presentation()?.bounds.height ?? scrim.bounds.height
        let insets = list.viewportInsets
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        UIView.performWithoutAnimation(layout)
        let moved = list.viewportInsets != insets
        if moved || finishes {
            for (rider, old) in zip(riders, drawn) {
                list.applyViewportMotion(to: rider.layer, keyPath: "position.y", displacement: moved ? Double(old - rider.layer.position.y) : 0)
            }
            list.applyViewportMotion(to: scrim.layer, keyPath: "bounds.size.height", displacement: moved ? Double(scrimHeight - scrim.bounds.height) : 0)
        }
        CATransaction.commit()
    }

    static func land(list: UltraListView, riders: [UIView], scrim: UIView) {
        for rider in riders { list.applyViewportMotion(to: rider.layer, keyPath: "position.y", displacement: 0) }
        list.applyViewportMotion(to: scrim.layer, keyPath: "bounds.size.height", displacement: 0)
    }
}
#endif
