#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// Whether a session's screens show viewers at all. Only a team has
/// viewers: once the session is known to be one (cloud, or a bootstrap
/// that names the person) and while its computer serves them (not after
/// a 404, until the next stream). Both are watched for the owner's life,
/// not the slot's time in a window: a hidden slot may be off screen.
@MainActor
final class ViewersAvailability {
    private var team = false
    private var available = true
    private var home: Watch?
    private var following: Task<Void, Never>?
    /// Hears `shown` change.
    var changed: (() -> Void)?

    init(session: Session) {
        // Not loaded is not standalone: a cold link's screen comes before
        // the bootstrap that says whose team it is.
        home = session.watchHome { [weak self] home in
            self?.update { $0.team = session.isCloud || home.userId != nil }
        }
        let store = session.engine.viewers
        following = Task { [weak self] in
            for await available in await store.available() {
                self?.update { $0.available = available }
            }
        }
    }

    // Not `isolated deinit` (see `Watch`).
    deinit { following?.cancel() }

    /// Whether the screen shows the viewers.
    var shown: Bool { team && available }

    private func update(_ change: (ViewersAvailability) -> Void) {
        let was = shown
        change(self)
        if shown != was { changed?() }
    }
}

/// The viewers' slot as a header's bar item, on every Surface screen;
/// hidden while the session has no viewers (`ViewersAvailability`).
@MainActor
final class ViewersBarItem: UIBarButtonItem {
    let slot: ViewersSlotView
    private let availability: ViewersAvailability
    /// Hears the item hidden or shown again.
    var changed: (() -> Void)?

    /// The slot for `target` on a screen whose ground is `ground` (the
    /// faces' dot and badge are cut out of it); hidden until it is a team's.
    init(session: Session, target: ViewerTarget, ground: UIColor) {
        slot = ViewersSlotView(session: session, target: target, ground: ground)
        availability = ViewersAvailability(session: session)
        super.init()
        customView = slot
        // Faces in colour on the bar, not on a glass capsule of their own.
        if #available(iOS 26.0, *) { hidesSharedBackground = true }
        isHidden = !availability.shown
        availability.changed = { [weak self] in
            guard let self else { return }
            isHidden = !shown
            changed?()
        }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// Whether the header shows it.
    var shown: Bool { availability.shown }
}

/// Who else has an agent conversation open, floating under its title
/// (`ChatHeaderLayout.viewers`) rather than beside it, so the title keeps
/// the bar's middle. It shows only while someone is here or was within
/// ten minutes; otherwise it stays in the window, unseen, so the screen
/// still says it is looking.
@MainActor
final class ViewersFloat {
    let slot: ViewersSlotView
    private let availability: ViewersAvailability
    /// Hears `shown` change.
    var changed: (() -> Void)? {
        didSet {
            availability.changed = changed
            slot.recentChanged = changed
        }
    }

    init(session: Session, target: ViewerTarget, ground: UIColor) {
        slot = ViewersSlotView(session: session, target: target, ground: ground, alignment: .center)
        availability = ViewersAvailability(session: session)
        // Placed by the screen's own layout, not the bar's constraints.
        slot.translatesAutoresizingMaskIntoConstraints = true
        slot.alpha = 0
    }

    /// Whether it has faces worth floating.
    var shown: Bool { availability.shown && slot.hasRecent }
}
#endif
