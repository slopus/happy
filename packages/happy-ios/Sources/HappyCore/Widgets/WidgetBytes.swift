import Foundation

/// A server's widgets' files, their pictures and web pages, by the digest
/// each is named by (its bytes' SHA-256): kept on this phone for good,
/// whichever widget, place or version shows them, until there are too many
/// (`OfflineFile.Kept`). A digest held is never asked for, and one that
/// isn't is asked for once however many places wait.
public actor WidgetBytes {
    private nonisolated let offline: OfflineFile?
    private let download: @Sendable (_ widgetId: String, _ index: Int, _ digest: String) async throws -> Data?
    private var reading: [String: Task<Data?, Never>] = [:]

    /// `download`: a widget's file `media/<index>` at its digest; nil where it is gone.
    public init(offline: OfflineFile?, download: @escaping @Sendable (_ widgetId: String, _ index: Int, _ digest: String) async throws -> Data?) {
        self.offline = offline
        self.download = download
    }

    /// The file `digest` names, which `widgetId` holds as `media/<index>`; nil when it can't be read now.
    public func read(_ widgetId: String, index: Int, digest: String) async -> Data? {
        // Only a hash names a file here.
        guard WidgetTexts.names(digest) else { return try? await download(widgetId, index, digest) }
        if let task = reading[digest] { return await task.value }
        let task = Task.detached(priority: .userInitiated) { [offline, download] () -> Data? in
            if let kept = offline?.kept(digest, in: .widgetFiles), WidgetTexts.matches(kept, digest) { return kept }
            guard let data = try? await download(widgetId, index, digest), WidgetTexts.matches(data, digest) else { return nil }
            offline?.keep(data, as: digest, in: .widgetFiles)
            return data
        }
        reading[digest] = task
        let data = await task.value
        reading[digest] = nil
        return data
    }
}
