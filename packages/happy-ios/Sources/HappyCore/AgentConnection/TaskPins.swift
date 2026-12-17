import Foundation
import HappyWire

/// The person's pinned tasks on one server (happy-cluster
/// `docs/pinned-tasks.md`): their own groups, in their order, each holding
/// the tasks pinned into it, in order. A pinned task leaves Recent and
/// shows in its group; unpinned, it goes back to the top of Recent.
/// Private to the person: nobody else reads or is told of it.
///
/// The bootstrap carries it (`taskPins`), `task_pins.updated` brings it
/// whole after each change, and every change answers it whole. The state
/// with the highest `revision` wins; revisions may skip numbers.
public struct TaskPins: Codable, Equatable, Sendable {
    public var revision: Int
    public var groups: [PinGroup]

    public init(revision: Int = 0, groups: [PinGroup] = []) {
        self.revision = revision
        self.groups = groups
    }

    enum CodingKeys: String, CodingKey { case revision, groups }

    /// A group it can't read is left out, never the whole state lost.
    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        revision = try container.decode(Int.self, forKey: .revision)
        groups = (try container.decode([Lossy<PinGroup>].self, forKey: .groups)).compactMap(\.value)
    }

    /// The tasks pinned in any group, by ID.
    public var pinned: Set<String> { Set(groups.flatMap { $0.tasks.map(\.taskId) }) }

    /// The group holding `taskId`, if one does.
    public func group(of taskId: String) -> PinGroup? {
        groups.first { $0.tasks.contains { $0.taskId == taskId } }
    }

    public func group(_ id: String) -> PinGroup? { groups.first { $0.id == id } }

    /// `next` when it is newer than `held`, else `held`: what a client
    /// keeps of two states it has heard.
    public static func newest(_ held: TaskPins?, _ next: TaskPins?) -> TaskPins? {
        guard let next else { return held }
        guard let held else { return next }
        return next.revision > held.revision ? next : held
    }

    /// Per member, as the server holds them.
    public static let maxGroups = 100
    public static let maxPins = 500
}

public struct PinGroup: Codable, Equatable, Sendable {
    public var id: String
    public var name: String
    public var icon: PinIcon?
    public var collapsed: Bool
    public var createdAt: Double
    public var updatedAt: Double
    /// In the group's order; never empty on the server.
    public var tasks: [PinnedTask]

    public init(id: String, name: String, icon: PinIcon? = nil, collapsed: Bool = false, createdAt: Double = 0, updatedAt: Double = 0, tasks: [PinnedTask] = []) {
        self.id = id
        self.name = name
        self.icon = icon
        self.collapsed = collapsed
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.tasks = tasks
    }

    enum CodingKeys: String, CodingKey { case id, name, icon, collapsed, createdAt, updatedAt, tasks }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        name = try container.decode(String.self, forKey: .name)
        // An icon of a kind this build doesn't know is none.
        icon = (try? container.decodeIfPresent(PinIcon.self, forKey: .icon)) ?? nil
        collapsed = (try? container.decodeIfPresent(Bool.self, forKey: .collapsed)) ?? false
        createdAt = (try? container.decodeIfPresent(Double.self, forKey: .createdAt)) ?? 0
        updatedAt = (try? container.decodeIfPresent(Double.self, forKey: .updatedAt)) ?? 0
        tasks = try container.decode([PinnedTask].self, forKey: .tasks)
    }
}

public struct PinnedTask: Codable, Equatable, Sendable {
    public var taskId: String
    /// When it was first pinned (ms); a move keeps it.
    public var pinnedAt: Double

    public init(taskId: String, pinnedAt: Double) {
        self.taskId = taskId
        self.pinnedAt = pinnedAt
    }
}

/// A group's icon: a glyph by name, or a picture uploaded for it, read at
/// `/v0/task-pin-groups/<id>/image` (its digest the ETag).
public enum PinIcon: Codable, Equatable, Sendable {
    case glyph(String)
    case image(digest: String, mime: String, thumbhash: String?)
    /// One emoji, a folder's where the server nests them (folders §1.11).
    case emoji(String)

