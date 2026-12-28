#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import UIKit

/// The one way to add a Happy account or an agent connection, from
/// anywhere: the first screen, the account menu's Add, settings.
/// The camera reads a code and `HappyScan` routes it; the scanner's ⋯
/// enters a link instead, restores an account, or sets the relay server.
/// Nothing here changes until a connection is made: closing, cancelling or
/// failing leaves the active account as it was.
@MainActor
enum AccountAdding {
    /// Connect offers just link entry in the scanner. Server setup also
    /// offers CLI recovery and server configuration. `busy` brackets
    /// the network work after a code is read. The migration screen scans
    /// with `.migrate`.
    static func begin(context: AppContext, from controller: UIViewController, intent: ScanIntent = .addAccount, busy: @escaping (Bool) -> Void = { _ in }) {
        if intent == .addAccount { Analytics.shared.onboardingStepViewed(.pair) }
        Task {
            await HappyScan.scan(intent: intent, context: context, on: controller, otherWays: otherWays(context: context, from: controller, intent: intent, busy: busy), busy: busy)
        }
    }

    /// The first screen, full screen with Close from Add or Settings.
    static func connect(context: AppContext, from controller: UIViewController) {
        present(WelcomeEntry.first(context: context), context: context, from: controller)
    }

    /// Entering a link, restoring an account, and the relay server: the
    /// self-hosted ways in. Any other team server is added by scanning the
    /// code Happy Desktop shows. Happy Cloud isn't here: its way in is the
    /// Connect choice (the first screen's Start, the account menu's Add).
    static func otherWays(context: AppContext, from controller: UIViewController, intent: ScanIntent = .addAccount, busy: @escaping (Bool) -> Void = { _ in }) -> [ScannerWay] {
        let link = ScannerWay(title: Strings.Start.enterLink, symbol: "link") { [weak controller] in
            guard let controller else { return }
            enterLink(context: context, from: controller, intent: intent, busy: busy)
        }
        if (controller as? StartViewController)?.role == .connect { return [link] }
        return [
            link,
            // Restoring and the relay server are Happy CLI's alone; beside
            // Happy Agent's codes they say so.
            ScannerWay(title: Strings.AccountKind.restoreCLIAccount, symbol: "key") { [weak controller] in
                guard let controller else { return }
                show(RestoreQRViewController(context: context), context: context, from: controller)
            },
            ScannerWay(title: Strings.AccountKind.cliServer, symbol: "server.rack") { [weak controller] in
                guard let controller else { return }
                show(ServerConfigViewController(context: context), context: context, from: controller)
            },
        ]
    }

    /// Signing in to the team server at `server`: one a scanned code named
    /// (`instanceId` is the installation it must be), or one here already
    /// whose sign-in is renewed. A Happy Cloud server never signs in on its
    /// own: its token comes from the Happy Cloud account, so it goes to
    /// Happy Cloud's sign-in and servers instead. What its
    /// `/v0/authentication` advertises leads only to an "update Happy" page.
    static func signInToServer(context: AppContext, from controller: UIViewController, server: String, instanceId: String?) {
        if HappyCloud.isCloud(server) { return connectToCloud(context: context, from: controller) }
        show(ServerSignInViewController(context: context, server: server, installation: instanceId.map { .expected($0) } ?? .unchecked), context: context, from: controller)
    }

    /// Happy Cloud, full screen: Welcome while the account isn't signed in
    /// on this phone, its servers once it is (`CloudScreens`).
    /// Cloud servers need no scanned code: their addresses are built from
    /// the app's own base. An invite link opens on its invite, signed in
    /// or not, in the place of any invite already shown.
    /// Settings' Happy Cloud switch only hides the ways in to here (Start's
    /// and the account menu's); whatever does arrive (a server's Sign In,
    /// an invite link, a settings link) opens whether or not it is on.
    static func connectToCloud(context: AppContext, from controller: UIViewController, invite: CloudInviteLink? = nil, selected: Bool = false) {
        let first = CloudScreens.first(context: context, invite: invite, selected: selected)
        // Over a Happy Cloud flow pushed on the first screen (another
        // invite, say): in its place, not on top of it.
        if controller is CloudFlowScreen, controller.navigationController != nil, !(controller.navigationController is CloudNavigationController) {
            return CloudScreens.replace(from: controller, with: first)
        }
        if context.account.accounts.isEmpty, let navigation = controller.navigationController {
            navigation.pushViewController(first, animated: true)
            return
        }
        present(first, context: context, from: controller)
    }

