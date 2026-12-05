#if canImport(UIKit)
@testable import HappyUI
import UIKit

extension UINavigationItem {
    /// Home's account switcher: the bar's title on an iPhone's agent home,
    /// the last left item elsewhere.
    var accountSwitcher: AccountSwitcherButton? {
        titleView as? AccountSwitcherButton ?? leftBarButtonItems?.last?.customView as? AccountSwitcherButton
    }
}
#endif
