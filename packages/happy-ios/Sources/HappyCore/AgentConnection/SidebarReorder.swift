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
///
/// Where folders nest (§1.11), a folder moves among its sibling folders
/// with everything under it (`treeFolder`: a root in the person's own
/// order, a subfolder in its tree's), and an item among its folder's
/// items (`treeItem`); anything farther goes by "Move to…".
public enum SidebarReorder {
    /// One move: the bot or task (`kind`), its ID, and the one of its kind
    /// it now follows, nil for first; a pinned task's (`pin`) also the
    /// group it is now in.
    public struct Move: Equatable, Sendable {
        public var kind: String
        public var id: String
        public var afterId: String?
        public var groupId: String?
        /// A folder item's (`folderItem`): the folder it was in.
        public var fromGroupId: String?

        public init(kind: String, id: String, afterId: String?, groupId: String? = nil, fromGroupId: String? = nil) {
            self.kind = kind
            self.id = id
            self.afterId = afterId
            self.groupId = groupId
            self.fromGroupId = fromGroupId
        }
    }

    /// What a row moves as: `bot`, `task` (the person's own order, on a
    /// server without pins), `pin` (a pinned task) or `pinGroup` (a
    /// group's heading); nil for a row that stays.
    public static func moveKind(_ row: Row) -> String? {
        if row.inFolderTree {
            guard row.kind == .space, row.targetId != nil else { return nil }
            return row.targetKind == "folder" ? "treeFolder" : row.folderId != nil ? "treeItem" : nil
        }
        if row.kind == .section {
            guard row.targetId != nil else { return nil }
            return row.targetKind == "pinGroup" ? "pinGroup" : row.targetKind == "folder" ? "folder" : nil
        }
        guard row.kind == .space, row.depth == 0, row.targetId != nil else { return nil }
        // An item in a folder moves among the folders' items (§1.5).
        if row.folderId != nil { return "folderItem" }
        switch row.targetKind {
        case "bot": return "bot"
        case "task": return row.pinGroupId != nil ? "pin" : row.pinnable ? nil : "task"
        default: return nil
        }
    }