    enum CodingKeys: String, CodingKey { case kind, name, digest, mime, thumbhash, value }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        switch try container.decode(String.self, forKey: .kind) {
        case "glyph": self = .glyph(try container.decode(String.self, forKey: .name))
        case "emoji": self = .emoji(try container.decode(String.self, forKey: .value))
        case "image":
            self = .image(digest: try container.decode(String.self, forKey: .digest), mime: (try? container.decode(String.self, forKey: .mime)) ?? "",
                          thumbhash: try? container.decodeIfPresent(String.self, forKey: .thumbhash))
        default: throw DecodingError.dataCorruptedError(forKey: .kind, in: container, debugDescription: "unknown icon kind")
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .glyph(let name):
            try container.encode("glyph", forKey: .kind)
            try container.encode(name, forKey: .name)
        case .image(let digest, let mime, let thumbhash):
            try container.encode("image", forKey: .kind)
            try container.encode(digest, forKey: .digest)
            try container.encode(mime, forKey: .mime)
            try container.encodeIfPresent(thumbhash, forKey: .thumbhash)
        case .emoji(let value):
            try container.encode("emoji", forKey: .kind)
            try container.encode(value, forKey: .value)
        }
    }

    /// As a body carries it: a glyph or an emoji (an image is set by its upload).
    var json: JSONValue? {
        switch self {
        case .glyph(let name): .object(["kind": .string("glyph"), "name": .string(name)])
        case .emoji(let value): .object(["kind": .string("emoji"), "value": .string(value)])
        case .image: nil
        }
    }

    /// What a body's icon says: a glyph or an emoji.
    init?(json value: JSONValue?) {
        if let name = value?["name"]?.stringValue, value?["kind"]?.stringValue != "emoji" { self = .glyph(name); return }
        if value?["kind"]?.stringValue == "emoji", let emoji = value?["value"]?.stringValue { self = .emoji(emoji); return }
        return nil
    }
}

/// One change to the person's pins, as the routes take it and as this
/// phone lays it over what it last heard until the server has answered.
/// Each names its place absolutely ("in group G after task T"), so a retry
/// changes nothing more.
public enum PinChange: Equatable, Sendable {
    public struct NewGroup: Equatable, Sendable {
        /// Made here, so a retry finds the group the first try made.
        public var id: String
        public var name: String
        public var icon: PinIcon?
        public var afterGroupId: String?

        public init(id: String, name: String, icon: PinIcon? = nil, afterGroupId: String?) {
            self.id = id
            self.name = name
            self.icon = icon
            self.afterGroupId = afterGroupId
        }
    }

    /// Pins a task into a group, or moves it there, after `afterTaskId`
    /// (nil: first). With `newGroup`, into a group this makes.
    case pin(taskId: String, groupId: String, afterTaskId: String?, newGroup: NewGroup?)
    case unpin(taskId: String)
    /// `icon`: nil keeps it, `.some(nil)` clears it.
    case edit(groupId: String, name: String?, icon: PinIcon??, collapsed: Bool?)
    case move(groupId: String, afterGroupId: String?)
    case delete(groupId: String)

    /// Group names: trimmed, 1–64 characters, no control characters.
    public static func groupName(_ text: String) -> String? {
        let name = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, name.count <= 64, !name.unicodeScalars.contains(where: { CharacterSet.controlCharacters.contains($0) }) else { return nil }
        return name
    }

    // MARK: Kept as an intent

    /// The intent this is kept as: its kind, target and value.
    var intent: (kind: Intent.Kind, target: String, value: JSONValue) {
        func id(_ value: String?) -> JSONValue { value.map(JSONValue.string) ?? .null }
        switch self {
        case .pin(let taskId, let groupId, let afterTaskId, let newGroup):
            var value: [String: JSONValue] = ["groupId": .string(groupId), "afterTaskId": id(afterTaskId)]
            if let newGroup {
                var group: [String: JSONValue] = ["id": .string(newGroup.id), "name": .string(newGroup.name), "afterGroupId": id(newGroup.afterGroupId)]
                if let icon = newGroup.icon?.json { group["icon"] = icon }
                value["newGroup"] = .object(group)
            }
            return (.pin, taskId, .object(value))
        case .unpin(let taskId):
            return (.unpin, taskId, .object([:]))
        case .edit(let groupId, let name, let icon, let collapsed):
            var value: [String: JSONValue] = [:]
            if let name { value["name"] = .string(name) }
            if let icon { value["icon"] = icon.flatMap(\.json) ?? .null }
            if let collapsed { value["collapsed"] = .bool(collapsed) }
            return (.pinGroupEdit, groupId, .object(value))
        case .move(let groupId, let afterGroupId):
            return (.pinGroupMove, groupId, .object(["afterGroupId": id(afterGroupId)]))
        case .delete(let groupId):
            return (.pinGroupDelete, groupId, .object([:]))
        }
    }

