#if canImport(UIKit)
import HappyCore
import ImageIO
import UIKit

/// Pictures the daemon serves (bot avatars, media), read once over the
/// tunnel and decoded off the main thread at the size they are drawn.
/// A row's picture is kept on disk with the computer's offline copy, by
/// its path and hash, and drawn from there before (or without) the tunnel.
@MainActor
public final class Images {
    private let client: AgentClient?
    private let offline: (any PictureKeep)?
    private let cache = NSCache<NSString, UIImage>()
    /// The chats' photos wait in it too (`MediaLoader`).
    public let queue: PictureQueue
    /// Reads from disk and decodes under way, shared by who asks meanwhile.
    private var drawing: [String: Task<UIImage?, Never>] = [:]

    /// Without a client, only what is kept is drawn. `cloud`: the client's
    /// server is on Happy Cloud, which more is read from at once.
    public init(client: AgentClient?, offline: (any PictureKeep)? = nil, cloud: Bool = false) {
        queue = .reading(cloud: cloud)
        self.client = client
        self.offline = offline
    }

    /// A row's picture: kept bytes at once, then the computer's, in its
    /// turn (`PictureQueue`). `place` says where it is drawn, asked again
    /// while it waits. Nil once the caller is cancelled.
    public func picture(_ path: String, thumbhash: String?, pixels: Int, place: @escaping PictureQueue.Place = { .visible }) async -> UIImage? {
        if let kept = await keptPicture(path, thumbhash: thumbhash, pixels: pixels) { return kept }
        let key = "\(pixels):\(path)#\(thumbhash ?? "")"
        guard !Task.isCancelled, let data = await read(path, thumbhash: thumbhash, place: place) else { return nil }
        return await draw(key, "read") { Self.decode(data, maxPixels: pixels) }
    }

    /// A row's picture where this phone has it, in memory or on disk: what
    /// is shown at once, as it was there all along, never faded in.
    public func keptPicture(_ path: String, thumbhash: String?, pixels: Int) async -> UIImage? {
        let key = "\(pixels):\(path)#\(thumbhash ?? "")"
        if let cached = cache.object(forKey: key as NSString) { return cached }
        guard let offline else { return nil }
        return await draw(key, "kept") { offline.picture(path, thumbhash: thumbhash).flatMap { Self.decode($0, maxPixels: pixels) } }
    }

    /// `work` off the main thread, once for everyone wanting `key`, kept in memory.
    private func draw(_ key: String, _ step: String, _ work: @escaping @Sendable () -> UIImage?) async -> UIImage? {
        if let cached = cache.object(forKey: key as NSString) { return cached }
        let slot = step + key
        if let task = drawing[slot] { return await task.value }
        let task = Task.detached(priority: .userInitiated) { work() }
        drawing[slot] = task
        let image = await task.value
        drawing[slot] = nil
        if let image { cache.setObject(image, forKey: key as NSString) }
        return image
    }

    /// The computer's bytes, in their turn, kept on disk. One read for
    /// every size drawn from them.
    private func read(_ path: String, thumbhash: String?, place: @escaping PictureQueue.Place) async -> Data? {
        guard let client else { return nil }
        let offline = offline
        return await queue.data("\(path)#\(thumbhash ?? "")", place: place) {
            guard let data = try? await client.image(path) else { return nil }
            offline?.keepPicture(data, path: path, thumbhash: thumbhash)
            return data
        }
    }

    /// A picture's bytes as served, kept on disk as `picture` keeps them:
    /// a cover that moves plays from them (`CoverAnimation`).
    public func bytes(_ path: String, thumbhash: String?, place: @escaping PictureQueue.Place = { .visible }) async -> Data? {
        if let offline {
            let kept = await Task.detached(priority: .utility) { offline.picture(path, thumbhash: thumbhash) }.value
            if let kept { return kept }
        }
        guard !Task.isCancelled else { return nil }
        return await read(path, thumbhash: thumbhash, place: place)
    }

    /// Where `view`'s picture is now: on screen when it is in a window,
    /// inside its bounds, and nothing it stands in is hidden (as a list's
    /// cells waiting to be used again are).
    public static func place(of view: UIView?) -> PictureQueue.Rank {
        guard let view, let window = view.window else { return .nearby }
        var above = view.superview
        while let parent = above {
            if parent.isHidden || parent.alpha < 0.01 { return .nearby }
            above = parent.superview
        }
        // Not laid out yet: a point still says where.
        let frame = view.convert(view.bounds, to: nil).insetBy(dx: -1, dy: -1)
        return window.bounds.intersects(frame) ? .visible : .nearby
    }

    public func cachedPicture(_ path: String, thumbhash: String?, pixels: Int) -> UIImage? {
        cache.object(forKey: "\(pixels):\(path)#\(thumbhash ?? "")" as NSString)
    }

