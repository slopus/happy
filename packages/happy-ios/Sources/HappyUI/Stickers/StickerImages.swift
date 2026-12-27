#if canImport(UIKit)
import HappyCore
import HappyLayout
import ImageIO
import UIKit

/// What a view needs to draw a sticker: whose bytes, what size, and what
/// VoiceOver says.
struct StickerArt: Equatable, Hashable, Sendable {
    /// Its image's hash where that is known, else the media it is.
    var key: String
    var thumbhash: String?
    /// Its pixels, which its place is made from before a byte arrives.
    var pixels: CGSize
    var animated: Bool
    var label: String

    init(_ media: Media) {
        key = media.attachment.map(StickerRules.digest) ?? media.key
        thumbhash = media.item.thumbhash
        pixels = CGSize(width: media.item.width ?? 0, height: media.item.height ?? 0)
        animated = media.item.animated == true
        label = Strings.Stickers.label(media.item.sticker?.description ?? "")
    }

    init(_ sticker: Sticker) {
        self.init(sticker.media)
    }
}

/// A sticker's pictures: decoded, and with its line and shadow drawn into
/// the same bitmap (`StickerOutline`), so the screen only ever shows one
/// flat picture. All of it off the main thread.
enum StickerPainter {
    /// One frame of `source` in a bitmap `StickerMetrics.outset` larger all
    /// round than `size`, with its line and shadow when `outlined`.
    static func paint(_ source: CGImageSource, frame index: Int, size: CGSize, scale: CGFloat, outlined: Bool) -> UIImage? {
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceShouldCache: false,
            kCGImageSourceThumbnailMaxPixelSize: Int((max(size.width, size.height) * scale).rounded(.up)),
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, index, options as CFDictionary) else { return nil }
        return paint(image, size: size, scale: scale, outlined: outlined)
    }

    static func paint(_ image: CGImage, size: CGSize, scale: CGFloat, outlined: Bool) -> UIImage? {
        let outset = StickerMetrics.outset
        let width = Int(((size.width + 2 * outset) * scale).rounded(.up))
        let height = Int(((size.height + 2 * outset) * scale).rounded(.up))
        // The screen's own order, so showing one copies nothing.
        guard width > 0, height > 0, let context = CGContext(
            data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4, space: CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
        ) else { return nil }
        context.interpolationQuality = .high
        context.draw(image, in: CGRect(x: outset * scale, y: outset * scale, width: size.width * scale, height: size.height * scale))
        if outlined, let data = context.data {
            let count = width * height * 4
            StickerOutline.draw(in: UnsafeMutableBufferPointer(start: data.bindMemory(to: UInt8.self, capacity: count), count: count), width: width, height: height, scale: Double(scale))
        }
        return context.makeImage().map { UIImage(cgImage: $0, scale: scale, orientation: .up) }
    }

    static func source(_ data: Data) -> CGImageSource? {
        CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary)
    }
}

/// An animated sticker's frames, painted one at a time on a queue of their
/// own. Never holds one: who asked does.
final class StickerFrames: @unchecked Sendable {
    let delays: [Double]
    /// Painting a frame with its line and shadow takes well under the time
    /// the shortest one shows. Where it doesn't, the frames play without
    /// either, and only the last, which stays, has them.
    let keepsUp: Bool
    /// What it opens on, its line and shadow as `keepsUp` says.
    let first: UIImage
    private let source: CGImageSource
    private let size: CGSize
    private let scale: CGFloat
    private let queue = DispatchQueue(label: "engineering.happy.sticker-frames", qos: .userInitiated)

    /// Off the main thread: it paints two frames to see how long one takes.
    init?(data: Data, size: CGSize, scale: CGFloat) {
        guard let source = StickerPainter.source(data), let timing = CoverAnimation.timing(source) else { return nil }
        self.source = source
        self.size = size
        self.scale = scale
        delays = timing.delays
        // The first pays for opening the file.
        _ = StickerPainter.paint(source, frame: 0, size: size, scale: scale, outlined: true)
        let began = DispatchTime.now().uptimeNanoseconds
        _ = StickerPainter.paint(source, frame: 1, size: size, scale: scale, outlined: true)
        let took = Double(DispatchTime.now().uptimeNanoseconds - began) / 1e9
        keepsUp = took < 0.7 * (timing.delays.min() ?? 0)
        guard let first = StickerPainter.paint(source, frame: 0, size: size, scale: scale, outlined: keepsUp) else { return nil }
        self.first = first
    }

