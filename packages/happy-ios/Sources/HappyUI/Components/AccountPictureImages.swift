#if canImport(UIKit)
import HappyCore
import HappyLayout
import ImageIO
import UIKit

/// An account's profile pictures as UIImages, decoded off the main thread
/// by the account's own `AccountPictures`. Their thumbhashes are
/// `ThumbHashImages`', decoded while a view is configured.
extension AccountPictures {
    /// A picture already decoded, or nil.
    func cachedImage(_ url: URL) -> UIImage? {
        cached(url) as? UIImage
    }

    /// The picture at `url`, or nil when it can't be had.
    func image(_ url: URL) async -> UIImage? {
        await picture(url, decode: AccountPictureImages.decode) as? UIImage
    }
}

enum AccountPictureImages {
    /// The largest a profile picture is drawn: the Settings header's, at 3x.
    static let maxPixelSize = Int(SettingsProfileHeaderLayout.Metrics.avatarSize * 3)

    /// Bytes as a bitmap no larger than it is drawn, upright and decoded
    /// now rather than when first drawn on main.
    static let decode: AccountPictures.Decode<Data> = { data in
        guard let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary) else {
            return nil
        }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixelSize,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        return (picture: UIImage(cgImage: image) as AccountPictures.Picture, cost: image.bytesPerRow * image.height)
    }
}
#endif
