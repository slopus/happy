#if canImport(AVFoundation) && canImport(ImageIO) && canImport(UniformTypeIdentifiers)
import AVFoundation
import Foundation
import HappyLayout
import ImageIO
import UniformTypeIdentifiers

public enum ComposerImageError: Error {
    /// Past the picker's limit for a photo, or for any other file.
    case tooLarge(photo: Bool)
    case unreadable
    case unwritable
}

public struct ComposerNormalizedImage: Sendable {
    public var fileURL: URL
    public var width: Int
    public var height: Int
    public var size: Int
}

/// `normalizePickedAssetForUpload` on iOS: upright, the long edge at most
/// 3072, JPEG at 0.92, measured after writing. A camera photo is first cut
/// to its shape (`CameraCrop`), read at the size that leaves the cut 3072
/// long, so a square is the sensor's full height, not 3072 shrunk to 2304.
public enum ComposerImageNormalizer {
    /// The library's thumbnail as a small JPEG, shown while the picture
    /// itself is read.
    public static func thumbnail(_ image: CGImage, into staging: ComposerAttachmentStaging) throws -> ComposerNormalizedImage {
        let url = try staging.newFile(extension: "jpg")
        guard let destination = CGImageDestinationCreateWithURL(url as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else {
            throw ComposerImageError.unwritable
        }
        CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: 0.8] as CFDictionary)
        guard CGImageDestinationFinalize(destination) else {
            staging.remove(url)
            throw ComposerImageError.unwritable
        }
        let size = (try? FileManager.default.attributesOfItem(atPath: url.path)[.size] as? NSNumber)?.intValue ?? 0
        return ComposerNormalizedImage(fileURL: url, width: image.width, height: image.height, size: size)
    }

    public static func normalize(_ source: CGImageSource, into staging: ComposerAttachmentStaging, ratio: Double? = nil, maximumEdge: Int? = nil) throws -> ComposerNormalizedImage {
        guard CGImageSourceGetCount(source) > 0 else { throw ComposerImageError.unreadable }
        let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any] ?? [:]
        let width = (properties[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue ?? 0
        let height = (properties[kCGImagePropertyPixelHeight] as? NSNumber)?.intValue ?? 0
        var longEdge = ComposerAttachmentRules.longEdge(width: width, height: height)
        guard longEdge > 0 else { throw ComposerImageError.unreadable }
        if let ratio {
            let cut = CameraCrop.rect(pixels: CGSize(width: width, height: height), ratio: CGFloat(ratio))
            let full = max(width, height)
            let cutLong = max(Int(cut.width), Int(cut.height))
            if cutLong > 0 {
                longEdge = min(full, ComposerAttachmentRules.longEdge(width: cutLong, height: 0) * full / cutLong)
            }
        }
        if let maximumEdge { longEdge = min(longEdge, maximumEdge) }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: longEdge,
        ]
        guard var image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
            throw ComposerImageError.unreadable
        }
        if let ratio, let cut = image.cropping(to: CameraCrop.rect(pixels: CGSize(width: image.width, height: image.height), ratio: CGFloat(ratio))) {
            image = cut
        }
        let url = try staging.newFile(extension: "jpg")
        guard let destination = CGImageDestinationCreateWithURL(url as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else {
            throw ComposerImageError.unwritable
        }
        let quality: [CFString: Any] = [kCGImageDestinationLossyCompressionQuality: ComposerAttachmentRules.jpegQuality]
        CGImageDestinationAddImage(destination, image, quality as CFDictionary)
        guard CGImageDestinationFinalize(destination) else {
            staging.remove(url)
            throw ComposerImageError.unwritable
        }
        let size = (try? FileManager.default.attributesOfItem(atPath: url.path)[.size] as? NSNumber)?.intValue ?? 0
        guard size > 0 else {
            staging.remove(url)
            throw ComposerImageError.unwritable
        }
        return ComposerNormalizedImage(fileURL: url, width: image.width, height: image.height, size: size)
    }

    /// A video's or picture's upright size in pixels, read from its file.
    public static func shape(_ file: URL, mimeType: String) async -> CGSize? {
        if mimeType.hasPrefix("video/") {
            guard let track = try? await AVURLAsset(url: file).loadTracks(withMediaType: .video).first,
                  let (size, transform) = try? await track.load(.naturalSize, .preferredTransform) else { return nil }
            let upright = size.applying(transform)
            return CGSize(width: abs(upright.width), height: abs(upright.height))
        }
        guard mimeType.hasPrefix("image/"), let source = CGImageSourceCreateWithURL(file as CFURL, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? CGFloat,
              let height = properties[kCGImagePropertyPixelHeight] as? CGFloat else { return nil }
        // EXIF orientations 5 to 8 turn the picture on its side.
        let turned = (properties[kCGImagePropertyOrientation] as? Int).map { (5...8).contains($0) } ?? false
        return turned ? CGSize(width: height, height: width) : CGSize(width: width, height: height)
    }
}
#endif
