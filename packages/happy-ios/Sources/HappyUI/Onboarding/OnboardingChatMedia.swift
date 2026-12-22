#if canImport(UIKit)
import AVFoundation
import HappyCore
import UIKit
import UniformTypeIdentifiers

/// The onboarding chat's pictures, recordings and files, for the app's own
/// media pieces, as a channel's are (`ChannelMedia`): the tile
/// (`ChatMediaView`), the viewer that swipes between pictures and zooms
/// (`PictureViewController`), the system player (`VideoOpening`) and Quick
/// Look (`FilePreview`). One kind of picture (`OnboardingChatImage`),
/// wherever it shows: under the agent's words or on an option's tile. Its
/// bytes come from its https address over the phone's network, or from the
/// chat's own media by digest with the chat's sign-in (`read`); kept while
/// memory allows (a digest's bytes never change).
@MainActor
final class OnboardingChatMedia: NSObject, ChatMediaSource, ChatMediaPlaying, ChatFileSource {
    private enum Item {
        case image(OnboardingChatImage)
        case video(URL)
    }

    /// The chat's media by digest.
    private let read: @Sendable (String) async throws -> Data
    private var items: [String: Item] = [:]
    private var reading: [String: Task<Data?, Never>] = [:]
    private let bytes = NSCache<NSString, NSData>()
    private let pictures = NSCache<NSString, UIImage>()

    init(read: @escaping @Sendable (String) async throws -> Data) {
        self.read = read
        bytes.totalCostLimit = 32 * 1024 * 1024
        super.init()
        NotificationCenter.default.addObserver(self, selector: #selector(memoryWarning), name: UIApplication.didReceiveMemoryWarningNotification, object: nil)
    }

    @objc private func memoryWarning() {
        bytes.removeAllObjects()
        pictures.removeAllObjects()
    }

    // MARK: Items

    nonisolated static func key(_ image: OnboardingChatImage) -> String {
        switch image.source {
        case .media(let digest): "onboarding/media/\(digest)"
        case .url(let url): "onboarding/url/\(url.absoluteString)"
        }
    }

    /// A picture, as the tile draws it; `covers`: it fills a square tile, cropped.
    func media(_ image: OnboardingChatImage, label: String, covers: Bool = false) -> ChatMedia {
        let key = Self.key(image)
        items[key] = .image(image)
        return ChatMedia(key: key, isVideo: false, thumbhash: nil, label: label, covers: covers)
    }

    /// A recording, its first frame under the play button.
    func media(video url: URL, label: String) -> ChatMedia {
        let key = "onboarding/video/\(url.absoluteString)"
        items[key] = .video(url)
        return ChatMedia(key: key, isVideo: true, thumbhash: nil, label: label)
    }

    /// A file to preview, as Quick Look reads it: named as its address
    /// names it, so it opens as what it is. Its address rides in the
    /// media's `toolCallId`, read back by `download(_:to:)`.
    func file(_ url: URL, title: String?) -> Media {
        let last = url.lastPathComponent
        let name = (last as NSString).pathExtension.isEmpty ? (title ?? url.host() ?? "file") : last
        let mime = UTType(filenameExtension: (last as NSString).pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        return Media(toolCallId: url.absoluteString, index: 0, item: .init(kind: "file", name: name, mimeType: mime))
    }

    // MARK: ChatMediaSource

    func cachedImage(_ key: String, pixels: Int) -> UIImage? {
        pictures.object(forKey: "\(key)#\(pixels)" as NSString)
    }

    func image(_ key: String, pixels: Int) async -> UIImage? {
        let image: UIImage?
        switch items[key] {
        case .image(let picture)?:
            guard let data = await data(key, picture) else { return nil }
            image = await Task.detached(priority: .userInitiated) { Images.decode(data, maxPixels: pixels) }.value
        case .video(let url)?:
            image = await poster(url, pixels: pixels)
        case nil:
            return nil
        }
        if let image { pictures.setObject(image, forKey: "\(key)#\(pixels)" as NSString) }
        return image
    }

    /// A picture's bytes, read once however many tiles ask at a time.
    private func data(_ key: String, _ image: OnboardingChatImage) async -> Data? {
        if let kept = bytes.object(forKey: key as NSString) { return kept as Data }
        if let running = reading[key] { return await running.value }
        let read = read
        let task = Task<Data?, Never> {
            switch image.source {
            case .media(let digest): return try? await read(digest)
            case .url(let url): return await Self.fetch(url)
            }
        }
        reading[key] = task
        let data = await task.value
        reading[key] = nil
        if let data { bytes.setObject(data as NSData, forKey: key as NSString, cost: data.count) }
        return data
    }

    private nonisolated static func fetch(_ url: URL) async -> Data? {
        guard let (data, response) = try? await URLSession.shared.data(from: url),
              let status = (response as? HTTPURLResponse)?.statusCode, (200..<300).contains(status) else { return nil }
        return data
    }

    /// A recording's first frame, read from its address.
    private func poster(_ url: URL, pixels: Int) async -> UIImage? {
        let generator = AVAssetImageGenerator(asset: AVURLAsset(url: url))
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: pixels, height: pixels)
        guard let frame = try? await generator.image(at: .zero) else { return nil }
        return UIImage(cgImage: frame.image)
    }

    // MARK: ChatMediaPlaying

    /// A recording streams from its address in the system's player.
    func player(_ key: String) -> AVPlayer? {
        guard case .video(let url)? = items[key] else { return nil }
        return AVPlayer(url: url)
    }

    // MARK: ChatFileSource

    func download(_ media: Media, to url: URL) async -> Bool {
        guard let address = URL(string: media.toolCallId), address.scheme == "https" else { return false }
        guard let (file, response) = try? await URLSession.shared.download(from: address),
              let status = (response as? HTTPURLResponse)?.statusCode, (200..<300).contains(status) else { return false }
        return await Task.detached(priority: .userInitiated) { () -> Bool in
            let manager = FileManager.default
            try? manager.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? manager.removeItem(at: url)
            return (try? manager.moveItem(at: file, to: url)) != nil
        }.value
    }
}
#endif
