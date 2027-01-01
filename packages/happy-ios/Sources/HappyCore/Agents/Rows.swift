import Foundation

/// What the sidebar's rows are drawn from beside the document: the bots and
/// tasks whose conversations the rows open (`HappyAgentSpacesPlaces`).
public struct Places: Equatable, Sendable {
    public var bots: [AgentWire.Bot]
    public var tasks: [AgentWire.Task]
    public var surfaces: [AgentWire.Surface]

    public init(bots: [AgentWire.Bot] = [], tasks: [AgentWire.Task] = [], surfaces: [AgentWire.Surface] = []) {
        self.bots = bots
        self.tasks = tasks
        self.surfaces = surfaces
    }

    /// The system key of Happy's own bot.
    static let happyBotKey = "chief_of_staff"

    func bot(_ id: String) -> AgentWire.Bot? { bots.first { $0.id == id } }
    func task(_ id: String) -> AgentWire.Task? { tasks.first { $0.id == id } }
    func surface(_ id: String) -> AgentWire.Surface? { surfaces.first { $0.id == id } }

    /// The conversation a space's row stands for.
    func conversation(_ space: AgentWire.Space) -> AgentWire.Agent? {
        switch space.target.kind {
        case "task": task(space.target.id)?.agent
        case "bot": bot(space.target.id)?.agent
        case "agent": space.target.agentId.flatMap(agent)
        default: nil
        }
    }

    /// Any conversation in a task's or bot's subtask tree, at any depth.
    func agent(_ id: String) -> AgentWire.Agent? {
        func find(_ agents: [AgentWire.Agent]) -> AgentWire.Agent? {
            for agent in agents {
                if agent.id == id { return agent }
                if let nested = find(agent.subtasks ?? []) { return nested }
            }
            return nil
        }
        return find(tasks.compactMap(\.agent) + bots.compactMap(\.agent))
    }

    func isHappy(_ space: AgentWire.Space) -> Bool {
        space.target.kind == "bot" && bot(space.target.id)?.systemKey == Self.happyBotKey
    }

    /// Happy's own bot's conversation, which Settings' asks are typed into
    /// (`ChatPrefill`). A bot the account has been told is not active is
    /// not asked to do anything; one whose status it has not been told is
    /// taken as active, as the rows take it.
    var chiefOfStaffAgentId: String? {
        bots.first { $0.systemKey == Self.happyBotKey && ($0.status ?? "active") == "active" }?.agent?.id
    }
}

/// What a section heading's "+" makes (`Row.add`).
public enum SectionAdd: String, Equatable, Sendable {
    case bot, task, channel, directMessage
}

/// One drawn row of the V2 sidebar, as `happyAgentSpacesItems` makes
/// it: everything a cell renders, and nothing it does not, so two equal rows
/// draw the same.
public struct Row: Equatable, Sendable, Identifiable {
    public enum Kind: Equatable, Sendable {
        case search, create, section, separator, widget, space, session
        /// Not the document's: a quick action or a setting search found.
        case result
        /// The new sidebar's icons or avatars widget: its items as a grid of
        /// tiles (`tiles`), one row for all of them (`SidebarArrangementRows`).
        case tiles
        /// A widget's live card (`widget`), in a list widget or the recents.
        case card
        /// Two items the person split on desktop, as the halves of one row
        /// (`tiles`, leading first), each opening on its own.
        case split
    }

    /// The mark in a row's leading lane.
    public enum Mark: Codable, Equatable, Sendable {
        /// No mark and no lane: the label starts where the mark would.
        case none
        /// The Chief of Staff without a picture of its own: its own picture
        /// as happy-agent draws it.
        case happy
        /// The seedling, its shape seeded by the space ID.
        case seedling(seed: String)
        /// A clay icon from the library, drawn as it stands.
        case clay(String)
        /// A picture read from the daemon, drawn as a rounded square.
        case image(path: String, thumbhash: String?)
        /// An icon (`capabilities.entityIcons`), a catalog one or a custom
        /// one, read from `path` as the server renders it (its margin baked
        /// in), drawn over the whole of a tile tinted with its own colour
        /// (`face`), as a glyph's tile is; art and an emoji the same, on a
        /// neutral tile. The tile is its placeholder; it has no thumbhash.
        case icon(path: String, face: EntityFace)

