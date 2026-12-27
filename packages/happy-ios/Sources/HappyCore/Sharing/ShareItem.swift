#if canImport(UniformTypeIdentifiers)
import Foundation
import UniformTypeIdentifiers

/// What one thing another app shared becomes in the message, told from the
/// types its provider offers. What arrives is untrusted: the types only
/// choose how it is read, and what is read is checked again.
public enum ShareItem: Equatable, Sendable {
    /// Read as a picture, and sent as the composer sends one.
    case photo(UTType)
    /// Sent as it is: a GIF keeps moving.
    case gif
    case video(UTType)
    /// Audio, a contact, a pass, any other file.
    case file(UTType)
    case link
    case text

    /// `types` as the provider lists them, best first. `isNamedFile`: its
    /// suggested name has an extension, as a file's has and a selection's
    /// hasn't. Nil: nothing of it can be sent.
    public init?(types identifiers: [String], isNamedFile: Bool = false) {
        // Types that say where a thing is rather than what it is.
        let types = identifiers.compactMap { UTType($0) }
        let isFile = isNamedFile || types.contains { $0.conforms(to: .fileURL) }
        let content = types.filter { !$0.conforms(to: .url) }
        func first(_ kind: UTType) -> UTType? { content.first { $0.conforms(to: kind) } }
        if content.contains(where: { $0.conforms(to: .gif) }) { self = .gif; return }
        // A vector drawing or a layered document is no photo to a chat.
        if let type = first(.image) { self = type.conforms(to: .svg) || type.conforms(to: .pdf) ? .file(type) : .photo(type); return }
        if let type = first(.movie) { self = .video(type); return }
        if let type = first(.audio) ?? first(.vCard) ?? UTType("com.apple.pkpass").flatMap(first) { self = .file(type); return }
        if !isFile {
            if types.contains(where: { $0.conforms(to: .url) }) { self = .link; return }
            if first(.text) != nil { self = .text; return }
        }
        if let type = first(.data) ?? first(.text) ?? first(.directory) { self = .file(type); return }
        // A bare file URL: its own type is read once it is opened.
        if isFile { self = .file(.data); return }
        return nil
    }

    /// Goes as an attachment, and so counts towards the message's most.
    public var isAttachment: Bool { self != .link && self != .text }

    /// Those of `items` to send. Maps shares a place as its name, a contact
    /// card and a link: the link is the place, so it goes alone.
    /// `isPlace`: a provider that names a map's item.
    public static func place(_ items: [ShareItem?], isPlace: Bool) -> [Int] {
        guard isPlace, let link = items.firstIndex(of: .link) else { return items.indices.filter { items[$0] != nil } }
        return items.indices.filter { index in
            guard let item = items[index] else { return false }
            if index == link { return true }
            if case .file(let type) = item, type.conforms(to: .vCard) { return false }
            return item.isAttachment
        }
    }
}
#endif
