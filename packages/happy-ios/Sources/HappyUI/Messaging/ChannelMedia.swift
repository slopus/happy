#if canImport(UIKit)
import AVKit
import HappyCore
import HappyLayout
import UIKit

/// A channel's attachments for the agent chat's own media pieces: the
/// transcript's tiles and file cards (`ChatMediaView`), the picture viewer
/// that swipes between them, zooms, shares and saves (`PictureViewController`),
/// the system player with the tile's download ring (`VideoOpening`), and
/// Quick Look (`FilePreview`). Each file reads through the channel's
/// authenticated route into the media library, cached per channel and variant.
@MainActor
final class ChannelMedia: ChatMediaPlaying, ChatMediaSharing, ChatFileSource {
    private let channelId: String
    private let client: AgentClient
    private let library: MediaLibrary
    private let queue: PictureQueue
    private var streams: [String: MediaStream] = [:]
    /// Where shared files are written for the share sheet; it goes with the screen.
    private let shared = FileManager.default.temporaryDirectory.appendingPathComponent("MessagingShare/\(ClientID.make())", isDirectory: true)

    init(session: Session, channelId: String) {
        self.channelId = channelId
        client = session.client
        queue = session.images.queue
        library = session.media ?? MediaLibrary(namespace: "messaging/preview/\(session.accountID)", directory: FileManager.default.temporaryDirectory.appendingPathComponent("messaging-preview-\(ClientID.make())", isDirectory: true))
    }

    deinit {
        let shared = shared
        Task.detached { try? FileManager.default.removeItem(at: shared) }
    }

    private func source(_ file: MessagingWire.File, _ variant: MessagingWire.FileVariant? = nil) -> (String, MediaSource) {
        let channelId = origins[file.digest] ?? channelId
        return ("messaging/\(channelId)/\(file.digest)/\(variant?.rawValue ?? "original")/\(file.photo?.preview?.digest ?? file.video?.poster?.digest ?? "")",
         client.messagingMedia(channelId, file: file, variant: variant))
    }

    /// The files the transcript shows, by digest, and the sends' files on
    /// this phone by piece ID: what the chat's media keys name.
    var files: [String: MessagingWire.File] = [:]
    /// The channel a file is read through, by digest, where it isn't this
    /// one: a message's on its way here from there.
    var origins: [String: String] = [:]
    var sent: [String: URL] = [:]
    /// Each send's file's digest, by piece ID: the attachment it becomes.
    var digests: [String: String] = [:]
    /// The pictures of the Gen UI cards Happy posted, by digest: no file
    /// of a message, read whole by their digest alone.
    var cardPictures: Set<String> = []
    private let pictures = NSCache<NSString, UIImage>()

    /// The file an attachment's key (`Media.key`) names.
    func file(_ key: String) -> MessagingWire.File? {
        guard key.hasPrefix("attachment/") else { return nil }
        let digest = String(key.dropFirst("attachment/".count))
        return MessageForward.isPreviewDigest(digest) ? nil : files[digest]
    }

    /// A send's own copy on this phone, by its key (`MediaLoader.sentKey`).
    private func sentFile(_ key: String) -> URL? {
        key.hasPrefix("sent/") ? sent[String(key.dropFirst("sent/".count))] : nil
    }

    /// Whether `key` is a recording, as the transcript's tile says.
    func isVideo(_ key: String) -> Bool {
        if let file = file(key) { return file.kind == .video }
        return sentFile(key).map { ["mov", "mp4", "m4v"].contains($0.pathExtension.lowercased()) } ?? false
    }

    /// Whether `key` opens in Quick Look rather than the picture viewer.
    func isDocument(_ key: String) -> Bool { file(key)?.kind == .document }

    private func picture(_ file: MessagingWire.File, variant: MessagingWire.FileVariant? = nil, pixels: Int, place: @escaping PictureQueue.Place) async -> UIImage? {
        let (id, source) = source(file, variant)
        guard let bytes = await library.picture(id, source: source, queue: queue, place: place) else { return nil }
        return await Task.detached(priority: .userInitiated) { Images.decode(bytes, maxPixels: pixels) }.value
    }

