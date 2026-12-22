import Foundation
import HappyWire

/// Something besides a person that an `@` or a `#` names: a Surface, a
/// bot's or task's own conversation, or a channel.
public struct MentionPlace: Equatable, Sendable {
    public enum Kind: Equatable, Sendable {
        /// A Surface, of its `type` (`vault`, …).
        case surface(type: String)
        case bot
        case task
        /// A channel; `private` when only its members see it.
        case channel(private: Bool)
    }

    public var kind: Kind
    /// The Surface's, the conversation's agent's, or the channel's ID.
    public var id: String
    public var name: String
    /// What the row says under the name: a channel's topic.
    public var detail: String?

    public init(kind: Kind, id: String, name: String, detail: String? = nil) {
        self.kind = kind
        self.id = id
        self.name = name
        self.detail = detail
    }

    /// The kind of Happy link that names it.
    public var linkKind: HappyLink.Kind {
        switch kind {
        case .surface: .surface
        case .bot, .task: .agent
        case .channel: .channel
        }
    }

    /// How the composer and a message show it: "#name" for a channel,
    /// else "@" and its name.
    public var token: String {
        let name = HappyReferences.label(name)
        if case .channel = kind { return "#" + name.replacingOccurrences(of: "^#+", with: "", options: .regularExpression) }
        return "@" + name
    }
}

/// What an `@` in a composer offers (desktop's `happyAgentMentionPlaces`):
/// the reader's teammates, from the bootstrap's `teammates`, whose names
/// hold what follows the `@`, those already there first, then in the
/// team's name order; then the reader's Surfaces; then their bots' and
/// tasks' conversations, five at most of each. A pick writes the person
/// as the Happy link that names them, `[Name](happy://users/<id>)`, which
/// a message reads as "@" and their live name and Happy Agent reads as a
/// mention that loops them into a task; a Surface or conversation as its
/// link, a plain reference. Outside a team there is no one.
///
/// A `#` offers the channels whose names hold what follows it, joined
/// ones first, then the public ones the phone has seen; a pick writes
/// `[name](happy://channels/<id>)`. A space ends it, so `# Heading` stays
/// Markdown.
///
/// The composer shows a mention as desktop's does, "@" and the name (a
/// channel "#" and its name), and the draft is saved and sent as the
/// Markdown (desktop's `composerDraftParse` and `composerDraftMarkdown`).
/// What the composer shows is plain text, so a mention is known by its
/// words: two of one name are the one picked last.
public enum Mentions {
    public static let prefixes: [Character] = ["@", "#"]
    public static let limit = 5

    /// What an `@` may offer besides people, and what a `#` offers.
    public struct Places: Equatable, Sendable {
        public var surfaces: [AgentWire.Surface]
        /// The bots' and tasks' conversations, bots first.
        public var conversations: [MentionPlace]
        /// The channels, joined first (`MessagingRules.mentionable`).
        public var channels: [MessagingWire.Channel]
        /// The conversation the draft is written in, never offered to itself.
        public var current: String?

        public init(surfaces: [AgentWire.Surface] = [], conversations: [MentionPlace] = [], channels: [MessagingWire.Channel] = [], current: String? = nil) {
            self.surfaces = surfaces
            self.conversations = conversations
            self.channels = channels
            self.current = current
        }

        /// The places as `references` reads them: its Surfaces in name
        /// order, its bots' and tasks' conversations (`bots` naming the
        /// bots'), and `channels`.
        public init(references: References, bots: Set<String>, channels: [MessagingWire.Channel], current: String?) {
            let surfaces = references.surfaces.values.sorted {
                let order = $0.name.localizedStandardCompare($1.name)
                return order == .orderedSame ? $0.id < $1.id : order == .orderedAscending
            }
            let conversations = references.owners.compactMap { id -> MentionPlace? in
                guard let entity = references.agents[id] else { return nil }
                return MentionPlace(kind: bots.contains(id) ? .bot : .task, id: id, name: entity.label)
            }
            self.init(surfaces: surfaces, conversations: conversations, channels: channels, current: current)
        }
    }

    /// The `@` or `#` word at the caret, read in place from the text view's storage.
    public static func word(units: NSString, selection: NSRange) -> ActiveWord? {
        ComposerAutocomplete.findActiveWord(units: units, selection: selection, prefixes: prefixes)
    }

