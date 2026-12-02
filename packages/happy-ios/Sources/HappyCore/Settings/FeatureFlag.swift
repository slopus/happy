import Foundation

/// One of PostHog's feature flags for this install. Only the answer lives
/// here, in memory for this launch: asking PostHog is the analytics
/// module's, for its install id, so a build without that module never asks
/// and every flag reads as off.
///
/// A flag is on only for a yes while something may ask. No ask allowed,
/// an opted-out person, a request on its way, a failure or no answer yet
/// all read as off, and nothing waits on it: startup, connections and
/// pairing never ask.
@MainActor
public final class FeatureFlag {
    /// The Happy CLI home's migration card (`DesktopMigrationCard`).
    public nonisolated static let migrationNoteKey = "direct-connection-migration-note"
    /// Happy Cloud's ways in, on top of the build's default
    /// (`HappyCloud.isOffered`).
    public nonisolated static let cloudOnboardingKey = "happy-cloud-onboarding"

    public static let migrationNote = FeatureFlag(key: migrationNoteKey)
    public static let cloudOnboarding = FeatureFlag(key: cloudOnboardingKey)
    /// Every flag the app asks PostHog for, in one request.
    public static var all: [FeatureFlag] { [migrationNote, cloudOnboarding] }

    public nonisolated let key: String
    /// Harnesses: the answer, and nothing asked.
    public var fixedAnswer: Bool?
    /// Whether the answer counts: set by whatever asks PostHog, while it
    /// may. Left false, as in a build without analytics, the flag is off.
    public var isAnswering = false {
        didSet { if isAnswering != oldValue { notify() } }
    }
    /// PostHog's last answer this launch; nil before one.
    public private(set) var answer: Bool?

    private var observers: [UUID: () -> Void] = [:]

    public init(key: String) {
        self.key = key
    }

    /// Whether the flag is on; `optedOut`, the open account's own setting.
    public func isOn(optedOut: Bool) -> Bool {
        guard !optedOut else { return false }
        if let fixedAnswer { return fixedAnswer }
        return isAnswering && answer == true
    }

    public func observe(_ handler: @escaping () -> Void) -> AccountsObservation {
        let id = UUID()
        observers[id] = handler
        return AccountsObservation { [weak self] in
            Task { @MainActor [weak self] in _ = self?.observers.removeValue(forKey: id) }
        }
    }

    /// PostHog's answer; nil drops it.
    public func store(_ value: Bool?) {
        guard answer != value else { return }
        answer = value
        notify()
    }

    private func notify() {
        for observer in observers.values { observer() }
    }
}
