#if canImport(UIKit)
import HappyCore
import HappyCrypto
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
}

/// A Gen UI card's pictures on a canvas, `media/<n>` read by its index
/// through `read` and decoded off the main thread.
@MainActor
final class AutomatonCanvasFiles: GenUIViewerFiles, ChatMediaSource {
    private let read: @Sendable (Int) async throws -> Data

    init(read: @escaping @Sendable (Int) async throws -> Data) { self.read = read }

    private func index(_ path: String) -> Int? {
        guard let index = Int(path.dropFirst("media/".count)), index >= 0, path == "media/\(index)" else { return nil }
        return index
    }

    func viewerPicture(_ path: String) -> Picture? {
        guard index(path) != nil else { return nil }
        return Picture(key: path, thumbhash: nil, label: Strings.picture)
    }

    func image(_ path: String, pixels: Int) async -> UIImage? {
        guard let index = index(path), let data = try? await read(index) else { return nil }
        return await Task.detached(priority: .userInitiated) { Images.decode(data, maxPixels: pixels) }.value
    }

    func fileBytes(_ key: String) async -> Data? {
        guard let index = index(key) else { return nil }
        return try? await read(index)
    }

    /// Nothing names it but its bytes.
    func film(_ path: String) async -> (data: Data, name: String)? {
        guard let data = await fileBytes(path) else { return nil }
        return (data, await Task.detached { Hashing.sha256(data).map { String(format: "%02x", $0) }.joined() }.value)
    }
}
#endif
