#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// A walk's header: home's switcher as its steps' title, centred as on an
/// iPhone's home, only while the phone has more than one account
/// (`OnboardingHeader`). It follows the accounts: one added or gone,
/// every screen in the stack is titled again. One face, so it moves to
/// the screen shown.
@MainActor
final class OnboardingHeaderTitle {
    private let context: AppContext
    private let titles: (UIViewController) -> Bool
    private weak var navigation: UINavigationController?
    let switcher: AccountSwitcher
    private var accounts: AccountsObservation?
    private(set) var shows: Bool

    /// `titles`: which of the flow's screens wear it; a page pushed on a
    /// step (a plugin's page) has its own title.
    init(context: AppContext, navigation: UINavigationController, titles: @escaping (UIViewController) -> Bool) {
        self.context = context
        self.titles = titles
        self.navigation = navigation
        switcher = AccountSwitcher(context: context, controller: navigation)
        switcher.isTitle = true
        shows = context.account.showsOnboardingHeader
        navigation.viewControllers.forEach(entitle)
        accounts = context.account.observeAccounts { [weak self] _ in self?.follow() }
    }

    private func follow() {
        let shows = context.account.showsOnboardingHeader
        guard shows != self.shows else { return }
        self.shows = shows
        navigation?.viewControllers.forEach(entitle)
        navigation?.view.setNeedsLayout()
    }

    func entitle(_ screen: UIViewController) {
        guard titles(screen) else { return }
        if shows { screen.navigationItem.titleView = switcher.view }
        else if screen.navigationItem.titleView === switcher.view { screen.navigationItem.titleView = nil }
    }

    /// Its widest, between the top screen's bar buttons.
    func layout() {
        guard let navigation else { return }
        let item = navigation.topViewController?.navigationItem
        let leading = item?.leftBarButtonItems?.count ?? 0
        // Back, where a step shows it, is one more before it.
        let back = navigation.viewControllers.count > 1 && item?.hidesBackButton == false
            && (leading == 0 || item?.leftItemsSupplementBackButton == true) ? 1 : 0
        switcher.maximumWidth = AccountSwitcherLayout.centredWidth(
            barWidth: navigation.navigationBar.bounds.width, safeArea: LayoutInsets(navigation.navigationBar.safeAreaInsets),
            leadingItems: leading + back, trailingItems: item?.rightBarButtonItems?.count ?? 0
        )
        switcher.centre(overSafeAreaOf: navigation.view)
    }
}
#endif
