#if canImport(UIKit)
import HappyCore
import UIKit

/// The screen a vault, or a Happy Agent's Surface, opens on the phone, from a link, the Feed or
/// search, so a kind's screen is chosen in one place. Todo lists,
/// documents and calendars are artifacts (`ArtifactScreens`); a system
/// monitor is the connection's, in Settings; chats say they aren't
/// available, as vaults do while `SurfaceKinds.vaultsEnabled` is off.
@MainActor
enum SurfaceScreens {
    /// The screen for `surface`, which the person is opening: the Feed
    /// counts it seen.
    static func make(session: Session, surface: AgentWire.Surface) -> UIViewController {
        guard SurfaceKinds.shown(surface.type) else {
            return SurfaceElsewhereViewController(surface: surface, message: Strings.Surfaces.notAvailable, identifier: "surface-not-available")
        }
        let subject = FeedSubject(type: session.isCloud && surface.type == "vault" ? "vault" : "surface", id: surface.id)
        Task { [feed = session.engine.feed] in await feed.seen(subject) }
        // Every Surface's screen comes from here; a vault's says so itself.
        if surface.type != "vault" { Task { [engine = session.engine, key = "surface:\(surface.id)"] in await engine.visited(key) } }
        switch surface.type {
        case "vault":
            // Listed but closed to the person's role: its name, and why,
            // with nothing asked of the server.
            let access = session.vaultAccesses[surface.id] ?? (surface.access != nil ? surface.vaultAccess : session.vaultAccess(surface.id))
            if access.isLocked { return SurfaceElsewhereViewController(surface: surface, message: Strings.Vaults.locked, identifier: "vault-locked") }
            return VaultViewController(session: session, surfaceId: surface.id, vaultName: surface.name.isEmpty ? Strings.Vaults.title : surface.name)
        default:
            return SurfaceElsewhereViewController(surface: surface)
        }
    }
}
#endif
