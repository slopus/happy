#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// The notifications gate, on the phone, where it holds the person (the
/// walk otherwise leaves it to the chat's card, `Onboarding.notificationsInChat`).
/// Turn On Notifications records the person's consent, which completes the
/// gate; iOS is asked as the consent is followed (`NotificationConsentFollow`). Turned off for Happy, it opens Settings. A build the
/// relay doesn't take offers the App Store's. Skip for Now while optional.
/// Shown turned off, it opens with Open Settings, so its action never
/// changes untapped.
final class OnboardingNotificationsViewController: CloudStageViewController, OnboardingStepScreen {
    private let session: Session
    private let appStore: URL
    private enum Action { case register, settings, appStore }
    private var action = Action.register

    private let off: Bool

    init(context: AppContext, session: Session, appStore: URL, optional: Bool, off: Bool = false) {
        self.session = session
        self.appStore = appStore
        self.off = off
        typealias Text = Strings.CloudOnboarding
        super.init(context: context, scene: .owl, title: Text.notificationsTitle, body: Text.notificationsBody,
                   primary: off ? Text.openSettings : Text.turnOnNotifications, secondary: optional ? Text.skipAction : nil)
        raisesHeader = true
        secondaryInBar = true
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "onboarding-notifications"
        primary.accessibilityIdentifier = "onboarding-primary"
        primary.titles = [Strings.CloudOnboarding.openSettings, Strings.CloudOnboarding.updateAction, Strings.CloudOnboarding.turnOnNotifications, Strings.CloudOnboarding.continueAction]
        secondary?.accessibilityIdentifier = "onboarding-secondary"
        primary.action = { [weak self] in await self?.primaryTapped() }
        if off { show(.settings, note: Strings.CloudOnboarding.notificationsOff) }
    }

    private func primaryTapped() async {
        warn(nil)
        let control: AnalyticsEvent.Control = switch action {
        case .register: .gateMobileAppNotifications
        case .settings: .notificationsSystemSettings
        case .appStore: .gateMobileAppDownload
        }
        Analytics.shared.controlUsed(control, on: .gate(.mobileApp))
        switch action {
        case .register: await turnOn()
        case .settings: if let url = URL(string: UIApplication.openSettingsURLString) { await UIApplication.shared.open(url) }
        case .appStore: await UIApplication.shared.open(appStore)
        }
    }

    /// The person's consent, recorded: the gate done, as the chat's card
    /// does it. iOS is asked as consent is followed while the app shows
    /// (`NotificationConsentFollow`), never from here.
    func turnOn() async {
        typealias Text = Strings.CloudOnboarding
        say(nil)
        secondary?.isEnabled = false
        defer { secondary?.isEnabled = true }
        do {
            try await session.client.setNotificationConsent(.granted)
            NotificationConsentFollow.follow(connection: session.accountID, client: session.client, consent: .granted)
            try? await session.onboarding.read()
        } catch {
            say(Text.notificationsFailed)
        }
    }

    private func show(_ action: Action, note: String) {
        typealias Text = Strings.CloudOnboarding
        self.action = action
        primary.title = action == .settings ? Text.openSettings : action == .appStore ? Text.updateAction : Text.turnOnNotifications
        warn(note)
    }

    func say(_ problem: String?) { warn(problem) }
}
#endif
