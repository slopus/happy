#if (DEBUG || HAPPY_FIXTURES) && canImport(UIKit)
// A stand-in photo library for the "+" menu: in Debug, and in builds that
// ask for fixtures. Never in the shipped app.
import AVFoundation
import UIKit
import UniformTypeIdentifiers

/// A library of drawn pictures with a chosen access, so the "+" menu can be
/// tested and filmed the same way every time: every fourth picture is a
/// video, its thumbnails are drawn off the main thread, and a pick reads
/// as a PNG (or, for a video, a short movie) as PhotoKit's would.
@MainActor
final class FixtureAttachLibrary: AttachLibrary {
    var onChange: (@MainActor () -> Void)?
    private(set) var access: AttachLibraryAccess
    /// What asking answers, when access isn't settled yet.
    var grant: AttachLibraryAccess
    var videos = true
    /// Nothing of a pick is on the phone until it is read, as with one
    /// that is only in iCloud.
    var inCloud = false
    /// How long a pick takes to read.
    var readDelay: Duration = .zero
    /// Reads fail, as offline ones from iCloud do.
    var failsReads = false
    /// What the grid shows, and what waits to be committed.
    private var items: [AttachLibraryItem] = []
    private var pending: (items: [AttachLibraryItem], change: AttachLibraryChange)?
    private var loadedOnce = false
    private let total: Int
    /// Width over height of the pictures shown (1 is square; a phone's
    /// screenshot is about 0.46).
    private let aspect: CGFloat
    private var next = 0
    private var made = 0
    private var requests: Set<Int> = []
    /// Thumbnails drawn in the background, by picture and pixel width; a
    /// few hundred, as PhotoKit's cache would keep.
    private let drawn: NSCache<NSString, UIImage> = {
        let cache = NSCache<NSString, UIImage>()
        cache.countLimit = 400
        return cache
    }()
    private(set) var limitedManaged = 0
    private(set) var commits = 0
    private static let queue = DispatchQueue(label: "engineering.happy.fixture-library", qos: .userInitiated, attributes: .concurrent)

    init(access: AttachLibraryAccess, grant: AttachLibraryAccess = .authorized, count: Int = 60, aspect: CGFloat = 1) {
        self.access = access
        self.grant = grant
        total = count
        self.aspect = aspect
    }

    /// From the launch arguments the harness and UI tests pass:
    /// `-attachLibrary authorized|limited|denied|notDetermined`, or
    /// `screenshots`: authorized, every picture a phone screenshot's shape.
    static func fromArguments(_ arguments: [String]) -> FixtureAttachLibrary? {
        guard let index = arguments.firstIndex(of: "-attachLibrary"), arguments.indices.contains(index + 1) else { return nil }
        switch arguments[index + 1] {
        case "authorized": return FixtureAttachLibrary(access: .authorized)
        case "screenshots": return FixtureAttachLibrary(access: .authorized, aspect: 1179.0 / 2556.0)
        case "limited": return FixtureAttachLibrary(access: .limited, count: 7)
        case "denied": return FixtureAttachLibrary(access: .denied)
        case "notDetermined": return FixtureAttachLibrary(access: .notDetermined)
        default: return nil
        }
    }

