#if canImport(UIKit)
import HappyCore
import UIKit

/// Where Settings' System Monitor opens: the computer's own, where its
/// health says `hostSystemMonitor`; else the first `system_monitor`
/// Surface of its catalog, from an older computer; else a note that there
/// is none to read yet. None is ever made for it.
@MainActor
enum MonitorScreens {
    /// Desktop offers the standalone monitor only when health advertises
    /// a source. Cloud's per-computer monitoring belongs under Compute.
    static func offered(_ home: HomeSnapshot) -> Bool {
        home.serves("hostSystemMonitor") || home.serves("systemMonitorSurfaces")
    }

    static func open(session: Session, from controller: UIViewController) {
        Task { [weak controller] in
            let screen = await make(session: session)
            controller?.navigationController?.pushViewController(screen, animated: true)
        }
    }

    static func make(session: Session) async -> UIViewController {
        let health = try? await session.client.health()
        if health?.capabilities?.hostSystemMonitor == true {
            return MonitorViewController(session: session, source: .host)
        }
        // A cluster has no other.
        guard !session.isCloud else { return none }
        do {
            if let surface = try await session.client.surfaces()?.first(where: { $0.type == "system_monitor" }) {
                return MonitorViewController(session: session, source: .surface(surface.id), name: surface.name)
            }
        } catch {
            return SurfaceElsewhereViewController(title: Strings.Monitor.title, message: Strings.Monitor.unreadable, identifier: "system-monitor-unreadable")
        }
        return none
    }

    private static var none: UIViewController {
        SurfaceElsewhereViewController(title: Strings.Monitor.title, message: Strings.Monitor.none, identifier: "system-monitor-none")
    }
}
#endif