    /// A bot's or task's own row: what swipes to Archive.
    public static func archivable(_ row: Row) -> Bool {
        row.kind == .space && (row.depth == 0 || row.inFolderTree) && row.targetId != nil && (row.targetKind == "bot" || row.targetKind == "task")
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
        case "pinGroup", "folder": return groups(rows, around: index)
        case "pin", "folderItem": return pinned(rows, around: index)
        case "treeFolder", "treeItem": return siblings(rows, at: index)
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

    /// The folders or items of one folder (the roots, for a root) `index`
    /// is one of, each with what nests under it, in order.
    private static func siblings(_ rows: [Row], at index: Int) -> [Range<Int>] {
        let row = rows[index]
        let kind = moveKind(row)
        func parent(_ row: Row) -> String? { kind == "treeItem" ? row.folderId : row.folderParentId }
        func peer(_ other: Row) -> Bool { other.depth == row.depth && moveKind(other) == kind && parent(other) == parent(row) }
        var start = index
        var probe = index - 1
        while probe >= 0 {
            if rows[probe].depth > row.depth { probe -= 1; continue }
            guard peer(rows[probe]) else { break }
            start = probe
            probe -= 1
        }
        var units: [Range<Int>] = []
        var at = start
        while at < rows.count, peer(rows[at]) {
            var end = at + 1
            while end < rows.count, rows[end].depth > row.depth { end += 1 }
            units.append(at..<end)
            at = end
        }
        return units
    }

    /// The run of groups `index` is in: each heading with its tasks.
    private static func groups(_ rows: [Row], around index: Int) -> [Range<Int>] {
        var start = index
        while start > 0, inGroups(rows[start - 1]) { start -= 1 }
        while start < rows.count, !isHead(rows[start]) { start += 1 }
        var units: [Range<Int>] = []
        var at = start
        while at < rows.count, isHead(rows[at]) {
            var end = at + 1
            while end < rows.count, !isHead(rows[end]), inGroups(rows[end]) { end += 1 }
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
        row.kind != .separator && (row.pinGroupId != nil || row.folderId != nil)
    }

    private static func isHead(_ row: Row) -> Bool {
        let kind = moveKind(row)
        return kind == "pinGroup" || kind == "folder"
    }

    /// What a move names its row by: a folder item by its kind and ID
    /// ("task:t1"), anything else by its ID.
    public static func moveId(_ row: Row) -> String? {
        guard let id = row.targetId else { return nil }
        let kind = moveKind(row)
        return kind == "folderItem" || kind == "treeItem" ? "\(row.targetKind ?? ""):\(id)" : id
    }

    /// Where the bot, task or group `kind`/`id` heads its row, if `rows`
    /// has it; a folder item (`id` "kind:id") in folder `groupId`.
    public static func index(_ rows: [Row], kind: String, id: String, groupId: String? = nil) -> Int? {
        rows.firstIndex { moveKind($0) == kind && moveId($0) == id && (kind != "folderItem" && kind != "treeItem" || $0.folderId == groupId) }
    }

    /// The group a pinned task or folder item is in.
    private static func group(_ row: Row) -> String? { moveKind(row) == "pin" ? row.pinGroupId : row.folderId }

    /// `rows` with `move` made: the row and what nests under it set down
    /// after the row of its kind it now follows, or first among them (a
    /// pinned task or folder item: first in its group, any copy already
    /// there going). A move whose row, or the row it follows, isn't there
    /// changes nothing.
    public static func moved(_ rows: [Row], _ move: Move) -> [Row] {
        let grouped = move.kind == "pin" || move.kind == "folderItem"
        guard let from = index(rows, kind: move.kind, id: move.id, groupId: move.fromGroupId ?? move.groupId), let units = family(rows, at: from),
              let unit = units.first(where: { $0.lowerBound == from }) else { return rows }
        let rest = units.filter { $0 != unit }
        if grouped {
            guard let groupId = move.groupId else { return rows }
            // An item is in a folder once: a copy already there gives way,
            // and one set down after that copy stands where it stood.
            if move.kind == "folderItem", let copy = rest.first(where: { moveId(rows[$0.lowerBound]) == move.id && group(rows[$0.lowerBound]) == groupId }) {
                var next = move
                if next.afterId == move.id {
                    let before = rest.last { $0.upperBound <= copy.lowerBound && moveKind(rows[$0.lowerBound]) == "folderItem" && group(rows[$0.lowerBound]) == groupId }
                    next.afterId = before.flatMap { moveId(rows[$0.lowerBound]) }
                }
                var result = rows
                result.removeSubrange(copy)
                return moved(result, next)
            }
            let head = move.kind == "pin" ? "pinGroup" : "folder"
            let at = move.afterId.map { afterId in
                rest.first { moveKind(rows[$0.lowerBound]) == move.kind && moveId(rows[$0.lowerBound]) == afterId && group(rows[$0.lowerBound]) == groupId }
            } ?? rest.first { moveKind(rows[$0.lowerBound]) == head && rows[$0.lowerBound].targetId == groupId }
            guard let at else { return rows }
            return place(rows, unit, at: at.upperBound, into: groupId, kind: move.kind)
        }
        let at: Int
        if let afterId = move.afterId {
            guard let after = rest.first(where: { moveId(rows[$0.lowerBound]) == afterId }) else { return rows }
            at = after.upperBound
        } else {
            at = units[0].lowerBound
        }
        return place(rows, unit, at: at, into: nil, kind: move.kind)
    }

    /// `rows` with `unit` set down at `at` (counted with it), into group
    /// `groupId`.
    private static func place(_ rows: [Row], _ unit: Range<Int>, at: Int, into groupId: String?, kind: String) -> [Row] {
        var carried = Array(rows[unit])
        if let groupId, kind == "pin" {
            for index in carried.indices { carried[index].pinGroupId = groupId }
        }
        // Its rows keep their IDs while carried (the finger is on its
        // view): named for the folder they're in when home draws them next.
        if let groupId, kind == "folderItem" {
            for index in carried.indices { carried[index].folderId = groupId }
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
              let kind = moveKind(rows[index]), let id = moveId(rows[index]) else { return nil }
        let rest = units.enumerated().filter { $0.offset != from }.map(\.element)
        var place = min(max(place, 0), rest.count)
        if kind == "pin" || kind == "folderItem" {
            place = max(place, 1)
            guard place != from, rest.indices.contains(place - 1) else { return nil }
            let before = rows[rest[place - 1].lowerBound]
            guard let groupId = kind == "pin" ? before.pinGroupId : before.folderId else { return nil }
            return Move(kind: kind, id: id, afterId: moveKind(before) == kind ? moveId(before) : nil, groupId: groupId,
                        fromGroupId: kind == "folderItem" ? rows[index].folderId : nil)
        }
        guard place != from else { return nil }
        if kind == "treeFolder" || kind == "treeItem" {
            let row = rows[index]
            return Move(kind: kind, id: id, afterId: place == 0 ? nil : moveId(rows[rest[place - 1].lowerBound]),
                        groupId: kind == "treeItem" ? row.folderId : row.folderParentId)
        }
        return Move(kind: kind, id: id, afterId: place == 0 ? nil : rows[rest[place - 1].lowerBound].targetId)
    }
}
