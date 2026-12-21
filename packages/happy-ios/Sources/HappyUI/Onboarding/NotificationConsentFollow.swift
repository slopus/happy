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
    private static var following: [String: Task<Void, Never>] = [:]
    /// Told, by connection, what this phone answered the chat's card and
    /// when iOS had decided, once the server took it.
    static var answered: [String: (OnboardingStepAnswer, Date) -> Void] = [:]

    /// `consent` as already read (an onboarding answer, an event); nil: read now.
    static func follow(connection: String, client: AgentClient, consent: NotificationConsent? = nil) {
        if let consent, consent != .granted {
            following[connection]?.cancel()
            following[connection] = nil
            return
        }
        guard UIApplication.shared.applicationState == .active, let push = SettingsHooks.cloudPush,
              following[connection] == nil else { return }
        following[connection] = Task {
            defer { if !Task.isCancelled { following[connection] = nil } }
            let known: NotificationConsent? = if let consent { consent } else { try? await client.notificationConsent() }
            guard known == .granted, !Task.isCancelled, UIApplication.shared.applicationState == .active else { return }
            let undecided = await AccountSettingsViewController.systemPermission().status == .undetermined
            _ = try? await NotificationPrompt.$surface.withValue(.onboarding) {
                try await push.register(connection: connection, client: client, ask: undecided, cloud: true)
            }
            let status = await AccountSettingsViewController.systemPermission().status
            let decided = Date()
            let answer = await client.deliverNotificationAnswer(status) {
                await MainActor.run { UIApplication.shared.applicationState == .active }
            }
            if let answer { answered[connection]?(answer, decided) }
        }
    }
}
#endif