    /// The change an intent keeps; nil for one that isn't a pin change.
    init?(_ intent: Intent) {
        let value = intent.value
        switch intent.kind {
        case .pin:
            guard let groupId = value["groupId"]?.stringValue else { return nil }
            var newGroup: NewGroup?
            if let group = value["newGroup"], let id = group["id"]?.stringValue, let name = group["name"]?.stringValue {
                newGroup = NewGroup(id: id, name: name, icon: group["icon"]?["name"]?.stringValue.map(PinIcon.glyph), afterGroupId: group["afterGroupId"]?.stringValue)
            }
            self = .pin(taskId: intent.target, groupId: groupId, afterTaskId: value["afterTaskId"]?.stringValue, newGroup: newGroup)
        case .unpin:
            self = .unpin(taskId: intent.target)
        case .pinGroupEdit:
            var icon: PinIcon??
            if let set = value["icon"] { icon = .some(set["name"]?.stringValue.map(PinIcon.glyph)) }
            self = .edit(groupId: intent.target, name: value["name"]?.stringValue, icon: icon, collapsed: value["collapsed"]?.boolValue)
        case .pinGroupMove:
            self = .move(groupId: intent.target, afterGroupId: value["afterGroupId"]?.stringValue)
        case .pinGroupDelete:
            self = .delete(groupId: intent.target)
        default:
            return nil
        }
    }

    /// The route and body that make it: every body strict, with the
    /// intent's ID as its `mutationId`.
    func request(mutationId: String) -> (method: String, path: String, body: JSONValue) {
        func id(_ value: String?) -> JSONValue { value.map(JSONValue.string) ?? .null }
        let escape = AgentClient.escape
        switch self {
        case .pin(let taskId, let groupId, let afterTaskId, let newGroup):
            var body: [String: JSONValue] = ["mutationId": .string(mutationId)]
            if let newGroup {
                var group: [String: JSONValue] = ["id": .string(newGroup.id), "name": .string(newGroup.name), "afterGroupId": id(newGroup.afterGroupId)]
                if let icon = newGroup.icon?.json { group["icon"] = icon }
                body["newGroup"] = .object(group)
                body["afterTaskId"] = .null
            } else {
                body["groupId"] = .string(groupId)
                body["afterTaskId"] = id(afterTaskId)
            }
            return ("POST", "/v0/tasks/\(escape(taskId))/pin", .object(body))
        case .unpin(let taskId):
            return ("POST", "/v0/tasks/\(escape(taskId))/unpin", .object(["mutationId": .string(mutationId)]))
        case .edit(let groupId, _, _, _):
            guard case .object(var body) = intent.value else { return ("PATCH", "/v0/task-pin-groups/\(escape(groupId))", .object([:])) }
            body["mutationId"] = .string(mutationId)
            return ("PATCH", "/v0/task-pin-groups/\(escape(groupId))", .object(body))
        case .move(let groupId, let afterGroupId):
            return ("POST", "/v0/task-pin-groups/\(escape(groupId))/reorder", .object(["afterGroupId": id(afterGroupId), "mutationId": .string(mutationId)]))
        case .delete(let groupId):
            return ("DELETE", "/v0/task-pin-groups/\(escape(groupId))", .object(["mutationId": .string(mutationId)]))
        }
    }
}