        /// A built-in icon, drawn inset on its tinted tile.
        public var isIcon: Bool { if case .icon = self { true } else { false } }
        /// A bot, task or agent with no picture or icon of its own: the
        /// placeholder its ID picks (`AvatarPlaceholder`), drawn as a
        /// picture is.
        case placeholder(seed: String)
        /// A plain glyph: "search", "compose", "tasks", "agents", "doc",
        /// "calendar", "pulse" or "users".
        case glyph(String)
    }

    public enum Status: Equatable, Sendable {
        case none, working, waiting, awaitingInput
    }

    /// Unique among the rows: `space:<id>`, `session:<agentId>`, or the node ID.
    public var id: String
    /// The document node this row stands for.
    public var nodeId: String
    public var kind: Kind
    public var depth: Int
    public var label: String
    /// A space's row has a name of its own; without one its label is "New".
    public var titled = false
    public var mark: Mark
    public var status: Status
    public var unread: Bool
    /// Someone looped the person in and they haven't opened it yet: the
    /// row stands out until they do.
    public var isNew = false
    /// Set when something folds under it: whether it is folded now. A
    /// heading without it (search's) folds nothing.
    public var collapsed: Bool?
    /// Happy's own row, which never goes under another.
    public var isHappy: Bool
    /// Whom an agent writes for, including in a shared task.
    public var forwardOwnerUserId: String?
    /// Where the row opens: its conversation and the workspace it runs in.
    public var agentId: String?
    public var workspaceId: String?
    public var spaceId: String?
    /// `task`, `bot`, `vault`, `surface` or `agent` for a space's row.
    public var targetKind: String?
    /// A Happy Agent's Surface or a cluster's vault: a row with a screen of
    /// its own (`surfaceType`), not a conversation.
    public var isSurface: Bool { targetKind == "surface" || targetKind == "vault" }
    /// New work nobody named yet, which "Close new work" may close.
    public var isUntouchedSeedling: Bool
    /// The task or bot the row stands for, and whether the person may archive
    /// it: a bot, or a task they own.
    public var targetId: String?
    public var canArchive = false
    /// The row's conversation's subtasks as they nest, which "Show subtasks"
    /// puts under it; whether some are not drawn, and whether some are.
    public var sessions: [SidebarDocumentEdits.SessionTree] = []
    public var hasHiddenSessions = false
    public var hasShownSessions = false
    /// A Surface row's type: `todo`, `document`, `calendar`, `system_monitor` or `chat`.
    public var surfaceType: String?
    /// The artifact a Surface kept for one opens (desktop's `surfaceTargetOpen`).
    public var artifactId: String?
    /// A Space the user opened on this account, in its last chosen scope.
    public var openSpace: SpaceApp.Opened?
    /// When the conversation last did something (ms since 1970, to the
    /// minute): what search's recent conversations are ordered by.
    public var activityTime: Double?
    public var lineChanges: GitLineChanges?
    /// A muted bot's, or under one: drawn with no status or dot.
    public var muted = false
    /// A bot whose name, picture and instructions the person may change
    /// (its `editable`).
    public var editable = false
    /// A bot the person may rename and whose picture they may change or
    /// remove (its `canRename`), even where its instructions are not theirs.
    public var canRename = false
    /// The server's word on whether the person may change it
    /// (`capabilities.entityCanEdit`): a task's or channel's name and
    /// avatar, a bot's or automaton's picture; nil from an older server.
    public var canEdit: Bool?
    /// A task's or channel's mark is an icon of its own
    /// (`capabilities.entityAvatars`), which Remove Icon takes away.
    public var ownIcon = false
    /// The server's built-in icon it wears, if it does
    /// (`capabilities.entityIcons`): the picker starts from it.
    public var builtInIcon: EntityIcon?
    /// The colour of the custom icon it wears, if it does: the picker
    /// re-tints it.
    public var customIconColor: String?
    /// What the picker starts from: the catalog icon, art or emoji it wears.
    public var avatarPick: EntityPick?
    /// A channel's row, not a DM's, whether it wears the hash, the lock or
    /// an icon of its own.
    public var isChannel = false
    /// A channel's members, as the server counted them; nil where it didn't.
    public var memberCount: Int?
    /// A channel the person is an admin of, who may change its icon.
    public var channelAdmin = false
    /// A count at the row's end, as iOS's lists show one (the Feed's unread
    /// entries); nil for none.
    public var count: Int?
    /// A subtask's row, under its task or bot: its unread stands out only
    /// where the person asked for it (`HomeSnapshot.quietingSubtasks`).
    public var isSubtask = false
    /// What a link's row opens (`SidebarPlacedItems.linkKind`).
    public var link: PlaceLink?
    /// A line under the title: what a search found in the content.
    public var detail: String?
    /// GenUI Forms waiting in the row's conversation: its label goes on
    /// the detail line, its count in a capsule at the row's end.
    public var formAlert: FormSummary?
    /// A task's row on a server that orders tasks by activity (`Recent`):
    /// the server's order, not one a finger sets.
    public var inRecent = false
    /// A draft task, nobody else's to see until its first message: the row
    /// says "Draft" where a count would stand.
    public var isDraft = false
    /// The label is a placeholder, not a name: a draft task with none yet
    /// says "New Tab", in italic and muted, until it has one.
    public var isPlaceholder = false
    /// The document or todo list the task is (`ServerDocument`): it opens
    /// that, with its conversation beside it. Nil for a plain task, one of a
    /// kind this app doesn't know among them.
    public var about: ServerDocument.Ref?
    /// A private task, its owner's alone for good (`private`).
    public var isPrivate = false
    /// A private document's: whom its owner shared it with, by user ID.
    public var sharedWith: [String] = []
    /// A folder or a private document that other people have too: its row
    /// says so with a small glyph of people.
    public var isShared = false
    /// A private task's self-destruct time (ms); nil for no timer.
    public var selfDestructAt: Double?
    /// A channel's or DM's unread messages (`MessagingRules.badge`): a count
    /// at the row's end, or a dot in its trailing square.
    public var badge: MessagingRules.Badge = .none
    /// A section heading's "+": what it makes in its section; nil for none.
    public var add: SectionAdd?
    /// Unread mentions of the person: in a channel, a DM or an agent
    /// conversation.
    public var mentions = 0
    /// Where a tap opens while the person is mentioned: the oldest unread
    /// mention's conversation (a subtask's, for a task; none for a
    /// channel's, which is its own) and message.
    public var mentionAt: MentionAt?
    /// A Space or an automaton someone shared with the person, listed in
    /// Recent (`Shares`): new until opened, with who shared it.
    public var share: Shares.Entry?
    /// The name of whoever shared it, as the team directory has it; nil
    /// while unknown.
    public var sharedByName: String?
    /// A widget's row (`WidgetRows`): the widget whose live card it draws.
    public var widget: Widget?
    public struct MentionAt: Equatable, Sendable {
        public var agentId: String?
        public var messageId: String
        public init(agentId: String?, messageId: String) {
            self.agentId = agentId
            self.messageId = messageId
        }
    }

