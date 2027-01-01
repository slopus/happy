import Foundation
import HappyWire

/// What each Happy reference in a message reads as now, and what it opens:
/// happy-desktop's `messageReferencesCreate` (`messageReferences.ts`), over
/// the bots and tasks this phone holds. An agent reads as its conversation's
/// name (a bot's or task's own as the bot's or task's), a workspace as the
/// bot, task or subtask it holds, an artifact as its current title, a
/// person as "@" and their name, set apart when it is the reader. An
/// agent the lists don't hold is read by its ID (`agentsRead`): one the
/// reader may not see reads as "an agent you don't have access to", a link
/// that says so when tapped and opens nothing. What is read as
/// not there (archived, a project, a service, a kind this build doesn't
/// know) is inert words that say what it was.
public struct References: Equatable, Sendable {
    /// Something a reference can open: a conversation.
    public struct Entity: Equatable, Sendable {
        public var label: String
        public var agentId: String
    }

    /// An artifact's title as read: absent until read.
    public enum Artifact: Equatable, Sendable {
        case active(title: String, type: String, latestVersion: Int)
        case deleted(title: String)
        case missing
    }

    /// The picture an artifact's card shows across its top: its latest
    /// version's cover, else its picture or recording's still (or, for an
    /// image, the picture itself), else the artifact's own picture. Served
    /// at `path`; `width` by `height` pixels, 0 when unknown; `ratio` its
    /// height over its width where known; `background` the colour it sits
    /// on (`#rrggbb` and the like), if the artifact names one.
    public struct Preview: Equatable, Sendable {
        public var path: String
        public var width: Double
        public var height: Double
        public var thumbhash: String?
        public var ratio: Double?
        public var background: String?

        public init(path: String, width: Double = 0, height: Double = 0, thumbhash: String? = nil, ratio: Double? = nil, background: String? = nil) {
            self.path = path
            self.width = width
            self.height = height
            self.thumbhash = thumbhash
            self.ratio = ratio ?? (width > 0 && height > 0 ? height / width : nil)
            self.background = background
        }
    }

    /// An agent the lists don't hold, as its read by ID answered
    /// (`GET /v0/agents/:id`, desktop's `happyAgentAgentTitlesStore`):
    /// absent until answered.
    public enum AgentRead: Equatable, Sendable {
        /// There to open, by its title.
        case ready(title: String)
        /// There, but private to the reader (`403 no_access`).
        case `private`
        /// There to open, but archived: a reference to it reads as the lists
        /// leave it, not there; a forward from it still opens it.
        case archived(title: String)
        /// Not there (`404`).
        case missing
    }

    /// What an agent private to the reader reads as, running words like
    /// the placeholders (desktop's `AGENT_PRIVATE`).
    public static var privateAgent: String { L.native_references_anAgentYouDont }

    public enum View: Equatable, Sendable {
        /// Opens: a name to tap. `reading` while an artifact's title is on its way.
        case link(String, reading: Bool = false)
        /// Opens nothing: plain words.
        case text(String)
        /// A person named in the message: "@" and their name, set apart,
        /// and more so when it is the person reading (`me`).
        case mention(String, me: Bool)

        public var label: String {
            switch self {
            case .link(let label, _), .text(let label), .mention(let label, _): label
            }
        }
    }

    /// A channel or DM the person is in, as their sidebar names it.
    public struct Channel: Equatable, Sendable {
        public var name: String
        public var isDM: Bool
        /// Its members, when the server said.
        public var memberCount: Int?

        public init(name: String, isDM: Bool, memberCount: Int? = nil) {
            self.name = name
            self.isDM = isDM
            self.memberCount = memberCount
        }

        /// Its channels' and DMs' rows (`MessagingRows`), by channel ID.
        public static func all(in rows: [Row]) -> [String: Channel] {
            var channels: [String: Channel] = [:]
            for row in rows where row.targetKind == MessagingRows.channelKind {
                guard let id = row.targetId else { continue }
                channels[id] = Channel(name: row.label, isDM: !row.isChannel, memberCount: row.memberCount)
            }
            return channels
        }
    }