    /// The computer answers again: every picture that couldn't be read is
    /// asked for again (`MarkPicture`).
    public func retryFailed() {
        NotificationCenter.default.post(name: Self.retry, object: self)
    }

    public nonisolated static let retry = Notification.Name("Images.retry")

    public nonisolated static func decode(_ data: Data, maxPixels: Int) -> UIImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
        return thumbnail(source, maxPixels: maxPixels)
    }

    /// A file's picture, read from the file as far as it takes: a large
    /// file that is no picture is never read whole.
    public nonisolated static func decode(_ url: URL, maxPixels: Int) -> UIImage? {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
        return thumbnail(source, maxPixels: maxPixels)
    }

    private nonisolated static func thumbnail(_ source: CGImageSource, maxPixels: Int) -> UIImage? {
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixels,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        return UIImage(cgImage: image)
    }
}

/// A mark's picture from the computer (a bot's, a project's, a member's):
/// its thumbhash at once, the picture faded in over it; one that couldn't
/// be read (the computer away, as a launch draws the kept rows before it
/// answers) is asked for again when it is back (`Images.retryFailed`),
/// not left on its thumbhash.
@MainActor
public final class MarkPicture: NSObject {
    private var job: Task<Void, Never>?
    private var wanted: (path: String, thumbhash: String?, pixels: Int)?
    private weak var images: Images?
    private weak var view: UIImageView?
    private var missing = false
    private var failed: (@MainActor () -> Void)?
    private var shown: (@MainActor () -> Void)?
    /// An icon read in the appearance's tone, read again when it changes.
    private var themeWatch: (view: UIImageView, registration: UITraitChangeRegistration)?

    public override init() {
        super.init()
        NotificationCenter.default.addObserver(self, selector: #selector(retry(_:)), name: Images.retry, object: nil)
    }

    /// `failed` draws what stands in while it can't be read (a seed's
    /// placeholder where there is no thumbhash); `shown` runs once the
    /// picture is in, to take that away.
    public func load(_ path: String, thumbhash: String?, pixels: Int, images: Images?, into view: UIImageView,
              failed: (@MainActor () -> Void)? = nil, shown: (@MainActor () -> Void)? = nil) {
        cancel()
        unwatchTheme()
        wanted = (path, thumbhash, pixels)
        self.images = images
        self.view = view
        self.failed = failed
        self.shown = shown
        if let cached = images?.cachedPicture(path, thumbhash: thumbhash, pixels: pixels) {
            view.image = cached
            shown?()
            return
        }
        view.image = ThumbHashImages.image(thumbhash)
        read()
    }

    /// Lets go of what it was reading; the view shows something else.
    public func cancel() {
        job?.cancel()
        job = nil
        wanted = nil
        missing = false
        failed = nil
        shown = nil
    }

    private func read() {
        guard let wanted, let images else { return }
        missing = false
        let view = view
        job = Task { [weak self, weak view] in
            let kept = await images.keptPicture(wanted.path, thumbhash: wanted.thumbhash, pixels: wanted.pixels)
            guard !Task.isCancelled else { return }
            var image = kept
            if image == nil { image = await images.picture(wanted.path, thumbhash: wanted.thumbhash, pixels: wanted.pixels, place: { [weak view] in Images.place(of: view) }) }
            guard !Task.isCancelled, let self else { return }
            job = nil
            guard let image, let view = self.view else {
                missing = true
                if self.view?.image == nil { failed?() }
                return
            }
            shown?()
            ImageFade.show(image, in: view, fade: kept == nil)
        }
    }

    @objc private func retry(_ notification: Notification) {
        guard missing, job == nil, notification.object as AnyObject? === images else { return }
        read()
    }

    private func unwatchTheme() {
        if let themeWatch { themeWatch.view.unregisterForTraitChanges(themeWatch.registration) }
        themeWatch = nil
    }

    /// Reads `again` when `view`'s appearance turns light or dark.
    fileprivate func watchTheme(_ view: UIImageView, again: @escaping @MainActor () -> Void) {
        let registration = view.registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (_: UIImageView, previous: UITraitCollection) in again() }
        themeWatch = (view, registration)
    }

    deinit { job?.cancel() }
}
#endif

#if canImport(UIKit)
extension MarkPicture {
    /// An icon's picture (`Row.Mark.icon`, a picker's tile): asked for at
    /// the size it is drawn, `points` at the screen's `scale`
    /// (`EntityIcon.sized`), with no thumbhash; its tinted tile stands in.
    /// A `themed` one is asked for in its dark tone in dark mode
    /// (`theme=dark`), and read again when the appearance changes.
    public func loadIcon(_ path: String, points: CGFloat, scale: CGFloat, themed: Bool = false, images: Images?, into view: UIImageView) {
        // Before it is on a screen a view's scale is 0: a phone's 3 then.
        let pixels = Int((points * (scale > 0 ? scale : 3)).rounded(.up))
        let dark = themed && view.traitCollection.userInterfaceStyle == .dark
        view.contentMode = .scaleAspectFit
        load(EntityIcon.themed(EntityIcon.sized(path, pixels: pixels), dark: dark), thumbhash: nil, pixels: pixels, images: images, into: view)
        guard themed else { return }
        watchTheme(view) { [weak self, weak view, weak images] in
            guard let self, let view, (view.traitCollection.userInterfaceStyle == .dark) != dark else { return }
            loadIcon(path, points: points, scale: scale, themed: true, images: images, into: view)
        }
    }

