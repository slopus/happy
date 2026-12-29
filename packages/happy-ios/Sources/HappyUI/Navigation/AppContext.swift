#if canImport(UIKit)
import HappyCore
import HappyWire
import UIKit

/// What every screen needs: the account and facts about this build.
@MainActor
public final class AppContext {
    public let account: AccountController
    public let variant: AppVariant
    public let version: String
    /// The build number (`CFBundleVersion`): every build of a version
    /// carries the same CalVer one and differs only by this.
    public let build: String?
    /// The first screen's experiment (`mobile-onboarding`).
    let welcome: WelcomeAssignment
    /// A new root is being decided: the screens in the window are the old
    /// one's, and whatever opens over them now would go with them.
    var isRootPending = false

    public init(account: AccountController, variant: AppVariant, version: String, build: String? = nil, isNewInstall: Bool = false) {
        self.account = account
        self.variant = variant
        self.version = version
        self.build = build
        welcome = WelcomeAssignment(isNewInstall: isNewInstall)
    }

    /// The custom server's host (and port), shown under the title; nil on
    /// the default server.
    var customServerHost: String? {
        account.serverConfig.isCustomServer ? account.serverConfig.displayHost : nil
    }
}

/// Scanning and answering pairing codes: connecting a terminal
/// (useConnectTerminal.ts) and linking another device (useConnectAccount.ts).
@MainActor
enum LegacyPairingFlow {
    enum Kind {
        case terminal
        case account
    }

    typealias Outcome = LegacyPairingResult

    /// Approves a scanned or pasted link of the expected kind.
    static func approve(_ text: String, expecting kind: Kind, session: AccountSession) async -> Outcome {
        guard let link = LegacyPairingLink(text.trimmingCharacters(in: .whitespacesAndNewlines)) else {
            return .invalidLink
        }
        switch (link, kind) {
        case (.terminal, .terminal), (.account, .account):
            break
        default:
            return .invalidLink
        }
        return await approve(link, session: session)
    }

    static func approve(_ link: LegacyPairingLink, session: AccountSession) async -> Outcome {
        do {
            return try await session.pairing.approve(link) == .alreadyHandled ? .alreadyHandled : .approved
        } catch LegacyPairingError.terminalNeedsUpdate {
            return .terminalNeedsUpdate
        } catch {
            return .failed
        }
    }

    /// What happy-app tells the person. A connected terminal is felt, not
    /// announced: the computer turns up on screen. A linked device and every
    /// failure get an alert.
    static func report(_ outcome: Outcome, kind: Kind, on controller: UIViewController) {
        switch (outcome, kind) {
        case (.approved, .terminal):
            UINotificationFeedbackGenerator().notificationOccurred(.success)
        case (.approved, .account):
            Alerts.show(Strings.Common.success, Strings.Modals.deviceLinkedSuccessfully, on: controller)
        case (.alreadyHandled, _):
            Alerts.show(Strings.Scan.alreadyUsedTitle, Strings.Scan.alreadyUsed, on: controller)
        case (.invalidLink, _):
            Alerts.show(Strings.Common.error, Strings.Modals.invalidAuthUrl, on: controller)
        case (.terminalNeedsUpdate, _):
            Alerts.show(Strings.Common.error, Strings.Modals.terminalNeedsUpdate, on: controller)
        case (.failed, .terminal):
            Alerts.show(Strings.Common.error, Strings.Modals.failedToConnectTerminal, on: controller)
        case (.failed, .account):
            Alerts.show(Strings.Common.error, Strings.Modals.failedToLinkDevice, on: controller)
        }
    }
}

extension UIViewController {
    /// A gear in the navigation bar.
    func settingsBarButton(action: Selector, label: String = Strings.Onboarding.settingsTitle) -> UIBarButtonItem {
        // HomeHeader.tsx: settings-outline at 22.
        let item = UIBarButtonItem(image: .icon(.ionicons("settings-outline"), size: 22), style: .plain, target: self, action: action)
        item.accessibilityLabel = label
        return item
    }

    /// The screens pushed from here go back with the chevron alone, in its
    /// glass circle: never "Back" nor this screen's title. The shell's
    /// stacks say the same of every screen (`ShellViewController`);
    /// this covers one pushed onto another stack.
    func minimalBackButton() {
        navigationItem.backButtonDisplayMode = .minimal
        navigationItem.backButtonTitle = nil
    }
}
#endif
