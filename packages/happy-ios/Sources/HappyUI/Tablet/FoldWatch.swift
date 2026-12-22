#if canImport(UIKit)
import UIKit

/// Tells when the hinge of a foldable (an iPhone Duo) bends or
/// straightens. Half open as a laptop, the system moves its keyboard to
/// the lower half and back without a keyboard notification: a screen
/// that rides the keyboard reads it again from the layout guide.
@MainActor
final class FoldWatch {
    private var status: Int?
    /// Half open as a laptop.
    private(set) var bent = false
    /// The hinge's status is first known, or changed.
    var changed: (() -> Void)?

    func watch(_ view: UIView) {
        guard #available(iOS 27.1, *) else { return }
        view.addInteraction(UIHingeInteraction { [weak self] _, update in
            guard let self, let hinge = update.hinge else { return }
            let status = hinge.status.rawValue
            self.bent = hinge.status == .partiallyOpen
            defer { self.status = status }
            guard self.status != status else { return }
            changed?()
        })
    }
}
#endif
