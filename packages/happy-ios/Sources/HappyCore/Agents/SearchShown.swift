import Foundation
import HappyWire

/// How search's results read and where each goes, as desktop's ⌘K palette
/// draws them (happy-desktop `commandPaletteResults.ts`: `remoteRow`,
/// `foundRows`, `surfaceRows`, `artifactRows`): one list of at most
/// `foundLimit` things found, each a title and the quiet line desktop
/// calls its meta, which a content match's words take over. English
/// only, as desktop is.
extension Search {
    /// How many found things the list shows, and how many of its own the
    /// phone offers to the fusion: desktop's `FOUND_LIMIT`.
    public static let foundLimit = 12

    /// Where a result goes.
    public enum Opens: Equatable, Sendable {
        case conversation(agentId: String, title: String)
        case surface(id: String, type: String, name: String)
        case artifact(id: String, type: String, title: String)
        case space(id: String, preview: Bool, title: String)
        case vaultItem(surfaceId: String, itemId: String, folder: Bool, vaultName: String?)
        /// A message, its conversation opened on it.
        case message(agentId: String, messageId: String, title: String)
        /// A message in a channel or DM, opened on it.
        case channelMessage(channelId: String, messageId: String, title: String)
        /// A channel or DM; one the reader isn't in opens as its preview, to join.
        case channel(id: String, title: String)
        /// A Happy Cloud server's project (`ServerProject`), its screen.
        case serverProject(id: String, title: String)
        /// One of the app's own pages, as a New Tab's Go to opens it (`PlaceRows.page`).
        case page(id: String)
    }

    /// One result of the computer's as its row shows it.
    public struct Shown: Equatable, Sendable {
        public var title: String
        /// The line under the title: what it is and where, or, for a
        /// content match, the words it was found in.
        public var detail: String?
        public var glyph: String
        public var opens: Opens
        /// The words a content match was found in, which a row the phone
        /// holds shows under its title too.
        public var snippet: String?
        /// Its own face in place of the glyph: a project's avatar.
        public var mark: Row.Mark?
    }

    /// What the phone holds to name a result the computer names only by ID.
    public struct Names: Sendable {
        public var surfaces: [String: AgentWire.Surface]
        /// Artifacts' titles as the catalog has them, by artifact ID: the
        /// todo list or calendar a todo or an event is in.
        public var artifacts: [String: String]
        /// Conversations' titles as home shows them, by agent ID.
        public var conversations: [String: String]
        /// The channels and DMs home lists, by ID: a message's is named by it.
        public var channels: [String: Row]
        /// The team's names, by user ID: who wrote a channel's message.
        public var people: [String: String]
        public var timeZone: TimeZone
        public var locale: Locale
        /// The server answers `searchV2`: a Happy Cluster, whose
        /// conversations are in no workspace, and whose message results
        /// name the message.
        public var v2: Bool
        /// The server has projects on (`ServerProject.featureFlag`): its
        /// `project` results are its projects, shown; off, they are passed over.
        public var serverProjects: Bool
        /// The server has documents and todo lists on (`ServerDocument`): a
        /// task that is one says so.
        public var documents: Bool

        /// A Happy Cluster's results: its vaults have no apps, so every file goes by its whole name.
        public var cluster: Bool

        public init(surfaces: [String: AgentWire.Surface] = [:], artifacts: [String: String] = [:], conversations: [String: String] = [:], channels: [String: Row] = [:], people: [String: String] = [:], timeZone: TimeZone = .current, locale: Locale = AppLocalization.locale,
                    v2: Bool = false, serverProjects: Bool = false, cluster: Bool = false, documents: Bool = false) {
            self.documents = documents
            self.serverProjects = serverProjects
            self.cluster = cluster
            self.surfaces = surfaces
            self.artifacts = artifacts
            self.conversations = conversations
            self.channels = channels
            self.people = people
            self.timeZone = timeZone
            self.locale = locale
            self.v2 = v2
        }
    }

    /// A Surface kind's name (desktop's `surfaceTypeLabel`).
    public static func surfaceTypeLabel(_ type: String?) -> String {
        switch type {
        case "todo": L.native_searchShown_todoList
        case "document": L.native_searchShown_document
        case "calendar": L.native_searchShown_calendar
        case "vault": L.native_searchShown_vault
        case "system_monitor": L.native_searchShown_systemMonitor
        case "chat": L.native_searchShown_chat
        case "artifact": L.native_searchShown_artifact
        case "bot": L.native_searchShown_bot
        case "task": L.native_searchShown_task
        default: L.native_searchShown_shared
        }
    }

