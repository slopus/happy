import Foundation

/// An ask typed into a conversation's composer for the person, unsent:
/// Settings' "Change agent name" and "Change agent avatar" open the
/// Chief of Staff's conversation with the words already there, the caret
/// after them, so the person says which name or which picture and sends
/// it themselves. Nothing here sends anything.
public struct ChatPrefill: Equatable, Sendable {
    /// Exactly what the composer opens with, the caret at its end. The
    /// trailing space is part of it: the person types straight on.
    public let prefix: String
    /// Goes at the end of the draft, not above it (a shared link).
    public let appends: Bool

    public init(prefix: String, appends: Bool = false) {
        self.prefix = prefix
        self.appends = appends
    }

    /// Send to…'s link, `[title](link)`, added after what the chat's
    /// draft already says, the caret after it.
    public static func sharedLink(title: String, link: String) -> ChatPrefill {
        let words = linkWords(title)
        return ChatPrefill(prefix: words.isEmpty ? link : "[\(words)](\(link))", appends: true)
    }

    public static var agentName: ChatPrefill { ChatPrefill(prefix: L.native_chatPrefill_changeYourNameTo) }
    public static var agentAvatar: ChatPrefill { ChatPrefill(prefix: L.native_chatPrefill_changeYourAvatarTo) }
    /// Bots' "+": the team's admin bot makes bots, so the ask goes to it.
    public static var newBot: ChatPrefill { ChatPrefill(prefix: L.native_chatPrefill_createABotThat) }
    /// The empty Automations screen's ask: the Chief of Staff sets one up.
    public static var newAutomation: ChatPrefill { ChatPrefill(prefix: L.native_chatPrefill_createAnAutomationThat) }
    /// A bot's "Ask Chief of Staff for a new picture": the Chief of Staff
    /// changes the bot linked here, by its conversation.
    public static func botPicture(agentId: String, name: String) -> ChatPrefill {
        ChatPrefill(prefix: L.native_chatPrefill_botPicture(bot: botLink(agentId: agentId, name: name)))
    }

    /// A bot's "Ask Chief of Staff to rename".
    public static func botRename(agentId: String, name: String) -> ChatPrefill {
        ChatPrefill(prefix: L.native_chatPrefill_botRename(bot: botLink(agentId: agentId, name: name)))
    }

    /// The bot as a link its conversation opens from, its name on one
    /// plain line: separators and control characters a space, no brackets
    /// to end the link's words early.
    static func botLink(agentId: String, name: String) -> String {
        "[\(linkWords(name))](happy://agents/\(agentId))"
    }

    /// `name` as a link's words: one plain line, separators and control
    /// characters a space, no brackets.
    static func linkWords(_ name: String) -> String {
        var plain = String.UnicodeScalarView()
        for scalar in name.unicodeScalars {
            switch scalar.properties.generalCategory {
            case .control, .format, .lineSeparator, .paragraphSeparator: plain.append(" ")
            default: if scalar != "[", scalar != "]" { plain.append(scalar) }
            }
        }
        return String(plain).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// What the composer shows, given the draft the conversation already
    /// had. The draft is kept, two lines under the ask, never dropped and
    /// never sent. A draft already opening with this ask is left exactly
    /// as it is, so coming back twice does not stack the words up.
    ///
    /// One that `appends` goes after the draft instead: a space after a
    /// one-line draft, a line under one of several lines, nothing after
    /// one ending in a space or a line already. A draft already ending
    /// with it is left as it is. The caret is at the end.
    public func applied(to draft: String) -> Shown {
        if appends {
            let text: String
            if draft.isEmpty || draft.hasSuffix(prefix) { text = draft.isEmpty ? prefix : draft }
            else if draft.last?.isWhitespace == true { text = draft + prefix }
            else { text = draft + (draft.contains(where: \.isNewline) ? "\n" : " ") + prefix }
            return Shown(text: text, caret: (text as NSString).length)
        }
        let caret = (prefix as NSString).length
        if draft.hasPrefix(prefix) { return Shown(text: draft, caret: caret) }
        guard !draft.isEmpty else { return Shown(text: prefix, caret: caret) }
        return Shown(text: prefix + "\n\n" + draft, caret: caret)
    }

    /// The composer's text and where the caret goes in it, in UTF-16 as
    /// the text view counts.
    public struct Shown: Equatable, Sendable {
        public var text: String
        public var caret: Int

        public init(text: String, caret: Int) {
            self.text = text
            self.caret = caret
        }
    }
}