    /// Where the row stands in the new sidebar's shown space
    /// (`SidebarArrangementRows`); nil outside it, and for a nested row.
    public var arranged: Arranged?
    public struct Arranged: Equatable, Sendable {
        /// The item it stands for (`bot:<id>` …); nil for a widget's own
        /// row: its tiles, or its empty place (a folder's too).
        public var item: String?
        /// The widget it is pinned in; nil in the recents or a folder.
        public var widgetId: String?
        /// The server placed it there; false for one drawn on top of the
        /// recents until the server does.
        public var placed: Bool
        /// The folder it stands in, under the folder's row; nil elsewhere.
        public var folderId: String?
        public init(item: String?, widgetId: String?, placed: Bool, folderId: String? = nil) {
            self.item = item
            self.widgetId = widgetId
            self.placed = placed
            self.folderId = folderId
        }

        /// Where it stands, as a carry names it: its folder's item, its
        /// widget, or nil for the recents.
        public var place: String? { folderId.map { "folder:\($0)" } ?? widgetId }
    }
    /// An icons widget's items, as the tiles of its one row (`Kind.tiles`);
    /// a split's two halves (`Kind.split`).
    public var tiles: [Row] = []
    /// The tiles are an avatars widget's: drawn large, three to a line,
    /// each its bot's picture over its name.
    public var avatars = false

