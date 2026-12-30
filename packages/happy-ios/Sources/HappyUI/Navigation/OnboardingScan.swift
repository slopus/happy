#if canImport(UIKit)
import HappyCore
import UIKit

/// A switch is a choice about where to continue setup. It never substitutes
/// for the destination's own checks, emoji match or approval.
enum OnboardingScan: Equatable {
    case local, cloud, computer, phone, invite, team, newCLI, connectCLI, device, sharedLink

    /// The slides, Connect, Your servers and a sign-in over them: nobody there has
    /// chosen where their agents run, so a code goes to its own route
    /// without asking to switch.
    @MainActor static func isNeutral(_ controller: UIViewController) -> Bool {
        func neutral(_ screen: UIViewController?) -> Bool { screen is StartViewController || screen is ConnectViewController || screen is ServersViewController }
        if neutral(controller) { return true }
        // A sign-in over an invite is that invite's.
        guard let steps = controller.navigationController?.viewControllers, steps.last === controller else { return false }
        let under = steps.last { !($0 is CloudWelcomeViewController) && !($0 is CloudSignInStep) }
        return under == nil || neutral(under)
    }

    @MainActor static func source(_ controller: UIViewController, context: AppContext) -> Self? {
        if isNeutral(controller) { return nil }
        switch controller {
        case is AgentPairingViewController: return .local
        case let wait as OnboardingNoticeViewController where wait.computerSession != nil: return .computer
        case is ComputerSignInViewController: return .computer
        case is PhonePairingViewController: return .phone
        case is ServerSignInViewController: return .team
        case is CloudFlowScreen:
            if controller.navigationController is OnboardingNavigationController,
               let active = context.account.agentConnections.active, active.server == nil { return .local }
            return .cloud
        default: return nil
        }
    }

    static func destination(_ route: ScanRoute, start: PairingStart) -> Self? {
        switch route {
        case .connectAgent: .local
        case .phonePairing: .phone
        case .approveSignIn: .computer
        case .signInToServer(let link): start == .scan && link.path == "/" ? .team : nil
        case .newAccountForComputer: .newCLI
        case .connectComputer, .confirmConnectComputer, .connectComputerSwitching: .connectCLI
        case .linkDevice: .device
        case .problem: nil
        }
    }

    func requiresSwitch(to destination: Self) -> Bool {
        if self == .cloud && [.phone, .invite, .computer].contains(destination) { return false }
        return self != destination
    }

    @MainActor static var confirm: @MainActor (OnboardingScan, UIViewController) async -> Bool = { destination, controller in
        let prompt = Strings.OnboardingScanSwitch.prompt(destination)
        return await Alerts.confirm(prompt.title, prompt.message, confirmTitle: Strings.OnboardingScanSwitch.confirm, on: controller)
    }

    @MainActor static func allows(_ destination: Self?, from controller: UIViewController, context: AppContext) async -> Bool {
        guard let destination, let source = source(controller, context: context), source.requiresSwitch(to: destination) else { return true }
        guard await confirm(destination, controller) else { return false }
        return controller.viewIfLoaded?.window != nil && !controller.isBeingDismissed && !controller.isMovingFromParent
    }
}
#endif
