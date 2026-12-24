#if canImport(AVFoundation) && canImport(ImageIO)
import AVFoundation
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// What a send's picture or recording is, read on this phone before it
/// goes: its upright size, its thumbhash, and a recording's poster. The
/// server describes its copy the same way, so the tile's box is the same
/// before and after.
public enum MessagingDraftMedia {
    public struct Shape: Equatable, Sendable {
        public var width: Int
        public var height: Int
        public var thumbhash: String?
    }

    /// The poster beside a staged recording, its first frame turned upright.
    public static func posterURL(for video: URL) -> URL {
        video.deletingLastPathComponent().appendingPathComponent("poster.jpg")
    }

    /// Writes the recording's first frame, upright, as a JPEG of at most
    /// 5 MB fitted within 1280×1280, next to it.
    public static func makePoster(for video: URL) async throws -> URL {
        let reader = AVAssetImageGenerator(asset: AVURLAsset(url: video))
        reader.appliesPreferredTrackTransform = true
        reader.maximumSize = CGSize(width: 1280, height: 1280)
        let frame = try await reader.image(at: .zero)
        let url = posterURL(for: video)
        guard let destination = CGImageDestinationCreateWithURL(url as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else { throw CocoaError(.fileWriteUnknown) }
        CGImageDestinationAddImage(destination, frame.image, [kCGImageDestinationLossyCompressionQuality: 0.83] as CFDictionary)
        guard CGImageDestinationFinalize(destination),
              (try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? .max) <= 5 * 1024 * 1024 else { throw CocoaError(.fileWriteUnknown) }
        return url
    }

    /// A picture's size with its EXIF orientation applied, and its
    /// thumbhash; a recording's size through its track's transform, and
    /// its poster's thumbhash. Nil for anything else.
    public static func shape(of url: URL, mime: String, poster: URL?) async -> Shape? {
        if mime.hasPrefix("video/") {
            guard let track = try? await AVURLAsset(url: url).loadTracks(withMediaType: .video).first,
                  let loaded = try? await track.load(.naturalSize, .preferredTransform) else { return nil }
            let upright = CGRect(origin: .zero, size: loaded.0).applying(loaded.1)
            let width = Int(abs(upright.width).rounded()), height = Int(abs(upright.height).rounded())
            guard width > 0, height > 0 else { return nil }
            return Shape(width: width, height: height, thumbhash: poster.flatMap(thumbhash))
        }
        guard mime.hasPrefix("image/"), let size = pixels(url) else { return nil }
        return Shape(width: size.width, height: size.height, thumbhash: thumbhash(url))
    }

    /// A picture's pixel size from its header, turned as its EXIF says.
    public static func pixels(_ url: URL) -> (width: Int, height: Int)? {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? Int, let height = properties[kCGImagePropertyPixelHeight] as? Int else { return nil }
        // EXIF orientations 5 to 8 turn the picture on its side.
        let turned = (properties[kCGImagePropertyOrientation] as? Int).map { (5...8).contains($0) } ?? false
        return turned ? (height, width) : (width, height)
    }

    /// The picture fitted within 100×100, upright, hashed.
    public static func thumbhash(_ url: URL) -> String? {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                  kCGImageSourceCreateThumbnailFromImageAlways: true,
                  kCGImageSourceCreateThumbnailWithTransform: true,
                  kCGImageSourceThumbnailMaxPixelSize: 100,
              ] as CFDictionary) else { return nil }
        let width = min(100, image.width), height = min(100, image.height)
        var rgba = [UInt8](repeating: 0, count: width * height * 4)
        let drawn = rgba.withUnsafeMutableBytes { bytes -> Bool in
            guard let context = CGContext(data: bytes.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
                                          space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
            context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
            return true
        }
        guard drawn else { return nil }
        // ThumbHash reads straight alpha.
        for i in stride(from: 0, to: rgba.count, by: 4) where rgba[i + 3] > 0 && rgba[i + 3] < 255 {
            let alpha = Double(rgba[i + 3]) / 255
            for c in 0..<3 { rgba[i + c] = UInt8(min(255, (Double(rgba[i + c]) / alpha).rounded())) }
        }
        return ThumbHash.encodeBase64(width: width, height: height, rgba: rgba)
    }
}
#endif