    public init(id: String, nodeId: String, kind: Kind, depth: Int = 0, label: String, mark: Mark = .none, status: Status = .none, unread: Bool = false, collapsed: Bool? = nil, isHappy: Bool = false, agentId: String? = nil, workspaceId: String? = nil, spaceId: String? = nil, targetKind: String? = nil, isUntouchedSeedling: Bool = false) {
        self.id = id
        self.nodeId = nodeId
        self.kind = kind
        self.depth = depth
        self.label = label
        self.mark = mark
        self.status = status
        self.unread = unread
        self.collapsed = collapsed
        self.isHappy = isHappy
        self.agentId = agentId
        self.workspaceId = workspaceId
        self.spaceId = spaceId
        self.targetKind = targetKind
        self.isUntouchedSeedling = isUntouchedSeedling
    }

    public var opens: Bool { kind == .space || kind == .session || kind == .search || kind == .create || kind == .result }

    /// Something stands in the trailing square: a question, a wait, or a new
    /// row's dot.
    public var hasTrailingMark: Bool { formAlert == nil && status != .working && (status == .waiting || status == .awaitingInput || isNew || badge == .dot) }
}

/// The document as the rows the sidebar draws.
public enum Rows {
    public struct Labels: Equatable, Sendable {
        public var search: String
        public var create: String
        /// A space with no title yet.
        public var untitled: String
        /// A session the lists know with no title yet.
        public var untitledSession: String
        /// Prioritizing's own markup, never drawn as HTML.
        public var widget: String

        public init(search: String = "Search", create: String = "Create", untitled: String = "New", untitledSession: String = "Untitled", widget: String = "Prioritizing") {
            self.search = search
            self.create = create
            self.untitled = untitled
            self.untitledSession = untitledSession
            self.widget = widget
        }
    }

    /// Every row in document order, folded ones included.
    public static func all(_ document: SpaceSidebarDocument, spaces: [String: AgentWire.Space], places: Places, agentIcons: [String: AgentWire.LibraryIcon], labels: Labels = Labels()) -> [Row] {
        var rows: [Row] = []
        var held = Set<String>()
        func hold(_ node: SpaceSidebarNode) {
            guard node.kind == .space else { return }
            held.insert(node.id)
            node.children.forEach(hold)
        }
        document.items.forEach(hold)
        for node in document.items {
            switch node.kind {
            case .search:
                rows.append(Row(id: node.id, nodeId: node.id, kind: .search, label: labels.search, mark: .glyph("search")))
            case .create:
                rows.append(Row(id: node.id, nodeId: node.id, kind: .create, label: labels.create, mark: .glyph("compose")))
            case .section:
                rows.append(Row(id: node.id, nodeId: node.id, kind: .section, label: node.label, collapsed: node.collapsed))
            case .separator:
                rows.append(Row(id: node.id, nodeId: node.id, kind: .separator, label: ""))
            case .widget:
                rows.append(Row(id: node.id, nodeId: node.id, kind: .widget, label: widgetText(node.html) ?? labels.widget))
            case .space:
                // A space this client does not know yet draws nothing until it does.
                guard let space = spaces[node.id], knownTarget(space) else { continue }
                rows.append(contentsOf: spaceRows(node, space, depth: 0, spaces: spaces, places: places, agentIcons: agentIcons, labels: labels, held: held))
            }
        }
        return rows
    }

