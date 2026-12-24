import Foundation
import HappyCrypto

extension MessagingWire {
    public struct File: Codable, Equatable, Sendable {
        public enum Kind: String, Codable, Sendable { case photo, video, document }
        public var digest: String
        public var name: String
        public var mime: String
        public var size: Int
        public var kind: Kind
        public var photo: Photo?
        public var video: Video?
        public var document: Document?
        /// A photo that moves; absent for a still one.
        public var animated: Bool?
        /// What makes the photo a sticker.
        public var sticker: StickerMark?

        /// Whether it is drawn as a sticker: it says what it is, and its size.
        public var isSticker: Bool {
            guard kind == .photo, let photo, let sticker else { return false }
            return !sticker.description.isEmpty && photo.width > 0 && photo.height > 0
        }

        /// It as an agent's conversation has one.
        public var stickerItem: AgentWire.MediaItem? {
            guard isSticker, let photo else { return nil }
            return AgentWire.MediaItem(kind: "image", name: name, mimeType: mime, size: Double(size), width: Double(photo.width), height: Double(photo.height),
                                       thumbhash: photo.thumbhash, animated: animated, sticker: sticker)
        }

        public struct Photo: Codable, Equatable, Sendable {
            public var width: Int
            public var height: Int
            public var thumbhash: String?
            public var preview: Variant?
        }
        public struct Video: Codable, Equatable, Sendable {
            public var width: Int
            public var height: Int
            public var durationMs: Double
            public var codec: String?
            public var hasAudio: Bool
            public var poster: Variant?
        }
        public struct Document: Codable, Equatable, Sendable { public var pages: Int? }
    }

    public struct Variant: Codable, Equatable, Sendable {
        public var digest: String
        public var mime: String
        public var width: Int
        public var height: Int
        public var size: Int
        public var thumbhash: String?
    }

    public enum FileVariant: String, Sendable { case preview, poster }

    public struct AttachmentRef: Codable, Equatable, Sendable {
        public var digest: String
        public var name: String?
    }
}

/// A normalized file in this account's messaging staging directory. The
/// digest is fixed before enqueue; retries never re-encode the original.
public struct MessagingDraftFile: Codable, Equatable, Sendable, Identifiable {
    public var id: String
    public var url: URL
    public var name: String
    public var mime: String
    public var size: Int
    public var digest: String
    public var poster: URL?
    /// Its upright size in pixels and its thumbhash, measured here before
    /// it goes, so its tile has the server copy's box from the first frame.
    /// A draft kept by an older build has none.
    public var width: Int?
    public var height: Int?
    public var thumbhash: String?

    public init(id: String, url: URL, name: String, mime: String, size: Int, poster: URL?,
                width: Int? = nil, height: Int? = nil, thumbhash: String? = nil) throws {
        self.id = id
        self.url = url
        self.name = name
        self.mime = mime
        self.size = size
        self.poster = poster
        self.width = width
        self.height = height
        self.thumbhash = thumbhash
        digest = "sha256:" + (try Hashing.sha256(file: url)).map { String(format: "%02x", $0) }.joined()
    }

    /// The unique staging folder owns both files and nothing else.
    public func remove() {
        let folder = url.deletingLastPathComponent()
        guard folder.lastPathComponent == id else { return }
        try? FileManager.default.removeItem(at: folder)
    }
}

enum MessagingUploadRanges {
    /// The server can send overlapping or out-of-order inclusive ranges.
    static func merge(_ raw: [[Int]], total: Int) throws -> [ClosedRange<Int>] {
        let sorted = try raw.map { pair -> ClosedRange<Int> in
            guard pair.count == 2, pair[0] >= 0, pair[0] <= pair[1], pair[1] < total else { throw AgentClientError.invalidResponse }
            return pair[0]...pair[1]
        }.sorted { $0.lowerBound < $1.lowerBound }
        var result: [ClosedRange<Int>] = []
        for range in sorted {
            if let last = result.last, range.lowerBound <= last.upperBound + 1 {
                result[result.count - 1] = last.lowerBound...max(last.upperBound, range.upperBound)
            } else { result.append(range) }
        }
        return result
    }
}
