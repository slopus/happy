import Foundation

/// Home's tasks: the person's joined tasks, the most recent first, as the
/// server orders them: by `max(agent.lastActivityAt, membership.returnedAt
/// ?? 0)`, then by ID. `raised` is what this phone put on top that the
/// server may not have said yet (a task opened here and being joined).
public enum Recent {
    public static func order(_ memberships: [DesktopSnapshot.Membership], tasks: [String: DesktopSnapshot.Owner], raised: [String: Double] = [:]) -> [DesktopSnapshot.Owner] {
        ranked(memberships, tasks: tasks, raised: raised).map(\.task)
    }

    /// `order`, each task with the time it is ordered by.
    static func ranked(_ memberships: [DesktopSnapshot.Membership], tasks: [String: DesktopSnapshot.Owner], raised: [String: Double] = [:]) -> [(task: DesktopSnapshot.Owner, at: Double)] {
        var listed: [(task: DesktopSnapshot.Owner, at: Double)] = []
        var seen = Set<String>()
        for membership in memberships where seen.insert(membership.taskId).inserted {
            guard let task = tasks[membership.taskId] else { continue }
            let at = max(task.agent?.lastActivityAt ?? 0, membership.returnedAt ?? 0, raised[membership.taskId] ?? 0)
            listed.append((task, at))
        }
        return listed.sorted { $0.at != $1.at ? $0.at > $1.at : $0.task.id < $1.task.id }
    }
}