    /// The rows a fold leaves showing: a folded section takes every row up
    /// to the next section or separator, a folded row its whole tree.
    public static func visible(_ rows: [Row]) -> [Row] {
        var shown: [Row] = []
        var hiddenBelow: Int?
        var runHidden = false
        for row in rows {
            if (row.kind == .section || row.kind == .separator) && row.depth == 0 {
                hiddenBelow = nil
                runHidden = row.kind == .section && row.collapsed == true
                shown.append(row)
                continue
            }
            if runHidden { continue }
            if let below = hiddenBelow {
                if row.depth >= below { continue }
                hiddenBelow = nil
            }
            shown.append(row)
            if row.collapsed == true { hiddenBelow = row.depth + 1 }
        }
        return shown
    }


    static func knownTarget(_ space: AgentWire.Space) -> Bool {
        ["task", "bot", "surface", "agent"].contains(space.target.kind)
    }

    private static func spaceRows(_ node: SpaceSidebarNode, _ space: AgentWire.Space, depth: Int, spaces: [String: AgentWire.Space], places: Places, agentIcons: [String: AgentWire.LibraryIcon], labels: Labels, held: Set<String>) -> [Row] {
        // A Surface the phone doesn't show isn't listed; what was put under
        // it stays, in its place.
        if space.target.kind == "surface", !SurfaceKinds.shown(places.surface(space.target.id)?.type) {
            return nested(node.children, depth: depth, spaces: spaces, places: places, agentIcons: agentIcons, labels: labels, held: held)
        }
        let children = nested(node.children, depth: depth + 1, spaces: spaces, places: places, agentIcons: agentIcons, labels: labels, held: held)
        let conversation = places.conversation(space)
        var row = Row(
            id: "space:\(space.id)", nodeId: node.id, kind: .space, depth: depth,
            label: space.title ?? labels.untitled,
            mark: mark(space, places: places),
            status: status(conversation, working: space.working),
            unread: conversation?.unread != nil,
            collapsed: children.isEmpty ? nil : !node.expanded,
            isHappy: places.isHappy(space),
            agentId: space.target.agentId, workspaceId: space.target.workspaceId,
            spaceId: space.id, targetKind: space.target.kind,
            isUntouchedSeedling: space.target.kind == "task" && space.title == nil && space.icon == .seedling
        )
        if row.workspaceId == nil, let agentId = row.agentId { row.workspaceId = places.agent(agentId)?.workspaceId }
        row.titled = space.title != nil
        row.targetId = space.target.id
        // Looped in by someone and not yet read.
        row.isNew = space.target.kind == "task" && places.task(space.target.id)?.membership?.unread != nil
        row.sessions = sessionTree(conversation?.subtasks ?? [])
        row.hasHiddenSessions = hasMissing(row.sessions, under: node, held: held)
        // Subtasks not yet in the sidebar: folded, and unfolding brings them.
        if row.collapsed == nil, row.hasHiddenSessions { row.collapsed = true }
        row.hasShownSessions = node.children.contains { spaces[$0.id] == nil && places.agent($0.id) != nil }
        if space.target.kind == "surface" { row.surfaceType = places.surface(space.target.id)?.type }
        row.activityTime = conversation?.activityAt.map(minute)
        // A bot can be archived, but never the Chief of Staff; a task only
        // where the daemon says so.
        row.canArchive = (space.target.kind == "bot" && !places.isHappy(space)) || places.task(space.target.id)?.canArchive == true
        return [row] + children
    }

    /// A moment to its minute, so a change within the minute redraws nothing.
    /// An automaton's glyph, in search and in Recent.
    public static let automatonGlyph = "flash-outline"

    static func minute(_ ms: Double) -> Double { (ms / 60_000).rounded(.down) * 60_000 }

    static func sessionTree(_ agents: [AgentWire.Agent]) -> [SidebarDocumentEdits.SessionTree] {
        agents.filter { !$0.isArchived }.map { SidebarDocumentEdits.SessionTree(id: $0.id, children: sessionTree($0.subtasks ?? [])) }
    }

