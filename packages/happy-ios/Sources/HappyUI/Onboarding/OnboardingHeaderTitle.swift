#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// Onboarding's header in a navigation of its own: home's switcher as its
/// screens' title, centred as on an iPhone's home, only while the phone
/// has more than one account (`OnboardingHeader`, every screen's one
/// rule). It follows the accounts: one added or gone, every screen in
/// the stack is titled again. One face, so it moves to the screen shown.
/// `adding`: the flow is adding the account it onboards (Connect, Happy
/// Cloud's sign-in, Your servers), which counts as one more; false for
/// the walk, whose account is on the phone already.
@MainActor
final class OnboardingHeaderTitle {
    private let context: AppContext
    private let adding: Bool
    private let titles: (UIViewController) -> Bool
    private weak var navigation: UINavigationController?
    let switcher: AccountSwitcher
    private var accounts: AccountsObservation?
    private(set) var shows: Bool

    /// `titles`: which of the flow's screens wear it; a page pushed on a
    /// step (a plugin's page) has its own title.
    init(context: AppContext, navigation: UINavigationController, adding: Bool, titles: @escaping (UIViewController) -> Bool) {
        self.context = context
        self.adding = adding
        self.titles = titles
        self.navigation = navigation
        switcher = AccountSwitcher(context: context, controller: navigation)
        switcher.isTitle = true
        shows = context.account.showsOnboardingHeader(adding: adding)
        navigation.viewControllers.forEach(entitle)
        accounts = context.account.observeAccounts { [weak self] _ in self?.follow() }
    }

    private func follow() {
        let shows = context.account.showsOnboardingHeader(adding: adding)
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
    }
}
#endif
