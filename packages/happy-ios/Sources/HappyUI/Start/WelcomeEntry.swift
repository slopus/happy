#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import UIKit

/// The two places that show the install's landing page: a signed-out
/// window and the root of Add. Explicit Cloud destinations never enter here.
/// The install's landing page: `StartViewController`, or the sign-in that
/// is `login-first`'s.
@MainActor
protocol AssignedWelcome: UIViewController {
    var context: AppContext { get }
    /// Shown under a link that opens over it: no exposure to its variant.
    var bypassedByLink: Bool { get set }
    /// Add's Close: shown at the top left when set.
    var onClose: (() -> Void)? { get set }
    /// Whether no way to set up is chosen here, ⋯ having Set up a server.
    var isIntro: Bool { get }
}

extension AssignedWelcome {
    /// ⋯'s Set up a server: the toggle.
    func setUpServer() {
        guard isIntro else { return }
        Analytics.shared.controlUsed(.open, on: .welcome)
        navigationController?.pushViewController(StartViewController(context: context, role: .setup(.computer)), animated: true)
    }
}

@MainActor
enum WelcomeEntry {
    static func first(context: AppContext, bypassedByLink: Bool = false) -> UIViewController {
        if !bypassedByLink, context.account.cloudDirectory?.entries.isEmpty == false {
            return CloudGroupsViewController(context: context)
        }
        // Signed in already, there is nothing to offer but the computer: the intro.
        let start: any AssignedWelcome = context.welcomeVariant == .loginFirst && !isSignedIn(context)
            ? CloudWelcomeViewController(context: context, beforeComputer: true, isFirst: true)
            : StartViewController(context: context)
        start.bypassedByLink = bypassedByLink
        return start
    }

    /// After the intro: the computer, or first an account where the
    /// variant asks for one and none is signed in. That sign-in is apart
    /// from `CloudScreens.first`: it never starts the server driver or
    /// takes an invitation.
    static func afterIntro(context: AppContext) -> UIViewController {
        let asks = context.welcomeVariant == .accountFirstThenComputer || context.welcomeVariant == .loginFirst
        return asks && !isSignedIn(context)
            ? CloudWelcomeViewController(context: context, beforeComputer: true)
            : InstallDesktopViewController(context: context)
    }

    private static func isSignedIn(_ context: AppContext) -> Bool {
        CloudScreens.account?.isLive() == true
            || context.account.cloudDirectory?.entries.contains { $0.session != nil } == true
    }

    /// What stays under the screen a sign-in before the computer leads to:
    /// the intro. `login-first`'s welcome, its account signed in, gives its
    /// place to one.
    static func under(_ stack: [UIViewController]) -> [UIViewController] {
        if let welcome = stack.first as? CloudWelcomeViewController, welcome.isFirst {
            let intro = StartViewController(context: welcome.context, role: .intro)
            intro.onClose = welcome.onClose
            return [intro]
        }
        return Array(stack.prefix { !($0 is CloudFlowScreen) })
    }

    /// Only this provider screen and its own email/test-account steps.
    /// A server or invitation sign-in opened later owns a different chain.
    static func signIn(for controller: UIViewController) -> CloudWelcomeViewController? {
        guard let stack = controller.navigationController?.viewControllers, stack.last === controller,
              let index = stack.lastIndex(where: { ($0 as? CloudWelcomeViewController)?.beforeComputer == true }),
              stack[(index + 1)...].allSatisfy({ $0 is CloudSignInStep }) else { return nil }
        return stack[index] as? CloudWelcomeViewController
    }

    /// Nobody here has chosen where their agents run, so a code goes to its
    /// own route without asking to switch.
    static func isNeutral(_ controller: UIViewController) -> Bool {
        signIn(for: controller) != nil || (controller as? any AssignedWelcome)?.isIntro == true
            || (controller as? InstallDesktopViewController)?.picked == false
    }
}

extension CloudWelcomeViewController {
    func continueWithoutAccount() {
        guard !isFirst, signingIn == nil, navigationController?.topViewController === self else { return }
        Analytics.shared.controlUsed(.skip, on: .signIn)
        navigationController?.pushViewController(InstallDesktopViewController(context: context), animated: true)
    }

    /// The computer in place of the sign-in and its email steps, keeping
    /// the intro under it.
    func openComputer(after controller: UIViewController) {
        guard let navigation = controller.navigationController else { return }
        CloudScreens.whenStill(navigation) { [weak self, weak controller] in
            guard let self, let controller, CloudScreens.isShown(controller),
                  WelcomeEntry.signIn(for: controller) === self else { return }
            let computer = InstallDesktopViewController(context: context)
            let old = navigation.viewControllers
            navigation.view.window?.endEditing(true)
            navigation.setViewControllers(WelcomeEntry.under(old) + [computer], animated: true)
        }
    }
}
#endif
