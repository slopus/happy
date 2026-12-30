import Foundation
import HappyWire

/// A task's events laid over the bootstrap the phone holds, as
/// `AgentUpdate` lays an agent's: `task.created` carries the whole task and
/// `task.joined` the person's membership, so a new task is on home as soon
/// as both came, where reading the whole bootstrap again for them took as
/// long as the bootstrap does to come (a megabyte, ten seconds on a poor
/// network). What can't be applied here is read again.
enum HomeEvent {
    enum Outcome: Equatable {
        case applied
        /// Nothing home holds or draws changed.
        case unchanged
        /// Read the bootstrap again.
        case reread
    }

    /// The events `apply` takes; others go on marking home stale.
    static let types: Set<String> = ["task.created", "task.updated", "task.removed", "task.deleted", "task.joined", "task.reordered", "task.left", "task.membership.updated", "agent.created"]

    /// What of a task `task.updated` may change for it to be applied here.
    static let ownFields: Set<String> = ["name", "shortName", "status", "archivedAt", "archivingAt", "updatedAt", "version", "draft", "private", "selfDestructAt", "avatar", "about", "sharedWith"]

    /// These edits cannot bring an unlisted task into the layout. A new
    /// membership, archive transition or permission change still can.
    static let presentationFields: Set<String> = ["name", "shortName", "updatedAt", "version", "avatar", "about"]

