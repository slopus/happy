#if canImport(UIKit)
import HappyCore
import UIKit

/// A `gen_ui` artifact version's own pictures, read through its
/// `ArtifactMedia`: a path the version doesn't hold is never asked for, so a
/// document can't show a picture from another version.
@MainActor
final class GenUIArtifactFiles: GenUIViewerFiles {
    let media: ArtifactMedia
    private let files: [String: AgentWire.ArtifactVersion.File]

    init(media: ArtifactMedia, files: [AgentWire.ArtifactVersion.File]) {
        self.media = media
        self.files = Dictionary(files.map { ($0.path, $0) }, uniquingKeysWith: { first, _ in first })
    }

    /// The version's picture at `path`, registered with the media source.
    func picture(_ path: String) -> ChatMedia? {
        guard Self.isOwn(path), let file = files[path], file.mimeType.hasPrefix("image/") else { return nil }
        return media.media(file)
    }

    var viewerSource: ChatMediaSource? { media }

    func viewerPicture(_ path: String) -> Picture? {
        guard let shown = picture(path) else { return nil }
        return Picture(key: shown.key, thumbhash: nil, label: shown.label, size: media.knownSize(shown.key))
    }

    func image(_ path: String, pixels: Int) async -> UIImage? {
        guard let picture = picture(path) else { return nil }
        return await media.image(picture.key, pixels: pixels)
    }

    func film(_ path: String) async -> (data: Data, name: String)? {
        guard let picture = picture(path), let data = await media.data(picture.key) else { return nil }
        return (data, "\(ObjectIdentifier(media))/\(picture.key)")
    }
}
#endif
