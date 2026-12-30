#if canImport(UIKit)
import AVFoundation
import HappyCore
import HappyLayout
import Photos
import UIKit
import UniformTypeIdentifiers

/// One photo or video picked from the library, a file from Files, or what
/// was pasted, read in full.
struct LibraryPick {
    enum Media {
        /// The photo's bytes as the library keeps them (HEIC, JPEG, PNG…).
        case image(Data, UTType)
        /// A copy of the video in the app's temporary directory, the
        /// caller's to move or remove.
        case video(URL)
        /// Any other file from Files, copied the same way and the caller's
        /// the same way.
        case file(URL, UTType)
    }

    var media: Media
    /// Upright, at most 512 pt on its longer side.
    var thumbnail: UIImage
    /// In pixels, upright.
    var pixelSize: CGSize
    /// A video's length in seconds.
    var duration: TimeInterval?
    /// The library's `PHAsset.localIdentifier`.
    var assetIdentifier: String
    /// The file's own name in the library, when it has one.
    var name: String?
}

/// One thing chosen in a picker, read in full when asked for: an iCloud
/// one comes down then. Nil when it can't be read.
typealias LibraryChoice = @MainActor () async -> LibraryPick?

/// The app's photo picker for every place that isn't a composer: the "+"
/// menu's gallery (`AttachSheetViewController`), camera and all, without
/// its Files tab. Without access to the library it offers the system's
/// picker, which needs none.
///
///     LibraryPicker.present(from: self, options: .init(limit: 1, videos: false)) { choices in … }
///
/// `onPick` gets what was chosen, in order, once the picker is gone, to be
/// read one at a time; it isn't called when nothing was.
@MainActor
enum LibraryPicker {
    struct Options {
        /// At most this many can be picked; one is chosen with a tap.
        var limit: Int = 10
        /// Videos are shown as well as photos.
        var videos: Bool = true
    }

    @discardableResult
    static func present(from host: UIViewController, options: Options = Options(), onPick: @escaping ([LibraryChoice]) -> Void) -> AttachSheetViewController {
        let sheet = AttachSheetViewController(limit: options.limit, videos: options.videos, files: false, single: options.limit == 1)
        let library = sheet.library
        sheet.onAction = { [weak host] action in
            switch action {
            case .attach(let ids):
                onPick(ids.map { id in { await library.read([id]).first } })
            case .photos:
                guard let host else { return }
                LibrarySystemPicker.present(from: host, options: options) { items in onPick(items.map(\.read)) }
            case .camera, .photo, .files:
                break
            }
        }
        host.present(sheet, animated: false)
        return sheet
    }

    // MARK: Reading

    /// The asset in full: a photo's bytes, or a video copied out (a slow
    /// motion or edited one exported to MP4), with its thumbnail.
    static func read(_ asset: PHAsset) async -> LibraryPick? {
        nonisolated(unsafe) let asset = asset
        let thumbnail = await image(asset, side: 512) ?? UIImage()
        let pixels = CGSize(width: asset.pixelWidth, height: asset.pixelHeight)
        switch asset.mediaType {
        case .image:
            guard let (data, type) = await imageData(asset) else { return nil }
            return LibraryPick(media: .image(data, type), thumbnail: thumbnail, pixelSize: pixels, duration: nil, assetIdentifier: asset.localIdentifier, name: await name(asset, type: type))
        case .video:
            guard let file = await videoFile(asset) else { return nil }
            return LibraryPick(media: .video(file), thumbnail: thumbnail, pixelSize: pixels, duration: asset.duration, assetIdentifier: asset.localIdentifier,
                               name: await name(asset, type: UTType(filenameExtension: file.pathExtension) ?? .movie))
        default:
            return nil
        }
    }

    /// The name the asset came into the library with, ending as what was
    /// read of it does: an edited HEIC reads as a JPEG.
    private static func name(_ asset: PHAsset, type: UTType) async -> String? {
        nonisolated(unsafe) let asset = asset
        let original = await Task.detached { PHAssetResource.assetResources(for: asset).first?.originalFilename }.value
        return original.map { named($0, type: type) }
    }

    /// `name` with the ending `type` has, unless its own says the same.
    nonisolated static func named(_ name: String, type: UTType) -> String {
        let own = (name as NSString).pathExtension
        guard let ending = type.preferredFilenameExtension, UTType(filenameExtension: own) != type else { return name }
        let known = UTType(filenameExtension: own).map { !$0.isDynamic } ?? false
        return "\(known ? (name as NSString).deletingPathExtension : name).\(ending)"
    }

