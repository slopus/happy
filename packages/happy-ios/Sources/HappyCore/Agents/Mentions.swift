import Foundation
import HappyWire

/// Something besides a person that an `@` or a `#` names: a task's, bot's,
/// project chat's or automaton's conversation, an artifact, a Space, a
/// Surface, a channel, or a Happy Cloud server's computer or repository.
public struct MentionPlace: Equatable, Sendable {
    public enum Kind: Equatable, Sendable {
        case task
        case bot
        /// A project's conversation.
        case chat
        case automaton
        /// An artifact, of its `type` (`markdown`, `html`, …).
        case artifact(type: String)
        case space
        /// A Surface, of its `type` (`vault`, …).
        case surface(type: String)
        /// A cluster's vault, where its other clients open `happy://vaults/<id>`.
        case vault
        /// A channel; `private` when only its members see it.
        case channel(private: Bool)
        case computer
        case repository
    }

    public var kind: Kind
    /// The conversation's agent's, the artifact's, Space's, Surface's or channel's ID.
    public var id: String
    public var name: String
    /// What the row says under the name: a channel's topic, a chat's
    /// project, a computer's system and status, a repository's host and path.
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
        case .task, .bot, .chat, .automaton: .agent
        case .artifact: .artifact
        case .space: .space
        case .surface: .surface
        case .vault: .vault
        case .channel: .channel
        case .computer: .computer
        case .repository: .repository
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
/// team's name order; then the reader's conversations, artifacts, Spaces
/// and Surfaces; then, on a Happy Cloud server with
/// `computeLinks`, the computers and repositories the
/// server lists to them, five at most of each. A pick writes the person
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
/// Every labelled Happy link to something on this server is a mention,
/// however it is written (`happy://`, the server's web link, a share link).
/// What the composer shows is plain text, in which a mention is a chip: its
/// words between marks nobody types (`ComposerMentions.swift`), so two of
/// one name keep their own links.
public enum Mentions {
    public static let prefixes: [Character] = ["@", "#"]
    public static let limit = 5

    /// What an `@` may offer besides people, each group in the order it is
    /// offered, and what a `#` offers. Both composers read it the same way
    /// (`MentionPlacesFeed`); only their people and their own rows differ.
    public struct Places: Equatable, Sendable {
        public var tasks: [MentionPlace]
        public var bots: [MentionPlace]
        /// Projects' conversations, then automata.
        public var chats: [MentionPlace]
        public var artifacts: [MentionPlace]
        public var spaces: [MentionPlace]
        public var surfaces: [MentionPlace]
        public var computers: [MentionPlace]
        public var repositories: [MentionPlace]
        /// The channels, joined first (`MessagingRules.mentionable`).
        public var channels: [MessagingWire.Channel]
        /// The conversation the draft is written in, never offered to itself.
        public var current: String?

        public init(tasks: [MentionPlace] = [], bots: [MentionPlace] = [], chats: [MentionPlace] = [], artifacts: [MentionPlace] = [],
                    spaces: [MentionPlace] = [], surfaces: [MentionPlace] = [], computers: [MentionPlace] = [], repositories: [MentionPlace] = [],
                    channels: [MessagingWire.Channel] = [], current: String? = nil) {
            self.tasks = tasks
            self.bots = bots
            self.chats = chats
            self.artifacts = artifacts
            self.spaces = spaces
            self.surfaces = surfaces
            self.computers = computers
            self.repositories = repositories
            self.channels = channels
            self.current = current
        }

        /// The groups after the people, in the order an `@` offers them.
        public var groups: [[MentionPlace]] { [tasks, bots, chats, artifacts, spaces, surfaces, computers, repositories] }

