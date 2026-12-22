import Foundation

/// One message on its way to the chats picked for it, each reached by
/// requests of its own under IDs that stay the same however often they are
/// sent: a comment first, as an ordinary message, then the message
/// forwarded (`MessagingLibrary.forward`).
public struct MessageForward: Equatable, Sendable {
    public struct Target: Equatable, Sendable {
        public var channelId: String
        public var commentId = ClientID.make()
        public var commentMutationId = ClientID.make()
        public var forwardId = ClientID.make()
        public var forwardMutationId = ClientID.make()
        /// The server has the comment: only the forward is left.
        public var commented = false
        public var done = false
        /// Why it isn't there yet, from the last try.
        public var failure: Failure?

        public init(channelId: String) { self.channelId = channelId }
    }

    public enum Failure: Equatable, Sendable {
        /// The message forwarded was deleted: trying again won't help.
        case sourceDeleted
        case other
    }

    public var source: MessagingWire.ForwardSource
    /// What the person adds, trimmed; empty for none.
    public var comment: String
    public var targets: [Target]

    public init(source: MessagingWire.ForwardSource, comment: String = "", to channelIds: [String]) {
        self.source = source
        self.comment = comment.trimmingCharacters(in: .whitespacesAndNewlines)
        targets = channelIds.map(Target.init)
    }

    /// The same message to the chats picked now, after some failed: those it
    /// was on its way to keep their IDs and what they have, so nothing
    /// arrives twice. A comment changed since is a new one, where the old
    /// hasn't arrived.
    public func again(comment: String, to channelIds: [String]) -> MessageForward {
        var next = MessageForward(source: source, comment: comment, to: channelIds)
        next.targets = next.targets.map { fresh in
            guard var kept = targets.first(where: { $0.channelId == fresh.channelId }) else { return fresh }
            if next.comment != self.comment, !kept.commented {
                kept.commentId = fresh.commentId
                kept.commentMutationId = fresh.commentMutationId
            }
            return kept
        }
        return next
    }

    /// The chats it hasn't reached, in the order they were picked.
    public var failed: [Target] { targets.filter { !$0.done } }

    /// `target` reached, or why not, with what the server answered.
    func send(to target: Target, through routes: any MessagingRoutes) async -> (Target, [MessagingWire.MessageAnswer]) {
        var next = target
        next.failure = nil
        var answers: [MessagingWire.MessageAnswer] = []
        do {
            if !comment.isEmpty, !next.commented {
                answers.append(try await routes.postMessage(target.channelId, id: target.commentId, text: comment, mentions: [], mentionsChannel: false,
                                                            attachments: [], replyToId: nil, mutationId: target.commentMutationId))
                next.commented = true
            }
            answers.append(try await routes.forwardMessage(source, to: target.channelId, id: target.forwardId, mutationId: target.forwardMutationId))
            next.done = true
        } catch AgentClientError.status(409, code: "deleted", _) {
            next.failure = .sourceDeleted
        } catch {
            next.failure = .other
        }
        return (next, answers)
    }
}

/// What a message is called in one line where only a line shows: a quote
/// of it, or the composer's bar while it is answered.
public enum MessageExcerpt: Equatable, Sendable {
    case text(String)
    case photo
    case video
    case file(String)
    /// An artifact, Space or Gen UI card with no words.
    case card
    case deleted

    public static let limit = 200

    /// `plain`: its words as they read, tags and links named (`HappyReferences.plain`).
    public init(_ message: MessagingWire.Message, plain: (String) -> String = { $0 }) {
        guard message.status == .active else { self = .deleted; return }
        // An agent writes Markdown, forwarded or not.
        let markdown = message.isAgent || message.forwardedFrom?.agent != nil
        let words = plain(message.text)
        let line = (markdown ? Self.unmarked(words) : words).split(whereSeparator: \.isWhitespace).joined(separator: " ")
        if !line.isEmpty { self = .text(String(line.prefix(Self.limit))); return }
        if let file = message.attachments.first {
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
