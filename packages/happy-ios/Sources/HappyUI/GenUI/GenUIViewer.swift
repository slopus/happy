#if canImport(UIKit)
import HappyCore
import UIKit

/// A card resolves its document's file names through the same source that
/// draws its tiles. Only the viewer group determines which pictures page.
@MainActor
protocol GenUIViewerFiles: GenUIFiles {
    var viewerSource: ChatMediaSource? { get }
    func viewerPicture(_ path: String) -> Picture?
}

extension GenUIViewerFiles {
    /// `animated`: the files the document plays, which play there too.
    /// Missing neighbours are skipped. A missing selection must never open
    /// a different picture, even when it would be the only one left.
    func viewer(_ items: [GenUIViewerItem], at index: Int, animated: Set<String> = []) -> PictureViewController? {
        guard items.indices.contains(index), let source = viewerSource else { return nil }
        var pictures: [Picture] = []
        var start: Int?
        for (position, item) in items.enumerated() {
            guard let picture = viewerPicture(item.file) else { continue }
            if position == index { start = pictures.count }
            let size = item.width > 0 && item.height > 0 ? CGSize(width: item.width, height: item.height) : picture.size
            var page = Picture(key: picture.key, thumbhash: item.thumbhash.isEmpty ? picture.thumbhash : item.thumbhash,
                               label: item.alt.isEmpty ? picture.label : item.alt, size: size)
            page.animated = picture.animated || animated.contains(item.file)
            pictures.append(page)
        }
        guard let start else { return nil }
        return PictureViewController(source: source, pictures: pictures, index: start)
    }
}

/// Widgets and canvas cards already read pictures by document path.
extension GenUIViewerFiles where Self: ChatMediaSource {
    var viewerSource: ChatMediaSource? { self }
    func cachedImage(_ key: String, pixels: Int) -> UIImage? { nil }
}
#endif
