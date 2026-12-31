#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// What covers home while a walk's step comes up (`OnboardingPresenter`):
/// the first screen's gradient, and while the phone has another account
/// (`OnboardingHeader`) a bar with home's switcher as its title, where the
/// steps have it, so the header neither pops in with the first step nor
/// shows on a first server's. It only shows: touches go through to home,
/// as they always did.
final class OnboardingCoverView: UIView {
    private let context: AppContext
    private let gradient = GrainGradientView(palette: StartViewController.Colors.grain)
    private let bar = UINavigationBar()
    private let item = UINavigationItem()
    private let switcher: AccountSwitcher
    private var accounts: AccountsObservation?
    /// Whether the bar holds the switcher, for tests.
    var showsHeader: Bool { item.titleView != nil }

    init(context: AppContext, home: UIViewController) {
        self.context = context
        switcher = AccountSwitcher(context: context, controller: home)
        super.init(frame: .zero)
        isUserInteractionEnabled = false
        accessibilityIdentifier = "onboarding-cover"
        switcher.isTitle = true
        AppCoordinator.applyAppearance(to: bar)
        bar.setItems([item], animated: false)
        addSubview(gradient)
        addSubview(bar)
        accounts = context.account.observeAccounts { [weak self] _ in self?.followAccounts() }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    private func followAccounts() {
        let shows = context.account.showsOnboardingHeader
        guard shows != showsHeader else { return }
        item.titleView = shows ? switcher.view : nil
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let barHeight = bar.sizeThatFits(CGSize(width: bounds.width, height: .greatestFiniteMagnitude)).height
        let layout = OnboardingCoverLayout(size: bounds.size, safeArea: LayoutInsets(safeAreaInsets), barHeight: barHeight)
        gradient.frame = layout.gradient
        bar.frame = layout.bar
        // As wide as on the steps, whose bar has ⋯ or Skip at its right.
        switcher.maximumWidth = AccountSwitcherLayout.centredWidth(
            barWidth: layout.bar.width, safeArea: LayoutInsets(bar.safeAreaInsets), leadingItems: 0, trailingItems: 1
        )
        switcher.centre(overSafeAreaOf: self)
    }
}
#endif