    /// An artifact type's name (desktop's `happyAgentArtifactTypeLabel`).
    public static func artifactTypeLabel(_ type: String?) -> String {
        switch type {
        case "markdown": L.native_searchShown_markdown
        case "html": L.native_searchShown_webPage
        case "image": L.native_searchShown_image
        case "image_series": L.native_searchShown_imageSeries
        case "video": L.native_searchShown_video
        case "document": L.native_searchShown_file
        case "rich_document": L.native_searchShown_document
        case "todo": L.native_searchShown_todoList
        case "calendar": L.native_searchShown_calendar
        case "gen_ui": L.native_searchShown_genUi
        case "model": L.native_artifacts_kindModel
        default: L.native_searchShown_artifact
        }
    }

    /// An artifact type's glyph, as the phone draws artifacts.
    public static func artifactGlyph(_ type: String?) -> String {
        switch type {
        case "html": "globe-outline"
        case "image", "image_series": "image-outline"
        case "gen_ui": "apps-outline"
        case "todo": "tasks"
        case "calendar": "calendar"
        case "model": "cube-outline"
        default: "doc"
        }
    }

    /// A conversation kind's name (desktop's `AGENT_KIND_LABEL`).
    static func agentKindLabel(_ kind: String?) -> String {
        switch kind {
        case "task": L.native_searchShown_task
        case "subtask": L.native_searchShown_subtask
        case "bot": L.native_searchShown_bot
        case "automaton": L.native_searchShown_automaton
        default: L.native_searchShown_chat
        }
    }

    /// The words a match in the content was found in, on one line; nil for
    /// any other match.
    private static func snippet(_ result: Result) -> String? {
        guard result.match == "content" || result.type == "message" else { return nil }
        let line = (result.snippet ?? "").split(whereSeparator: \.isWhitespace).joined(separator: " ")
        return line.isEmpty ? nil : line
    }

    /// A day as a row's line says it: "Nov 8", or with its time.
    static func day(_ ms: Double, time: Bool, timeZone: TimeZone, locale: Locale) -> String {
        let formatter = DateFormatter()
        formatter.locale = locale
        formatter.timeZone = timeZone
        formatter.setLocalizedDateFormatFromTemplate(time ? "MMMdjmm" : "MMMd")
        return formatter.string(from: Date(timeIntervalSince1970: ms / 1000))
    }