    /// The asset's quickest picture, what the grid already shows of it,
    /// and its size in pixels: never waiting on iCloud, so a pick shows in
    /// the composer at once while the picture itself comes down.
    static func preview(_ asset: PHAsset) async -> AttachLibraryPreview {
        nonisolated(unsafe) let asset = asset
        let pixels = CGSize(width: asset.pixelWidth, height: asset.pixelHeight)
        let options = PHImageRequestOptions()
        options.deliveryMode = .opportunistic
        options.resizeMode = .fast
        options.isNetworkAccessAllowed = false
        let image: UIImage? = await withCheckedContinuation { continuation in
            let once = Once()
            PHImageManager.default().requestImage(for: asset, targetSize: CGSize(width: 256, height: 256), contentMode: .aspectFill, options: options) { @Sendable image, info in
                // The first that comes, a degraded one too; none when the
                // library has nothing on the phone yet.
                let last = (info?[PHImageResultIsDegradedKey] as? Bool) != true
                guard image != nil || last, once.claim() else { return }
                nonisolated(unsafe) let image = image
                continuation.resume(returning: image)
            }
        }
        return AttachLibraryPreview(image: image, pixels: pixels, duration: asset.mediaType == .video ? asset.duration : nil)
    }

    /// The asset drawn to fit `side` points square at `scale`.
    static func image(_ asset: PHAsset, side: CGFloat, scale: CGFloat = 3) async -> UIImage? {
        nonisolated(unsafe) let asset = asset
        let options = PHImageRequestOptions()
        options.deliveryMode = .highQualityFormat
        options.resizeMode = .exact
        options.isNetworkAccessAllowed = true
        let size = CGSize(width: side * scale, height: side * scale)
        return await withCheckedContinuation { continuation in
            let once = Once()
            PHImageManager.default().requestImage(for: asset, targetSize: size, contentMode: .aspectFit, options: options) { @Sendable image, info in
                // Only the final image answers; a degraded one may come first.
                guard (info?[PHImageResultIsDegradedKey] as? Bool) != true, once.claim() else { return }
                nonisolated(unsafe) let image = image
                continuation.resume(returning: image)
            }
        }
    }

    private static func imageData(_ asset: PHAsset) async -> (Data, UTType)? {
        nonisolated(unsafe) let asset = asset
        let options = PHImageRequestOptions()
        options.deliveryMode = .highQualityFormat
        options.version = .current
        options.isNetworkAccessAllowed = true
        return await withCheckedContinuation { continuation in
            let once = Once()
            PHImageManager.default().requestImageDataAndOrientation(for: asset, options: options) { @Sendable data, uti, _, _ in
                guard once.claim() else { return }
                guard let data else { return continuation.resume(returning: nil) }
                continuation.resume(returning: (data, uti.flatMap(UTType.init) ?? .jpeg))
            }
        }
    }

    /// Removes the files a read left behind, for picks nobody will take.
    static func discard(_ picks: [LibraryPick]) {
        for pick in picks {
            switch pick.media {
            case .video(let file), .file(let file, _): remove(file)
            case .image: break
            }
        }
    }

    /// A file under `files`, and the folder `document` kept it in.
    nonisolated private static func remove(_ file: URL) {
        try? FileManager.default.removeItem(at: file)
        let folder = file.deletingLastPathComponent()
        if folder.deletingLastPathComponent().standardizedFileURL == files.standardizedFileURL {
            try? FileManager.default.removeItem(at: folder)
        }
    }

    /// A picture's bytes as a pick, measured and drawn small for its thumbnail.
    nonisolated static func picture(_ data: Data, type: UTType) -> LibraryPick? {
        guard let image = UIImage(data: data) else { return nil }
        let pixels = CGSize(width: image.size.width * image.scale, height: image.size.height * image.scale)
        let side: CGFloat = 512 * 3
        let fit = min(1, side / max(1, max(pixels.width, pixels.height)))
        let small = CGSize(width: max(1, (pixels.width * fit).rounded()), height: max(1, (pixels.height * fit).rounded()))
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let thumbnail = UIGraphicsImageRenderer(size: small, format: format).image { _ in image.draw(in: CGRect(origin: .zero, size: small)) }
        return LibraryPick(media: .image(data, type), thumbnail: thumbnail, pixelSize: pixels, duration: nil, assetIdentifier: "")
    }

    /// A file from Files (already this app's copy) as a pick: a picture by
    /// its bytes, a recording when recordings are wanted, else as a file,
    /// moved under `files` so it is the caller's. A picture nothing can draw
    /// (an SVG) is a file, and so is one past the photo limit, which the
    /// composer then refuses without reading it whole. Nothing is left
    /// behind when it can't be kept.
    nonisolated static func document(_ url: URL, videos: Bool) -> LibraryPick? {
        let type = UTType(filenameExtension: url.pathExtension) ?? .data
        let size = (try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? .max
        if type.conforms(to: .image), size <= AttachmentRules.maxImageBytes, let data = try? Data(contentsOf: url), let pick = picture(data, type: type) {
            try? FileManager.default.removeItem(at: url)
            return pick
        }
        try? FileManager.default.createDirectory(at: files, withIntermediateDirectories: true)
        let target = files.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try? FileManager.default.createDirectory(at: target, withIntermediateDirectories: true)
        let kept = target.appendingPathComponent(url.lastPathComponent)
        guard (try? FileManager.default.moveItem(at: url, to: kept)) != nil else {
            try? FileManager.default.removeItem(at: url)
            try? FileManager.default.removeItem(at: target)
            return nil
        }
        if videos, type.conforms(to: .movie) {
            return LibraryPick(media: .video(kept), thumbnail: UIImage(), pixelSize: .zero, duration: nil, assetIdentifier: "")
        }
        return LibraryPick(media: .file(kept, type), thumbnail: UIImage(), pixelSize: .zero, duration: nil, assetIdentifier: "")
    }

    nonisolated static var files: URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("LibraryPicks", isDirectory: true)
    }

