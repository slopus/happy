#if canImport(UIKit)
import UIKit

extension UIView {
    /// Whether any of it is on screen: in a window, in view of everything it scrolls in.
    var isOnScreen: Bool {
        guard let window else { return false }
        var view: UIView = self
        var rect = bounds
        while view !== window {
            guard !view.isHidden, let above = view.superview else { return false }
            rect = view.convert(rect, to: above)
            if above.clipsToBounds || above === window { rect = rect.intersection(above.bounds) }
            guard !rect.isNull, rect.width > 0, rect.height > 0 else { return false }
            view = above
        }
        return true
    }
}

/// Something that moves only while it can be seen.
@MainActor
protocol Seeable: UIView {
    /// It came on screen, or left it; the app in the background is off screen.
    func seen(_ seen: Bool)
}

/// Tells views when they come on screen and when they leave it, wherever
/// they are scrolled or slid by whatever holds them: looked at five times a
/// second while any of them is in a window and the app is in front, and not
/// at all otherwise.
@MainActor
final class SeenWatch {
    static let shared = SeenWatch()
    private var views: [ObjectIdentifier: (view: WeakView, seen: Bool)] = [:]
    private var timer: Timer?
    private(set) var background = UIApplication.shared.applicationState == .background

    private struct WeakView { weak var view: (any Seeable)? }

    private init() {
        for (name, away) in [(UIApplication.didEnterBackgroundNotification, true), (UIApplication.willEnterForegroundNotification, false)] {
            NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated {
                    self?.background = away
                    self?.look()
                }
            }
        }
    }

    /// `view` came to a window, left one or was moved: looked at now, and watched while it is in one.
    func look(at view: any Seeable) {
        let id = ObjectIdentifier(view)
        if views[id]?.view.view !== view { views[id] = (WeakView(view: view), false) }
        check(id)
        run()
    }

    private func look() {
        for id in Array(views.keys) { check(id) }
        run()
    }

    private func check(_ id: ObjectIdentifier) {
        guard let entry = views[id], let view = entry.view.view else { views[id] = nil; return }
        let seen = !background && view.isOnScreen
        if view.window == nil { views[id] = nil } else { views[id]?.seen = seen }
        if seen != entry.seen { view.seen(seen) }
    }

    private func run() {
        guard !background, !views.isEmpty else {
            timer?.invalidate()
            timer = nil
            return
        }
        guard timer == nil else { return }
        let timer = Timer(timeInterval: 0.2, repeats: true) { [weak self] _ in MainActor.assumeIsolated { self?.look() } }
        timer.tolerance = 0.05
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
    }
}
#endif
