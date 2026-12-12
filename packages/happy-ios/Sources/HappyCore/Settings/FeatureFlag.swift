import Foundation

/// One of PostHog's feature flags for this install. Only the answer lives
/// here, in memory for this launch: asking PostHog is the analytics
/// module's, for its install id, so a build without that module never asks
/// and every flag reads as off.
///
/// A flag is on only for a yes while something may ask. No ask allowed,
/// an opted-out person, a request on its way, a failure or no answer yet
/// all read as off, and nothing waits on it: startup, connections and
/// pairing never ask. A multivariate flag's variant is read the same way:
/// none while it is off.
@MainActor
public final class FeatureFlag {
    /// PostHog's answer for one flag: on or off, and a multivariate
    /// flag's variant while on (nil for a boolean flag).
    public struct Answer: Equatable, Sendable {
        public var enabled: Bool
        public var variant: String?

        public init(enabled: Bool, variant: String? = nil) {
            self.enabled = enabled
            self.variant = variant
        }

        public static let on = Answer(enabled: true)
        public static let off = Answer(enabled: false)
        public static func variant(_ name: String) -> Answer { Answer(enabled: true, variant: name) }
    }

    /// The Happy CLI home's migration card (`DesktopMigrationCard`).
    public nonisolated static let migrationNoteKey = "direct-connection-migration-note"
    /// The mobile-cloud-desktop-first experiment: Start's Happy Cloud opens
    /// how to start on a computer first (`test`) or the sign-in (`control`).
    /// Temporary: delete with its experiment.
    public nonisolated static let cloudDesktopFirstKey = "mobile-cloud-desktop-first"

    public static let migrationNote = FeatureFlag(key: migrationNoteKey)
    public static let cloudDesktopFirst = FeatureFlag(key: cloudDesktopFirstKey)
    /// Every flag the app asks PostHog for, in one request.
    public static var all: [FeatureFlag] { [migrationNote, cloudDesktopFirst] }

    public nonisolated let key: String
    /// Harnesses and debug runs: the answer, and nothing asked.
    public var fixedAnswer: Answer?
    /// Whether the answer counts: set by whatever asks PostHog, while it
    /// may. Left false, as in a build without analytics, the flag is off.
    public var isAnswering = false {
        didSet { if isAnswering != oldValue { notify() } }
    }
    /// PostHog's last answer this launch; nil before one.
    public private(set) var answer: Answer?

    private var observers: [UUID: () -> Void] = [:]

    public init(key: String) {
        self.key = key
    }

    /// Whether the flag is on; `optedOut`, the open account's own setting.
    public func isOn(optedOut: Bool) -> Bool {
        current(optedOut: optedOut)?.enabled == true
    }

    /// A multivariate flag's variant while it is on; nil when it is off or
    /// unknown, which a person sees as control.
    public func variant(optedOut: Bool) -> String? {
        guard let answer = current(optedOut: optedOut), answer.enabled else { return nil }
        return answer.variant
    }

    private func current(optedOut: Bool) -> Answer? {
        guard !optedOut else { return nil }
        if let fixedAnswer { return fixedAnswer }
        return isAnswering ? answer : nil
    }

    public func observe(_ handler: @escaping () -> Void) -> AccountsObservation {
        let id = UUID()
        observers[id] = handler
        return AccountsObservation { [weak self] in
            Task { @MainActor [weak self] in _ = self?.observers.removeValue(forKey: id) }
        }
    }

    /// PostHog's answer; nil drops it.
    public func store(_ value: Answer?) {
        guard answer != value else { return }
        answer = value
        notify()
    }

    private func notify() {
        for observer in observers.values { observer() }
    }
}
