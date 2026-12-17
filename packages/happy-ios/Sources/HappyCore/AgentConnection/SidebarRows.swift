import Foundation
import HappyWire

/// Desktop's happyAgentSidebarTree and happyAgentSections, projected once
/// off-main for Home and search. A subtask-owned worktree is never listed twice.
/// Every section has its title, with a "+" where the phone makes what it
/// holds (`Row.add`); only folders fold, and every nested row is shown.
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
    /// row, directly under that. `messaging`: Happy Messaging's Channels
    /// and Direct messages sections (`MessagingRows`), after the places.
    /// `returned`: tasks this phone sent back to Recent the server may not
    /// have said yet, with when (`Recent`). `brought`: tasks opened here
    /// and being joined or restored (`TaskAccess`), with when: listed, live
    /// and first in Recent, until the server says.
    public static func make(_ desktop: DesktopSnapshot, settings: [String: JSONValue], users: [String: TeamUser] = [:], feed: FeedRow? = nil, openedSpaces: [SpaceApp.Opened] = [], plugins: Bool = false, pipelines: Bool = false,
                            returned: [String: Double] = [:], messaging: [Row] = [], brought: [String: Double] = [:], extras: FolderExtras = FolderExtras()) -> [Row] {
        var rows: [Row] = []
        var descendants = Set<String>()
        // Subtasks stay out, as the person asked (§11): reached from their parent instead.
        let hidesSubtasks = desktop.hidesSubtasksServed && DesktopSettingKeys.subtasksHidden(settings)
        let tasksByID = Dictionary((desktop.tasks ?? []).map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        var memberships = desktop.taskMemberships ?? []
        let held = Set(memberships.map(\.taskId))
        // One being brought in goes first, as a task made here does.
        memberships.insert(contentsOf: brought.keys.sorted().filter { !held.contains($0) && tasksByID[$0] != nil }.map { DesktopSnapshot.Membership(taskId: $0, orderKey: "") }, at: 0)
        let joined = Set(memberships.map(\.taskId))
        let unreadTasks = Set(memberships.filter { $0.unread != nil }.map(\.taskId))
        func live(_ task: DesktopSnapshot.Owner) -> Bool { !task.isArchived || brought[task.id] != nil }
        // With pins, Recent is the joined tasks in no group, the latest
        // first; without, the person's tasks in their own order. A group
        // shows only the tasks the person is in and that are live.
        // With folders (§1), they take the pin groups' place: what is in
        // one the person sees leaves its default section.
        let folders = desktop.foldersOn ? desktop.folders ?? [] : nil
        let filed = Set((folders ?? []).flatMap { $0.items.map(\.ref) })
        let pins = folders == nil ? desktop.taskPins : TaskPins(groups: [])
        let groups = (pins?.groups ?? []).map { group in
            (group, group.tasks.compactMap { pin in tasksByID[pin.taskId].flatMap { joined.contains($0.id) && live($0) ? $0 : nil } })
        }.filter { !$0.1.isEmpty }
        // A shared folder may hold a task the person reads but never joined.
        let inFolders = Set(filed.filter { $0.kind == "task" && tasksByID[$0.id].map(live) == true }.map(\.id))
        // Unread as §1.8 counts it, whatever the row's look: the person's
        // membership for a task, their own conversation for a bot.
        let recent = pins.map { Recent.order(memberships, tasks: tasksByID, pinned: $0.pinned.union(inFolders), returned: returned.merging(brought) { max($0, $1) }) } ?? memberships.compactMap { tasksByID[$0.taskId] }
        let tasks = recent.filter(live)
        let allBots = (desktop.bots ?? []).filter { !$0.isArchived }
        let bots = allBots.filter { !filed.contains(FolderItemRef(kind: "bot", id: $0.id)) }
        let botsByID = Dictionary(allBots.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        func collect(_ agent: AgentWire.Agent) {
            for child in agent.subtasks ?? [] {
                if let workspaceId = child.workspaceId { descendants.insert(workspaceId) }
                collect(child)
            }
        }
        for owner in allBots + tasks + groups.flatMap(\.1) + inFolders.compactMap({ tasksByID[$0] }) { if let agent = owner.agent { collect(agent) } }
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
                label: label ?? agent.title ?? "Untitled", mark: owner.map { ownerMark(kind: kind ?? "", $0, profile: desktop.profile, users: users) } ?? .none,
                status: muted ? .none : status(agent), unread: !muted && (agent.unread != nil || (kind == "task" && owner.map { unreadTasks.contains($0.id) } == true)),
                isHappy: owner?.systemKey == "chief_of_staff", agentId: agent.id, workspaceId: agent.workspaceId, targetKind: kind)
            row.targetId = owner?.id
            // The Chief of Staff never, whatever an older server says.
            row.canArchive = owner?.systemKey != "chief_of_staff" && owner?.canArchive == true
            row.activityTime = agent.activityAt.map(Rows.minute)
            row.muted = muted
            row.isSubtask = subtask
            if kind == "bot", let owner {
                row.editable = owner.editable == true
                row.canRename = owner.canRename == true
            }
            if kind == "task" { row.isDraft = owner?.draft == true }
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
        // Desktop's first group: Activity and Artifacts, then Plugins and
        // Pipelines, and the person's chats and vaults where they are shown
        // (`SurfaceKinds`). Documents, todo lists and calendars are
        // artifacts, under Artifacts. Every bot, the Chief of Staff among
        // them, is the person's own conversation, listed with the bots.
        // The person's inbox (§12), over the Feed: bold while something is unread.
        if desktop.inboxOn {
            let unread = desktop.inboxUnread ?? 0
            var row = Row(id: "direct:inbox", nodeId: "direct:inbox", kind: .space, label: "Inbox", mark: .glyph("file-tray-outline"), unread: unread > 0, targetKind: "inbox")
            row.count = unread > 0 ? unread : nil
            rows.append(row)
        }
        if let feed {
            // Bold while something is unread, with how many beside it.
            var row = Row(id: "direct:feed", nodeId: "direct:feed", kind: .space, label: "Activity", mark: .glyph("feed"), unread: feed.unread > 0, targetKind: "feed")
            row.count = feed.unread > 0 ? feed.unread : nil
            rows.append(row)
        }
        rows.append(Row(id: "direct:artifacts", nodeId: "direct:artifacts", kind: .space, label: "Artifacts", mark: .glyph("doc"), targetKind: "artifacts"))
        if plugins {
            rows.append(Row(id: "direct:plugins", nodeId: "direct:plugins", kind: .space, label: "Plugins", mark: .glyph("plugin"), targetKind: "plugins"))
        }
        if pipelines {
            rows.append(Row(id: "direct:pipelines", nodeId: "direct:pipelines", kind: .space, label: "Pipelines", mark: .glyph("pipeline"), targetKind: "pipelines"))
        }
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
        // On a server with trees (§1.11), one card of folders that nest,
        // each with its disclosure, its subfolders and then its items under
        // it, at the very top, over everything (Steve, 2026-12-17): taken
        // there once made, since they need what the sections above them
        // read. Else each folder a heading over its card, here.
        var messaging = messaging
        let treeOn = desktop.folderTreeOn
        var folderBlock = rows.count..<rows.count
        if let folders {
            let channels = Dictionary(messaging.filter { $0.targetKind == MessagingRows.channelKind && $0.targetId != nil }.map { ($0.targetId!, $0) }, uniquingKeysWith: { first, _ in first })
            messaging.removeAll { row in row.targetId.map { filed.contains(FolderItemRef(kind: "channel", id: $0)) } == true && row.targetKind == MessagingRows.channelKind }
            let blockStart = rows.count
            heading("direct:folders", "Folders", add: .folder)
            /// The item's rows, under `folder` at `depth`: whether it is
            /// unread and its mentions, or nil for one not shown.
            func itemRows(_ item: Folder.Item, in folder: Folder, depth: Int) -> (unread: Bool, mentions: Int)? {
                let at = rows.count
                switch item.kind {
                case "task":
                    guard let task = tasksByID[item.id], live(task), let agent = task.agent else { return nil }
                    agentRow(agent, depth: 0, label: task.name, owner: task, kind: "task")
                    if rows.indices.contains(at) {
                        mention(at, taskMentions[task.id] ?? 0)
                        rows[at].mentionAt = taskMentionAt[task.id]
                    }
                case "bot":
                    guard let bot = botsByID[item.id] else { return nil }
                    botRow(bot)
                    if rows.indices.contains(at), let agentId = rows[at].agentId {
                        mention(at, reads[agentId]?.mentions ?? 0)
                        rows[at].mentionAt = readMentionAt(agentId)
                    }
                case "channel":
                    if let channel = channels[item.id] {
                        rows.append(channel)
                    } else if let channel = extras.channels[item.id], channel.archivedAt == nil {
                        // A public channel the person isn't in: it opens as a preview, to join.
                        var row = Row(id: MessagingRows.rowId(channel.id), nodeId: channel.id, kind: .space, label: channel.name ?? "", mark: .glyph("hash"),
                                      targetKind: MessagingRows.channelKind)
                        row.targetId = channel.id
                        rows.append(row)
                    } else { return nil }
                case "automaton":
                    guard let automaton = extras.automata?[item.id], !automaton.archived else { return nil }
                    // Its own agent's conversation is where people talk to it.
                    var row = Row(id: "automaton:\(automaton.id)", nodeId: "automaton:\(automaton.id)", kind: .space, label: automaton.name,
                                  mark: automaton.avatar.map { .image(path: "/v0/automata/\(AgentClient.escape(automaton.id))/avatar", thumbhash: $0.thumbhash) } ?? .placeholder(seed: automaton.id),
                                  status: automaton.replyPending ? .working : .none, unread: automaton.unread(reads[automaton.agentId]),
                                  agentId: automaton.agentId, targetKind: "automaton")
                    row.targetId = automaton.id
                    rows.append(row)
                    if let read = reads[automaton.agentId], read.mentions > 0 {
                        mention(at, read.mentions)
                        rows[at].mentionAt = readMentionAt(automaton.agentId)
                    }
                case "space":
                    guard let title = extras.spaces[item.id], !title.isEmpty else { return nil }
                    // Opened as its published edition, as a shared link opens it.
                    var row = Row(id: "space:\(item.id)", nodeId: "space:\(item.id)", kind: .space, label: title, mark: .glyph("layers"), targetKind: "space")
                    row.targetId = item.id
                    rows.append(row)
                default:
                    // A kind this phone doesn't know keeps its place.
                    return nil
                }
                guard rows.indices.contains(at) else { return nil }
                let itemRow = rows[at]
                let isUnread: Bool
                switch item.kind {
                case "task": isUnread = unreadTasks.contains(item.id) || itemRow.mentions > 0
                case "bot": isUnread = !itemRow.muted && (botsByID[item.id]?.agent?.unread != nil || itemRow.mentions > 0)
                default: isUnread = itemRow.unread || itemRow.badge != .none
                }
                for index in at..<rows.count {
                    // One item may be in several folders: each row its own.
                    rows[index].id = "folder:\(folder.id):\(rows[index].id)"
                    rows[index].folderId = folder.id
                    rows[index].depth += depth
                    rows[index].inFolderTree = treeOn
                }
                return (isUnread, itemRow.mentions)
            }
            /// What is unread under a folder, each item once (§1.11).
            func badge(_ counted: [FolderItemRef: (unread: Bool, mentions: Int)]) -> (unread: Int, mentions: Int) {
                (counted.values.filter(\.unread).count, counted.values.reduce(0) { $0 + $1.mentions })
            }
            if treeOn {
                let children = Folders.children(folders)
                func walk(_ folder: Folder, depth: Int) -> [FolderItemRef: (unread: Bool, mentions: Int)] {
                    let headAt = rows.count
                    var head = Row(id: "folder:\(folder.id)", nodeId: "folder:\(folder.id)", kind: .space, depth: depth, label: folder.name, mark: folderMark(folder),
                                   collapsed: folder.collapsed, targetKind: "folder")
                    head.targetId = folder.id
                    head.folderId = folder.id
                    head.folderParentId = folder.parentId
                    head.shared = folder.audience.isShared
                    head.inFolderTree = true
                    rows.append(head)
                    var counted: [FolderItemRef: (unread: Bool, mentions: Int)] = [:]
                    for child in children[folder.id] ?? [] {
                        counted.merge(walk(child, depth: depth + 1)) { first, _ in first }
                    }
                    for item in folder.items {
                        if let shown = itemRows(item, in: folder, depth: depth + 1) { counted[item.ref] = counted[item.ref] ?? shown }
                    }
                    let (unread, mentions) = badge(counted)
                    rows[headAt].mentions = mentions
                    // Folded, it says what is unread anywhere under it.
                    if folder.collapsed { rows[headAt].badge = mentions > 0 ? .mentions(mentions) : unread > 0 ? .count(unread, mentions: false) : .none }
                    return counted
                }
                for root in children[nil] ?? [] { _ = walk(root, depth: 0) }
            } else {
                for folder in folders {
                    let headingAt = rows.count
                    var head = Row(id: "folder:\(folder.id)", nodeId: "folder:\(folder.id)", kind: .section, label: folder.name, mark: folderMark(folder),
                                   collapsed: folder.collapsed, targetKind: "folder")
                    head.targetId = folder.id
                    head.folderId = folder.id
                    head.add = .folderItems
                    head.shared = folder.audience.isShared
                    rows.append(head)
                    var counted: [FolderItemRef: (unread: Bool, mentions: Int)] = [:]
                    for item in folder.items {
                        if let shown = itemRows(item, in: folder, depth: 0) { counted[item.ref] = counted[item.ref] ?? shown }
                    }
                    let (unread, mentions) = badge(counted)
                    rows[headingAt].mentions = mentions
                    // Folded, it says what is unread in it: its mentions of the
                    // person first, else how many of its items are unread.
                    if folder.collapsed { rows[headingAt].badge = mentions > 0 ? .mentions(mentions) : unread > 0 ? .count(unread, mentions: false) : .none }
                }
            }
            folderBlock = blockStart..<rows.count
        }
        rows += messaging
        heading("direct:bots", "Bots", add: .bot)
        for bot in bots {
            let at = rows.count
            botRow(bot)
            if rows.indices.contains(at), let agentId = rows[at].agentId, let read = reads[agentId] {
                mention(at, read.mentions)
                rows[at].mentionAt = readMentionAt(agentId)
            }
        }
        // After all bots (and their sessions), before any pinned tasks.
        if !openedSpaces.isEmpty {
            rows += Drawer.openedSection(openedSpaces.map(\.row))
        }
        if desktop.tasks != nil {
            // Each group a card of its own under its heading, after the bots.
            for (group, members) in groups {
                var heading = Row(id: "pin-group:\(group.id)", nodeId: "pin-group:\(group.id)", kind: .section, label: group.name, mark: groupMark(group),
                                  collapsed: group.collapsed, targetKind: "pinGroup")
                heading.targetId = group.id
                heading.pinGroupId = group.id
                rows.append(heading)
                for task in members {
                    guard let agent = task.agent else { continue }
                    let at = rows.count
                    agentRow(agent, depth: 0, label: task.name, owner: task, kind: "task")
                    for index in at..<rows.count { rows[index].pinGroupId = group.id }
                    if rows.indices.contains(at) { rows[at].pinnable = true }
                }
            }
            heading("direct:tasks", "Tasks", add: .task)
            for task in tasks {
                guard let agent = task.agent else { continue }
                let at = rows.count
                agentRow(agent, depth: 0, label: task.name, owner: task, kind: "task")
                if pins != nil, folders == nil, rows.indices.contains(at) { rows[at].pinnable = true }
                if folders != nil, rows.indices.contains(at) {
                    mention(at, taskMentions[task.id] ?? 0)
                    rows[at].mentionAt = taskMentionAt[task.id]
                }
            }
        }
        if !DesktopSettingKeys.projectsHidden(settings) {
            let projects = desktop.projects.filter { $0.status != "archived" && $0.status != "archiving" }.sorted { ($0.orderKey, $0.id) < ($1.orderKey, $1.id) }
            // The phone makes no projects: a title over them, no "+", and
            // nothing at all while there are none.
            if !projects.isEmpty { heading("direct:projects", "Projects", add: nil) }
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
        // Nested folders fold row by row, so nothing after them hides with
        // one; headings would fold what follows them up to the next.
        if treeOn, !folderBlock.isEmpty {
            let block = Array(rows[folderBlock])
            rows.removeSubrange(folderBlock)
            rows.insert(contentsOf: block, at: 0)
        }
        return rows
    }

    /// A folder's icon as its heading wears it: its picture, its glyph, or
    /// the folder (people, when it is shared).
    public static func folderMark(_ folder: Folder) -> Row.Mark {
        switch folder.icon {
        // A shared root without an icon of its own: the people it is
        // shared with. A subfolder is its tree's, a folder.
        case nil where folder.audience.isShared && folder.parentId == nil: .glyph("people-outline")
        case .glyph(let name): .glyph(pinGlyphPrefix + name)
        case .emoji(let value): .emoji(value)
        case .image(let digest, _, let thumbhash): .image(path: "/v0/folders/\(AgentClient.escape(folder.id))/image", thumbhash: thumbhash ?? digest)
        case nil: .glyph(pinGlyphPrefix)
        }
    }

    /// A group's icon as its heading wears it: its picture, its glyph, or
    /// the folder.
    static func groupMark(_ group: PinGroup) -> Row.Mark {
        switch group.icon {
        case .glyph(let name): .glyph(pinGlyphPrefix + name)
        case .image(let digest, _, let thumbhash):
            // Its path stays as its picture changes: the hash tells them apart.
            .image(path: "/v0/task-pin-groups/\(AgentClient.escape(group.id))/image", thumbhash: thumbhash ?? digest)
        // Pin groups know no emoji (§1.11 projects one as none).
        case .emoji, nil: .glyph(pinGlyphPrefix)
        }
    }

    /// A group glyph's mark name: this, then the name the server keeps.
    public static let pinGlyphPrefix = "pin-group:"

    /// Each Recent task's agent, with the time the one above it is ordered
    /// by (nil for the top one): an agent whose activity passes that moves
    /// up. Empty without pins, where Recent isn't ordered by activity.
    static func recentAgents(_ desktop: DesktopSnapshot, returned: [String: Double]) -> [String: Double?] {
        let tasks = Dictionary((desktop.tasks ?? []).map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        // What leaves Recent as `make` takes it out: a folder's tasks, else the pinned.
        let pinned: Set<String>
        if desktop.foldersOn {
            pinned = Set((desktop.folders ?? []).flatMap(\.items).filter { $0.kind == "task" && tasks[$0.id] != nil }.map(\.id))
        } else {
            guard let pins = desktop.taskPins else { return [:] }
            pinned = pins.pinned
        }
        let ranked = Recent.ranked(desktop.taskMemberships ?? [], tasks: tasks, pinned: pinned, returned: returned).filter { !$0.task.isArchived }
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
        return joined.map { surface, _ in
            var row = Row(id: "surface:\(surface.id)", nodeId: "surface:\(surface.id)", kind: .space,
                label: surface.name, mark: .glyph(Rows.surfaceGlyph(surface.type, access: surface.access, policyVault: surface.policyVault)), agentId: surface.chatAgentId, targetKind: "surface")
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

        init(_ agent: AgentWire.Agent) {
            status = Rows.activity(agent)
            unread = agent.unread != nil
            title = agent.title
            minute = agent.activityAt.map(Rows.minute)
            archived = agent.isArchived
        }
    }

    /// `row`, an agent's as `make` drew it, drawn again for `agent` as it
    /// is now: what `Drawn` names, the rest as it was.
    /// `unreadTask`: the person's membership of the row's task says unread (§1.8).
    static func redraw(_ row: inout Row, for agent: AgentWire.Agent, unreadTask: Bool = false) {
        row.status = row.muted ? .none : Rows.activity(agent)
        row.unread = !row.muted && (agent.unread != nil || unreadTask)
        if row.kind == .session { row.label = agent.title ?? "Untitled" }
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

    /// A bot's or task's face, as its home row wears it: a bot's picture, a
    /// team task's author, the Chief of Staff's own picture where its
    /// computer serves none, else the placeholder its ID picks.
    static func ownerMark(kind: String, _ owner: DesktopSnapshot.Owner, profile: DesktopSnapshot.Profile?, users: [String: TeamUser]) -> Row.Mark {
        if kind == "bot", let avatar = owner.avatar {
            return .image(path: "/v0/bots/\(AgentClient.escape(owner.id))/avatar", thumbhash: avatar.thumbhash)
        }
        if kind == "task", let author = authorMark(owner, profile: profile, users: users) { return author }
        return owner.systemKey == "chief_of_staff" ? .happy : .placeholder(seed: owner.id)
    }

    /// The row a chat's profile speaks for, as home lists it: its space's
    /// row, else its conversation's.
    public static func row(agentId: String, spaceId: String?, in rows: [Row]) -> Row? {
        spaceId.flatMap { id in rows.first { $0.spaceId == id && $0.kind == .space } }
            ?? rows.first { $0.agentId == agentId && ($0.kind == .space || $0.kind == .session) }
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
    public static func unjoinedTasks(_ desktop: DesktopSnapshot) -> [Row] {
        let joined = Set((desktop.taskMemberships ?? []).map(\.taskId))
        return (desktop.tasks ?? []).compactMap { task in
            guard !joined.contains(task.id), !task.isArchived, let agent = task.agent, !agent.isArchived else { return nil }
            var row = Row(id: "unjoined:\(task.id)", nodeId: "unjoined:\(task.id)", kind: .space, label: task.name ?? agent.title ?? "",
                          agentId: agent.id, workspaceId: agent.workspaceId, targetKind: "task")
            row.targetId = task.id
            row.activityTime = agent.activityAt
            return row
        }
    }
}
