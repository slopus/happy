import Foundation
import HappyWire

/// What marks a conversation's image as a sticker (`sticker` on a `file`
/// block, a channel's attachment or a tool's media item; happy-cluster
/// `docs/stickers.md`, section 2).
///
/// Reading one never fails: a shape this app doesn't know leaves the
/// description empty, and the image is then an ordinary picture.
public struct StickerMark: Codable, Equatable, Hashable, Sendable {
    /// What it shows and means, which is what VoiceOver says.
    public var description: String
    /// The emoji it stands for, its main one first.
    public var emoji: [String]
    /// Absent on a sticker an agent made for this message alone.
    public var stickerId: String?
    /// Present only when the pack is one everybody may open.
    public var packId: String?

    public init(description: String, emoji: [String] = [], stickerId: String? = nil, packId: String? = nil) {
        self.description = description
        self.emoji = emoji
        self.stickerId = stickerId
        self.packId = packId
    }

    enum CodingKeys: String, CodingKey { case description, emoji, stickerId, packId }

    public init(from decoder: Decoder) throws {
        let c = try? decoder.container(keyedBy: CodingKeys.self)
        func string(_ key: CodingKeys) -> String? { (try? c?.decodeIfPresent(String.self, forKey: key)) ?? nil }
        description = string(.description) ?? ""
        emoji = (try? c?.decodeIfPresent([String].self, forKey: .emoji)) ?? []
        stickerId = string(.stickerId).flatMap { $0.isEmpty ? nil : $0 }
        packId = string(.packId).flatMap { $0.isEmpty ? nil : $0 }
    }
}

/// One sticker as the picker has it (`GET /v0/stickers`).
public struct Sticker: Codable, Equatable, Hashable, Sendable, Identifiable {
    public struct Image: Codable, Equatable, Hashable, Sendable {
        /// The lowercase hexadecimal SHA-256 of its bytes, without a prefix.
        public var digest: String
        public var url: String?
        public var width: Double
        public var height: Double
        public var thumbhash: String?
        public var size: Double?
        public var animated: Bool
        public var durationMs: Double?

        public init(digest: String, url: String? = nil, width: Double, height: Double, thumbhash: String? = nil, size: Double? = nil, animated: Bool = false, durationMs: Double? = nil) {
            self.digest = StickerRules.digest(digest)
            self.url = url
            self.width = width
            self.height = height
            self.thumbhash = thumbhash
            self.size = size
            self.animated = animated
            self.durationMs = durationMs
        }

        enum CodingKeys: String, CodingKey { case digest, url, width, height, thumbhash, size, animated, durationMs }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            digest = StickerRules.digest(try c.decode(String.self, forKey: .digest))
            width = try c.decode(Double.self, forKey: .width)
            height = try c.decode(Double.self, forKey: .height)
            guard !digest.isEmpty, width > 0, height > 0 else {
                throw DecodingError.dataCorruptedError(forKey: .width, in: c, debugDescription: "a sticker needs its image and its size")
            }
            url = (try? c.decodeIfPresent(String.self, forKey: .url)) ?? nil
            thumbhash = (try? c.decodeIfPresent(String.self, forKey: .thumbhash)) ?? nil
            size = (try? c.decodeIfPresent(Double.self, forKey: .size)) ?? nil
            animated = (try? c.decodeIfPresent(Bool.self, forKey: .animated)) ?? false
            durationMs = (try? c.decodeIfPresent(Double.self, forKey: .durationMs)) ?? nil
        }
    }

    public var id: String
    public var packId: String?
    public var emoji: [String]
    public var description: String
    public var image: Image

    public init(id: String, packId: String? = nil, emoji: [String], description: String, image: Image) {
        self.id = id
        self.packId = packId
        self.emoji = emoji
        self.description = description
        self.image = image
    }

    enum CodingKeys: String, CodingKey { case id, packId, emoji, description, image }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        image = try c.decode(Image.self, forKey: .image)
        packId = (try? c.decodeIfPresent(String.self, forKey: .packId)) ?? nil
        emoji = (try? c.decodeIfPresent([String].self, forKey: .emoji)) ?? []
        description = (try? c.decodeIfPresent(String.self, forKey: .description)) ?? ""
    }

    public var mark: StickerMark { StickerMark(description: description, emoji: emoji, stickerId: id, packId: packId) }

    /// The block the server will make of it, which the message shows until then.
    public var file: AgentWire.FileBlock {
        AgentWire.FileBlock(attachment: image.digest, name: "sticker.webp", mimeType: "image/webp", size: image.size, kind: "image",
                            width: image.width, height: image.height, thumbhash: image.thumbhash, animated: image.animated ? true : nil, sticker: mark)
    }

    /// Its message as a piece of a conversation.
    public var media: Media { Media(file: file) }
}