    /// One thing the computer found, as the row that opens it here (desktop's
    /// `remoteRow`); nil for what the phone has nowhere to open: a skill,
    /// Happy Agent's project or a workspace, which have no screen on the
    /// phone (a Happy Cloud server's project has, while its flag is on), anything
    /// archived, a conversation, or a message of one, in no workspace, and
    /// a vault's file or folder, or a Surface, the phone doesn't show
    /// (`SurfaceKinds`). A document, a todo or an event opens its artifact.
    /// A person isn't one of these either: they are listed apart, under
    /// People (`people`).
    public static func shown(_ result: Result, names: Names) -> Shown? {
        let joined = { (parts: [String?]) -> String? in
            let line = parts.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
            return line.isEmpty ? nil : line
        }
        let content = names.documents ? result.about?.document?.kind : nil
        let surfaceName = result.vault.flatMap { names.surfaces[$0]?.name }
        var shown: Shown
        switch result.type {
        case "vault_file", "vault_folder":
            guard SurfaceKinds.shown("vault") else { return nil }
            let folder = result.type == "vault_folder"
            guard let surfaceId = result.vault, let itemId = folder ? result.folderId : result.fileId else { return nil }
            let named = { (name: String) in names.cluster ? name : VaultEntry.shownName(name) }
            let path = (result.path ?? "").split(separator: "/", omittingEmptySubsequences: false).map { named(String($0)) }.joined(separator: "/")
            shown = Shown(title: named(result.name ?? ""), detail: joined([surfaceName, path]),
                          glyph: folder ? "folder-outline" : result.kind == "artifact" && !names.cluster ? "globe-outline" : "doc",
                          opens: .vaultItem(surfaceId: surfaceId, itemId: itemId, folder: folder, vaultName: surfaceName))
            if !folder { shown.snippet = snippet(result) }
        case "document":
            guard let artifactId = result.artifactId else { return nil }
            let name = result.name ?? ""
            shown = Shown(title: name, detail: artifactTypeLabel("rich_document"), glyph: artifactGlyph("rich_document"),
                          opens: .artifact(id: artifactId, type: "rich_document", title: name))
            shown.snippet = snippet(result)
        case "todo":
            guard let artifactId = result.artifactId else { return nil }
            let list = names.artifacts[artifactId]
            shown = Shown(title: result.text ?? "", detail: joined([result.status == "completed" ? L.native_searchShown_done : nil, list]), glyph: "tasks",
                          opens: .artifact(id: artifactId, type: "todo", title: list ?? ""))
        case "calendar_event":
            guard let artifactId = result.artifactId else { return nil }
            let calendar = names.artifacts[artifactId]
            let allDay = result.allDay == true
            // An all-day event is a date, the same wherever the phone is.
            let when = result.start.map { day($0, time: !allDay, timeZone: allDay ? TimeZone(identifier: "UTC")! : names.timeZone, locale: names.locale) }
            shown = Shown(title: result.title ?? "", detail: joined([calendar, when]), glyph: "calendar",
                          opens: .artifact(id: artifactId, type: "calendar", title: calendar ?? ""))
            shown.snippet = snippet(result)
        case "message":
            // A message opens its conversation, where the conversation is
            // known; on a server with searchV2, on the message.
            if result.agentId == nil, let channelId = result.channelId, let messageId = result.messageId {
                let row = names.channels[channelId]
                let title = row.map(MessagingRows.screenTitle)
                let when = result.createdAt.map { day($0, time: false, timeZone: names.timeZone, locale: names.locale) }
                shown = Shown(title: snippet(result) ?? "", detail: joined([title ?? L.native_searchShown_channel, result.authorUserId.flatMap { names.people[$0] }, when]),
                              glyph: row?.isChannel == false ? "people-outline" : "hash", opens: .channelMessage(channelId: channelId, messageId: messageId, title: title ?? ""))
                break
            }
            guard let agentId = result.agentId, result.workspaceId != nil || names.v2 else { return nil }
            let conversation = names.conversations[agentId]
            let when = result.createdAt.map { day($0, time: false, timeZone: names.timeZone, locale: names.locale) }
            let opens: Opens = if names.v2, let messageId = result.messageId {
                .message(agentId: agentId, messageId: messageId, title: conversation ?? "")
            } else {
                .conversation(agentId: agentId, title: conversation ?? "")
            }
            shown = Shown(title: snippet(result) ?? "", detail: joined([conversation ?? L.native_searchShown_chat, result.role == "agent" ? L.native_searchShown_agent : nil, when]),
                          glyph: "chatbubbles-outline", opens: opens)
        case "space":
            guard let id = result.spaceId, HappyLink.isInstanceID(id), result.spaceType == "html", let title = result.title else { return nil }
            shown = Shown(title: title, detail: result.joined == true ? L.native_searchShown_spaceJoined : L.native_searchShown_space, glyph: "layers",
                          opens: .space(id: id, preview: result.publishedVersion == nil, title: title))
        case "artifact":
            guard let artifactId = result.artifactId else { return nil }
            let title = result.title ?? ""
            shown = Shown(title: title, detail: artifactTypeLabel(result.artifactType), glyph: artifactGlyph(result.artifactType),
                          opens: .artifact(id: artifactId, type: result.artifactType ?? "", title: title))
            shown.snippet = snippet(result)
        case "surface", "vault":
            guard let surfaceId = result.vault else { return nil }
            let name = result.name ?? ""
            let surface = names.surfaces[surfaceId]
            let type = result.type == "vault" ? "vault" : surface?.type ?? result.surfaceType
            guard SurfaceKinds.shown(type) else { return nil }
            shown = Shown(title: name, detail: surfaceTypeLabel(type), glyph: Rows.surfaceGlyph(type, access: surface?.access),
                          opens: .surface(id: surfaceId, type: type ?? "", name: name))
        case "task":
            // Every task the reader may read: joined, left, archived, their drafts.
            guard let agentId = result.agentId else { return nil }
            let title = result.title ?? ""
            let state = result.archived == true ? L.native_searchShown_archived : result.draft == true ? L.native_searchShown_draft : result.joined == false ? L.native_searchShown_notJoined : nil
            shown = Shown(title: ServerDocument.isUnnamed(title) ? content?.untitled ?? title : title, detail: joined([content?.label ?? L.native_searchShown_task, state]), glyph: content?.glyph ?? "agents", opens: .conversation(agentId: agentId, title: title))
        case "bot", "automaton":
            // One the reader has no conversation with has nowhere to open.
            guard let agentId = result.agentId else { return nil }
            let name = result.name ?? ""
            shown = Shown(title: name, detail: joined([agentKindLabel(result.type), result.username.map { "@\($0)" }, result.archived == true ? L.native_searchShown_archived : nil]),
                          glyph: result.type == "automaton" ? Rows.automatonGlyph : "agents", opens: .conversation(agentId: agentId, title: name))
        case "channel":
            // An archived channel the reader isn't in can't be joined.
            guard let channelId = result.channelId, result.joined == true || result.archived != true else { return nil }
            let dm = result.kind == "dm"
            let name = result.name ?? ""
            let state = result.archived == true ? L.native_searchShown_archived : result.joined == false ? L.native_searchShown_notJoined : nil
            // A channel's name under its hash, as the sidebar draws it.
            shown = Shown(title: name, detail: joined([dm ? L.native_searchShown_directMessage : L.native_searchShown_channel, state]), glyph: dm ? "people-outline" : "hash",
                          opens: .channel(id: channelId, title: dm ? name : "# " + name))
        case "project":
            // Only a Happy Cloud server's, with projects on; Happy Agent's open nowhere here.
            guard names.serverProjects, let id = result.id else { return nil }
            let project = ServerProject(id: id, name: result.name ?? result.title ?? "", avatar: result.avatar, ownerUserId: result.ownerUserId)
            let name = project.name.isEmpty ? L.native_serverProjects_untitled : project.name
            shown = Shown(title: name, detail: L.native_serverProjects_untitled, glyph: "folder-outline", opens: .serverProject(id: id, title: name), mark: project.mark)
        case "page":
            // One of the app's own pages, in the person's language; one this build doesn't know isn't shown.
            guard let id = result.pageId, let row = PlaceRows.page(id) else { return nil }
            let glyph = if case .glyph(let name) = row.mark { name } else { "doc" }
            shown = Shown(title: row.label, glyph: glyph, opens: .page(id: id))
        case "agent":
            guard let agentId = result.agentId, result.archived != true, result.workspaceId != nil || names.v2 else { return nil }
            let title = result.title ?? ""
            shown = Shown(title: ServerDocument.isUnnamed(title) ? content?.untitled ?? title : title, detail: content?.label ?? agentKindLabel(result.kind),
                          glyph: content?.glyph ?? (result.kind == "task" || result.kind == "bot" ? "agents" : "chatbubbles-outline"),
                          opens: .conversation(agentId: agentId, title: title))
        default:
            return nil
        }
        if let snippet = shown.snippet { shown.detail = snippet }
        return shown
    }

    /// One row of the list of what was found: the phone's own result at
    /// `local`, the computer's at `remote`, or both, a thing both found
    /// showing the phone's row with the computer's words under it.
    public struct Placed: Equatable, Sendable {
        public var key: String
        public var local: Int?
        public var remote: Int?
    }

    /// What was found, as desktop's palette lists it (`foundRows`): the
    /// phone's best `limit`, fused with what the computer found that
    /// the phone can open, at most `limit` in all.
    public static func found(local: [String], remote: [(key: String, rank: Int)], limit: Int = foundLimit) -> [Placed] {
        fuse(remote: remote, local: Array(local.prefix(limit))).prefix(limit).map { Placed(key: $0.key, local: $0.local, remote: $0.remote) }
    }

    /// Where the found things stand among the quick actions and settings,
    /// lower first, as desktop orders its palette's sections by their best
    /// answer: first once the computer has answered with anything, since
    /// nothing has been chosen yet; until then, at the phone's best match.
    public static func foundBest(localRanks: [Int], answered: Bool) -> Int {
        answered ? .min : localRanks.min() ?? .max
    }
}