    public var agents: [String: Entity] = [:]
    public var workspaces: [String: Entity] = [:]
    public var artifacts: [String: Artifact] = [:]
    /// The artifacts read so far that have a picture for their card, by ID.
    public var previews: [String: Preview] = [:]
    /// The web links people wrote that the server has a card for, by the
    /// link as written (`LinkPreviewCache.ready`).
    public var linkPreviews: [String: LinkPreview] = [:]
    /// The artifacts read so far whose latest version is an app
    /// (`ArtifactPageMode`), by ID: that version. An app is never run in
    /// the conversation; its card opens it full screen.
    public var apps: [String: Int] = [:]
    /// What the server runs of their actions.
    public var genUIServed = GenUIServed()
    /// The server's `links` flag: a link it keeps is drawn and opens (`PlaceLink`).
    public var servesLinks: Bool { genUIServed.links }
    /// The conversation's own subagents, by ID, as titled ("" untitled):
    /// a hidden one reads as its title, and opens nothing.
    public var subagents: [String: String] = [:]
    /// The agents the lists don't hold, as read by their IDs.
    public var agentsRead: [String: AgentRead] = [:]
    /// The people a message may mention, by user ID, as named.
    public var users: [String: String] = [:]
    /// The person reading: their mentions are set apart.
    public var me: String?
    /// People the daemon doesn't know; any other unnamed one is still being read.
    public var missingUsers: Set<String> = []
    /// The Surfaces the person is in, by ID: a Surface link opens one.
    public var surfaces: [String: AgentWire.Surface] = [:]
    /// Whether a vault is written `happy://vaults/<id>` where others read it
    /// (`Vaults.linksCapability`), not `happy://surfaces/<id>`.
    public var writesVaultLinks = false
    /// Whether an `@` offers computers and repositories
    /// (`capabilities.computeLinks`): without it, others may read a link to
    /// one as words without its name. One already written always reads and opens.
    public var writesComputeLinks = false
    /// The channels the person can see, by ID, as named (never a DM): a
    /// channel link reads as "#" and the name, and opens it.
    public var channels: [String: String] = [:]
    /// The bots' and tasks' own conversations, by agent ID, bots first:
    /// what an `@` offers besides people and Surfaces.
    public var owners: [String] = []
    /// Which of `owners` are bots'.
    public var bots: Set<String> = []
    /// The channels and DMs the person is in, by ID: a channel is a
    /// Surface, so `happy://surfaces/<id>` names one too and opens it.
    public var chats: [String: Channel] = [:]
    public var servesSpaces = false
    /// A Happy Cloud server's quests by ID, as named, while its
    /// `quests` flag is on (`Quest`): `happy://quests/<id>`
    /// opens one. Nil while it is off, where such a link is inert.
    public var quests: [String: String]?
    /// The Happy Cloud server's computers and repositories this person may
    /// see, by ID, as its own lists say (`Store.read(_:)`). Nil while a list
    /// hasn't been read; empty where the server has none or refuses it. One
    /// it leaves out is unavailable, hidden and missing alike.
    public var computers: [String: ListedComputer]? = [:]
    public var repositories: [String: ListedRepository]? = [:]
    /// The server previews Happy links for the reader
    /// (`capabilities.happyLinkPreviews`): their cards are its, and the
    /// phone's own fill (`happyCard`) only stands in where it doesn't.
    public var happyPreviews = false
    /// Whether the server keeps icons of their own on tasks, Spaces and
    /// channels (`capabilities.entityAvatars`), as its health last said.
    public var servesEntityAvatars = false
    /// Whether it has built-in icons to set on them too
    /// (`capabilities.entityIcons`): the picker's grid.
    public var servesEntityIcons = false
    /// Whether bots wear icons too and a Space is renamed
    /// (`capabilities.entityPictures`).
    public var servesEntityPictures = false
    /// Whether it has colour art and emoji to set
    /// (`capabilities.entityArt`, `capabilities.entityEmoji`).
    public var servesEntityArt = false
    public var servesEntityEmoji = false
    /// Whether automata, artifacts, repositories and the server take them
    /// too (`capabilities.entityAvatarsEverywhere`).
    public var servesEntityAvatarsEverywhere = false
    /// Whether every entity says if the reader may change it
    /// (`capabilities.entityCanEdit`): its flags decide Edit, not the app's guesses.
    public var servesEntityCanEdit = false
    /// The installation the conversation is on (health `instanceId`): a
    /// Happy link naming another one reads as its words.
    public var instanceId: String?
    /// The Happy Cloud server the conversation is on, by name: a server web
    /// link naming another one reads as its words.
    public var server: String?
    /// Only the signed-in agent chat can resolve a task-relative `/context` link.
    public var contextAgentId: String?
    /// File links (canonical URLs) found not to open here: their words.
    public var closedFiles: Set<String> = []
    /// The agents whose work runs now, by ID: a link to one shimmers.
    public var busy: Set<String> = []