    /// The teammates for `activeWord` ("@ste"): every one whose name holds
    /// what follows the `@`, ignoring case and accents, the reader left
    /// out, those `present` first.
    public static func people(_ activeWord: String, in teammates: [TeamUser], me: String?, present: Set<String> = []) -> [TeamUser] {
        let needle = activeWord.hasPrefix("@") ? String(activeWord.dropFirst()) : activeWord
        let trimmed = needle.trimmingCharacters(in: .whitespaces)
        let ordered = teammates.sorted {
            let (here, there) = (present.contains($0.id), present.contains($1.id))
            if here != there { return here }
            let order = $0.name.localizedStandardCompare($1.name)
            return order == .orderedSame ? $0.id < $1.id : order == .orderedAscending
        }
        var found: [TeamUser] = []
        for teammate in ordered where teammate.id != me && link(teammate) != nil {
            guard trimmed.isEmpty || teammate.name.range(of: trimmed, options: [.caseInsensitive, .diacriticInsensitive]) != nil else { continue }
            found.append(teammate)
            if found.count == limit { break }
        }
        return found
    }

    /// What a pick writes: the person's Happy link under their name. Nil
    /// for an ID no link can hold, or a name that reads as nothing.
    public static func link(_ teammate: TeamUser) -> String? {
        let name = HappyReferences.label(teammate.name)
        guard !name.isEmpty, let url = HappyLink(.reference(.init(kind: .user, id: teammate.id))).url else { return nil }
        return "[\(name)](\(url))"
    }

    /// What a pick of `place` writes: its Happy link under its name. Nil
    /// for an ID no link can hold, or a name that reads as nothing.
    public static func link(_ place: MentionPlace) -> String? {
        var name = HappyReferences.label(place.name)
        if case .channel = place.kind { name = name.replacingOccurrences(of: "^#+", with: "", options: .regularExpression) }
        guard !name.isEmpty, let url = HappyLink(.reference(.init(kind: place.linkKind, id: place.id))).url else { return nil }
        return "[\(name)](\(url))"
    }

    /// The places for `activeWord`: after an `@`, the Surfaces then the
    /// conversations whose names hold the rest of the word, five at most
    /// of each; after a `#`, the channels whose names do, five at most.
    public static func places(_ activeWord: String, in places: Places) -> [MentionPlace] {
        guard let prefix = activeWord.first, prefix == "@" || prefix == "#" else { return [] }
        let needle = String(activeWord.dropFirst()).trimmingCharacters(in: .whitespaces)
        func matches(_ name: String) -> Bool {
            needle.isEmpty || name.range(of: needle, options: [.caseInsensitive, .diacriticInsensitive]) != nil
        }
        func linked(_ place: MentionPlace) -> Bool { link(place) != nil }
        if prefix == "#" {
            // A channel's name has no space: one ends the word, as `# Heading` does.
            guard !activeWord.contains(" ") else { return [] }
            let channels = places.channels.compactMap { channel -> MentionPlace? in
                guard channel.kind == .channel, let name = channel.name, matches(name) else { return nil }
                let topic = channel.topic.trimmingCharacters(in: .whitespacesAndNewlines)
                return MentionPlace(kind: .channel(private: channel.visibility == .private), id: channel.id, name: name, detail: topic.isEmpty ? nil : topic)
            }
            return Array(channels.filter(linked).prefix(limit))
        }
        let surfaces = places.surfaces.filter { SurfaceKinds.shown($0.type) && matches($0.name) }
            .map { MentionPlace(kind: .surface(type: $0.type), id: $0.id, name: $0.name) }
        let conversations = places.conversations.filter { $0.id != places.current && !$0.name.trimmingCharacters(in: .whitespaces).isEmpty && matches($0.name) }
        return Array(surfaces.filter(linked).prefix(limit)) + Array(conversations.filter(linked).prefix(limit))
    }

    /// What the composer shows for what a pick names: "@" and the
    /// person's or place's name, or "#" and a channel's, and the link it
    /// stands for.
    public static func shown(_ suggestion: ComposerSuggestion) -> (text: String, link: String) {
        switch suggestion.kind {
        case .person(let teammate): return ("@" + HappyReferences.label(teammate.name), suggestion.text)
        case .place(let place): return (place.token, suggestion.text)
        default: return (suggestion.text, suggestion.text)
        }
    }

    /// A saved or sent draft as the composer shows it: each person's,
    /// agent's or Surface's Happy link with words (a bot's ask of the
    /// Chief of Staff names its bot so, `ChatPrefill`) as "@" and those
    /// words, a channel's as "#" and its words, and the links by what shows.
    public static func shown(_ markdown: String) -> (text: String, links: [String: String]) {
        var links: [String: String] = [:]
        let text = HappyMarkdownLinks.replace(markdown) { match in
            guard !match.source.hasPrefix("!"), case .reference(let reference)? = match.link?.target,
                  [.user, .agent, .surface, .channel].contains(reference.kind), match.link?.instanceId == nil else { return nil }
            let mark = reference.kind == .channel ? "#" : "@"
            let name = HappyReferences.label(match.label).replacingOccurrences(of: "^[@#]", with: "", options: .regularExpression)
            guard !name.isEmpty else { return nil }
            links[mark + name] = match.source
            return mark + name
        }
        return (text, links)
    }

