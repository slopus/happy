#if canImport(AVFoundation) && canImport(ImageIO)
import Foundation

/// The shared picker owns its files until send. The channel outbox needs
/// copies that survive the composer, hashes of those exact bytes, a
/// poster for each video, and each picture's upright size and thumbhash,
/// so its tile is the server copy's box while it goes. Do this away from
/// the UI before enqueueing.
public enum ChannelUploadPreparation {
    public static func copy(_ attachment: OutgoingAttachment, into directory: URL) async throws -> MessagingDraftFile {
        let id = ClientID.make()
        let folder = directory.appendingPathComponent(id, isDirectory: true)
        let target = folder.appendingPathComponent("content").appendingPathExtension(attachment.fileURL.pathExtension)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        do {
            try FileManager.default.copyItem(at: attachment.fileURL, to: target)
            let poster = attachment.mimeType.hasPrefix("video/") ? try await MessagingDraftMedia.makePoster(for: target) : nil
            let shape = await MessagingDraftMedia.shape(of: target, mime: attachment.mimeType, poster: poster)
            return try MessagingDraftFile(id: id, url: target, name: attachment.name, mime: attachment.mimeType, size: attachment.size, poster: poster,
                                          width: shape?.width ?? attachment.width, height: shape?.height ?? attachment.height,
                                          thumbhash: shape?.thumbhash ?? attachment.thumbhash)
        } catch {
            try? FileManager.default.removeItem(at: folder)
            throw error
        }
    }
}
#endif