    public init(agents: [String: Entity] = [:], workspaces: [String: Entity] = [:], artifacts: [String: Artifact] = [:]) {
        self.agents = agents
        self.workspaces = workspaces
        self.artifacts = artifacts
    }

    /// `messageReferenceEntities`, from the bots and tasks with their
    /// conversations composed (each `agent` with its active `subtasks`).
    public static func entities(owners: [JSONValue]) -> References {
        var references = References()
        var subtasks: [JSONValue] = []
        func collect(_ agent: JSONValue) {
            for subtask in agent["subtasks"]?.arrayValue ?? [] {
                subtasks.append(subtask)
                collect(subtask)
            }
        }
        for owner in owners {
            guard let agent = owner["agent"], let agentId = agent["id"]?.stringValue else { continue }
            let name = owner["name"]?.stringValue ?? ""
            references.agents[agentId] = Entity(label: name, agentId: agentId)
            if !references.owners.contains(agentId) { references.owners.append(agentId) }
            if let workspaceId = owner["workspaceId"]?.stringValue ?? agent["workspaceId"]?.stringValue {
                references.workspaces[workspaceId] = Entity(label: name, agentId: agentId)
            }
            collect(agent)
        }
        for subtask in subtasks {
            guard let agentId = subtask["id"]?.stringValue else { continue }
            let title = subtask["title"]?.stringValue ?? ""
            references.agents[agentId] = Entity(label: title, agentId: agentId)
            if let workspaceId = subtask["workspaceId"]?.stringValue, references.workspaces[workspaceId] == nil {
                references.workspaces[workspaceId] = Entity(label: title, agentId: agentId)
            }
        }
        return references
    }

    /// An artifact object (`GET /v0/artifacts/:id`) as a reference reads it.
    public static func artifact(_ object: JSONValue) -> Artifact {
        let title = object["title"]?.stringValue ?? ""
        if object["status"]?.stringValue == "deleted" { return .deleted(title: title) }
        return .active(title: title, type: object["type"]?.stringValue ?? "", latestVersion: Int(object["latestVersion"]?.numberValue ?? 1))
    }

    /// An artifact object's picture for its card, if it has one.
    public static func preview(_ object: JSONValue) -> Preview? {
        guard let artifact = ArtifactSummary(json: object), !artifact.deleted else { return nil }
        let ground = artifact.background
        if let cover = artifact.cover, let path = artifact.coverPath {
            if let still = artifact.coverPreviewPath, let size = cover.preview {
                return Preview(path: still, width: size.width, height: size.height, thumbhash: cover.thumbhash, ratio: cover.aspect.ratio, background: ground)
            }
            return Preview(path: path, width: cover.width, height: cover.height, thumbhash: cover.thumbhash, ratio: cover.aspect.ratio, background: ground)
        }
        if let path = artifact.entryPreviewPath, let entry = artifact.entry, let size = entry.preview {
            return Preview(path: path, width: size.width, height: size.height, thumbhash: entry.thumbhash, background: ground)
        }
        if artifact.type == "image", !artifact.live, let entry = artifact.entry, entry.mimeType.hasPrefix("image/") {
            let path = ArtifactSummary.served(.catalog(artifact.id), version: artifact.latestVersion, route: "files", file: entry.path)
            return Preview(path: path, thumbhash: entry.thumbhash, background: ground)
        }
        if let path = artifact.imagePath {
            // The artifact's own picture is square: it stands whole in the slot.
            return Preview(path: path, thumbhash: artifact.imageThumbhash, ratio: 1, background: ground)
        }
        return nil
    }

    /// An artifact object's latest page, whose start says whether it is an
    /// app: an active HTML artifact of files (not a live URL) with an entry.
    public static func entry(_ object: JSONValue) -> (version: Int, path: String)? {
        guard object["status"]?.stringValue != "deleted", object["type"]?.stringValue == "html",
              object["live"] == nil || object["live"] == .null,
              let path = object["entry"]?["path"]?.stringValue, let version = object["latestVersion"]?.numberValue else { return nil }
        return (Int(version), path)
    }

    /// Whether `artifact`, as a message shows it, opens as an app.
    public func isApp(_ artifactId: String, version: Int, opensLatest: Bool) -> Bool {
        guard let app = apps[artifactId] else { return false }
        return opensLatest || app == version
    }

