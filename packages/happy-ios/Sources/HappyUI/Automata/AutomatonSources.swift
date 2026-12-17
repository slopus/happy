#if canImport(UIKit)
import HappyCore
import HappyWire
import UIKit

/// Where a canvas's bytes are read from: an `html` widget's page, a `file`
/// widget's bytes, a `genui` widget's pictures, and an `activity` widget's
/// activity with its pictures (API.md "Automata", "Activities"), each over
/// the connection's own client.
struct AutomatonCanvasBytes: Sendable {
    let client: AgentClient
    let automatonId: String

    func html(_ widgetId: String) async throws -> String {
        try await client.canvasHTML(automatonId, widgetId)
    }

    func file(_ widgetId: String) async throws -> Data {
        try await client.canvasFile(automatonId, widgetId)
    }

    func media(_ widgetId: String, index: Int) async throws -> Data {
        try await client.canvasMedia(automatonId, widgetId, index: index)
    }

    /// `GET /v0/activities/:id`'s activity.
    func activity(_ activityId: String) async throws -> JSONValue {
        let value = try JSONValue.decode(try await client.image(AutomataWire.Paths.activity(activityId)))
        guard let activity = value["activity"], activity.objectValue != nil else { throw AgentClientError.invalidResponse }
        return activity
    }

    func activityMedia(_ activityId: String, index: Int) async throws -> Data {
        try await client.image(AutomataWire.Paths.activityMedia(activityId, index))
    }

    /// An automaton's picture.
    func avatar() async throws -> Data {
        try await client.image(AutomataWire.Paths.avatar(automatonId))
    }
}

/// A Gen UI card's pictures on a canvas, `media/<n>` read by its index
/// through `read` and decoded off the main thread.
struct AutomatonCanvasFiles: GenUIFiles {
    let read: @Sendable (Int) async throws -> Data

    func image(_ path: String, pixels: Int) async -> UIImage? {
        guard path.hasPrefix("media/"), let index = Int(path.dropFirst("media/".count)), let data = try? await read(index) else { return nil }
        return await Task.detached(priority: .userInitiated) { Images.decode(data, maxPixels: pixels) }.value
    }
}
#endif