    /// Whether showing `node`'s sessions would bring any, as
    /// `revealSessions` walks them: one the document doesn't hold, or one
    /// missing under a session nested here. A session held elsewhere is
    /// that place's to show.
    static func hasMissing(_ trees: [SidebarDocumentEdits.SessionTree], under node: SpaceSidebarNode, held: Set<String>) -> Bool {
        trees.contains { tree in
            guard held.contains(tree.id) else { return true }
            guard let child = node.children.first(where: { $0.id == tree.id }) else { return false }
            return hasMissing(tree.children, under: child, held: held)
        }
    }

    private static func nested(_ nodes: [SpaceSidebarNode], depth: Int, spaces: [String: AgentWire.Space], places: Places, agentIcons: [String: AgentWire.LibraryIcon], labels: Labels, held: Set<String>) -> [Row] {
        var rows: [Row] = []
        for node in nodes where node.kind == .space {
            if let space = spaces[node.id] {
                guard knownTarget(space) else { continue }
                rows.append(contentsOf: spaceRows(node, space, depth: depth, spaces: spaces, places: places, agentIcons: agentIcons, labels: labels, held: held))
                continue
            }
            // A session the lists do not know yet draws nothing until they do.
            guard let agent = places.agent(node.id) else { continue }
            let children = nested(node.children, depth: depth + 1, spaces: spaces, places: places, agentIcons: agentIcons, labels: labels, held: held)
            var row = Row(
                id: "session:\(node.id)", nodeId: node.id, kind: .session, depth: depth,
                label: agent.title ?? labels.untitledSession,
                mark: agentIcons[node.id].map { ClayIcons.contains($0.slug) ? .clay($0.slug) : .none } ?? .none,
                status: status(agent, working: false),
                unread: agent.unread != nil,
                collapsed: children.isEmpty ? nil : !node.expanded,
                agentId: agent.id, workspaceId: agent.workspaceId
            )
            row.isSubtask = true
            row.activityTime = agent.activityAt.map(minute)
            // A subtask's own subtasks show and hide under it as a row's do.
            row.sessions = sessionTree(agent.subtasks ?? [])
            row.hasHiddenSessions = hasMissing(row.sessions, under: node, held: held)
            // Subtasks not yet in the sidebar: folded, and unfolding brings them.
            if row.collapsed == nil, row.hasHiddenSessions { row.collapsed = true }
            row.hasShownSessions = node.children.contains { spaces[$0.id] == nil && places.agent($0.id) != nil }
            rows.append(row)
            rows.append(contentsOf: children)
        }
        return rows
    }

    /// `happyAgentSpaceMark`: the Chief of Staff's own picture where its
    /// computer serves none; the seedling while the work takes
    /// shape; the chosen clay icon or picture; a face; then the seedling for
    /// unnamed work. Past that a bot, task or agent wears its placeholder
    /// where desktop draws the plain glyph of what it is; a Surface keeps
    /// its glyph.
    static func mark(_ space: AgentWire.Space, places: Places) -> Row.Mark {
        if places.isHappy(space), places.bot(space.target.id)?.avatar == nil { return .happy }
        // A bot in an icon of its own: its tinted tile, wherever it is drawn.
        if space.target.kind == "bot", let bot = places.bot(space.target.id), bot.avatar?.face != nil,
           let icon = AgentWire.Avatar.icon(bot.avatar, path: EntityIconTarget.bot(bot.id).path) { return icon }
        switch space.icon {
        case .seedling?: return .seedling(seed: space.id)
        case .library(let slug)? where ClayIcons.contains(slug): return .clay(slug)
        case .image(let url)?:
            let thumbhash = space.target.kind == "bot" ? places.bot(space.target.id)?.avatar?.thumbhash : nil
            return .image(path: url, thumbhash: thumbhash)
        default: break
        }
        if space.target.kind == "bot", let bot = places.bot(space.target.id), bot.avatar != nil {
            return .image(path: "/v0/bots/\(bot.id)/avatar", thumbhash: bot.avatar?.thumbhash)
        }
        if space.title == nil { return .seedling(seed: space.id) }
        switch space.target.kind {
        case "surface":
            let surface = places.surface(space.target.id)
            return .glyph(surfaceGlyph(surface?.type, access: surface?.access))
        case "task", "bot", "agent": return .placeholder(seed: space.target.id)
        default: return .glyph("agents")
        }
    }

