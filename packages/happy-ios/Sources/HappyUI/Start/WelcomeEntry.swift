#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import UIKit

/// The two places that show the assigned landing page: a signed-out
/// window and the root of Add. Explicit Cloud destinations never enter here.
@MainActor
enum WelcomeEntry {
    static func first(context: AppContext, bypassedByLink: Bool = false) -> UIViewController {
        if !bypassedByLink, context.account.cloudDirectory?.entries.isEmpty == false {
            return CloudGroupsViewController(context: context)
        }
        let variant = context.welcomeVariant
        guard variant.signIn != nil else {
            let start = StartViewController(context: context)
            start.bypassedByLink = bypassedByLink
            return start
        }
        if CloudScreens.account?.isLive() == true {
            return StartViewController(context: context, role: .connect)
        }
        // Every iOS build offering Start also includes native Cloud sign-in
        // and email. Keep this separate from CloudScreens.first: a welcome
        // must never start the server driver or consume an invitation.
        let signIn = CloudWelcomeViewController(context: context, entry: variant)
        signIn.bypassedByLink = bypassedByLink
        return signIn
    }

    /// Only this provider screen and its own email/test-account steps.
    /// A server or invitation sign-in opened later owns a different chain.
    static func signIn(for controller: UIViewController) -> CloudWelcomeViewController? {
        guard let stack = controller.navigationController?.viewControllers,
              stack.last === controller,
              let root = stack.first as? CloudWelcomeViewController, root.entry != nil,
              stack.dropFirst().allSatisfy({ $0 is CloudSignInStep }) else { return nil }
        return root
    }

    /// The Cloud phone handoff signs in on the computer. Invalid input
    /// keeps the normal error path. Only pairing destinations wait.
    static func needsSignIn(_ route: ScanRoute, context: AppContext) -> Bool {
        guard context.welcomeVariant == .authRequired, CloudScreens.account?.isLive() != true,
              context.account.cloudDirectory?.entries.contains(where: { $0.session != nil }) != true else { return false }
        switch route {
        case .phonePairing, .problem: return false
        case .connectAgent, .newAccountForComputer, .connectComputer, .confirmConnectComputer,
             .connectComputerSwitching, .linkDevice, .approveSignIn, .signInToServer: return true
        }
    }

    /// The newest request wins. Its lifetime is the welcome's, so closing
    /// Add, switching accounts or abandoning the window drops it.
    static func holdIfRequired(_ code: String, route: ScanRoute, on host: UIViewController, context: AppContext) -> Bool {
        guard let navigation = host.navigationController else { return false }
        let first = navigation.viewControllers.first
        let welcome = first as? CloudWelcomeViewController
        guard welcome?.entry == .authRequired || first is StartViewController || first is CloudGroupsViewController,
              needsSignIn(route, context: context) else { return false }
        if let welcome {
            welcome.deferredCode = code
            if signIn(for: host) == nil { navigation.popToRootViewController(animated: true) }
        } else if first is CloudGroupsViewController {
            let next = CloudWelcomeViewController(context: context, entry: .authRequired)
            next.deferredCode = code
            next.navigationItem.leftBarButtonItem = first?.navigationItem.leftBarButtonItem
            navigation.setViewControllers([next], animated: true)
        } else if let start = first as? StartViewController {
            // An in-memory session may have expired since QR appeared.
            let next = CloudWelcomeViewController(context: context, entry: .authRequired)
            next.deferredCode = code
            next.closeEntry = start.onClose
            next.navigationItem.leftBarButtonItem = start.navigationItem.leftBarButtonItem
            navigation.setViewControllers([next], animated: true)
        }
        return true
    }
}

extension CloudWelcomeViewController {
    /// Skip only pushes the scanner's landing page. Back returns to the
    /// providers, and closing Add remains the owning flow's responsibility.
    func continueWithoutAccount() {
        guard let policy = entry?.signIn, policy != .required, signingIn == nil,
              navigationController?.topViewController === self else { return }
        Analytics.shared.controlUsed(.skip, on: .signIn)
        navigationController?.pushViewController(StartViewController(context: context, role: .connect), animated: true)
    }

    /// A successful sign-in consumes the whole provider stack, including
    /// the email-code step. Any deferred URL is scoped to this instance
    /// and replayed once through the same approval path as a fresh URL.
    func showQR(after controller: UIViewController) {
        guard let navigation = controller.navigationController else { return }
        CloudScreens.whenStill(navigation) { [weak self, weak controller] in
            guard let self, let controller, CloudScreens.isShown(controller),
                  WelcomeEntry.signIn(for: controller) === self, CloudScreens.account?.isLive() == true else { return }
            let qr = StartViewController(context: context, role: .connect)
            qr.onClose = closeEntry
            navigation.view.window?.endEditing(true)
            navigation.setViewControllers([qr], animated: true)
            guard let code = deferredCode else { return }
            deferredCode = nil
            CloudScreens.whenStill(navigation) { [weak qr] in
                Task { @MainActor in
                    guard let qr, CloudScreens.isShown(qr), qr.navigationController?.topViewController === qr,
                          CloudScreens.account?.isLive() == true else { return }
                    await HappyScan.open(code, intent: .connect, context: qr.context, on: qr, start: .openedLink)
                }
            }
        }
    }
}
#endif