    /// A face (`Row.Mark.icon`): themed where it has a dark tone; an
    /// emoji drawn here, its avatar route never read.
    public func loadIcon(_ path: String, face: EntityFace, points: CGFloat, scale: CGFloat, images: Images?, into view: UIImageView) {
        if let emoji = face.emoji { return showEmoji(emoji, points: points, scale: scale, into: view) }
        loadIcon(path, points: points, scale: scale, themed: face.themed, images: images, into: view)
    }

    /// An emoji as the system draws it, over the whole of `view` as a
    /// baked icon is (`EmojiFace`), in place of anything it was reading.
    public func showEmoji(_ emoji: String, points: CGFloat, scale: CGFloat, into view: UIImageView) {
        cancel()
        unwatchTheme()
        view.contentMode = .scaleAspectFit
        view.image = EmojiFace.image(emoji, points: points, scale: scale > 0 ? scale : 3)
    }
}

/// An emoji face drawn as text (Apple Color Emoji) at the size of the
/// server's baked icons: the glyph's box two thirds of the side, a sixth
/// clear on each, centred. Measured by its drawn pixels, so a flag or a
/// sequence fits the same box as a face; kept once drawn.
@MainActor
public enum EmojiFace {
    private static let cache: NSCache<NSString, UIImage> = {
        let cache = NSCache<NSString, UIImage>()
        cache.countLimit = 600
        return cache
    }()

    public static func image(_ emoji: String, points: CGFloat, scale: CGFloat) -> UIImage? {
        let pixels = max(1, Int((points * scale).rounded(.up)))
        let key = "\(emoji)|\(pixels)" as NSString
        if let kept = cache.object(forKey: key) { return kept }
        guard let drawn = draw(emoji, pixels: pixels, scale: scale) else { return nil }
        cache.setObject(drawn, forKey: key)
        return drawn
    }

    private static func draw(_ emoji: String, pixels: Int, scale: CGFloat) -> UIImage? {
        // The glyph drawn large on a roomy canvas, then its inked box found.
        let size = CGFloat(pixels) * 2 / 3
        let canvas = Int((size * 2).rounded(.up))
        let text = NSAttributedString(string: emoji, attributes: [.font: UIFont(name: "AppleColorEmoji", size: size) ?? .systemFont(ofSize: size)])
        let measured = text.size()
        let space = CGColorSpaceCreateDeviceRGB()
        guard let context = CGContext(data: nil, width: canvas, height: canvas, bitsPerComponent: 8, bytesPerRow: canvas * 4, space: space,
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        UIGraphicsPushContext(context)
        context.translateBy(x: 0, y: CGFloat(canvas))
        context.scaleBy(x: 1, y: -1)
        text.draw(at: CGPoint(x: (CGFloat(canvas) - measured.width) / 2, y: (CGFloat(canvas) - measured.height) / 2))
        UIGraphicsPopContext()
        guard let data = context.data?.assumingMemoryBound(to: UInt8.self), let whole = context.makeImage() else { return nil }
        var minX = canvas, minY = canvas, maxX = -1, maxY = -1
        for y in 0..<canvas {
            let row = data + y * canvas * 4
            for x in 0..<canvas where row[x * 4 + 3] > 8 {
                minX = min(minX, x); maxX = max(maxX, x); minY = min(minY, y); maxY = max(maxY, y)
            }
        }
        guard maxX >= minX, maxY >= minY,
              let inked = whole.cropping(to: CGRect(x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1)) else { return nil }
        // Its longer side two thirds of the tile, centred.
        let side = CGFloat(pixels), box = side * 2 / 3
        let fit = box / CGFloat(max(inked.width, inked.height))
        let drawn = CGSize(width: CGFloat(inked.width) * fit, height: CGFloat(inked.height) * fit)
        let format = UIGraphicsImageRendererFormat()
        format.scale = scale
        let points = side / scale
        return UIGraphicsImageRenderer(size: CGSize(width: points, height: points), format: format).image { _ in
            UIImage(cgImage: inked).draw(in: CGRect(x: (side - drawn.width) / 2 / scale, y: (side - drawn.height) / 2 / scale,
                                                    width: drawn.width / scale, height: drawn.height / scale))
        }
    }
}
#endif