    /// `first` full screen in Happy Cloud's navigation, adding until Close.
    private static func present(_ first: UIViewController, context: AppContext, from controller: UIViewController) {
        context.account.beginAddingAccount()
        let navigation = CloudNavigationController(rootViewController: first)
        let close = { [weak navigation] in
            context.account.cancelAddingAccount()
            // The connect flow in it is over with it.
            if let navigation { CloudScreens.driver(for: context).leaving(navigation) }
            navigation?.dismiss(animated: true)
        }
        if let connect = first as? StartViewController {
            connect.onClose = close
        } else {
            if let welcome = first as? CloudWelcomeViewController, welcome.entry != nil { welcome.closeEntry = close }
            // The flow moves the button to whatever screen is its first
            // (`CloudFlowDriver`): it leaves the step on screen as it is
            // pressed, else the one it opened on. The onboarding chat is
            // never another's step, before its first page either.
            let opened = (first as? CloudFullscreenViewController)?.onboardingStep
            first.navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak navigation] _ in
                let top = navigation?.topViewController as? CloudFullscreenViewController
                let step = top is CloudOnboardingChatViewController ? top?.onboardingStep : top?.onboardingStep ?? opened
                if let step {
                    Analytics.shared.controlUsed(.close, on: step)
                    Analytics.shared.onboardingLeft(step, how: .close)
                }
                close()
            })
            first.navigationItem.leftBarButtonItem?.accessibilityIdentifier = "cloud-close"
        }
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        navigation.modalPresentationStyle = .fullScreen
        controller.present(navigation, animated: true)
    }

    /// Restore: the code another phone scans, with a secret key under it.
    static func restore(context: AppContext, from controller: UIViewController) {
        show(RestoreQRViewController(context: context), context: context, from: controller)
    }

    /// A pasted link, routed as a scanned code is. `message` says where
    /// the link comes from, where the screen asking knows (desktop setup).
    static func enterLink(context: AppContext, from controller: UIViewController, intent: ScanIntent = .addAccount,
                          message: String = Strings.Start.enterLinkMessage, busy: @escaping (Bool) -> Void = { _ in }) {
        Task {
            // The pair step, over the step it came from, which comes back
            // when the prompt or the code's answer leaves it on top.
            let under = Analytics.shared.onboardingStepArrival(controller)
            if intent == .addAccount { Analytics.shared.onboardingStepViewed(.pair) }
            // Outside getting in (a Happy CLI account's terminal), the prompt is a dialog of its own.
            let place: AnalyticsEvent.Place = intent == .addAccount ? .step(.pair) : .screen(.enterLink)
            if intent != .addAccount { Analytics.shared.screenViewed(.enterLink) }
            let text = await Alerts.prompt(Strings.Start.enterLinkTitle, message, placeholder: "https://link.happy.page/…", confirmTitle: Strings.Common.continueAction, on: controller)
            Analytics.shared.controlUsed(text == nil ? .cancel : .continue, on: place)
            if text == nil, intent == .addAccount { Analytics.shared.onboardingLeft(.pair, how: .close) }
            guard let text = text?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else {
                return Analytics.shared.onboardingStepResumed(controller, arrival: under)
            }
            if await HappyScan.open(text, intent: intent, context: context, on: controller, start: .pasteLink, busy: busy) == .ended {
                Analytics.shared.onboardingStepResumed(controller, arrival: under)
            }
        }
    }

    /// With nothing here yet, pushed on the first screen's stack. Beside
    /// accounts there are, in a sheet with Cancel: a restore there adds the
    /// account (and the window becomes its home); Cancel adds nothing.
    private static func show(_ screen: UIViewController, context: AppContext, from controller: UIViewController) {
        if context.account.accounts.isEmpty, let navigation = controller.navigationController {
            navigation.pushViewController(screen, animated: true)
            return
        }
        context.account.beginAddingAccount()
        screen.navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .cancel, primaryAction: UIAction { [weak screen] _ in
            context.account.cancelAddingAccount()
            screen?.dismiss(animated: true)
        })
        let navigation = UINavigationController(rootViewController: screen)
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        // Only Cancel closes it, so adding ends with it.
        navigation.isModalInPresentation = true
        controller.present(navigation, animated: true)
    }
}
#endif