    /// The draft as it is saved and sent: each mention the composer shows
    /// (`links`' "@Name" or "#name", not part of a longer word) as its link.
    public static func markdown(_ text: String, links: [String: String]) -> String {
        guard !links.isEmpty, text.contains("@") || text.contains("#") else { return text }
        let units = Array(text.utf16)
        // The longest first, so "@Ada Lovelace" is not read as "@Ada".
        let shown = links.keys.sorted { $0.utf16.count > $1.utf16.count }.map { ($0, Array($0.utf16)) }
        func isWord(_ unit: UInt16) -> Bool {
            guard let scalar = Unicode.Scalar(unit) else { return false }
            return CharacterSet.alphanumerics.contains(scalar) || scalar == "_"
        }
        var out: [UInt16] = []
        var index = 0
        outer: while index < units.count {
            if units[index] == 0x40 || units[index] == 0x23, index == 0 || !isWord(units[index - 1]) {
                for (key, keyUnits) in shown {
                    let end = index + keyUnits.count
                    // A channel's name runs on through a dash: "#general" isn't "#general-old".
                    guard end <= units.count, Array(units[index..<end]) == keyUnits,
                          end == units.count || !(isWord(units[end]) || (units[index] == 0x23 && units[end] == 0x2D)),
                          let link = links[key] else { continue }
                    out += link.utf16
                    index = end
                    continue outer
                }
            }
            out.append(units[index])
            index += 1
        }
        return String(decoding: out, as: UTF16.self)
    }

    /// The palette's rows for `activeWord`; in a channel (`happy`) the
    /// writer's own agent first, while what follows the `@` starts "happy",
    /// and where it may (`channel`) everyone, while it starts "channel";
    /// then the people (`present` first), then the `places`. After a `#`,
    /// only the channels.
    public static func suggestions(_ activeWord: String, in teammates: [TeamUser], me: String?, present: Set<String> = [], places: Places = Places(),
                                   happy: Bool = false, channel: Bool = false) -> [ComposerSuggestion] {
        let named = Self.places(activeWord, in: places).compactMap { place in
            link(place).map { ComposerSuggestion(key: "\(place.linkKind.rawValue)-\(place.id)", text: $0, kind: .place(place)) }
        }
        guard activeWord.hasPrefix("@") else { return named }
        let people = people(activeWord, in: teammates, me: me, present: present).compactMap { teammate in
            link(teammate).map { ComposerSuggestion(key: "user-\(teammate.id)", text: $0, kind: .person(teammate)) }
        }
        let lead = (happy && offersHappy(activeWord) ? [Self.happy] : []) + (channel && offersChannel(activeWord) ? [Self.channel] : [])
        return lead + people + named
    }

    /// The writer's own @happy agent, which a pick writes as `@happy`.
    public static let happy = ComposerSuggestion(key: "happy", text: MessagingRules.happyToken, kind: .happy)

    /// Everyone in the channel, which a pick writes as `@channel`.
    public static let channel = ComposerSuggestion(key: "channel", text: MessagingRules.channelToken, kind: .channel)

    /// Whether `activeWord` ("@ch") could still become `@channel`.
    public static func offersChannel(_ activeWord: String) -> Bool {
        let needle = (activeWord.hasPrefix("@") ? String(activeWord.dropFirst()) : activeWord).trimmingCharacters(in: .whitespaces)
        return needle.isEmpty || "channel".hasPrefix(needle.lowercased())
    }

    /// Whether `activeWord` ("@ha") could still become `@happy`.
    public static func offersHappy(_ activeWord: String) -> Bool {
        let needle = (activeWord.hasPrefix("@") ? String(activeWord.dropFirst()) : activeWord).trimmingCharacters(in: .whitespaces)
        return needle.isEmpty || "happy".hasPrefix(needle.lowercased())
    }

    /// The composer once `suggestion` is picked for the `@` or `#` word at
    /// the caret: the word becomes "@Name" (or "#name") and a space, the
    /// caret after it.
    public static func apply(_ suggestion: ComposerSuggestion, to text: String, selection: NSRange) -> (text: String, cursor: Int) {
        ComposerAutocomplete.applySuggestion(text, selection: selection, suggestion: shown(suggestion).text, prefixes: prefixes, addSpace: true)
    }
}
