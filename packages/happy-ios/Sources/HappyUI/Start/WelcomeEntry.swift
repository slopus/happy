#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import UIKit

/// The two places that show the install's landing page: a signed-out
/// window and the root of Add. Explicit Cloud destinations never enter here.
@MainActor
enum WelcomeEntry {
    static func first(context: AppContext, bypassedByLink: Bool = false) -> UIViewController {
        if !bypassedByLink, context.account.cloudDirectory?.entries.isEmpty == false {
            return CloudGroupsViewController(context: context)
        }
        let start = StartViewController(context: context)
        start.bypassedByLink = bypassedByLink
        return start
    }

    /// After the intro: the computer, or first an account where the
    /// variant asks for one and none is signed in. That sign-in is apart
    /// from `CloudScreens.first`: it never starts the server driver or
    /// takes an invitation.
    static func afterIntro(context: AppContext) -> UIViewController {
        let signedIn = CloudScreens.account?.isLive() == true
            || context.account.cloudDirectory?.entries.contains { $0.session != nil } == true
        return context.welcomeVariant == .accountFirstThenComputer && !signedIn
            ? CloudWelcomeViewController(context: context, beforeComputer: true)
            : InstallDesktopViewController(context: context)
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
        signIn(for: controller) != nil || (controller as? StartViewController)?.role == .intro
            || (controller as? InstallDesktopViewController)?.picked == false
    }
}

extension CloudWelcomeViewController {
    func continueWithoutAccount() {
        guard signingIn == nil, navigationController?.topViewController === self else { return }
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
            navigation.setViewControllers(old.prefix { !($0 is CloudFlowScreen) } + [computer], animated: true)
        }
    }
}
#endif