    /// The artifacts `text` names whose titles haven't been read.
    public func unread(in text: String) -> [String] {
        var ids: [String] = []
        if Self.holds(text, "<happy-artifact") {
            for case .reference(let reference, _) in HappyReferences.parse(text) where reference.kind == "artifact" && artifacts[reference.id] == nil && !ids.contains(reference.id) {
                ids.append(reference.id)
            }
        }
        for id in linked(.artifact, in: text) where artifacts[id] == nil && !ids.contains(id) { ids.append(id) }
        return ids
    }

    /// The artifact a person's message closes with a card for (desktop's
    /// `messageArtifactReference`): the first one on this installation it
    /// names, by tag or by link, once read as there to open; nil otherwise.
    public func linkedArtifact(in text: String) -> HappyCore.Artifact? {
        var named: [HappyReferences.Reference] = []
        if Self.holds(text, "<happy-artifact") {
            for case .reference(let reference, _) in HappyReferences.parse(text) where reference.kind == "artifact" { named.append(reference) }
        }
        named += linked(in: text).compactMap { $0.kind == .artifact ? HappyReferences.Reference(kind: "artifact", id: $0.id, version: $0.version) : nil }
        // A tag and a link may both name it: whichever comes first in the words.
        let first = named.min { a, b in Self.position(of: a, in: text) < Self.position(of: b, in: text) }
        guard let first, case .active(let title, let type, let latest)? = artifacts[first.id] else { return nil }
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        var artifact = HappyCore.Artifact(id: first.id, version: first.version ?? latest, type: type, title: trimmed, followsLatest: first.version == nil)
        artifact.pinned = first.version != nil
        return artifact
    }

    /// The card a person's message closes with for its first web link
    /// (desktop's `linkPreviewOf`), once the server has one; nil otherwise.
    public func linkPreview(in text: String) -> LinkPreview? {
        guard !linkPreviews.isEmpty, let url = LinkPreview.url(in: text, happy: happyPreviews) else { return nil }
        return linkPreviews[url]
    }

    /// Where in `text` a reference's ID is first written, for ordering a
    /// tag against a link.
    private static func position(of reference: HappyReferences.Reference, in text: String) -> Int {
        (text as NSString).range(of: reference.id).location
    }

    /// The IDs of `kind` the Happy links in `text` name on this
    /// installation: Markdown links and share links written out bare.
    private func linked(_ kind: HappyLink.Kind, in text: String) -> [String] {
        linked(in: text).compactMap { $0.kind == kind ? $0.id : nil }
    }

    private func linked(in text: String) -> [HappyLink.Reference] {
        guard Self.holds(text, "happy://") || Self.holds(text, "https://link.happy.page/#") || CloudWebLink.mayHold(text) else { return [] }
        let links = HappyMarkdownLinks.matches(text).compactMap(\.link) + ChatLinks.bare(in: text).compactMap { ChatLinks.happyLink($0.url) }
        return links.compactMap { link in
            guard link.instanceId == nil || link.instanceId == instanceId, link.server == nil || link.server == server,
                  case .reference(let reference) = link.target else { return nil }
            return reference
        }
    }

    /// The conversations `text` names, by tag or link, as the agents
    /// that hold them: the ones whose work its links show.
    public func agents(in text: String) -> Set<String> {
        var named: [HappyReferences.Reference] = []
        if Self.holds(text, "<happy-agent") || Self.holds(text, "<happy-workspace") {
            for case .reference(let reference, _) in HappyReferences.parse(text) { named.append(reference) }
        }
        named += linked(in: text).map { HappyReferences.Reference(kind: $0.kind.rawValue, id: $0.id) }
        return Set(named.compactMap { entity($0)?.agentId })
    }

    /// The agents of the rows the sidebar shows at work, as `busy` takes them.
    public static func busy(in rows: [Row]) -> Set<String> {
        Set(rows.compactMap { $0.status == .working ? $0.agentId : nil })
    }

    /// Whether the conversation `reference` opens is at work now.
    public func busy(_ reference: HappyReferences.Reference) -> Bool {
        entity(reference).map { busy.contains($0.agentId) } ?? false
    }

    /// Whether a file link may still open: one not yet found missing.
    public func opens(_ file: HappyLink.File) -> Bool {
        HappyLink(.file(file)).url.map { !closedFiles.contains($0) } ?? false
    }

