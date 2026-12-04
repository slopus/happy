#if canImport(UIKit)
import AVFoundation
import HappyCore
import ImageIO
import UniformTypeIdentifiers

/// The shared picker owns its files until send. The channel outbox needs
/// copies that survive the composer, hashes of those exact bytes, and a
/// poster for each video. Do this away from the UI before enqueueing.
enum ChannelUploadPreparation {
    static func copy(_ attachment: OutgoingAttachment, into directory: URL) async throws -> MessagingDraftFile {
        let id = ClientID.make()
        let folder = directory.appendingPathComponent(id, isDirectory: true)
        let target = folder.appendingPathComponent("content").appendingPathExtension(attachment.fileURL.pathExtension)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        do {
            try FileManager.default.copyItem(at: attachment.fileURL, to: target)
            var poster: URL?
            if attachment.mimeType.hasPrefix("video/") {
                let reader = AVAssetImageGenerator(asset: AVURLAsset(url: target))
                reader.appliesPreferredTrackTransform = true
                reader.maximumSize = CGSize(width: 1280, height: 1280)
                let frame = try await reader.image(at: .zero)
                let url = folder.appendingPathComponent("poster.jpg")
                guard let destination = CGImageDestinationCreateWithURL(url as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else { throw CocoaError(.fileWriteUnknown) }
                CGImageDestinationAddImage(destination, frame.image, [kCGImageDestinationLossyCompressionQuality: 0.83] as CFDictionary)
                guard CGImageDestinationFinalize(destination),
                      (try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? .max) <= 5 * 1024 * 1024 else { throw CocoaError(.fileWriteUnknown) }
                poster = url
            }
            return try MessagingDraftFile(id: id, url: target, name: attachment.name, mime: attachment.mimeType, size: attachment.size, poster: poster)
        } catch {
            try? FileManager.default.removeItem(at: folder)
            throw error
        }
    }
}
#endif
