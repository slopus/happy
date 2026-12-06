import Foundation

/// Moving a bot, a task or a pin group in home's list (`SidebarRows`), as
/// desktop's sidebar moves them (`botReorder`, `taskReorder`): a bot among
/// the bots, each with the subtasks nested under it. Nothing else moves and
/// nothing leaves its section. The computer hears a move as the row it now
/// follows, nil for first (`POST /v0/bots/:id/reorder`,
/// `POST /v0/tasks/:id/reorder`).
///
/// On a server with pins (`TaskPins`), Recent goes by activity and its
/// tasks stay put; a pinned task moves among the pinned ones, into any
/// group (`pin`: after the task it now follows in its group, nil for
/// first), and a group moves among the groups with its tasks (`pinGroup`).
public enum SidebarReorder {
    /// One move: the bot or task (`kind`), its ID, and the one of its kind
    /// it now follows, nil for first; a pinned task's (`pin`) also the
    /// group it is now in.
    public struct Move: Equatable, Sendable {
        public var kind: String
        public var id: String
        public var afterId: String?
        public var groupId: String?

        public init(kind: String, id: String, afterId: String?, groupId: String? = nil) {
            self.kind = kind
            self.id = id
            self.afterId = afterId
            self.groupId = groupId
        }
    }

    /// What a row moves as: `bot`, `task` (the person's own order, on a
    /// server without pins), `pin` (a pinned task) or `pinGroup` (a
    /// group's heading); nil for a row that stays.
    public static func moveKind(_ row: Row) -> String? {
        if row.kind == .section { return row.targetKind == "pinGroup" && row.targetId != nil ? "pinGroup" : nil }
        guard row.kind == .space, row.depth == 0, row.targetId != nil else { return nil }
        switch row.targetKind {
        case "bot": return "bot"
        case "task": return row.pinGroupId != nil ? "pin" : row.pinnable ? nil : "task"
        default: return nil
        }
    }

    /// A bot's or task's own row: what swipes to Archive.
    public static func archivable(_ row: Row) -> Bool {
        row.kind == .space && row.depth == 0 && row.targetId != nil && (row.targetKind == "bot" || row.targetKind == "task")
    }

    /// Whether a finger may carry `row`: a bot's or task's own row, or a group's heading.
    public static func movable(_ row: Row) -> Bool { moveKind(row) != nil }

    /// The rows of the family `rows[index]` is one of: each peer's row with
    /// what nests under it, in order. Nil for a row nothing may move. A
    /// group's heading carries its tasks; among pinned tasks each group's
    /// heading is a peer too, which marks where one group ends.
    public static func family(_ rows: [Row], at index: Int) -> [Range<Int>]? {
        guard rows.indices.contains(index), let kind = moveKind(rows[index]) else { return nil }
        switch kind {
        case "pinGroup": return groups(rows, around: index)
        case "pin": return pinned(rows, around: index)
        default: break
        }
        func peer(_ row: Row) -> Bool { moveKind(row) == kind }
        var start = index
        var probe = index - 1
        while probe >= 0 {
            if rows[probe].depth > 0 { probe -= 1; continue }
            guard peer(rows[probe]) else { break }
            start = probe
            probe -= 1
        }
        var units: [Range<Int>] = []
        var at = start
        while at < rows.count, peer(rows[at]) {
            var end = at + 1
            while end < rows.count, rows[end].depth > 0 { end += 1 }
            units.append(at..<end)
            at = end
        }
        return units
    }

    /// The run of groups `index` is in: each heading with its tasks.
    private static func groups(_ rows: [Row], around index: Int) -> [Range<Int>] {
        var start = index
        while start > 0, inGroups(rows[start - 1]) { start -= 1 }
        while start < rows.count, moveKind(rows[start]) != "pinGroup" { start += 1 }
        var units: [Range<Int>] = []
        var at = start
        while at < rows.count, moveKind(rows[at]) == "pinGroup" {
            var end = at + 1
            while end < rows.count, moveKind(rows[end]) != "pinGroup", inGroups(rows[end]) { end += 1 }
            units.append(at..<end)
            at = end
        }
        return units
    }