    /// The glyph desktop's Create menu gives each kind of Surface; a vault
    /// the person's role may not open wears a lock.
    public static func surfaceGlyph(_ type: String?, access: String? = nil) -> String {
        if type == "vault", access == VaultAccess.Level.none.rawValue { return lockGlyph }
        return switch type {
        case "todo": "tasks"
        case "calendar": "calendar"
        case "system_monitor": "pulse"
        case "chat": "users"
        case "vault": "vault"
        default: "doc"
        }
    }

    public static let lockGlyph = "lock-closed-outline"

    /// A row's conversation is live: its agent's own events end its work the
    /// moment a turn settles. The space's `working` is the daemon's reading
    /// at the row's last change and isn't sent again when the run ends, so
    /// it is only for a row with no conversation here.
    static func status(_ agent: AgentWire.Agent?, working: Bool) -> Row.Status {
        guard let agent else { return working ? .working : .none }
        return activity(agent)
    }

    /// Desktop's `happyAgentConversationActivityProject`: a session works
    /// while its own turn runs and equally while only the work it handed
    /// on does. An open question, its own or below, outranks it all; a
    /// scheduled wait is the low modifier, so a session waiting while its
    /// subtasks work is working.
    static func activity(_ agent: AgentWire.Agent) -> Row.Status {
        let children = (agent.subtasks ?? []).filter { !$0.isArchived }
        let below = children.map(activity)
        if agent.pendingQuestionId != nil || below.contains(.awaitingInput) { return .awaitingInput }
        // The host's count takes in the subtasks; only hidden children need it.
        if (agent.subagents?.running ?? 0) > children.filter(\.isWorking).count { return .working }
        if (agent.isWorking && agent.wait == nil) || below.contains(.working) { return .working }
        if agent.isWorking || below.contains(.waiting) { return .waiting }
        return .none
    }

    /// A widget's words without its markup; nil when it has none.
    static func widgetText(_ html: String) -> String? {
        var text = ""
        var inTag = false
        for character in html {
            if character == "<" { inTag = true; text.append(" ") }
            else if character == ">" { inTag = false }
            else if !inTag { text.append(character) }
        }
        let words = SpaceSidebar.decodeEntities(text).split(whereSeparator: \.isWhitespace).joined(separator: " ")
        return words.isEmpty ? nil : words
    }
}

/// Where a row dragged on a phone lands. A phone doesn't draw desktop's
/// Search and Create rows, but they stay in the document: they never move,
/// and every drop is anchored on the rows the person can see, so desktop's
/// order doesn't shift around them.
public enum Drop {
    /// Kept in the document for desktop; never drawn on a phone.
    public static func isHidden(_ row: Row) -> Bool {
        row.kind == .search || row.kind == .create
    }

    /// A row the person can pick up: a space, a section, a separator or a
    /// widget, never Happy's own row, a session or a hidden one.
    public static func canMove(_ row: Row) -> Bool {
        !isHidden(row) && !row.isHappy && [.space, .section, .separator, .widget].contains(row.kind)
    }

    /// The top-level node `moving` is set down after when it is dropped
    /// just above the drawn top-level row `before` (nil: below the last).
    /// A drop at the very top lands right after whatever hidden node sits
    /// before the first drawn row (Create), never before it. Nil when the
    /// row can't move there, or `before` is hidden. `rows` are all of them,
    /// hidden ones included, so the anchor is the document's real neighbour.
    public static func after(_ moving: String, droppedBefore before: String?, rows: [Row]) -> String?? {
        guard let row = rows.first(where: { $0.nodeId == moving }), canMove(row), row.depth == 0 else { return nil }
        let top = rows.filter { $0.depth == 0 && $0.nodeId != moving }
        guard let before else { return .some(top.last?.nodeId) }
        guard let index = top.firstIndex(where: { $0.nodeId == before }), !isHidden(top[index]) else { return nil }
        return .some(index > 0 ? top[index - 1].nodeId : nil)
    }
}
