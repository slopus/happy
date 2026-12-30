#if canImport(UIKit)
import HappyCore
import UIKit

/// The screen an artifact opens on, chosen in one place for every way in
/// (the Artifacts list, the Feed, search, a link): a todo list and a rich
/// document in their live editors, addressed by the artifact's ID; a
/// calendar, which the phone has no screen for, on the computer; anything
/// else in the artifact viewer at its version.
@MainActor
enum ArtifactScreens {
    static func make(session: Session, artifact: Artifact) -> UIViewController {
        let title = artifact.title
        // Every artifact's screen comes from here: visited (`SidebarVisits`).
        Task { [engine = session.engine, key = "artifact:\(artifact.id)"] in await engine.visited(key) }
        switch artifact.type {
        case "todo", "rich_document", "calendar":
            // Opened: the Feed counts it seen, as the viewer does its own.
            let subject = FeedSubject(type: "artifact", id: artifact.id)
            Task { [feed = session.engine.feed] in await feed.seen(subject) }
            switch artifact.type {
            case "todo": return TodoListViewController(session: session, artifactId: artifact.id, title: title)
            case "rich_document": return DocumentViewController(session: session, artifactId: artifact.id, name: title)
            default:
                return SurfaceElsewhereViewController(title: title.isEmpty ? Strings.Artifacts.kind("calendar") : title, message: Strings.Artifacts.calendarElsewhere, identifier: "calendar-elsewhere")
            }
        default:
            return ArtifactViewController(session: session, artifact: artifact)
        }
    }

    /// The screen for an artifact known only by its ID (a Surface kept for
    /// it): its type and title as the kept catalog has them, else as the
    /// computer says; one neither knows opens in the viewer, which says why.
    static func make(session: Session, artifactId: String, title: String) async -> UIViewController {
        let known = await session.engine.artifacts.current.items.first { $0.id == artifactId && !$0.deleted }
        var type = known?.type ?? ""
        if type.isEmpty { type = (try? await session.client.artifact(.catalog(artifactId)))?["type"]?.stringValue ?? "" }
        let artifact = Artifact(id: artifactId, version: known?.latestVersion ?? 1, type: type, title: known?.title ?? title, followsLatest: true)
        return make(session: session, artifact: artifact)
    }
}
#endif
