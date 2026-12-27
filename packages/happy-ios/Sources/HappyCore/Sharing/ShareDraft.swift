import Foundation

/// What another app shared, read and checked: the message it makes, and
/// what of it can't go, which is always said.
public struct ShareDraft: Equatable, Sendable {
    /// A message's most attachments, wherever it goes.
    public static let maxAttachments = 10

    /// Why something shared isn't in the message.
    public enum Refusal: Equatable, Sendable {
        case photoTooLarge, fileTooLarge, unreadable, cannotPreparePhoto, pictureTooLarge
    }

    public struct Problem: Equatable, Sendable {
        /// Its file name; empty when it came with none.
        public var name: String
        public var reason: Refusal

        public init(name: String, reason: Refusal) { self.name = name; self.reason = reason }
    }

    public private(set) var attachments: [OutgoingAttachment] = []
    public private(set) var problems: [Problem] = []
    /// How many more there were than a message takes.
    public private(set) var leftOut = 0
    /// What the message's field starts with.
    public var text = ""

    public init() {}

    /// Nothing usable was shared.
    public var isEmpty: Bool { attachments.isEmpty && text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    /// Only the first attachments are read: `offered` is how many came.
    public static func reads(of offered: Int) -> (read: Int, leftOut: Int) {
        (min(offered, maxAttachments), max(0, offered - maxAttachments))
    }

    public mutating func leaveOut(_ count: Int) { leftOut += count }
    public mutating func add(_ attachment: OutgoingAttachment) { attachments.append(attachment) }
    public mutating func refuse(_ name: String, _ reason: Refusal) { problems.append(Problem(name: name, reason: reason)) }

    /// Rejected files are still in the draft when changing chats. Only
    /// accepted files have tiles, so find the attachment in each collection.
    public mutating func takeOut<T>(_ file: OutgoingAttachment, from tiles: inout [T], attachment: (T) -> OutgoingAttachment) -> T? {
        guard let index = attachments.firstIndex(of: file), let tile = tiles.firstIndex(where: { attachment($0) == file }) else { return nil }
        attachments.remove(at: index)
        return tiles.remove(at: tile)
    }

    public mutating func remove(at index: Int) -> OutgoingAttachment? {
        attachments.indices.contains(index) ? attachments.remove(at: index) : nil
    }

    /// Why a file of `size` can't go; nil when it can.
    public static func refusal(size: Int, photo: Bool) -> Refusal? {
        if photo { return size > AttachmentRules.maxImageBytes ? .photoTooLarge : nil }
        return size > AttachmentRules.maxFileBytes ? .fileTooLarge : nil
    }

    /// The words, then each link under its page's title: a paragraph each.
    /// A selection shared with its page keeps both. Words a link's own
    /// address or title already says are said once.
    public static func text(words: [String], links: [(title: String?, url: URL)]) -> String {
        func trimmed(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
        let made = links.map { link -> (title: String, address: String) in (trimmed(link.title ?? "").split(whereSeparator: \.isNewline).joined(separator: " "), link.url.absoluteString) }
        let known = Set(made.flatMap { [$0.title, $0.address] })
        var paragraphs = words.map(trimmed).filter { !$0.isEmpty && !known.contains($0) }
        for link in made {
            // A page without a title of its own is named by its address.
            paragraphs.append(link.title.isEmpty || link.title == link.address ? link.address : link.title + "\n" + link.address)
        }
        return paragraphs.joined(separator: "\n\n")
    }

    /// A link another app may hand over: a page's, a call's or a mail's
    /// address, never a file on this phone.
    public static func isSendable(_ url: URL) -> Bool {
        guard let scheme = url.scheme?.lowercased(), !scheme.isEmpty else { return false }
        return !["file", "javascript", "data", "blob", "about"].contains(scheme)
    }

    /// The name a shared file goes under: the provider's, one plain
    /// component with an extension that says what it is.
    public static func name(_ suggested: String?, file: URL, preferredExtension: String?) -> String {
        let given = (suggested ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let name = AttachmentRules.safeName(given.isEmpty ? file.lastPathComponent : given)
        guard (name as NSString).pathExtension.isEmpty else { return name }
        let ending = file.pathExtension.isEmpty ? preferredExtension ?? "" : file.pathExtension
        return ending.isEmpty ? name : name + "." + ending
    }
}