extension TaskPins {
    /// The state after `change`, as the server would make it: a group a
    /// change empties goes, and each task an unpin or a deleted group
    /// sends back to Recent is named in `returned` with when (`now`, then
    /// one less for each after it, so they keep their order on top).
    /// A change whose group or task isn't here changes nothing.
    public func applying(_ change: PinChange, now: Double, returned: inout [String: Double]) -> TaskPins {
        var next = self
        switch change {
        case .pin(let taskId, let groupId, let afterTaskId, let newGroup):
            if let newGroup, next.group(newGroup.id) == nil {
                let group = PinGroup(id: newGroup.id, name: newGroup.name, icon: newGroup.icon, createdAt: now, updatedAt: now)
                let at = newGroup.afterGroupId.flatMap { after in next.groups.firstIndex { $0.id == after }.map { $0 + 1 } } ?? 0
                next.groups.insert(group, at: at)
            }
            let target = newGroup?.id ?? groupId
            guard next.group(target) != nil else { return self }
            let held = next.groups.lazy.flatMap(\.tasks).first { $0.taskId == taskId }
            for index in next.groups.indices { next.groups[index].tasks.removeAll { $0.taskId == taskId } }
            guard let index = next.groups.firstIndex(where: { $0.id == target }) else { return self }
            let at = afterTaskId.flatMap { after in next.groups[index].tasks.firstIndex { $0.taskId == after }.map { $0 + 1 } } ?? 0
            next.groups[index].tasks.insert(held ?? PinnedTask(taskId: taskId, pinnedAt: now), at: at)
        case .unpin(let taskId):
            guard group(of: taskId) != nil else { return self }
            for index in next.groups.indices { next.groups[index].tasks.removeAll { $0.taskId == taskId } }
            returned[taskId] = now
        case .edit(let groupId, let name, let icon, let collapsed):
            guard let index = next.groups.firstIndex(where: { $0.id == groupId }) else { return self }
            if let name { next.groups[index].name = name }
            if let icon { next.groups[index].icon = icon }
            if let collapsed { next.groups[index].collapsed = collapsed }
        case .move(let groupId, let afterGroupId):
            guard let from = next.groups.firstIndex(where: { $0.id == groupId }), afterGroupId != groupId else { return self }
            let group = next.groups.remove(at: from)
            let at = afterGroupId.flatMap { after in next.groups.firstIndex { $0.id == after }.map { $0 + 1 } } ?? 0
            next.groups.insert(group, at: at)
        case .delete(let groupId):
            guard let group = group(groupId) else { return self }
            for (offset, task) in group.tasks.enumerated() { returned[task.taskId] = now - Double(offset) }
            next.groups.removeAll { $0.id == groupId }
        }
        next.groups.removeAll { $0.tasks.isEmpty }
        return next
    }
}

/// Recent: the person's joined tasks in none of their groups, the most
/// recent first, as the server orders them: by
/// `max(agent.lastActivityAt, membership.returnedAt ?? 0)`, then by ID.
/// `returned` is what this phone sent back to Recent that the server may
/// not have said yet.
public enum Recent {
    public static func order(_ memberships: [DesktopSnapshot.Membership], tasks: [String: DesktopSnapshot.Owner], pinned: Set<String>, returned: [String: Double] = [:]) -> [DesktopSnapshot.Owner] {
        ranked(memberships, tasks: tasks, pinned: pinned, returned: returned).map(\.task)
    }

    /// `order`, each task with the time it is ordered by.
    static func ranked(_ memberships: [DesktopSnapshot.Membership], tasks: [String: DesktopSnapshot.Owner], pinned: Set<String>, returned: [String: Double] = [:]) -> [(task: DesktopSnapshot.Owner, at: Double)] {
        var listed: [(task: DesktopSnapshot.Owner, at: Double)] = []
        var seen = Set<String>()
        for membership in memberships where !pinned.contains(membership.taskId) && seen.insert(membership.taskId).inserted {
            guard let task = tasks[membership.taskId] else { continue }
            let at = max(task.agent?.lastActivityAt ?? 0, membership.returnedAt ?? 0, returned[membership.taskId] ?? 0)
            listed.append((task, at))
        }
        return listed.sorted { $0.at != $1.at ? $0.at > $1.at : $0.task.id < $1.task.id }
    }
}