    func requestAccess(_ answer: @escaping @MainActor (AttachLibraryAccess) -> Void) {
        guard access == .notDetermined else { return answer(access) }
        // The system's prompt takes a moment to be answered.
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(150))
            access = grant
            answer(grant)
        }
    }

    private static func item(_ index: Int) -> AttachLibraryItem {
        AttachLibraryItem(id: "fixture-\(index)", duration: index % 4 == 1 ? TimeInterval(7 + index * 13) : nil)
    }

    func load(_ done: @escaping @MainActor () -> Void) {
        let size = access == .limited ? min(total, 7) : total
        let fetched = access.reads ? (0..<size).map(Self.item).filter { videos || $0.duration == nil } : []
        made = max(made, size)
        if loadedOnce {
            wait(fetched, .reload(from: items.count, to: fetched.count))
        } else {
            loadedOnce = true
            items = fetched
        }
        Task { @MainActor in done() }
    }

    func commit() -> AttachLibraryChange {
        guard let pending else { return .none }
        self.pending = nil
        items = pending.items
        commits += 1
        return pending.change
    }

    private func wait(_ next: [AttachLibraryItem], _ change: AttachLibraryChange) {
        let base = items.count
        if pending != nil {
            pending = (next, .reload(from: base, to: next.count))
        } else {
            pending = (next, change)
        }
        onChange?()
    }

    /// New pictures arrive at the top, as a camera roll's do: what a
    /// library that changes under a scrolling grid sends.
    func arrive(_ count: Int) {
        let base = pending?.items ?? items
        let fresh = (0..<count).map { offset in Self.item(made + offset) }
        made += count
        let next = fresh.reversed() + base
        wait(next, .update(removed: [], inserted: Array(0..<count), changed: [], moves: []))
    }

    /// The pictures at `indexes` go, as if deleted in Photos.
    func remove(_ indexes: [Int]) {
        let base = pending?.items ?? items
        let gone = Set(indexes)
        let next = base.enumerated().filter { !gone.contains($0.offset) }.map(\.element)
        wait(next, .update(removed: indexes.sorted(), inserted: [], changed: [], moves: []))
    }

    var count: Int { items.count }

    func item(at index: Int) -> AttachLibraryItem? {
        items.indices.contains(index) ? items[index] : nil
    }

    func contains(_ id: String) -> Bool { items.contains { $0.id == id } }

    func thumbnail(at index: Int, pixels size: CGSize, _ deliver: @escaping @MainActor (UIImage) -> Void) -> Int? {
        guard items.indices.contains(index), let picture = Int(items[index].id.dropFirst("fixture-".count)) else { return nil }
        let key = "\(picture)@\(Int(size.width))"
        if let image = drawn.object(forKey: key as NSString) {
            deliver(image)
            return nil
        }
        next += 1
        let token = next
        requests.insert(token)
        let aspect = aspect
        Self.queue.async {
            let made = Self.picture(picture, pixels: size, aspect: aspect)
            let image = made.preparingForDisplay() ?? made
            DispatchQueue.main.async {
                MainActor.assumeIsolated { [weak self] in
                    guard let self else { return }
                    drawn.setObject(image, forKey: key as NSString)
                    guard requests.remove(token) != nil else { return }
                    deliver(image)
                }
            }
        }
        return token
    }

    func cancelThumbnail(_ token: Int) { requests.remove(token) }

    func prepare(_ range: Range<Int>, pixels size: CGSize) {}

    func preview(_ id: String) async -> AttachLibraryPreview? {
        guard let item = items.first(where: { $0.id == id }), let index = Int(id.dropFirst("fixture-".count)) else { return nil }
        return AttachLibraryPreview(image: inCloud ? nil : Self.picture(index, pixels: CGSize(width: 192, height: 192)), pixels: CGSize(width: 600, height: 600), duration: item.duration)
    }

    func read(_ ids: [String]) async -> [LibraryPick] {
        let wanted = ids.compactMap { id in items.first { $0.id == id } }
        if readDelay > .zero { try? await Task.sleep(for: readDelay) }
        if failsReads { return [] }
        return await Task.detached(priority: .userInitiated) {
            var picks: [LibraryPick] = []
            for item in wanted {
                if let pick = await Self.pick(item) { picks.append(pick) }
            }
            return picks
        }.value
    }

    /// A photo as a PNG; a video as a short real movie, so it plays and
    /// shows its first frame as PhotoKit's would.
    private nonisolated static func pick(_ item: AttachLibraryItem) async -> LibraryPick? {
        guard let index = Int(item.id.dropFirst("fixture-".count)) else { return nil }
        let image = picture(index, pixels: CGSize(width: 600, height: 600))
        if let duration = item.duration {
            try? FileManager.default.createDirectory(at: LibraryPicker.files, withIntermediateDirectories: true)
            let file = LibraryPicker.files.appendingPathComponent(UUID().uuidString).appendingPathExtension("mov")
            guard await movie(index, to: file) else { return nil }
            return LibraryPick(media: .video(file), thumbnail: image, pixelSize: CGSize(width: 600, height: 600), duration: duration, assetIdentifier: item.id)
        }
        guard let data = image.pngData() else { return nil }
        return LibraryPick(media: .image(data, .png), thumbnail: image, pixelSize: CGSize(width: 600, height: 600), duration: nil, assetIdentifier: item.id)
    }

    /// Two seconds of picture `index` with a light crossing it, as H.264.
    nonisolated static func movie(_ index: Int, to url: URL) async -> Bool {
        let side = 480, frames = 24, rate: Int32 = 12
        guard let writer = try? AVAssetWriter(outputURL: url, fileType: .mov) else { return false }
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: side, AVVideoHeightKey: side,
        ])
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
            kCVPixelBufferWidthKey as String: side, kCVPixelBufferHeightKey as String: side,
        ])
        writer.add(input)
        guard writer.startWriting() else { return false }
        writer.startSession(atSourceTime: .zero)
        guard let still = picture(index, pixels: CGSize(width: side, height: side)).cgImage else { return false }
        for frame in 0..<frames {
            while !input.isReadyForMoreMediaData { try? await Task.sleep(for: .milliseconds(5)) }
            var made: CVPixelBuffer?
            guard let pool = adaptor.pixelBufferPool, CVPixelBufferPoolCreatePixelBuffer(nil, pool, &made) == kCVReturnSuccess, let buffer = made else { return false }
            CVPixelBufferLockBaseAddress(buffer, [])
            if let context = CGContext(data: CVPixelBufferGetBaseAddress(buffer), width: side, height: side, bitsPerComponent: 8,
                bytesPerRow: CVPixelBufferGetBytesPerRow(buffer), space: CGColorSpaceCreateDeviceRGB(),
                bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue) {
                let bounds = CGRect(x: 0, y: 0, width: side, height: side)
                context.draw(still, in: bounds)
                let x = CGFloat(frame) / CGFloat(frames - 1) * CGFloat(side - 120)
                context.setFillColor(UIColor(white: 1, alpha: 0.6).cgColor)
                context.fillEllipse(in: CGRect(x: x, y: CGFloat(side) * 0.1, width: 120, height: 120))
            }
            CVPixelBufferUnlockBaseAddress(buffer, [])
            guard adaptor.append(buffer, withPresentationTime: CMTime(value: CMTimeValue(frame), timescale: rate)) else { return false }
        }
        input.markAsFinished()
        await writer.finishWriting()
        return writer.status == .completed
    }

    func manageLimited(from host: UIViewController) { limitedManaged += 1 }

    /// Picture `index`: a soft two-colour gradient with a shape on it, the
    /// same every time; `aspect` (width over height) under 1 draws it taller.
    nonisolated static func picture(_ index: Int, pixels size: CGSize, aspect: CGFloat = 1) -> UIImage {
        let side = max(1, min(size.width, size.height))
        let height = (side / max(0.01, min(1, aspect))).rounded()
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        let hues: [CGFloat] = [0.58, 0.08, 0.33, 0.9, 0.13, 0.5, 0.75, 0.0, 0.42]
        let hue = hues[index % hues.count]
        let top = UIColor(hue: hue, saturation: 0.45, brightness: 0.95, alpha: 1)
        let bottom = UIColor(hue: (hue + 0.08).truncatingRemainder(dividingBy: 1), saturation: 0.7, brightness: 0.7, alpha: 1)
        return UIGraphicsImageRenderer(size: CGSize(width: side, height: height), format: format).image { context in
            let cg = context.cgContext
            let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: [top.cgColor, bottom.cgColor] as CFArray, locations: [0, 1])!
            cg.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: side, y: height), options: [])
            UIColor(white: 1, alpha: 0.35).setFill()
            let shape = CGRect(x: side * 0.25, y: side * 0.3 + (height - side) / 2, width: side * 0.5, height: side * 0.5)
            switch index % 3 {
            case 0: cg.fillEllipse(in: shape)
            case 1: cg.fill(shape.insetBy(dx: side * 0.05, dy: side * 0.05))
            default:
                cg.move(to: CGPoint(x: shape.midX, y: shape.minY))
                cg.addLine(to: CGPoint(x: shape.maxX, y: shape.maxY))
                cg.addLine(to: CGPoint(x: shape.minX, y: shape.maxY))
                cg.closePath()
                cg.fillPath()
            }
        }
    }
}
#endif
