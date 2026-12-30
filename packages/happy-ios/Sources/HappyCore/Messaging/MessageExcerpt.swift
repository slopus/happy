import Foundation
import HappyWire

/// What a message is called in one line where only a line shows: a quote
/// of it, or the composer's bar while it is answered.
public enum MessageExcerpt: Equatable, Sendable {
    case text(String)
    case photo
    case video
    case file(String)
    /// Its emoji and the word, never its description (`StickerRules.excerpt`).
    case sticker(StickerMark)
    /// An artifact, Space or Gen UI card with no words.
    case card
    /// A voice call started there.
    case call
    case deleted

    public static let limit = 200

    /// The line itself: the words, or what it is without any.
    public var words: String {
        switch self {
        case .text(let words): words
        case .photo: L.native_messaging_photo
        case .video: L.native_messaging_video
        case .file(let name): name
        case .sticker(let mark): StickerRules.excerpt(mark)
        case .card: L.native_messaging_card
        case .call: L.native_happyCalls_voiceCall
        case .deleted: L.native_messaging_deletedMessage
        }
    }

    /// `plain`: its words as they read, tags and links named (`HappyReferences.plain`).
    public init(_ message: MessagingWire.Message, plain: (String) -> String = { $0 }) {
        guard message.status == .active else { self = .deleted; return }
        // Its words are the server's, in no reader's language.
        if message.isCall { self = .call; return }
        // An agent writes Markdown, forwarded or not.
        let markdown = message.isAgent || message.forwardedFrom?.agent != nil
        let words = plain(message.text)
        let line = (markdown ? Self.unmarked(words) : words).split(whereSeparator: \.isWhitespace).joined(separator: " ")
        if !line.isEmpty { self = .text(String(line.prefix(Self.limit))); return }
        if let file = message.attachments.first {
            if file.isSticker, let mark = file.sticker { self = .sticker(mark); return }
            switch file.kind {
            case .photo: self = .photo
            case .video: self = .video
            case .document: self = .file(file.name)
            }
            return
        }
        self = message.embeds.isEmpty ? .text("") : .card
    }

    /// Markdown's words without its marks: fences, headings, bullets and
    /// emphasis; a link by its words. Only the first lines are looked at.
    static func unmarked(_ markdown: String) -> String {
        var text = String(markdown.prefix(limit * 4))
        for (pattern, replacement) in patterns {
            text = pattern.stringByReplacingMatches(in: text, range: NSRange(location: 0, length: (text as NSString).length), withTemplate: replacement)
        }
        return text
    }

    nonisolated(unsafe) private static let patterns: [(NSRegularExpression, String)] = [
        ("(?m)^\\s*(```|~~~).*$", ""),
        ("(?m)^\\s*(#{1,6}\\s+|>\\s?|[-*+]\\s+(\\[[ xX]\\]\\s+)?)", ""),
        ("!?\\[([^\\]]*)\\]\\([^)\\s]*\\)", "$1"),
        ("(\\*\\*|__|~~)(\\S(?:.*?\\S)?)\\1", "$2"),
        ("(?<![\\w*])\\*(\\S(?:[^*]*\\S)?)\\*(?![\\w*])", "$1"),
        ("`([^`]*)`", "$1"),
    ].map { (try! NSRegularExpression(pattern: $0.0), $0.1) }

    /// The message's first picture or recording, which a quote shows small.
    public static func thumbnail(_ message: MessagingWire.Message) -> MessagingWire.File? {
        message.status == .active ? message.attachments.first { $0.kind != .document } : nil
    }
}
