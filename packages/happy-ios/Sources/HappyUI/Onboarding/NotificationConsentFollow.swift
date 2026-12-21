#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import UIKit

/// The one way this phone asks iOS for notifications on a Happy Cloud
/// server: the person consented there (`NotificationConsent`, given on any
/// of their devices, the chat's card included) and the app is showing.
/// Nothing asks from a card's tap; a consent given while the app shows is
/// followed the same way, so on a phone the prompt follows the tap.
/// Undecided, iOS asks once and the phone registers; allowed already, it
/// registers quietly. Once iOS has decided, the phone answers the chat's
/// notifications card where the agent waits on it, offered here or on a
/// computer: allowed is the step done, denied skipped (Steve, 2026-12-21).
@MainActor
enum NotificationConsentFollow {
    /// `consent` as already read (an onboarding answer, an event); nil: read now.
    static func follow(connection: String, client: AgentClient, consent: NotificationConsent? = nil) {
        guard UIApplication.shared.applicationState == .active, let push = SettingsHooks.cloudPush else { return }
        Task {
            let known: NotificationConsent? = if let consent { consent } else { try? await client.notificationConsent() }
            guard known == .granted, UIApplication.shared.applicationState == .active else { return }
            let undecided = await AccountSettingsViewController.systemPermission().status == .undetermined
            _ = try? await NotificationPrompt.$surface.withValue(.onboarding) {
                try await push.register(connection: connection, client: client, ask: undecided, cloud: true)
            }
            let status = await AccountSettingsViewController.systemPermission().status
            guard status != .undetermined, let awaited = try? await client.awaitedOnboardingStep(), awaited.step == "notifications" else { return }
            try? await client.answerOnboardingStep(replyTo: awaited.item, step: "notifications", outcome: status == .denied ? .skipped : .installed)
        }
    }
}
#endif
