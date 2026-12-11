import Foundation

/// What a picture, recording or file shown in a conversation, a channel, an
/// artifact or a computer's file offers besides opening it: the whole
/// file, never a preview, handed to the share sheet, saved to Photos or
/// Files, or a picture put on the clipboard. Android's `MediaExportAction`
/// offers the same, with Gallery and Downloads for Photos and Files.
public enum MediaExportAction: String, CaseIterable, Sendable {
    case share
    case saveToPhotos
    case saveToFiles
    case copyImage

    /// Pictures Photos and other apps' paste can't take as pictures.
    private static let notPictures: Set<String> = ["image/svg+xml", "image/x-icon", "image/vnd.microsoft.icon"]

    /// What `mimeType` (or a `video` whose type isn't known) offers, in the
    /// order the menu lists them: Share and Save to Files always; Save to
    /// Photos for a picture or a recording; Copy Image for a picture.
    public static func offered(mimeType: String?, video: Bool = false) -> [MediaExportAction] {
        let type = (mimeType ?? "").split(separator: ";").first.map { $0.trimmingCharacters(in: .whitespaces).lowercased() } ?? ""
        let recording = video || type.hasPrefix("video/")
        let picture = !recording && type.hasPrefix("image/") && !notPictures.contains(type)
        var actions: [MediaExportAction] = [.share]
        if picture || recording { actions.append(.saveToPhotos) }
        actions.append(.saveToFiles)
        if picture { actions.append(.copyImage) }
        return actions
    }
}