    /// The run of groups `index` is in, as its headings and its tasks
    /// (each with what nests under it), in order.
    private static func pinned(_ rows: [Row], around index: Int) -> [Range<Int>] {
        var units: [Range<Int>] = []
        for group in groups(rows, around: index) {
            units.append(group.lowerBound..<group.lowerBound + 1)
            var at = group.lowerBound + 1
            while at < group.upperBound {
                var end = at + 1
                while end < group.upperBound, rows[end].depth > 0 { end += 1 }
                units.append(at..<end)
                at = end
            }
        }
        return units
    }

    /// A group's heading, or a row in a group.
    private static func inGroups(_ row: Row) -> Bool {
        row.kind != .separator && row.pinGroupId != nil
    }

    /// Where the bot, task or group `kind`/`id` heads its row, if `rows` has it.
    public static func index(_ rows: [Row], kind: String, id: String) -> Int? {
        rows.firstIndex { moveKind($0) == kind && $0.targetId == id }
    }

    /// `rows` with `move` made: the row and what nests under it set down
    /// after the row of its kind it now follows, or first among them (a
    /// pinned task: first in its group). A move whose row, or the row it
    /// follows, isn't there changes nothing.
    public static func moved(_ rows: [Row], _ move: Move) -> [Row] {
        guard let from = index(rows, kind: move.kind, id: move.id), let units = family(rows, at: from),
              let unit = units.first(where: { $0.lowerBound == from }) else { return rows }
        let rest = units.filter { $0 != unit }
        let at: Int
        if move.kind == "pin" {
            guard let groupId = move.groupId else { return rows }
            if let afterId = move.afterId {
                guard let after = rest.first(where: { moveKind(rows[$0.lowerBound]) == "pin" && rows[$0.lowerBound].targetId == afterId && rows[$0.lowerBound].pinGroupId == groupId }) else { return rows }
                at = after.upperBound
            } else {
                guard let heading = rest.first(where: { moveKind(rows[$0.lowerBound]) == "pinGroup" && rows[$0.lowerBound].targetId == groupId }) else { return rows }
                at = heading.upperBound
            }
        } else if let afterId = move.afterId {
            guard let after = rest.first(where: { rows[$0.lowerBound].targetId == afterId }) else { return rows }
            at = after.upperBound
        } else {
            at = units[0].lowerBound
        }
        var carried = Array(rows[unit])
        if move.kind == "pin" {
            for index in carried.indices { carried[index].pinGroupId = move.groupId }
        }
        guard at != unit.lowerBound || carried != Array(rows[unit]) else { return rows }
        var result = rows
        result.removeSubrange(unit)
        result.insert(contentsOf: carried, at: at > unit.lowerBound ? at - carried.count : at)
        return result
    }

    /// The move that puts the row at `index` at `place` among its peers,
    /// counted without it (0 first): what to tell the computer, nil where
    /// the row would stay where it is. A pinned task goes into the group
    /// whose heading or task it then follows; never before the first heading.
    public static func move(_ rows: [Row], at index: Int, to place: Int) -> Move? {
        guard let units = family(rows, at: index), let from = units.firstIndex(where: { $0.lowerBound == index }),
              let kind = moveKind(rows[index]), let id = rows[index].targetId else { return nil }
        let rest = units.enumerated().filter { $0.offset != from }.map(\.element)
        var place = min(max(place, 0), rest.count)
        if kind == "pin" {
            place = max(place, 1)
            guard place != from, rest.indices.contains(place - 1) else { return nil }
            let before = rows[rest[place - 1].lowerBound]
            guard let groupId = before.pinGroupId else { return nil }
            return Move(kind: kind, id: id, afterId: moveKind(before) == "pin" ? before.targetId : nil, groupId: groupId)
        }
        guard place != from else { return nil }
        return Move(kind: kind, id: id, afterId: place == 0 ? nil : rows[rest[place - 1].lowerBound].targetId)
    }
}