    /// The agents `text` names, by tag or link, that neither the lists nor
    /// the conversation's subagents hold and that haven't been read.
    public func unreadAgents(in text: String) -> [String] {
        var ids: [String] = []
        func add(_ id: String) {
            guard agents[id] == nil, subagents[id] == nil, agentsRead[id] == nil, !ids.contains(id) else { return }
            ids.append(id)
        }
        if Self.holds(text, "<happy-agent") {
            for case .reference(let reference, _) in HappyReferences.parse(text) where reference.kind == "agent" { add(reference.id) }
        }
        for id in linked(.agent, in: text) { add(id) }
        return ids
    }

    /// The people `text` mentions whose names haven't been read.
    public func unknownUsers(in text: String) -> [String] {
        var ids: [String] = []
        guard Self.holds(text, "<happy-user") || Self.holds(text, "happy://") || Self.holds(text, "https://link.happy.page/#") else { return [] }
        for case .reference(let reference, _) in HappyReferences.parse(text) where reference.kind == "user" && users[reference.id] == nil && !ids.contains(reference.id) {
            ids.append(reference.id)
        }
        for id in linked(.user, in: text) where users[id] == nil && !ids.contains(id) { ids.append(id) }
        return ids
    }

    /// What `reference` reads as now.
    public func view(_ reference: HappyReferences.Reference) -> View {
        let inert = View.text(HappyReferences.placeholder(reference, server: server))
        switch reference.kind {
        case "artifact":
            switch artifacts[reference.id] {
            case nil: return .link("artifact", reading: true)
            case .missing: return inert
            // A deleted artifact serves nothing, so it is named and not offered.
            case .deleted(let title):
                let title = title.trimmingCharacters(in: .whitespacesAndNewlines)
                return title.isEmpty ? inert : .text(title)
            case .active(let title, _, _):
                let title = title.trimmingCharacters(in: .whitespacesAndNewlines)
                return .link(title.isEmpty ? L.native_references_untitledArtifact : title)
            }
        case "agent", "workspace":
            guard let entity = entity(reference) else {
                guard reference.kind == "agent" else { return inert }
                // desktop's `messageReferencesCreate`: a subagent is named, as "Subagent" untitled.
                if let title = subagents[reference.id] {
                    let label = title.trimmingCharacters(in: .whitespacesAndNewlines)
                    return .text(label.isEmpty ? L.native_references_subagent : label)
                }
                // Private to the reader, a link whose tap says so (`isPrivate`);
                // unread, or read as not there, it is what it was.
                return agentsRead[reference.id] == .private ? .link(Self.privateAgent) : inert
            }
            let label = entity.label.trimmingCharacters(in: .whitespacesAndNewlines)
            return .link(label.isEmpty ? "Untitled \(reference.kind)" : label)
        case "user":
            guard let name = users[reference.id]?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty else {
                return missingUsers.contains(reference.id) ? inert : .mention("@…", me: reference.id == me)
            }
            return .mention("@" + name, me: reference.id == me)
        case "vault":
            guard let vault = surfaces[reference.id] else { return inert }
            let name = vault.name.trimmingCharacters(in: .whitespacesAndNewlines)
            return .link(name.isEmpty ? L.native_happyCards_vault : name)
        case "surface":
            if surfaces[reference.id] == nil, let channel = chats[reference.id] {
                let name = channel.name.trimmingCharacters(in: .whitespacesAndNewlines)
                return .link(channel.isDM ? name : "# " + name)
            }
            guard let surface = surfaces[reference.id] else {
                // A todo list, document or calendar kept its ID when it became an artifact.
                guard case .active = artifacts[reference.id] else { return inert }
                return view(.init(kind: "artifact", id: reference.id))
            }
            let name = surface.name.trimmingCharacters(in: .whitespacesAndNewlines)
            return .link(name.isEmpty ? "Untitled \(surface.type.replacingOccurrences(of: "_", with: " "))" : name)
        case "channel":
            // Set apart as a person is, and it opens; one the reader can't see is its words.
            guard let name = channels[reference.id]?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty else { return inert }
            return .mention("#" + name, me: false)
        case "computer":
            return listed(computers.map { $0[reference.id]?.name }, L.native_happyCards_computer, inert)
        case "repository":
            return listed(repositories.map { $0[reference.id]?.name }, L.native_happyCards_repository, inert)
        case "quest" where quests != nil:
            // A Happy Cloud server's quest (`Quest`), by its name;
            // one not read yet still opens, and reads itself.
            let name = quests?[reference.id]?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return .link(name.isEmpty ? L.native_quests_untitled : name)
        default:
            // Happy Agent's projects aren't on this phone; services open nowhere yet.
            return inert
        }
    }

