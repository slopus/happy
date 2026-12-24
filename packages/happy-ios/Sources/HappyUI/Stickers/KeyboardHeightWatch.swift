#if canImport(UIKit)
import HappyLayout
import UIKit

/// Hears every keyboard in the app and keeps how tall the last one was on
/// this shape of screen (`KeyboardHeights`), across launches. Not
/// `KeyboardReserve`, which keeps the tallest, for a panel that must never
/// be caught up with; this one is matched, taller or shorter.
///
/// Heard as it is about to move, so a switch right after it comes up
/// matches it; and once it has settled, for what a rotation or a resized
/// window announced before the window had its new size. A floating or split
/// keyboard, another app's, a hardware one's strip and the composer's own
/// panel are not counted.
@MainActor
final class KeyboardHeightWatch: NSObject {
    static let shared = KeyboardHeightWatch()
    private static let defaultsKey = "docked-keyboard-heights"

    private(set) var heights: KeyboardHeights
    /// The composer's panel, while it is in the keyboard's place: what is
    /// announced is it. Weak, so one gone with its screen is not still up.
    weak var panel: UIView?
    /// How tall the panel asked to be, until it was announced taller once
    /// and what stood over it is on its way out (`StickerComposer`).
    var asks: CGFloat?
    /// The panel and the keyboard are taking each other's place: the system
    /// says so with no duration, and where their heights differ the screen
    /// eases to the new one (`ChatUltraKeyboard`). Long enough for the
    /// suggestions, which can come a moment after the keys.
    var isSwapping: Bool { CACurrentMediaTime() < swapEnds }
    private var swapEnds: CFTimeInterval = 0
    /// The keyboard's own time.
    static let swapDuration: TimeInterval = 0.25
    private let fold = FoldWatch()
    private weak var window: UIWindow?
    /// The keyboard last announced, until it has settled there.
    private var coming: CGRect?

    private override init() {
        heights = KeyboardHeights(kept: UserDefaults.standard.dictionary(forKey: Self.defaultsKey) as? [String: Double] ?? [:])
        super.init()
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(willChange(_:)), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        center.addObserver(self, selector: #selector(didChange(_:)), name: UIResponder.keyboardDidChangeFrameNotification, object: nil)
    }

    /// The app's window is up: its hinge is watched.
    func start(in window: UIWindow) {
        guard self.window !== window else { return }
        self.window = window
        fold.watch(window)
    }

    func swaps() { swapEnds = CACurrentMediaTime() + 0.6 }

    func height(in window: UIWindow) -> CGFloat? { heights[shape(window)] }

    func forget() {
        heights = KeyboardHeights()
        UserDefaults.standard.removeObject(forKey: Self.defaultsKey)
    }

    private func shape(_ window: UIWindow) -> KeyboardHeights.Shape { .init(window.bounds.size, bent: fold.bent) }

    private static var keyWindow: UIWindow? {
        UIApplication.shared.connectedScenes.lazy.compactMap { $0 as? UIWindowScene }.first { $0.activationState == .foregroundActive }?.keyWindow
    }

    private func end(_ note: Notification) -> CGRect? {
        guard panel == nil, note.userInfo?[UIResponder.keyboardIsLocalUserInfoKey] as? Bool != false else { return nil }
        return note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect
    }

    @objc private func willChange(_ note: Notification) {
        coming = end(note)
        // Of another width than the window: it is turning, and has its old
        // size still, or it is one of several on an iPad.
        guard let coming, let window = Self.keyWindow, abs(coming.width - window.bounds.width) < 1 else { return }
        learn(coming, in: window)
    }

    @objc private func didChange(_ note: Notification) {
        guard let end = end(note), end == coming, let window = Self.keyWindow else { return }
        learn(end, in: window)
    }

    private func learn(_ end: CGRect, in window: UIWindow) {
        if let height = KeyboardHeights.docked(end, screen: window.screen.bounds) { learn(height, in: window) }
    }

    func learn(_ height: CGFloat, in window: UIWindow) {
        guard heights.learn(height, for: shape(window)) else { return }
        UserDefaults.standard.set(heights.kept, forKey: Self.defaultsKey)
    }
}
#endif
