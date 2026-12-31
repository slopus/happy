import Foundation
import HappyWire

/// The artifact a task holds (`ServerDocument.Kind.artifact`), on a Happy
/// Cloud server with its `task_artifacts` flag on. Its files, versions and
/// page API are a catalog artifact's, under routes of its own
/// (`ArtifactSource.task`); its name, picture, readers and conversation are
/// its task's. Agents make and change it. It is in no catalog.
public enum TaskArtifact {
    /// The `GET /v0/config` feature flag that turns them on.
    public static let featureFlag = "task_artifacts"
    /// Said to whoever may read the task as a version is made.
    public static let event = "taskArtifact.updated"
    /// What it may be here. One of any other type is the plain task it is.
    public static let types: Set<String> = ["html", "markdown", "gen_ui", "image", "image_series", "video", "document", "model"]

    /// Yields each time `id`'s latest version is to be read again: one was
    /// made, or events may have been missed. Read at once besides.
    public static func news(of id: String, in store: Store) async -> AsyncStream<Void> {
        let events = await store.events(matching: [event], wanted: { $0["payload"]?["taskArtifactId"]?.stringValue == id })
        let (stream, continuation) = AsyncStream.makeStream(of: Void.self, bufferingPolicy: .bufferingNewest(1))
        let following = Task {
            for await _ in events { continuation.yield() }
            continuation.finish()
        }
        continuation.onTermination = { _ in following.cancel() }
        return stream
    }
}