public struct StickerPack: Codable, Equatable, Sendable, Identifiable {
    public enum Kind: String, Codable, Sendable { case personal, catalog }

    public var id: String
    public var kind: Kind
    public var title: String
    public var authorName: String?
    public var added: Bool
    public var stickers: [Sticker]

    public init(id: String, kind: Kind, title: String, authorName: String? = nil, added: Bool = true, stickers: [Sticker]) {
        self.id = id
        self.kind = kind
        self.title = title
        self.authorName = authorName
        self.added = added
        self.stickers = stickers
    }

    enum CodingKeys: String, CodingKey { case id, kind, title, authorName, added, stickers }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        kind = (try? c.decode(Kind.self, forKey: .kind)) ?? .catalog
        title = (try? c.decodeIfPresent(String.self, forKey: .title)) ?? ""
        authorName = ((try? c.decodeIfPresent(String.self, forKey: .authorName)) ?? nil).flatMap { $0.isEmpty ? nil : $0 }
        added = (try? c.decodeIfPresent(Bool.self, forKey: .added)) ?? false
        stickers = ((try? c.decodeIfPresent([Lossy<Sticker>].self, forKey: .stickers)) ?? []).compactMap(\.value)
    }
}

/// The picker in one read: the member's packs in their order, and what they
/// and their server used last.
public struct StickerShelf: Codable, Equatable, Sendable {
    /// The member has a sticker to send, as the server says it: its owners
    /// may have turned packs, or all of them, off. Never worked out from the
    /// lists; false where it was not said, as in a shelf kept by a build
    /// before it. Without it the composer is as it is without stickers.
    public var available: Bool
    public var packs: [StickerPack]
    public var recent: [Sticker]
    public var serverRecent: [Sticker]

    public init(available: Bool = false, packs: [StickerPack] = [], recent: [Sticker] = [], serverRecent: [Sticker] = []) {
        self.available = available
        self.packs = packs
        self.recent = recent
        self.serverRecent = serverRecent
    }

    enum CodingKeys: String, CodingKey { case available, packs, recent, serverRecent }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        available = (try? c.decode(Bool.self, forKey: .available)) ?? false
        packs = try c.decode([Lossy<StickerPack>].self, forKey: .packs).compactMap(\.value)
        recent = ((try? c.decodeIfPresent([Lossy<Sticker>].self, forKey: .recent)) ?? []).compactMap(\.value)
        serverRecent = ((try? c.decodeIfPresent([Lossy<Sticker>].self, forKey: .serverRecent)) ?? []).compactMap(\.value)
    }

    /// The member has stickers of their own; without any, the picker ends
    /// on who makes them.
    public var hasOwn: Bool { packs.contains { $0.kind == .personal && !$0.stickers.isEmpty } }

    /// `sticker` as a message of it is drawn before the server answers: a
    /// pack only its owner sees is never named on a message.
    public func sent(_ sticker: Sticker) -> Sticker {
        var sent = sticker
        if let pack = packs.first(where: { $0.id == sticker.packId }), pack.kind != .personal { return sent }
        sent.packId = nil
        return sent
    }

    /// `sticker` at the front of the member's own list, as the server will have it.
    public func used(_ sticker: Sticker) -> StickerShelf {
        var next = self
        next.recent = Array(([sticker] + recent.filter { $0.id != sticker.id }).prefix(50))
        return next
    }
}

public enum StickerRules {
    /// What an excerpt says in place of a sticker, never its description:
    /// its main emoji and the word, as the server's own excerpts have it.
    public static func excerpt(_ mark: StickerMark?) -> String {
        guard let emoji = mark?.emoji.first, !emoji.isEmpty else { return L.stickers_excerpt }
        return "\(emoji) \(L.stickers_sticker)"
    }

    /// The pack "View pack" opens for a message naming `packId`: none where
    /// the server has its stickers off, as its packs answer 404 then. The
    /// sticker itself is drawn all the same.
    public static func pack(_ packId: String?, on home: HomeSnapshot) -> String? {
        home.serves(StickerLibrary.capability) ? packId : nil
    }

    /// `value` without its algorithm: a channel says `sha256:…` where an
    /// agent's conversation and the picker say the hash alone.
    public static func digest(_ value: String) -> String { value.hasPrefix("sha256:") ? String(value.dropFirst(7)) : value }
}

extension AgentWire.MediaItem {
    /// Drawn as a sticker rather than a picture: it says what it is, and its
    /// size, which its place is made from before a byte arrives.
    public var isSticker: Bool {
        guard kind == "image", let sticker, !sticker.description.isEmpty else { return false }
        return (width ?? 0) > 0 && (height ?? 0) > 0
    }
}
