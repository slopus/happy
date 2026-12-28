import Foundation
import HappyWire

/// A link may point outside the current layout. Ask only for its owning
/// task, including the caller's membership and the archive rules. Neither
/// read by itself joins a task or restores it.
struct LinkedTask: Decodable, Sendable {
    let task: DesktopSnapshot.Owner
    let membership: DesktopSnapshot.Membership?

    static func read(_ agentId: String, client: AgentClient) async throws -> LinkedTask? {
        struct Agent: Decodable { let taskId: String? }
        let owner = try await client.decode(Agent.self, "GET", "/v0/agents/\(AgentClient.escape(agentId))")
        guard let id = owner.taskId, !id.isEmpty else { return nil }
        let result = try await client.decode(Self.self, "GET", "/v0/tasks/\(AgentClient.escape(id))")
        guard result.task.id == id, result.membership.map({ $0.taskId == id }) ?? true else { throw AgentClientError.invalidResponse }
        return result
    }
}

/// What opening a task's conversation, or one of its subtasks', does for
/// the person (Kirill: never stuck outside a task they opened). From a
/// link, search, the Feed, a notification or a row, it just works: a task
/// they left joins them again, an archived one they may restore is
/// unarchived and joins them, and only one they may not restore reads
/// as archived. A subtask's task is the one joined or brought back.
public struct TaskAccess: Equatable, Sendable {
    public enum State: Equatable, Sendable {
        /// They are in it and it is live: nothing to do.
        case member
        /// Live, and they left it or never joined: `POST /v0/tasks/:id/join`.
        case join
        /// Archived and theirs to restore (`canArchive`): unarchive, then join.
        case restore
        /// Its agent is cleaning up before the archive. Unarchive is asked
        /// anyway (a server that restores one then does), and again once
        /// it reports archived or active.
        case archiving
        /// Archived, and only its owner or a team owner may bring it back.
        case locked
    }

    public var taskId: String
    public var state: State
    /// Its owner or a team owner reads it (`canArchive`): theirs to bring back.
    public var mayRestore: Bool
    /// A join or restore already queued, including from another screen.
    public internal(set) var pendingID: String?

    /// Decide once per opening, including for a member. A later leave isn't
    /// a new opening. An archive in progress gets one more decision when it ends.
    public func opens(after previous: TaskAccess?) -> Bool {
        previous?.taskId != taskId || (previous?.state == .archiving && state != .archiving && pendingID == nil)
    }

    public init(taskId: String, state: State, mayRestore: Bool = false) {
        self.taskId = taskId
        self.state = state
        self.mayRestore = mayRestore
    }

    /// Whether the person may write to it now.
    public var writable: Bool { state != .archiving && state != .locked }

    /// The task `agentId` speaks for, its own agent's or a subtask's, as
    /// `desktop` holds it, with `bringing` (task IDs this phone is joining
    /// or restoring, not yet heard back) counted as done, unless it is
    /// still being archived. Nil for a conversation that is no task's.
    static func of(agentId: String, in desktop: DesktopSnapshot, bringing: Set<String> = []) -> TaskAccess? {
        func holds(_ agent: AgentWire.Agent) -> Bool {
            agent.id == agentId || (agent.subtasks ?? []).contains(where: holds)
        }
        guard let task = (desktop.tasks ?? []).first(where: { $0.agent.map(holds) == true }) else { return nil }
        let mayRestore = task.canArchive == true
        let archiving = task.isArchiving
        let archived = task.status == "archived" || task.agent?.archivedAt != nil
        let joined = (desktop.taskMemberships ?? []).contains { $0.taskId == task.id }
        // Still cleaning up, it takes nothing, whatever was asked here.
        let state: State = if archiving {
            .archiving
        } else if bringing.contains(task.id) {
            .member
        } else if archived {
            mayRestore ? .restore : .locked
        } else {
            joined ? .member : .join
        }
        return TaskAccess(taskId: task.id, state: state, mayRestore: mayRestore)
    }
}
