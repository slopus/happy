import Foundation

/// PostHog's answer for a flag: off, or on, with the name of the variant
/// this install has where the flag has several.
public struct FlagAnswer: Equatable, Sendable, ExpressibleByBooleanLiteral {
    public var isOn: Bool
    public var variant: String?

    public init(isOn: Bool, variant: String? = nil) {
        self.isOn = isOn
        self.variant = isOn ? variant : nil
    }

    public init(booleanLiteral value: Bool) { self.init(isOn: value) }
}

/// One of PostHog's feature flags for this install. Only the answer lives
/// here, in memory for this launch: asking PostHog is the analytics
/// module's, for its install id, so a build without that module never asks
/// and every flag reads as off.
///
/// A flag is on only for a yes while something may ask. No ask allowed,
/// an opted-out person, a request on its way, a failure or no answer yet
/// all read as off, and connections and pairing never wait on it. Only a
/// new install's first screen does, briefly (`Analytics.flagsAnswered`).
@MainActor
public final class FeatureFlag {
    /// The Happy CLI home's migration card (`DesktopMigrationCard`).
    public nonisolated static let migrationNoteKey = "direct-connection-migration-note"

    /// Happy Desktop's Local onboarding shows one universal QR
    /// (`https://link.happy.page/#1/direct?…`) in place of its store
    /// download and in-app code. The phone reads both always; nothing here
    /// gates reading them.
    public nonisolated static let desktopLocalOneQRKey = "desktop-local-one-qr"
    /// Happy Desktop's Happy Cloud onboarding offers its sign-in QR
    /// (`https://link.happy.page/#1/signin?…`), approved on a phone. The
    /// phone approves one whenever it reads it; nothing here gates that.
    public nonisolated static let desktopCloudQRSignInKey = "desktop-cloud-qr-signin"

    /// Which first screen a new install sees: its variants are
    /// `WelcomeVariant`'s names (`WelcomeAssignment`).
    public nonisolated static let mobileOnboardingKey = "mobile-onboarding"

    public static let migrationNote = FeatureFlag(key: migrationNoteKey)
    public static let desktopLocalOneQR = FeatureFlag(key: desktopLocalOneQRKey)
    public static let desktopCloudQRSignIn = FeatureFlag(key: desktopCloudQRSignInKey)
    public static let mobileOnboarding = FeatureFlag(key: mobileOnboardingKey)
    /// Every flag the app asks PostHog for, in one request.
    public static var all: [FeatureFlag] { [migrationNote, desktopLocalOneQR, desktopCloudQRSignIn, mobileOnboarding] }

    public nonisolated let key: String
    /// Harnesses: the answer, and nothing asked.
    public var fixedAnswer: Bool?
    /// Whether the answer counts: set by whatever asks PostHog, while it
    /// may. Left false, as in a build without analytics, the flag is off.
    public var isAnswering = false {
        didSet { if isAnswering != oldValue { notify() } }
    }
    /// PostHog's last answer this launch; nil before one.
    public private(set) var answer: FlagAnswer?

    private var observers: [UUID: () -> Void] = [:]

    public init(key: String) {
        self.key = key
    }

    /// Whether the flag is on; `optedOut`, the open account's own setting.
    public func isOn(optedOut: Bool) -> Bool {
        guard !optedOut else { return false }
        if let fixedAnswer { return fixedAnswer }
        return isAnswering && answer?.isOn == true
    }

    public func observe(_ handler: @escaping () -> Void) -> AccountsObservation {
        let id = UUID()
        observers[id] = handler
        return AccountsObservation { [weak self] in
            Task { @MainActor [weak self] in _ = self?.observers.removeValue(forKey: id) }
        }
    }

    /// PostHog's answer; nil drops it.
    public func store(_ value: FlagAnswer?) {
        guard answer != value else { return }
        answer = value
        notify()
    }

    private func notify() {
        for observer in observers.values { observer() }
    }
}