    static func apply(_ event: JSONValue, to desktop: inout DesktopSnapshot) -> Outcome {
        guard let type = event["type"]?.stringValue else { return .reread }
        let payload = event["payload"] ?? .null
        if type == "agent.created" { return created(payload["agent"] ?? .null, in: desktop) }
        // A daemon without tasks sends none of these.
        guard var tasks = desktop.tasks else { return .reread }
        var memberships = desktop.taskMemberships ?? []
        switch type {
        case "task.created":
            guard var task = decode(DesktopSnapshot.Owner.self, payload["task"]) else { return .reread }
            // Left out of the event, which every member gets: what the daemon
            // last said of a task held already (a draft is announced again as
            // its first message publishes it), else its rules as far as the
            // phone can tell them. The person's own task is theirs to archive,
            // rename and picture; a team's owner's own right to archive it,
            // and whether another member's may be edited, are left to the
            // next read.
            let index = tasks.firstIndex { $0.id == task.id }
            let held = index.map { tasks[$0] }
            let me = desktop.profile?.userId
            let mine = me == nil || task.ownerUserId == me
            task.canArchive = task.canArchive ?? held?.canArchive ?? mine
            task.canEdit = task.canEdit ?? held?.canEdit ?? (mine ? true : nil)
            if let index { tasks[index] = task } else { tasks.append(task) }
        case "task.updated":
            guard let id = payload["taskId"]?.stringValue, let changes = payload["changes"]?.objectValue,
                  changes.keys.allSatisfy(ownFields.contains) else { return .reread }
            guard let index = tasks.firstIndex(where: { $0.id == id }) else {
                return desktop.sidebarOnly && changes.keys.allSatisfy(presentationFields.contains) ? .unchanged : .reread
            }
            if let name = changes["name"] {
                guard let name = name.stringValue else { return .reread }
                tasks[index].name = name
            }
            if let status = changes["status"] {
                guard let status = status.stringValue else { return .reread }
                tasks[index].status = status
            }
            // Happy Cloud's archive cleanup: begun (a time), then over (null).
            if let archivingAt = changes["archivingAt"] {
                if archivingAt == .null { tasks[index].archivingAt = nil } else {
                    guard let at = archivingAt.numberValue else { return .reread }
                    tasks[index].archivingAt = at
                }
            }
            // A draft's first message published it.
            if let draft = changes["draft"] {
                guard let draft = draft.boolValue else { return .reread }
                tasks[index].draft = draft
            }
            // Made private, by its owner or its agent: never back.
            if let isPrivate = changes["private"] {
                guard let isPrivate = isPrivate.boolValue else { return .reread }
                tasks[index].isPrivate = isPrivate
            }
            // Its owner shared it with someone, or took that back.
            if let sharedWith = changes["sharedWith"] {
                guard let people = sharedWith.arrayValue else { return .reread }
                tasks[index].sharedWith = people.compactMap(\.stringValue)
            }
            // It took content: a document, a todo list, or a kind newer than this app.
            if let about = AgentWire.About(of: .object(changes)) { tasks[index].about = about }
            // Its own icon, set or taken away (`capabilities.entityAvatars`).
            if let avatar = changes["avatar"] {
                if avatar == .null { tasks[index].avatar = nil } else {
                    guard let avatar = decode(AgentWire.Avatar.self, avatar) else { return .reread }
                    tasks[index].avatar = avatar
                }
            }
            if let at = changes["selfDestructAt"] {
                if at == .null { tasks[index].selfDestructAt = nil } else {
                    guard let at = at.numberValue else { return .reread }
                    tasks[index].selfDestructAt = at
                }
            }
        case "task.removed", "task.deleted":
            // `task.deleted`: a private task deleted for good, by its owner
            // or its timer, told to the owner alone.
            guard let id = payload["taskId"]?.stringValue else { return .reread }
            tasks.removeAll { $0.id == id }
            memberships.removeAll { $0.taskId == id }
        case "task.left":
            guard let id = payload["membership"]?["taskId"]?.stringValue else { return .reread }
            memberships.removeAll { $0.taskId == id }
            // Someone's private document no longer shared with the person is out of their reach.
            let me = desktop.profile?.userId
            tasks.removeAll { $0.id == id && $0.isPrivate == true && $0.ownerUserId != nil && me != nil && $0.ownerUserId != me }
        case "task.joined", "task.reordered", "task.membership.updated":
            guard let membership = decode(DesktopSnapshot.Membership.self, payload["membership"]), let key = membership.orderKey else { return .reread }
            // The sidebar can gain an existing, previously unlisted task
            // through a mention. Its membership alone can't draw its row.
            if desktop.sidebarOnly, !tasks.contains(where: { $0.id == membership.taskId }) { return .reread }
            memberships.removeAll { $0.taskId == membership.taskId }
            // The person's list is in its order keys' order.
            let index = memberships.firstIndex { ($0.orderKey ?? "") > key } ?? memberships.endIndex
            memberships.insert(membership, at: index)
        default:
            return .reread
        }
        desktop.tasks = tasks
        desktop.taskMemberships = memberships
        return .applied
    }

    /// A task's or bot's agent comes whole in its owner's event, and one in
    /// a workspace home doesn't list draws nothing; one in a project or a
    /// listed workspace, or under another agent, takes a place in an order
    /// the event doesn't carry, so home is read again. A workspaceless
    /// server's root agent (no `workspaceId`) is its bot's or task's, whose
    /// own event places it.
    private static func created(_ agent: JSONValue, in desktop: DesktopSnapshot) -> Outcome {
        guard let id = agent["id"]?.stringValue else { return .reread }
        let owners = (desktop.bots ?? []) + (desktop.tasks ?? [])
        if owners.contains(where: { $0.agent?.id == id }) { return .unchanged }
        if agent["parentAgentId"]?.stringValue != nil { return .reread }
        guard let workspaceId = agent["workspaceId"]?.stringValue else { return agent["rootAgentId"]?.stringValue != nil ? .unchanged : .reread }
        let listed = desktop.projects.contains { $0.id == workspaceId } || desktop.workspaces.contains { $0.id == workspaceId }
        return listed ? .reread : .unchanged
    }

    private static func decode<T: Decodable>(_ type: T.Type, _ value: JSONValue?) -> T? {
        guard let value, let data = try? JSONEncoder().encode(value) else { return nil }
        return try? JSONDecoder().decode(T.self, from: data)
    }
}
