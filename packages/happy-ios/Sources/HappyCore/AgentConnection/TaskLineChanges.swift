import Foundation

/// A Happy Cloud server's line counts: its tasks' checkouts
/// (`GET /v0/tasks/repositories`), summed as desktop's rows sum them
/// (taskRepositories.ts). A task's row counts every checkout of its tree,
/// subtasks' included; a subtask's row only its own. A failed checkout, or
/// one Git hasn't looked at yet, counts nothing; nothing changed is none.
public struct TaskLineChanges: Decodable, Equatable, Sendable {
    public var tasks: [String: GitLineChanges] = [:]
    public var agents: [String: GitLineChanges] = [:]

    /// What the server says when they may have changed.
    public static let events: Set<String> = ["checkout.updated", "checkout.deleted", "repository.updated"]

    public init() {}

    public init(from decoder: Decoder) throws {
        struct Changes: Decodable { var insertions: Int; var deletions: Int }
        struct Checkout: Decodable { var agentId: String?; var status: String?; var changes: Changes? }
        struct Repository: Decodable { var checkouts: [Lossy<Checkout>] }
        struct Listed: Decodable { var taskId: String; var repositories: [Lossy<Repository>] }
        struct Response: Decodable { var tasks: [Lossy<Listed>] }
        var tasks: [String: (Int, Int)] = [:], agents: [String: (Int, Int)] = [:]
        for listed in try Response(from: decoder).tasks.compactMap(\.value) {
            for checkout in listed.repositories.compactMap(\.value).flatMap({ $0.checkouts.compactMap(\.value) }) {
                guard checkout.status != "failed", let changes = checkout.changes else { continue }
                tasks[listed.taskId, default: (0, 0)].0 += max(0, changes.insertions)
                tasks[listed.taskId, default: (0, 0)].1 += max(0, changes.deletions)
                guard let agentId = checkout.agentId else { continue }
                agents[agentId, default: (0, 0)].0 += max(0, changes.insertions)
                agents[agentId, default: (0, 0)].1 += max(0, changes.deletions)
            }
        }
        func shown(_ sums: [String: (Int, Int)]) -> [String: GitLineChanges] {
            sums.filter { $0.value.0 > 0 || $0.value.1 > 0 }.mapValues { GitLineChanges(approximate: false, insertions: $0.0, deletions: $0.1) }
        }
        self.tasks = shown(tasks)
        self.agents = shown(agents)
    }

    /// A task's row or a subtask's; nil for any other.
    public func changes(for row: Row) -> GitLineChanges? {
        if row.isSubtask { return row.agentId.flatMap { agents[$0] } }
        return row.targetKind == "task" ? row.targetId.flatMap { tasks[$0] } : nil
    }
}