    /// The first frame of a recording the server holds no poster of, as one
    /// forwarded from an agent's chat: read through its stream, the few
    /// ranges it takes, kept for when it plays.
    private func firstFrame(_ key: String, _ file: MessagingWire.File, pixels: Int) async -> UIImage? {
        let (id, source) = source(file)
        let asset = stream(key, file).asset()
        await library.downloads.phase(id, source: source)
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: pixels, height: pixels)
        guard let frame = try? await generator.image(at: .zero) else { return nil }
        return UIImage(cgImage: frame.image)
    }

    private func stream(_ key: String, _ file: MessagingWire.File) -> MediaStream {
        if let held = streams[key] { return held }
        let (id, source) = source(file)
        let made = MediaStream(downloads: library.downloads, id: id, source: source, name: file.name, mimeType: file.mime)
        streams[key] = made
        return made
    }

    /// A tap on a tile's ring: pause what is going, else read it.
    func toggleDownload(_ key: String) {
        guard let file = file(key) else { return }
        let (id, source) = source(file)
        Task { await library.downloads.toggle(id, source: source) }
    }

    /// Whether the whole file is here, from the board's last word.
    func isDownloaded(_ key: String) -> Bool {
        guard let found = download(key) else { return true }
        return DownloadRings.shared.phase(found.boardKey)?.isComplete == true
    }

    // MARK: ChatMediaSource

    /// The transcript's pictures, as the chat reads its own: a photo's
    /// preview or a video's poster (its first frame where there is none),
    /// through the channel's file route; a send's from its copy on this
    /// phone. The viewer asks for more pixels than a preview has, and gets
    /// the original.
    func cachedImage(_ key: String, pixels: Int) -> UIImage? {
        pictures.object(forKey: "\(key)#\(pixels)" as NSString)
    }

    func image(_ key: String, pixels: Int) async -> UIImage? { await image(key, pixels: pixels, place: { .visible }) }

    func isKept(_ key: String, pixels: Int) async -> Bool {
        guard let file = file(key) else { return sentFile(key) != nil }
        guard let variant = pictureVariant(file, pixels: pixels) else { return false }
        let (id, _) = source(file, variant.value), store = library.store
        return await Task.detached(priority: .userInitiated) { store.isComplete(id) }.value
    }

    private struct PictureVariant { let value: MessagingWire.FileVariant? }

    /// Which of a file's pictures `pixels` takes: a video's poster, a
    /// photo's preview, or the original (`value` nil); nil for no picture.
    private func pictureVariant(_ file: MessagingWire.File, pixels: Int) -> PictureVariant? {
        if file.kind == .document || (file.kind == .video && file.video?.poster == nil) { return nil }
        if file.kind == .video { return PictureVariant(value: .poster) }
        let preview = file.photo?.preview
        let whole = file.kind == .photo && (preview == nil || pixels > max(preview?.width ?? 0, preview?.height ?? 0))
        return PictureVariant(value: whole ? nil : .preview)
    }

    func image(_ key: String, pixels: Int, place: @escaping PictureQueue.Place) async -> UIImage? {
        var image: UIImage?
        if let file = file(key) {
            if file.kind == .video, file.video?.poster == nil {
                image = await firstFrame(key, file, pixels: pixels)
            } else {
                guard let variant = pictureVariant(file, pixels: pixels) else { return nil }
                image = await picture(file, variant: variant.value, pixels: pixels, place: place)
            }
        } else if key.hasPrefix("attachment/"), case let digest = String(key.dropFirst("attachment/".count)), !MessageForward.isPreviewDigest(digest), cardPictures.contains(digest) {
            let channelId = origins[digest] ?? channelId
            let source = client.messagingMedia(channelId, digest: digest)
            guard let bytes = try? await library.downloads.data("messaging/\(channelId)/\(digest)/card", source: source) else { return nil }
            image = await Task.detached(priority: .userInitiated) { Images.decode(bytes, maxPixels: pixels) }.value
        } else if let url = sentFile(key) {
            // Kept under the attachment it becomes too, so its tile keeps
            // it once the server has it rather than reading it back.
            let digest = digests[String(key.dropFirst("sent/".count))]
            image = await Task.detached(priority: .userInitiated) { Images.decode(url, maxPixels: pixels) }.value
            if let image, let digest {
                pictures.setObject(image, forKey: "attachment/\(digest)#\(pixels)" as NSString)
            }
        }
        if let image { pictures.setObject(image, forKey: "\(key)#\(pixels)" as NSString) }
        return image
    }

    func stickerData(_ key: String) async -> Data? {
        if let file = file(key) {
            let (id, source) = source(file)
            return try? await library.downloads.data(id, source: source)
        }
        // Still on its way: the channel doesn't hold it yet, the picker does.
        guard key.hasPrefix("attachment/") else { return nil }
        let digest = String(key.dropFirst("attachment/".count))
        guard !MessageForward.isPreviewDigest(digest) else { return nil }
        return try? await client.image(AgentClient.stickerImagePath(StickerRules.digest(digest)))
    }

    /// A recording's download, which its tile's ring shows, and its length for the badge.
    func download(_ key: String) -> ChatDownload? {
        guard let file = file(key), let video = file.video else { return nil }
        return ChatDownload(boardKey: library.key(source(file).0), duration: video.durationMs / 1000)
    }

    func publishDownload(_ key: String) {
        guard let file = file(key), file.kind == .video else { return }
        let (id, source) = source(file)
        Task { await library.downloads.phase(id, source: source) }
    }

    // MARK: ChatMediaPlaying

    /// A player for a recording, streaming from what is here and from the
    /// channel as it plays; the rest reads on behind it.
    func player(_ key: String) -> AVPlayer? {
        if let url = sentFile(key), isVideo(key) { return AVPlayer(url: url) }
        guard let file = file(key), file.kind == .video else { return nil }
        let (id, source) = source(file)
        Task { await library.downloads.download(id, source: source, priority: .user) }
        return AVPlayer(playerItem: AVPlayerItem(asset: stream(key, file).asset()))
    }

    // MARK: ChatMediaSharing

    /// The original, named as it was sent, for the share sheet (which
    /// offers Save Image and Save Video).
    func shareable(_ key: String) async -> URL? {
        if let url = sentFile(key) { return url }
        guard let file = file(key) else { return nil }
        let name = (file.name as NSString).lastPathComponent
        let target = shared.appendingPathComponent(file.digest, isDirectory: true).appendingPathComponent(name.isEmpty ? "attachment" : name)
        return await copy(file, to: target) ? target : nil
    }

    func exportOffered(_ key: String) -> [MediaExportAction]? {
        if let file = file(key) { return MediaExportAction.offered(mimeType: file.mime, video: file.kind == .video, name: file.name) }
        return sentFile(key) == nil ? nil : MediaExportAction.offered(mimeType: isVideo(key) ? nil : "image/*", video: isVideo(key))
    }

    // MARK: ChatFileSource

    func download(_ media: Media, to url: URL) async -> Bool {
        guard let file = file(media.key) else { return false }
        return await copy(file, to: url)
    }

    /// The whole file, read into the library first, linked to `url`.
    private func copy(_ file: MessagingWire.File, to url: URL) async -> Bool {
        let (id, source) = source(file)
        guard (try? await library.downloads.complete(id, source: source, priority: .user)) != nil else { return false }
        let complete = library.store.completeURL(id)
        return await Task.detached(priority: .userInitiated) { () -> Bool in
            let manager = FileManager.default
            if manager.fileExists(atPath: url.path) { return true }
            try? manager.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            if (try? manager.linkItem(at: complete, to: url)) != nil { return true }
            return (try? manager.copyItem(at: complete, to: url)) != nil
        }.value
    }
}
#endif