    var last: Int { delays.count - 1 }

    func paint(_ index: Int, done: @escaping @Sendable (UIImage?) -> Void) {
        queue.async { [self] in
            done(StickerPainter.paint(source, frame: index, size: size, scale: scale, outlined: keepsUp || index == last))
        }
    }
}

/// The stickers drawn lately, by their image, size and which frame it is,
/// and the bytes they came from, both bounded and let go of when memory is
/// short.
@MainActor
final class StickerImages {
    static let shared = StickerImages()

    enum Frame: String, Sendable { case first, last }

    private let pictures = NSCache<NSString, UIImage>()
    private let bytes = NSCache<NSString, NSData>()
    /// Bytes on their way from the picker for a sticker just sent, so its
    /// message is drawn from them rather than asked of the server.
    private var coming: [String: Task<Data?, Never>] = [:]
    /// The stickers that have played by themselves, each in its own message.
    private var played: Set<String> = []

    init() {
        pictures.totalCostLimit = 24 * 1024 * 1024
        bytes.totalCostLimit = 16 * 1024 * 1024
        NotificationCenter.default.addObserver(forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                self?.pictures.removeAllObjects()
                self?.bytes.removeAllObjects()
            }
        }
    }

    private static func name(_ art: StickerArt, _ frame: Frame, size: CGSize, scale: CGFloat) -> NSString {
        "\(art.key)#\(size.width)x\(size.height)@\(scale)#\(art.animated ? frame : .first)" as NSString
    }

    func cached(_ art: StickerArt, _ frame: Frame, size: CGSize, scale: CGFloat) -> UIImage? {
        pictures.object(forKey: Self.name(art, frame, size: size, scale: scale))
    }

    func keep(_ image: UIImage, _ art: StickerArt, _ frame: Frame, size: CGSize, scale: CGFloat) {
        let cost = image.cgImage.map { $0.bytesPerRow * $0.height } ?? 0
        pictures.setObject(image, forKey: Self.name(art, frame, size: size, scale: scale), cost: cost)
    }

    /// Its picture with its line and shadow; nil when its bytes can't be read.
    func picture(_ art: StickerArt, _ frame: Frame, size: CGSize, scale: CGFloat, read: @escaping () async -> Data?) async -> UIImage? {
        if let cached = cached(art, frame, size: size, scale: scale) { return cached }
        guard let data = await data(art, read: read) else { return nil }
        let animated = art.animated
        let image = await Task.detached(priority: .userInitiated) { () -> UIImage? in
            guard let source = StickerPainter.source(data) else { return nil }
            let index = animated && frame == .last ? max(0, CGImageSourceGetCount(source) - 1) : 0
            return StickerPainter.paint(source, frame: index, size: size, scale: scale, outlined: true)
        }.value
        if let image { keep(image, art, frame, size: size, scale: scale) }
        return image
    }

    func data(_ art: StickerArt, read: () async -> Data?) async -> Data? {
        if let held = bytes.object(forKey: art.key as NSString) { return held as Data }
        if let task = coming[art.key], let data = await task.value { return data }
        guard let data = await read() else { return nil }
        bytes.setObject(data as NSData, forKey: art.key as NSString, cost: data.count)
        return data
    }

    /// A sticker about to be sent: the picker's own bytes of it.
    func prime(_ sticker: Sticker, from images: Images) {
        let art = StickerArt(sticker)
        guard coming[art.key] == nil, bytes.object(forKey: art.key as NSString) == nil else { return }
        let task = Task { await images.bytes(AgentClient.stickerImagePath(sticker.image.digest), thumbhash: sticker.image.thumbhash) }
        coming[art.key] = task
        Task {
            if let data = await task.value { bytes.setObject(data as NSData, forKey: art.key as NSString, cost: data.count) }
            coming[art.key] = nil
        }
    }

    func hasPlayed(_ id: String) -> Bool { played.contains(id) }
    func markPlayed(_ id: String) { played.insert(id) }
}

extension Sticker {
    /// Its bytes as the picker reads them, kept on the phone.
    @MainActor
    func bytes(from images: Images) async -> Data? {
        await images.bytes(AgentClient.stickerImagePath(image.digest), thumbhash: image.thumbhash)
    }
}
#endif
