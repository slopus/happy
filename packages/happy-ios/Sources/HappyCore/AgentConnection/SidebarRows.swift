import Foundation
import HappyWire

/// Desktop's happyAgentSidebarTree and happyAgentSections, projected once
/// off-main for Home and search. A subtask-owned worktree is never listed twice.
/// Every section has its title, with a "+" where the phone makes what it
/// holds (`Row.add`); every nested row is shown.
public enum SidebarRows {
    /// Desktop's fixed Feed row (Activity), first of all, shown while the
    /// computer keeps a feed for the person: how many entries they haven't seen.
    public struct FeedRow: Equatable, Sendable {
        public var unread: Int
        public init(unread: Int) { self.unread = unread }
    }

    /// `users`: the team members the tasks belong to, as last read, by ID.
    /// `feed`: the Feed's row, nil for none. `plugins`: a Happy Cloud
    /// server's Plugins row under Artifacts (Steve: desktop has it in Settings
    /// alone, the phones and the iPad here too). `pipelines`: its Pipelines
    /// row, directly under that. `widgets`: the Widgets page's row, under
    /// those; then `handbook`, `memory` and `files`, the team's Handbook,
    /// Memory and Files pages (`PlaceRows`). `messaging`: Happy Messaging's Channels
    /// and Direct messages sections (`MessagingRows`), after the places.
    /// `brought`: tasks opened here and being joined or restored
    /// (`TaskAccess`), with when: listed, live and first in Tasks, until
    /// the server says. `shares`: what was shared with the person, newest
    /// first (`Shares`), merged into Tasks' Recent by when it was shared.
    /// `serverProjects`: a Happy Cloud server's projects (`ServerProject`),
    /// in the person's order, nil where its flag is off: each a tab only the
    /// server's sidebar layout draws, as its `project:<id>` item
    /// (`SidebarArrangementRows`), and all of them in a Projects section,
    /// which only the old list draws (Steve, 2026-12-26) and search reads.
    public static func make(_ desktop: DesktopSnapshot, settings: [String: JSONValue], users: [String: TeamUser] = [:], feed: FeedRow? = nil, openedSpaces: [SpaceApp.Opened] = [], plugins: Bool = false, pipelines: Bool = false,
                            automations: Bool = false, widgets: Bool = false, handbook: Bool = false, memory: Bool = false, files: Bool = false, messaging: [Row] = [], brought: [String: Double] = [:], shares: [Shares.Entry] = [],
                            serverProjects: [ServerProject]? = nil, documents: Bool = false) -> [Row] {
        var rows: [Row] = []
        var descendants = Set<String>()
        // Subtasks stay out, as the person asked (§11): reached from their parent instead.
        let hidesSubtasks = desktop.hidesSubtasksServed && DesktopSettingKeys.subtasksHidden(settings)
        let tasksByID = Dictionary((desktop.tasks ?? []).map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        var memberships = desktop.taskMemberships ?? []
        let held = Set(memberships.map(\.taskId))
        // One being brought in goes first, as a task made here does.
        memberships.insert(contentsOf: brought.keys.sorted().filter { !held.contains($0) && tasksByID[$0] != nil }.map { DesktopSnapshot.Membership(taskId: $0, orderKey: "") }, at: 0)
        let unreadTasks = Set(memberships.filter { $0.unread != nil }.map(\.taskId))
        func live(_ task: DesktopSnapshot.Owner) -> Bool { !task.isArchived || brought[task.id] != nil }
        // Tasks: the person's joined ones, the latest first (`Recent`) where
        // the server orders them so, else in the person's own order.
        let ranked = desktop.recentTasks ? Recent.ranked(memberships, tasks: tasksByID, raised: brought) : nil
        let tasks = (ranked?.map(\.task) ?? memberships.compactMap { tasksByID[$0.taskId] }).filter(live)
        let taskAt = Dictionary((ranked ?? []).map { ($0.task.id, $0.at) }, uniquingKeysWith: { first, _ in first })
        let bots = (desktop.bots ?? []).filter { !$0.isArchived }
        func collect(_ agent: AgentWire.Agent) {
            for child in agent.subtasks ?? [] {
                if let workspaceId = child.workspaceId { descendants.insert(workspaceId) }
                collect(child)
            }
        }
        for owner in bots + tasks { if let agent = owner.agent { collect(agent) } }
        // Every section is titled, on the phone too, and its "+"
        // makes what it holds where the phone can.
        func heading(_ id: String, _ title: String, add: SectionAdd?) {
            var row = Row(id: id, nodeId: id, kind: .section, label: title)
            row.add = add
            rows.append(row)
        }
        // As desktop draws them: a repo wears its own picture when it has one
        // (a cloned repo), and a project without one or a worktree nothing.
        func folder(_ id: String, _ title: String, workspaceId: String, depth: Int, kind: String, mark: Row.Mark = .none) {
            rows.append(Row(id: id, nodeId: id, kind: .space, depth: depth, label: title, mark: mark, workspaceId: workspaceId, targetKind: kind))
        }
        func status(_ agent: AgentWire.Agent) -> Row.Status { Rows.activity(agent) }
        func agentRow(_ agent: AgentWire.Agent, depth: Int, label: String? = nil, owner: DesktopSnapshot.Owner? = nil, kind: String? = nil, muted: Bool = false, subtask: Bool = false) {
            guard !agent.isArchived || (kind == "task" && owner.map { brought[$0.id] != nil } == true) else { return }
            let id = owner.map { "\(kind ?? "agent"):\($0.id)" } ?? "session:\(agent.id)"
            let children = (agent.subtasks ?? []).filter { !$0.isArchived }
            // A subtask or a project's session has no mark, as on desktop.
            var row = Row(id: id, nodeId: id, kind: owner == nil ? .session : .space, depth: depth,
                label: label ?? agent.title ?? L.native_sidebarRows_untitled, mark: owner.map { ownerMark(kind: kind ?? "", $0, profile: desktop.profile, users: users) } ?? .none,
                status: muted ? .none : status(agent), unread: !muted && (agent.unread != nil || (kind == "task" && owner.map { unreadTasks.contains($0.id) } == true)),
                isHappy: owner?.systemKey == "chief_of_staff", agentId: agent.id, workspaceId: agent.workspaceId, targetKind: kind)
            row.targetId = owner?.id
            row.forwardOwnerUserId = owner?.ownerUserId
            // The Chief of Staff never, whatever an older server says.
            row.canArchive = owner?.systemKey != "chief_of_staff" && owner?.canArchive == true
            row.canEdit = owner?.canEdit
            row.activityTime = agent.activityAt.map(Rows.minute)
            row.muted = muted
            row.activity = status(agent)
            row.isSubtask = subtask
            if kind == "bot", let owner {
                // A bot is named by its own name, never its conversation's title.
                row.titled = owner.name?.isEmpty == false
                row.editable = owner.editable == true
                row.canRename = owner.canRename == true
            }
            if kind == "task" {
                row.isDraft = owner?.draft == true
                // Unnamed and unsent: the New Tab it was opened as, never
                // stored as its name.
                if row.isDraft, label?.isEmpty != false, agent.title?.isEmpty != false {
                    row.label = L.native_agents_newWork
                    row.isPlaceholder = true
                }
                if documents, let owner { wear(owner, on: &row) }
                row.ownIcon = owner?.avatar?.isOwn == true
                row.builtInIcon = owner?.avatar?.builtIn
                row.customIconColor = owner?.avatar?.isCustomIcon == true ? owner?.avatar?.iconColor : nil
                row.avatarPick = owner?.avatar?.pick
                row.isPrivate = owner?.isPrivate == true
                row.selfDestructAt = row.isPrivate ? owner?.selfDestructAt : nil
            }
            rows.append(row)
            if !hidesSubtasks { for child in children { agentRow(child, depth: depth + 1, muted: muted, subtask: true) } }
        }
        // Mentions of the person in an agent conversation: "@N" at its row's end.
        func mention(_ at: Int, _ count: Int) {
            rows[at].mentions = count
            if count > 0 { rows[at].badge = .mentions(count) }
        }
        func botRow(_ bot: DesktopSnapshot.Owner) {
            guard let agent = bot.agent else { return }
            let attention = settings["happy-desktop.bot.\(bot.id)"]
            guard attention?["hidden"] != .bool(true) else { return }
            agentRow(agent, depth: 0, label: bot.name, owner: bot, kind: "bot", muted: attention?["muted"] == .bool(true))
        }
        // Desktop's first group: Activity, Artifacts and Automations, then
        // Plugins and Pipelines, and the person's chats and vaults where they are shown
        // (`SurfaceKinds`). Documents, todo lists and calendars are
        // artifacts, under Artifacts. Every bot, the Chief of Staff among
        // them, is the person's own conversation, listed with the bots.
        // The person's inbox (§12), over the Feed: bold while something is unread.
        if desktop.inboxOn {
            let unread = desktop.inboxUnread ?? 0
            var row = Row(id: "direct:inbox", nodeId: "direct:inbox", kind: .space, label: L.native_sidebarRows_inbox, mark: .glyph("file-tray-outline"), unread: unread > 0, targetKind: "inbox")
            row.count = unread > 0 ? unread : nil
            rows.append(row)
        }
        if let feed {
            // Bold while something is unread, with how many beside it.
            var row = PlaceRows.activity()
            row.unread = feed.unread > 0
            row.count = feed.unread > 0 ? feed.unread : nil
            rows.append(row)
        }
        rows.append(PlaceRows.artifacts())
        // Desktop's Automations, under Artifacts, on a server that has automata.
        if automations {
            rows.append(PlaceRows.automations())
        }
        if plugins {
            rows.append(PlaceRows.plugins())
        }
        if pipelines {
            rows.append(Row(id: "direct:pipelines", nodeId: "direct:pipelines", kind: .space, label: L.native_sidebarRows_pipelines, mark: .glyph("pipeline"), targetKind: "pipelines"))
        }
        // Widgets (`capabilities.widgets`): its page, which no space pins by default.
        if widgets { rows.append(WidgetRows.place()) }
        if handbook { rows.append(PlaceRows.handbook()) }
        if memory { rows.append(PlaceRows.memory()) }
        if files { rows.append(PlaceRows.files()) }
        rows += joinedSurfaces(desktop).filter { SurfaceKinds.shown($0.surfaceType) && SurfaceKinds.opens($0) }
        let reads = Dictionary((desktop.conversationReads ?? []).map { ($0.agentId, $0) }, uniquingKeysWith: { first, _ in first })
        // A task's mentions are its conversations' together, subtasks' too.
        var taskMentions: [String: Int] = [:]
        var taskMentionAt: [String: Row.MentionAt] = [:]
        for read in (desktop.conversationReads ?? []).sorted(by: { $0.agentId < $1.agentId }) {
            guard let taskId = read.taskId else { continue }
            taskMentions[taskId, default: 0] += read.mentions
            // The task's own conversation's first, else a subtask's.
            if read.mentions > 0, let message = read.firstMentionId,
               taskMentionAt[taskId] == nil || tasksByID[taskId]?.agent?.id == read.agentId {
                taskMentionAt[taskId] = Row.MentionAt(agentId: read.agentId, messageId: message)
            }
        }
        func readMentionAt(_ agentId: String?) -> Row.MentionAt? {
            guard let agentId, let read = reads[agentId], read.mentions > 0, let message = read.firstMentionId else { return nil }
            return Row.MentionAt(agentId: agentId, messageId: message)
        }
        rows += messaging
        heading("direct:bots", L.native_sidebarRows_bots, add: .bot)
        for bot in bots {
            let at = rows.count
            botRow(bot)
            if rows.indices.contains(at), let agentId = rows[at].agentId, let read = reads[agentId] {
                mention(at, read.mentions)
                rows[at].mentionAt = readMentionAt(agentId)
            }
        }
        // After all bots (and their sessions), before the tasks.
        if !openedSpaces.isEmpty {
            rows += Drawer.openedSection(openedSpaces.map(\.row))
        }
        // A Space already opened here is listed there, unless it is new.
        let opened = Set(openedSpaces.map(\.id))
        var pendingShares = shares.filter { share in
            if case .space(let id) = share.item { return share.new || !opened.contains(id) }
            return true
        }
        func flushShares(after at: Double?) {
            while let share = pendingShares.first, at.map({ share.at > $0 }) ?? true {
                pendingShares.removeFirst()
                rows.append(sharedRow(share, users: users))
            }
        }
        if desktop.tasks != nil {
            heading("direct:tasks", L.native_sidebarRows_tasks, add: .task)
            for task in tasks {
                // Newer than this task: listed above it; with the person's
                // own order, all of them first.
                flushShares(after: ranked == nil ? nil : taskAt[task.id] ?? 0)
                guard let agent = task.agent else { continue }
                let at = rows.count
                agentRow(agent, depth: 0, label: task.name, owner: task, kind: "task")
                if rows.indices.contains(at) {
                    rows[at].inRecent = desktop.recentTasks
                    mention(at, taskMentions[task.id] ?? 0)
                    rows[at].mentionAt = taskMentionAt[task.id]
                }
            }
            flushShares(after: nil)
        } else if !pendingShares.isEmpty {
            heading("direct:shared", L.native_sidebarRows_recent, add: nil)
            flushShares(after: nil)
        }
        // The server's projects, each a tab (`project:<id>`) the sidebar
        // layout places and the old list leaves out (`Drawer.home`), then
        // their own section, the old list's alone; apart from Happy Agent's below.
        rows += (serverProjects ?? []).map { $0.row() }
        rows += ServerProject.section(serverProjects ?? [], title: L.native_sidebarRows_projects)
        if !DesktopSettingKeys.projectsHidden(settings) {
            let projects = desktop.projects.filter { $0.status != "archived" && $0.status != "archiving" }.sorted { ($0.orderKey, $0.id) < ($1.orderKey, $1.id) }
            // The phone makes no projects: a title over them, no "+", and
            // nothing at all while there are none.
            if !projects.isEmpty { heading("direct:projects", L.native_sidebarRows_projects, add: nil) }
            for project in projects {
                folder("project:\(project.id)", project.name, workspaceId: project.id, depth: 0, kind: "project", mark: projectMark(project))
                for agent in project.agents where agent.parentAgentId == nil { agentRow(agent, depth: 1) }
                let workspaces = desktop.workspaces.filter {
                    $0.projectId == project.id && $0.id != project.id && $0.status != "archived" && $0.status != "archiving" && !descendants.contains($0.id)
                }.sorted { ($0.orderKey, $0.id) < ($1.orderKey, $1.id) }
                for workspace in workspaces {
                    folder("workspace:\(workspace.id)", workspace.name, workspaceId: workspace.id, depth: 1, kind: "workspace")
                    for agent in workspace.agents where agent.parentAgentId == nil { agentRow(agent, depth: 2) }
                }
            }
        }
        return rows
    }

    /// A Space's or an automaton's row in Recent for what was shared with
    /// the person: a Space opens its viewer, an automaton its conversation.
    static func sharedRow(_ share: Shares.Entry, users: [String: TeamUser]) -> Row {
        let id = "shared:\(share.item.key)"
        var row: Row
        switch share.item {
        case .space(let spaceId):
            row = Row(id: id, nodeId: id, kind: .space, label: share.title.isEmpty ? L.native_sidebarRows_space : share.title, mark: .glyph("layers"), targetKind: "space")
            row.targetId = spaceId
        case .automaton(let automatonId):
            row = Row(id: id, nodeId: id, kind: .space, label: share.title.isEmpty ? L.native_sidebarRows_automaton : share.title, mark: .glyph(Rows.automatonGlyph), agentId: share.agentId, targetKind: "automaton")
            row.targetId = automatonId
        case .folder(let folderId):
            // Never listed here (`Shares.Entry.opens`): the new sidebar draws its own row.
            row = Row(id: id, nodeId: id, kind: .space, label: share.title.isEmpty ? SidebarArrangement.folderName : share.title, mark: .glyph("folder-outline"),
                      targetKind: SidebarArrangementRows.folderKind)
            row.targetId = folderId
        }
        row.isNew = share.new
        row.share = share
        row.sharedByName = users[share.byUserId]?.name
        row.activityTime = Rows.minute(share.at)
        return row
    }

    /// Each task's agent, with the time the one above it is ordered by
    /// (nil for the top one): an agent whose activity passes that moves up.
    /// Empty where tasks keep the person's own order.
    static func recentAgents(_ desktop: DesktopSnapshot, brought: [String: Double]) -> [String: Double?] {
        guard desktop.recentTasks else { return [:] }
        let tasks = Dictionary((desktop.tasks ?? []).map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let ranked = Recent.ranked(desktop.taskMemberships ?? [], tasks: tasks, raised: brought).filter { !$0.task.isArchived }
        var above: [String: Double?] = [:]
        for (index, entry) in ranked.enumerated() {
            guard let agentId = entry.task.agent?.id else { continue }
            above[agentId] = index == 0 ? nil : ranked[index - 1].at
        }
        return above
    }

    /// The Surfaces the person is in, in their own order.
    private static func joinedSurfaces(_ desktop: DesktopSnapshot) -> [Row] {
        let joined = (desktop.surfaces ?? []).compactMap { surface -> (DesktopSnapshot.Surface, String)? in
            guard let member = surface.members.first(where: { $0.userId == desktop.profile?.userId }) else { return nil }
            return (surface, member.orderKey)
        }.sorted { ($0.1, $0.0.id) < ($1.1, $1.0.id) }
        return joined.map { surface, _ in surfaceRow(surface, desktop: desktop) }
    }

    /// A Surface's row, the person in it or not (`SidebarPlacedItems`).
    static func surfaceRow(_ surface: DesktopSnapshot.Surface, desktop: DesktopSnapshot) -> Row {
        var row = Row(id: "surface:\(surface.id)", nodeId: "surface:\(surface.id)", kind: .space,
            label: surface.name, mark: .glyph(Rows.surfaceGlyph(surface.type, access: surface.access)), agentId: surface.chatAgentId, targetKind: "surface")
        row.targetId = surface.id
        row.surfaceType = surface.type
        // One kept for an artifact, bot or task opens what it points
        // at, not a chat of its own (desktop's `surfaceTargetOpen`);
        // one the reader can't see, nothing.
        if ["artifact", "bot", "task"].contains(surface.type) {
            let target = surface.target.flatMap { $0.available ? $0 : nil }
            let owners = surface.type == "bot" ? desktop.bots : desktop.tasks
            let ownerId = surface.type == "bot" ? target?.botId : target?.taskId
            row.artifactId = surface.type == "artifact" ? target?.artifactId : nil
            row.agentId = ownerId.flatMap { id in owners?.first { $0.id == id }?.agent?.id }
        }
        return row
    }

    /// What of an agent's row its agent draws (`make`): its status, its
    /// dot, a session's name, its time to the minute. An update that moves
    /// none of these draws nothing.
    struct Drawn: Equatable {
        var status: Row.Status
        var unread: Bool
        var title: String?
        var minute: Double?
        var archived: Bool
        /// The content it has: one that takes some is another row.
        var about: AgentWire.About?

        init(_ agent: AgentWire.Agent) {
            status = Rows.activity(agent)
            unread = agent.unread != nil
            title = agent.title
            minute = agent.activityAt.map(Rows.minute)
            archived = agent.isArchived
            about = agent.about
        }
    }

    /// `row`, an agent's as `make` drew it, drawn again for `agent` as it
    /// is now: what `Drawn` names, the rest as it was.
    /// `unreadTask`: the person's membership of the row's task says unread (§1.8).
    static func redraw(_ row: inout Row, for agent: AgentWire.Agent, unreadTask: Bool = false) {
        let activity = Rows.activity(agent)
        row.activity = activity
        row.status = row.muted ? .none : activity
        row.unread = !row.muted && (agent.unread != nil || unreadTask)
        if row.kind == .session { row.label = agent.title ?? L.native_sidebarRows_untitled }
        row.activityTime = agent.activityAt.map(Rows.minute)
    }

    /// Whether `make` drew the row for an agent (a session, a bot's or a
    /// task's), so `redraw` may draw it again.
    static func drawsAgent(_ row: Row) -> Bool {
        row.agentId != nil && (row.kind == .session || row.targetKind == "bot" || row.targetKind == "task")
    }

    /// A project's face, as desktop's sidebar shows it: its picture (the
    /// person's or the one the daemon made for it), the house for the home
    /// project, and while it has neither yet, the placeholder its id seeds.
    static func projectMark(_ project: DesktopSnapshot.Project) -> Row.Mark {
        projectMark(id: project.id, avatar: project.avatar)
    }

    static func projectMark(id: String, avatar: DesktopSnapshot.Project.Avatar?) -> Row.Mark {
        guard let avatar else { return .placeholder(seed: id) }
        if avatar.kind == "home" { return .glyph("home") }
        if let url = avatar.url, url.hasPrefix("/v0/") { return .image(path: url, thumbhash: avatar.thumbhash) }
        if avatar.kind == "image" { return .image(path: "/v0/projects/\(AgentClient.escape(id))/avatar", thumbhash: avatar.thumbhash) }
        return .placeholder(seed: id)
    }

    /// A task that is a document or todo list, on its row: without a
    /// picture of its own it wears its kind's glyph, and without a name yet
    /// what an unnamed one is shown as.
    private static func wear(_ task: DesktopSnapshot.Owner, on row: inout Row) {
        guard let ref = task.document, ref.id == row.agentId else { return }
        row.about = ref
        if AgentWire.Avatar.icon(task.avatar, path: EntityIconTarget.task(task.id).path) == nil { row.mark = .glyph(ref.kind.glyph) }
        if ServerDocument.isUnnamed(task.name), ServerDocument.isUnnamed(task.agent?.title) {
            row.label = ref.kind.untitled
            row.isPlaceholder = true
        }
    }

    /// A bot's or task's face, as its home row wears it: a bot's picture, a
    /// task's own icon, else a team task's author, the Chief of Staff's own
    /// picture where its computer serves none, else the placeholder its ID picks.
    static func ownerMark(kind: String, _ owner: DesktopSnapshot.Owner, profile: DesktopSnapshot.Profile?, users: [String: TeamUser]) -> Row.Mark {
        if kind == "bot", let avatar = owner.avatar {
            let path = EntityIconTarget.bot(owner.id).path
            // An icon on its tinted tile; any other picture, an older one's too, as a picture.
            if avatar.face != nil, let icon = AgentWire.Avatar.icon(avatar, path: path) { return icon }
            return .image(path: path, thumbhash: avatar.thumbhash)
        }
        if kind == "task", let icon = AgentWire.Avatar.icon(owner.avatar, path: EntityIconTarget.task(owner.id).path) { return icon }
        if kind == "task", let author = authorMark(owner, profile: profile, users: users) { return author }
        return owner.systemKey == "chief_of_staff" ? .happy : .placeholder(seed: owner.id)
    }

    /// The row a chat's profile speaks for, as home lists it: its space's
    /// row, else its conversation's.
    public static func row(agentId: String, spaceId: String?, in rows: [Row]) -> Row? {
        spaceId.flatMap { id in rows.first { $0.spaceId == id && $0.kind == .space } }
            ?? rows.first { $0.agentId == agentId && ($0.kind == .space || $0.kind == .session) }
    }

    /// Whether home knows the agent to be idle, a muted one too; false
    /// where it works or no row can tell. Several rows may lead to one
    /// agent, and a Surface that points at it knows nothing of it.
    public static func isIdle(agentId: String, in rows: [Row]) -> Bool {
        let known = rows.lazy.filter { $0.agentId == agentId }.compactMap(\.activity)
        return !known.isEmpty && known.allSatisfy { $0 == Row.Status.none }
    }

    /// The avatar a chat's profile wears: its home row's, so the two are
    /// the same picture or placeholder. A row drawn without one (a
    /// project's session, a subtask), or no row at all, the placeholder
    /// its agent's ID picks.
    public static func profileMark(_ row: Row?, agentId: String) -> Row.Mark {
        guard let mark = row?.mark, mark != .none else { return .placeholder(seed: agentId) }
        return mark
    }

    /// A team task's face, in place of its own placeholder: the member it
    /// belongs to, who made it (the signed-in person for their own tasks).
    /// Their picture over its ThumbHash; while they have none, or before
    /// they are read, their own placeholder, picked by their user ID as
    /// the Profile page picks it (`PersonSeed`), so they look the
    /// same on every phone. Nil outside a
    /// team (no signed-in team user) or for a task nobody owns: it keeps its
    /// own placeholder.
    static func authorMark(_ task: DesktopSnapshot.Owner, profile: DesktopSnapshot.Profile?, users: [String: TeamUser]) -> Row.Mark? {
        guard let me = profile?.userId, let author = task.ownerUserId else { return nil }
        let photo = author == me ? profile?.photo : users[author]?.photo
        guard let photo else { return .placeholder(seed: author) }
        return .image(path: TeamUser.photoPath(author), thumbhash: photo.thumbhash)
    }

    /// The active tasks the person isn't in, as rows that open their
    /// conversations: what desktop's palette finds among its task
    /// directory, which home doesn't list.
    public static func unjoinedTasks(_ desktop: DesktopSnapshot, documents: Bool = false) -> [Row] {
        let joined = Set((desktop.taskMemberships ?? []).map(\.taskId))
        return (desktop.tasks ?? []).compactMap { task in
            guard !joined.contains(task.id), !task.isArchived, let agent = task.agent, !agent.isArchived else { return nil }
            var row = Row(id: "unjoined:\(task.id)", nodeId: "unjoined:\(task.id)", kind: .space, label: task.name ?? agent.title ?? "",
                          agentId: agent.id, workspaceId: agent.workspaceId, targetKind: "task")
            row.targetId = task.id
            row.activityTime = agent.activityAt
            // What its detail's Edit starts from.
            row.canEdit = task.canEdit
            row.ownIcon = task.avatar?.isOwn == true
            row.customIconColor = task.avatar?.isCustomIcon == true ? task.avatar?.iconColor : nil
            row.avatarPick = task.avatar?.pick
            if documents {
                row.mark = AgentWire.Avatar.icon(task.avatar, path: EntityIconTarget.task(task.id).path) ?? row.mark
                wear(task, on: &row)
            }
            return row
        }
    }
}