    /// What a computer or repository reads as: `name` nil while its list is
    /// read, and holding nil where the list leaves it out.
    private func listed(_ name: String??, _ kind: String, _ inert: View) -> View {
        guard let read = name else { return .link(kind, reading: true) }
        guard let name = read?.trimmingCharacters(in: .whitespacesAndNewlines) else { return inert }
        return .link(name.isEmpty ? kind : name)
    }

    /// The lists `text` needs, by tag or link, that haven't been read.
    public func unreadLists(in text: String) -> Set<ServerList> {
        let unread = ServerList.allCases.filter { $0 == .computers ? computers == nil : repositories == nil }
        guard !unread.isEmpty else { return [] }
        var kinds: Set<String> = []
        if Self.holds(text, "<happy-computer") || Self.holds(text, "<happy-repository") {
            for case .reference(let reference, _) in HappyReferences.parse(text) { kinds.insert(reference.kind) }
        }
        if Self.holds(text, "/computers/") || Self.holds(text, "/repositories/") { kinds.formUnion(linked(in: text).map(\.kind.rawValue)) }
        return Set(unread.filter { kinds.contains($0.kind.rawValue) })
    }

    /// Whether `reference` names an agent that is there but private to the
    /// reader: a tap on it says so and opens nothing.
    public func isPrivate(_ reference: HappyReferences.Reference) -> Bool {
        reference.kind == "agent" && entity(reference) == nil && subagents[reference.id] == nil && agentsRead[reference.id] == .private
    }

    /// The conversation a reference opens, for an agent or a workspace.
    public func entity(_ reference: HappyReferences.Reference) -> Entity? {
        switch reference.kind {
        case "agent":
            agents[reference.id] ?? {
                // Read by its ID, it opens by its title; a hidden subagent opens nothing.
                guard subagents[reference.id] == nil, case .ready(let title)? = agentsRead[reference.id] else { return nil }
                return Entity(label: title, agentId: reference.id)
            }()
        case "workspace": workspaces[reference.id]
        default: nil
        }
    }

    /// Where a forwarded message's original is, as this reader sees it:
    /// what it is called now, and the message a tap opens.
    public struct Place: Equatable, Sendable {
        public enum Kind: Equatable, Sendable { case conversation, channel, dm }
        public var kind: Kind
        /// "" where it has none.
        public var name: String
        public var opens: HappyLink.Message
    }

    /// `origin` as a place this reader can open; nil for one they can't,
    /// or that hasn't been read yet (`Store.readAgents`).
    public func place(_ origin: MessagingWire.Message.ForwardedOrigin) -> Place? {
        func named(_ kind: Place.Kind, _ name: String, _ conversation: HappyLink.Message.Conversation, _ messageId: String) -> Place {
            Place(kind: kind, name: name.trimmingCharacters(in: .whitespacesAndNewlines), opens: .init(conversation: conversation, messageId: messageId))
        }
        switch origin {
        case .task(let agentId, let messageId), .agent(let agentId, let messageId):
            var entity = entity(.init(kind: "agent", id: agentId))
            if case .archived(let title)? = agentsRead[agentId], entity == nil { entity = Entity(label: title, agentId: agentId) }
            guard let entity else { return nil }
            return named(.conversation, entity.label, .agent(agentId), messageId)
        case .channel(let channelId, let messageId):
            if let chat = chats[channelId] { return named(chat.isDM ? .dm : .channel, chat.name, .channel(channelId), messageId) }
            return channels[channelId].map { named(.channel, $0, .channel(channelId), messageId) }
        }
    }

    /// The agents holding what `origins` name that nothing here has read.
    public func unreadAgents(of origins: [MessagingWire.Message.ForwardedOrigin]) -> [String] {
        Array(Set(origins.compactMap(\.agentId))).filter { agents[$0] == nil && agentsRead[$0] == nil }
    }

    /// Whether `text` holds `tag`, by a scan of its bytes: Foundation's
    /// `contains` walks a long reply character by character, and it is
    /// asked again of a streaming reply on every token.
    static func holds(_ text: String, _ tag: StaticString) -> Bool {
        var text = text
        return text.withUTF8 { bytes in
            guard let base = bytes.baseAddress else { return false }
            return memmem(base, bytes.count, tag.utf8Start, tag.utf8CodeUnitCount) != nil
        }
    }
}
