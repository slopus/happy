import Foundation

/// Which artifact a screen, a page or a card is of: one in the catalog, or
/// the one a task holds (`ServerDocument.Kind.artifact`), by its agent.
/// Both are served in the same shapes, from routes of their own.
///
/// Agent IDs and artifact IDs share one alphabet, and an artifact's may be
/// chosen, so a bare ID says nothing of which it is: every route, cache,
/// page origin and card is made from this, never from `id` alone. What an
/// answer calls itself (`artifactId`, `id`) is never its identity either:
/// the source is the route that was asked.
public enum ArtifactSource: Hashable, Sendable {
    case catalog(String)
    case task(String)

    public var id: String {
        switch self {
        case .catalog(let id), .task(let id): id
        }
    }

    /// The key anything kept of it is under: no ID holds a slash, so one
    /// of either kind is never taken for the other's.
    public var key: String {
        switch self {
        case .catalog(let id): "artifact/\(id)"
        case .task(let id): "task-artifact/\(id)"
        }
    }

    /// Its routes' base.
    public var path: String {
        switch self {
        case .catalog(let id): "/v0/artifacts/\(AgentClient.escape(id))"
        case .task(let id): "/v0/task-artifacts/\(AgentClient.escape(id))"
        }
    }

    public var isTask: Bool { if case .task = self { true } else { false } }
}
