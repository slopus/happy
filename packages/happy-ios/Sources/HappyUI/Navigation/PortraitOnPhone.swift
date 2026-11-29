#if canImport(UIKit)
import UIKit

extension UIInterfaceOrientationMask {
    /// Upright on a phone, any way on a tablet: the screens laid out for a
    /// tall phone (the Connect choice, the first screen, Happy Cloud's
    /// sign-in, servers and onboarding, the scanner) never turn sideways
    /// there.
    @MainActor static var portraitOnPhone: UIInterfaceOrientationMask {
        UIDevice.current.userInterfaceIdiom == .pad ? .all : .portrait
    }
}

extension UIViewController {
    /// Coming in, the phone turns upright for it if it was sideways: UIKit
    /// asks again only when told.
    func turnsUprightOnPhone() {
        guard UIDevice.current.userInterfaceIdiom != .pad else { return }
        setNeedsUpdateOfSupportedInterfaceOrientations()
    }
}

extension UINavigationController {
    /// The screen on top's, so a pushed screen held upright holds its
    /// navigation upright too.
    var topOrientations: UIInterfaceOrientationMask {
        topViewController?.supportedInterfaceOrientations ?? .portraitOnPhone
    }
}
#endif