        /// What the app lists: the home's rows (bots, tasks, projects'
        /// conversations and automata, as the sidebar holds them, from the
        /// computer's sidebar and the account's home alike), `references`'
        /// bots and tasks the rows lack, its Surfaces and the server's
        /// computers and repositories it has read, the artifact
        /// catalog, the Spaces the person joined, and the channels.
        public init(rows: [Row], references: References, automata: [Automaton] = [], artifacts: [ArtifactSummary] = [], spaces: [SpaceApp] = [],
                    channels: [MessagingWire.Channel] = [], current: String? = nil) {
            var seen: Set<String> = []
            var tasks: [MentionPlace] = [], bots: [MentionPlace] = [], chats: [MentionPlace] = []
            func add(_ kind: MentionPlace.Kind, _ agentId: String?, _ name: String, detail: String? = nil) {
                guard let agentId, !name.trimmingCharacters(in: .whitespaces).isEmpty, seen.insert(agentId).inserted else { return }
                let place = MentionPlace(kind: kind, id: agentId, name: name, detail: detail)
                switch kind {
                case .task: tasks.append(place)
                case .bot: bots.append(place)
                default: chats.append(place)
                }
            }
            var project: String?
            for row in rows {
                if row.kind == .space, row.agentId == nil, row.workspaceId != nil { project = row.label }
                if row.kind == .section { project = nil }
                switch (row.kind, row.targetKind) {
                case (.space, "task"): add(.task, row.agentId, row.label)
                case (.space, "bot"): add(.bot, row.agentId, row.label)
                case (.session, _) where !row.isSubtask: add(.chat, row.agentId, row.label, detail: project)
                default: break
                }
            }
            // The bots and tasks the bootstrap names that no row lists.
            for id in references.owners {
                guard let entity = references.agents[id] else { continue }
                add(references.bots.contains(id) ? .bot : .task, id, entity.label)
            }
            for row in rows where row.targetKind == "automaton" { add(.automaton, row.agentId, row.label) }
            for automaton in automata where automaton.archivedAt == nil { add(.automaton, automaton.agentId, automaton.name) }
            func byName(_ a: (name: String, id: String), _ b: (name: String, id: String)) -> Bool {
                let order = a.name.localizedStandardCompare(b.name)
                return order == .orderedSame ? a.id < b.id : order == .orderedAscending
            }
            let surfaces = references.surfaces.values.filter { SurfaceKinds.shown($0.type) }.sorted { byName(($0.name, $0.id), ($1.name, $1.id)) }
                .map { MentionPlace(kind: references.writesVaultLinks ? .vault : .surface(type: $0.type), id: $0.id, name: $0.name) }
            // Read for links whatever the server says, offered only where it says so.
            let (computers, repositories) = references.writesComputeLinks ? (references.computers ?? [:], references.repositories ?? [:]) : ([:], [:])
            self.init(
                tasks: tasks, bots: bots, chats: chats,
                artifacts: artifacts.filter { !$0.deleted }.map { MentionPlace(kind: .artifact(type: $0.type), id: $0.id, name: $0.title) },
                spaces: spaces.map { MentionPlace(kind: .space, id: $0.id, name: $0.title) },
                surfaces: surfaces,
                computers: computers.sorted { byName(($0.value.name, $0.key), ($1.value.name, $1.key)) }
                    .map { MentionPlace(kind: .computer, id: $0.key, name: $0.value.name, detail: $0.value.detail) },
                repositories: repositories.values.sorted { byName(($0.name, $0.id), ($1.name, $1.id)) }
                    .map { MentionPlace(kind: .repository, id: $0.id, name: $0.name, detail: $0.detail) },
                channels: channels, current: current
            )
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

    /// The places for `activeWord`: after an `@`, the tasks, bots, chats,
    /// artifacts, Spaces, Surfaces, computers and repositories whose names hold the rest of the
    /// word, five at most of each; after a `#`, the channels whose names do, five at most.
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
        return places.groups.flatMap { group in
            group.filter { !($0.linkKind == .agent && $0.id == places.current) && matches($0.name) && linked($0) }.prefix(limit)
        }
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

    /// The words a labelled Happy link to something on this server shows as:
    /// "#" and a channel's, "@" and anything else's. Nil for a picture, a
    /// link with no words, a malformed one, and one naming another server
    /// or installation (`home`).
    static func words(_ match: HappyMarkdownLinks.Match, home: Home) -> String? {
        guard !match.source.hasPrefix("!"), let link = match.link, home.holds(link) else { return nil }
        let label = HappyReferences.label(match.label)
        var mark = "@"
        if case .reference(let reference) = link.target {
            // Share names a channel by its older `surfaces/<id>`, its words "#name".
            if reference.kind == .channel || (reference.kind == .surface && label.hasPrefix("#")) { mark = "#" }
        }
        let name = label.replacingOccurrences(of: "^([@#]\\s*)", with: "", options: .regularExpression)
        return name.isEmpty ? nil : mark + name
    }

    /// A saved or sent text in plain words, as the inbox quotes it: each
    /// labelled Happy link to something on this server (`words`) as "@" or
    /// "#" and its words, and the links by what shows. A composer shows
    /// them as chips instead (`compose`).
    public static func shown(_ markdown: String, home: Home = Home()) -> (text: String, links: [String: String]) {
        var links: [String: String] = [:]
        let text = HappyMarkdownLinks.replace(markdown) { match in
            guard let words = words(match, home: home) else { return nil }
            links[words] = match.source
            return words
        }
        return (text, links)
    }

    /// The draft as it is saved and sent: each mention the composer shows
    /// (`links`' "@Name" or "#name", not part of a longer word) as its link.
    /// A chip is its own link wherever it stands (`chips`).
    public static func markdown(_ text: String, links: [String: String]) -> String {
        guard !links.isEmpty, text.contains("@") || text.contains("#") else { return text }
        let units = text as NSString
        let named = links.filter { !isChip($0.key) }
        var out = ""
        var position = 0
        for chip in chips(in: units, links: links) {
            out += naming(units.substring(with: NSRange(location: position, length: chip.range.location - position)), links: named)
            out += links[chip.key] ?? chip.key
            position = NSMaxRange(chip.range)
        }
        return out + naming(units.substring(from: position), links: named)
    }

    private static func naming(_ text: String, links: [String: String]) -> String {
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
    /// writer's own `agent` first, while what follows the `@` starts "happy"
    /// or its name,
    /// and where it may (`channel`) everyone, while it starts "channel";
    /// then the people (`present` first), then the `places`. After a `#`,
    /// only the channels.
    public static func suggestions(_ activeWord: String, in teammates: [TeamUser], me: String?, present: Set<String> = [], places: Places = Places(),
                                   happy: Bool = false, agent: ChannelAgent = ChannelAgent(), channel: Bool = false) -> [ComposerSuggestion] {
        let named = Self.places(activeWord, in: places).compactMap { place in
            link(place).map { ComposerSuggestion(key: "\(place.linkKind.rawValue)-\(place.id)", text: $0, kind: .place(place)) }
        }
        guard activeWord.hasPrefix("@") else { return named }
        let people = people(activeWord, in: teammates, me: me, present: present).compactMap { teammate in
            link(teammate).map { ComposerSuggestion(key: "user-\(teammate.id)", text: $0, kind: .person(teammate)) }
        }
        let lead = (happy && offersHappy(activeWord, named: agent.name) ? [Self.happy(agent)] : []) + (channel && offersChannel(activeWord) ? [Self.channel] : [])
        return lead + people + named
    }

    /// The writer's own @happy agent, which a pick writes as `@happy`
    /// whatever it is called: the server reads no other word.
    public static func happy(_ agent: ChannelAgent) -> ComposerSuggestion {
        ComposerSuggestion(key: "happy", text: MessagingRules.happyToken, kind: .happy(agent))
    }

    /// Everyone in the channel, which a pick writes as `@channel`.
    public static let channel = ComposerSuggestion(key: "channel", text: MessagingRules.channelToken, kind: .channel)

    /// Whether `activeWord` ("@ch") could still become `@channel`.
    public static func offersChannel(_ activeWord: String) -> Bool {
        let needle = (activeWord.hasPrefix("@") ? String(activeWord.dropFirst()) : activeWord).trimmingCharacters(in: .whitespaces)
        return needle.isEmpty || "channel".hasPrefix(needle.lowercased())
    }

    /// Whether `activeWord` ("@ha") could still become `@happy`, or the name
    /// the agent goes by.
    public static func offersHappy(_ activeWord: String, named name: String = ChannelAgent.unnamed) -> Bool {
        let needle = (activeWord.hasPrefix("@") ? String(activeWord.dropFirst()) : activeWord).trimmingCharacters(in: .whitespaces)
        return needle.isEmpty || "happy".hasPrefix(needle.lowercased()) || name.lowercased().hasPrefix(needle.lowercased())
    }

    /// The composer once `suggestion` is picked for the `@` or `#` word at
    /// the caret: the word becomes "@Name" (or "#name") and a space, the
    /// caret after it.
    public static func apply(_ suggestion: ComposerSuggestion, to text: String, selection: NSRange) -> (text: String, cursor: Int) {
        ComposerAutocomplete.applySuggestion(text, selection: selection, suggestion: shown(suggestion).text, prefixes: prefixes, addSpace: true)
    }
}