    private static func videoFile(_ asset: PHAsset) async -> URL? {
        nonisolated(unsafe) let asset = asset
        let options = PHVideoRequestOptions()
        options.version = .current
        options.deliveryMode = .highQualityFormat
        options.isNetworkAccessAllowed = true
        nonisolated(unsafe) let given: AVAsset? = await withCheckedContinuation { continuation in
            let once = Once()
            PHImageManager.default().requestAVAsset(forVideo: asset, options: options) { @Sendable video, _, _ in
                guard once.claim() else { return }
                nonisolated(unsafe) let video = video
                continuation.resume(returning: video)
            }
        }
        guard let given else { return nil }
        try? FileManager.default.createDirectory(at: files, withIntermediateDirectories: true)
        if let url = (given as? AVURLAsset)?.url {
            let ext = url.pathExtension.isEmpty ? "mov" : url.pathExtension.lowercased()
            let target = files.appendingPathComponent(UUID().uuidString).appendingPathExtension(ext)
            return (try? FileManager.default.copyItem(at: url, to: target)) != nil ? target : nil
        }
        // A composition (slow motion, an edit): exported as it plays.
        guard let export = AVAssetExportSession(asset: given, presetName: AVAssetExportPresetHighestQuality) else { return nil }
        let target = files.appendingPathComponent(UUID().uuidString).appendingPathExtension("mp4")
        do {
            try await export.export(to: target, as: .mp4)
            return target
        } catch {
            return nil
        }
    }
}

/// True for the first caller only: PhotoKit may answer a request more than
/// once, a continuation only once.
private final class Once: @unchecked Sendable {
    private let lock = NSLock()
    private var claimed = false

    func claim() -> Bool {
        lock.withLock {
            defer { claimed = true }
            return !claimed
        }
    }
}

/// Telegram's number circle over a picture: a white ring with a soft
/// shadow, filled in the + sheet's accent with the pick's number once
/// picked.
final class LibraryCheckView: UIView {
    private(set) var number: Int?

    override init(frame: CGRect) {
        super.init(frame: frame)
        isOpaque = false
        isUserInteractionEnabled = false
        contentMode = .redraw
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func set(_ number: Int?, animated: Bool) {
        let filled = (number != nil) != (self.number != nil)
        guard number != self.number else { return }
        self.number = number
        setNeedsDisplay()
        guard animated, filled, number != nil else { return }
        transform = CGAffineTransform(scaleX: 0.6, y: 0.6)
        UIView.animate(withDuration: 0.4, delay: 0, usingSpringWithDamping: 0.55, initialSpringVelocity: 0, options: [.allowUserInteraction, .beginFromCurrentState]) {
            self.transform = .identity
        }
    }

    override func draw(_ rect: CGRect) {
        guard let context = UIGraphicsGetCurrentContext() else { return }
        let traits = traitCollection
        let scale = window?.screen.scale ?? 3
        let border: CGFloat = 1.5
        let inset = 2 - 1 / scale
        let ring = bounds.insetBy(dx: border / 2 + inset, dy: border / 2 + inset)
        context.saveGState()
        context.setShadow(offset: .zero, blur: 2.5, color: UIColor(Palette.libraryCheckShadow).resolvedColor(with: traits).cgColor)
        context.setStrokeColor(UIColor(Palette.libraryCheckBorder).resolvedColor(with: traits).cgColor)
        context.setLineWidth(border)
        context.strokeEllipse(in: ring)
        context.restoreGState()
        guard let number else { return }
        let fill = bounds.insetBy(dx: border + inset, dy: border + inset)
        context.setFillColor(UIColor(Palette.libraryCheckFill).resolvedColor(with: traits).cgColor)
        context.fillEllipse(in: fill)
        let size = LibraryPickerLayout.numberSize(number)
        let font = UIFont.systemFont(ofSize: size, weight: .medium)
        let rounded = font.fontDescriptor.withDesign(.rounded).map { UIFont(descriptor: $0, size: size) } ?? font
        let text = NSAttributedString(string: String(number), attributes: [.font: rounded, .foregroundColor: UIColor(Palette.libraryCheckText).resolvedColor(with: traits)])
        let measured = text.size()
        text.draw(at: CGPoint(x: (bounds.width - measured.width) / 2, y: (bounds.height - measured.height) / 2))
    }
}
#endif
