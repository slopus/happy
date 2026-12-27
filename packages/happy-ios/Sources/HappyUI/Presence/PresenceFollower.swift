#if canImport(UIKit)
import HappyCore
import UIKit

/// One person's presence and status on a screen that shows them: followed
/// while it is up, and worded as they stand, "last seen 5 minutes ago"
/// moving on with the clock. Says nothing where the server doesn't serve it.
@MainActor
final class PresenceFollower {
    private let session: Session
    let userId: String
    private var person: PersonPresence?
    private var following: Task<Void, Never>?
    private var ticking: Task<Void, Never>?
    /// The words or the status moved.
    var changed: (() -> Void)?

    init(session: Session, userId: String) {
        self.session = session
        self.userId = userId
    }

    static func served(_ home: HomeSnapshot) -> Bool { home.serves("presence") || home.serves("userStatus") }

    // Not `isolated deinit` (see `Watch`).
    deinit {
        following?.cancel()
        ticking?.cancel()
    }

    private var presence: Presence? { session.home.serves("presence") ? person?.presence : nil }

    /// What they say they are at; nil for nothing.
    var status: UserStatus? {
        guard session.home.serves("userStatus"), let status = person?.status, !status.isEmpty else { return nil }
        return status
    }

    /// "online" or "last seen …"; nil for someone never seen.
    var words: String? { Strings.PresenceLine.words(presence) }

    /// The words with the status's text after them; nil with neither.
    var line: String? {
        let line = [words, status?.text].compactMap { $0?.isEmpty == false ? $0 : nil }.joined(separator: " · ")
        return line.isEmpty ? nil : line
    }

    /// What another read said of them, until the first of this one's.
    func seed(_ known: PersonPresence) {
        guard person == nil else { return }
        person = known
        tick()
        changed?()
    }

    func start() {
        guard following == nil else { return }
        let (store, userId) = (session.engine.presence, userId)
        following = Task { [weak self] in
            for await person in await store.watch(userId) {
                guard let self, !Task.isCancelled else { return }
                self.person = person
                tick()
                changed?()
            }
        }
    }

    func stop() {
        following?.cancel()
        following = nil
        ticking?.cancel()
        ticking = nil
    }

    /// Words again when the clock next changes them.
    private func tick() {
        ticking?.cancel()
        ticking = nil
        guard let presence = person?.presence, !presence.online, let seen = presence.lastSeenAt,
              let next = LastSeen.nextChange(seen, now: Date(), calendar: .autoupdatingCurrent) else { return }
        // A little past it, so the words have changed by then.
        let wait = max(0.1, next.timeIntervalSinceNow + 0.05)
        ticking = Task { [weak self] in
            try? await Task.sleep(for: .seconds(wait))
            guard let self, !Task.isCancelled else { return }
            tick()
            changed?()
        }
    }
}
#endif
