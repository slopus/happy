import Foundation
import HappyWire

/// A conversation archived from the person's list: out of the list, and
/// still running on the computer. It is their preference, kept in their
/// user settings on the computer under desktop's key
/// (`happy-desktop.agent.<agentId>`, `{ "archived": true }` to archive and a
/// clear to bring it back), so it follows them to every device that acts as
/// them; never the agent's own archive (`POST /v0/agents/:id/archive`),
/// which ends its run.
///
/// Settings are last write wins per key (happy-agent `API.md`, "User
/// settings"), and a write sent again after an answer that never came can
/// undo a newer choice another device made meanwhile: with the same
/// `updatedAt` the later arrival wins, and a clock running ahead is cut to
/// the computer's own, which has moved on by then. So each change the
/// person makes is written once at most. It is kept as sent before its
/// request goes, and one whose answer never came is settled by reading the
/// key, or by its write's echo, never by writing it again. A change kept
/// while away goes only for the owner it was made for, and only while the
/// key still holds the version the person saw. That check is a read before
/// the write, not part of it (the computer has no compare-and-set): a
/// change another device makes in between still wins or loses on
/// `updatedAt`.
///
/// Home doesn't draw any of it yet: the list and its archived section wait
/// for the approved design (docs/LIST-ARCHIVE.md).
public enum ListArchive {
    /// Desktop's prefix for an agent's own preferences.
    public static let prefix = "happy-desktop.agent."
    /// The one value that archives: any other shows the conversation.
    public static let archived: JSONValue = .object(["archived": .bool(true)])

    /// An ID the computer gives or takes for an agent (`API.md`,
    /// "Identifiers"): a lowercase letter, then lowercase letters and
    /// digits, 2–96 in all. Its key is then at most 116 of the 128 a key
    /// may have.
    public static func isAgentId(_ id: String) -> Bool {
        let scalars = Array(id.unicodeScalars)
        guard (2...96).contains(scalars.count), let first = scalars.first, ("a"..."z").contains(first) else { return false }
        return scalars.allSatisfy { ("a"..."z").contains($0) || ("0"..."9").contains($0) }
    }

    /// `agentId`'s key; nil for anything that is no agent ID.
    public static func key(_ agentId: String) -> String? { isAgentId(agentId) ? prefix + agentId : nil }

    /// The agent `key` names; nil for another key, or one whose rest is no
    /// agent ID, which nothing reads.
    public static func agentId(key: String) -> String? {
        guard key.hasPrefix(prefix) else { return nil }
        let id = String(key.dropFirst(prefix.count))
        return isAgentId(id) ? id : nil
    }

    /// Every key under the prefix, read or not: none of them goes through
    /// the settings queue (`SyncEngine.setSetting`), which sends a change
    /// again until it is answered.
    public static func owns(_ key: String) -> Bool { key.hasPrefix(prefix) }

    /// Whether `value` archives: exactly `{ "archived": true }`.
    public static func isArchived(_ value: JSONValue?) -> Bool { value == archived }

    /// The agents `settings` archive from the list.
    public static func agents(_ settings: [String: JSONValue]) -> Set<String> {
        var agents = Set<String>()
        for (key, value) in settings where isArchived(value) {
            if let id = agentId(key: key) { agents.insert(id) }
        }
        return agents
    }

    /// Whether the person may archive `row` from the list: a project's or
    /// workspace's conversation, a task, or a subtask under anything, by an
    /// ID the computer takes. A bot has its own Hide; the Chief of Staff
    /// stays outside the list archive.
    public static func archivable(_ row: Row) -> Bool {
        guard let id = row.agentId, isAgentId(id) else { return false }
        return row.kind == .session || (row.kind == .space && row.targetKind == "task")
    }

    /// Whether the list follows `row`'s archive, out of it and back: what may
    /// be archived, and a bot's own conversation, archived elsewhere, which
    /// neither app offers to archive.
    public static func mirrored(_ row: Row) -> Bool {
        if archivable(row) { return true }
        guard let id = row.agentId, isAgentId(id) else { return false }
        return row.kind == .space && row.targetKind == "bot" && !row.isHappy
    }

    private static let ownerCatalogFields: Set<String> = [
        "status", "archivedAt", "agent", "agentId", "agents", "projectId", "workspaceId", "parentId", "subtaskAgentId", "kind", "systemKey",
    ]
    private static let agentCatalogFields: Set<String> = ["archivedAt", "workspaceId", "parentAgentId", "subtasks", "subtask"]

    /// Journal changes that can invalidate eligibility before home is reread.
    /// Agent working-state updates and task read marks carry no such change.
    static func invalidatesCatalog(_ event: JSONValue) -> Bool {
        let fields: Set<String>
        switch event["type"]?.stringValue {
        case "agent.removed", "project.removed", "workspace.removed", "bot.removed", "task.removed", "task.left":
            return true
        case "project.updated", "workspace.updated", "bot.updated", "task.updated":
            fields = ownerCatalogFields
        case "agent.updated":
            fields = agentCatalogFields
        default:
            return false
        }
        guard let changes = event["payload"]?["changes"]?.objectValue else { return true }
        return !fields.isDisjoint(with: changes.keys)
    }

    /// Where a conversation stands in what the computer lists for the
    /// person, before their own filters (hidden projects, hidden bots,
    /// archived from the list).
    public enum Presence: Equatable, Sendable {
        case listed
        /// Not there, in a list that holds every tree: gone, or out of the person's reach.
        case gone
        /// Not there, but some agent's subtasks weren't supplied (an older
        /// daemon's: `API.md` says the omission is no removal), so it can't say.
        case unknown
    }

    /// `restoring`: coming back, which a bot's own conversation may too.
    public static func presence(_ agentId: String, in desktop: DesktopSnapshot, restoring: Bool = false) -> Presence {
        let rows = SidebarRows.make(desktop, settings: [:])
        if rows.contains(where: { $0.agentId == agentId && (restoring ? mirrored($0) : archivable($0)) }) { return .listed }
        func whole(_ agent: AgentWire.Agent) -> Bool { agent.subtasks?.allSatisfy(whole) ?? false }
        let roots = desktop.projects.flatMap(\.agents) + desktop.workspaces.flatMap(\.agents)
            + (desktop.bots ?? []).compactMap(\.agent) + (desktop.tasks ?? []).compactMap(\.agent)
        return roots.allSatisfy(whole) ? .gone : .unknown
    }

    /// The conversations archived from the list: the computer's copy of the
    /// person's settings, or where it keeps none (`synced` false) this
    /// phone's own choices, with the changes on their way laid over it.
    public static func archived(settings: [String: JSONValue], kept: Kept, synced: Bool) -> Set<String> {
        var archived = synced ? agents(settings) : kept.device
        for change in kept.changes {
            if change.archived { archived.insert(change.agentId) } else { archived.remove(change.agentId) }
        }
        return archived
    }

    /// `rows` with `archived` taken out of the list, each with what nests
    /// under it, in the list's order. Made from the conversations the list
    /// draws, never from the computer's archived agents
    /// (`DesktopSnapshot.archivedAgents`, a partial list of agents whose run
    /// ended).
    public static func split(_ rows: [Row], archived: Set<String>) -> (listed: [Row], archived: [Row]) {
        var listed: [Row] = [], out: [Row] = []
        var below: Int?
        for row in rows {
            if let depth = below {
                if row.depth > depth && row.kind != .separator { out.append(row); continue }
                below = nil
            }
            if mirrored(row), let id = row.agentId, archived.contains(id) {
                below = row.depth
                out.append(row)
                continue
            }
            listed.append(row)
        }
        return (listed, out)
    }

    /// The Archived section's heading.
    public static let sectionId = "direct:archived"

    /// Home's rows with the list archive laid over them, as desktop lays
    /// it. `shown` (drawn with the person's own filters) loses each
    /// archived conversation with what nests under it, and a project's or
    /// worktree's folder left with none of what it held (one that held
    /// nothing stays). Then comes the Archived section, made from
    /// `unfiltered` (before those filters, so nothing archived is ever out of
    /// reach): each archived conversation with what nests under it, from the
    /// top; one archived under another stands once, in its place, its own
    /// to bring back (`Row.listArchived`). The heading's count is how many
    /// can come back. Nothing archived that home lists: `shown` as it is.
    public static func home(shown: [Row], unfiltered: [Row], archived: Set<String>) -> [Row] {
        guard !archived.isEmpty else { return shown }
        var section: [Row] = []
        var entry: Int?
        for row in unfiltered {
            if let depth = entry {
                if row.depth > depth && row.kind != .separator {
                    var nested = row
                    nested.depth = row.depth - depth
                    nested.inArchive = true
                    nested.listArchived = mirrored(row) && row.agentId.map(archived.contains) == true
                    section.append(nested)
                    continue
                }
                entry = nil
            }
            if mirrored(row), let id = row.agentId, archived.contains(id) {
                entry = row.depth
                var top = row
                top.depth = 0
                top.inArchive = true
                top.listArchived = true
                section.append(top)
            }
        }
        let listed = withoutEmptiedSections(withoutEmptiedFolders(split(shown, archived: archived).listed, before: shown))
        guard !section.isEmpty else { return listed }
        var heading = Row(id: sectionId, nodeId: sectionId, kind: .section, label: "Archived")
        heading.count = section.filter(\.listArchived).count
        return listed + [heading] + section
    }

    /// A pin group or Recent only has a heading while it has rows. Moving
    /// its last task to Archived does not change the pins themselves.
    private static func withoutEmptiedSections(_ rows: [Row]) -> [Row] {
        rows.enumerated().compactMap { index, row in
            guard row.targetKind == "pinGroup" || row.targetKind == "recent" else { return row }
            let next = index + 1
            guard rows.indices.contains(next), rows[next].kind != .section, rows[next].kind != .separator else { return nil }
            return row
        }
    }

    /// `rows` without the project and worktree folders that held something
    /// in `before` and hold nothing now, worktrees first, so a project whose
    /// worktrees all went goes too.
    private static func withoutEmptiedFolders(_ rows: [Row], before: [Row]) -> [Row] {
        func held(_ rows: [Row]) -> [String: Int] {
            var held: [String: Int] = [:]
            for (index, row) in rows.enumerated() where row.kind == .space && (row.targetKind == "project" || row.targetKind == "workspace") {
                held[row.id] = rows[(index + 1)...].prefix { $0.depth > row.depth && $0.kind != .separator }.count
            }
            return held
        }
        let had = held(before)
        var rows = rows
        for kind in ["workspace", "project"] {
            let holds = held(rows)
            rows.removeAll { row in
                row.kind == .space && row.targetKind == kind && (had[row.id] ?? 0) > 0 && holds[row.id] == 0
            }
        }
        return rows
    }

    // MARK: Changes

    /// One change the person made, kept on the phone until what became of
    /// it is known.
    public struct Change: Codable, Equatable, Sendable {
        /// Sent as the write's `mutationId`: its echo names it.
        public var id: String
        public var agentId: String
        /// Archive (true), or back to the list (false: the key cleared).
        public var archived: Bool
        /// When the person made it (ms, this phone's clock): the write's
        /// `updatedAt`.
        public var updatedAt: Double
        /// The key's version the person saw (nil: the computer held
        /// nothing for it).
        public var base: String?
        /// The sent change whose outcome is this one's base, until it comes.
        public var after: String?
        /// Whose the connection was when it was made: the bootstrap's
        /// `profile.userId`, null on a standalone computer.
        public var owner: JSONValue
        /// Kept so before its request went: it is only ever read again.
        public var sent: Bool

        public init(id: String = ClientID.make(), agentId: String, archived: Bool, updatedAt: Double, base: String?, after: String? = nil, owner: JSONValue, sent: Bool = false) {
            self.id = id
            self.agentId = agentId
            self.archived = archived
            self.updatedAt = updatedAt
            self.base = base
            self.after = after
            self.owner = owner
            self.sent = sent
        }

        public var key: String { prefix + agentId }
        /// What the write stores.
        public var value: JSONValue { archived ? ListArchive.archived : .null }
    }

    /// What the phone keeps of it, in the account's own database: the
    /// changes on their way, oldest first, and where the computer keeps no
    /// settings (an older daemon), the conversations archived on this phone
    /// alone, which never go anywhere.
    public struct Kept: Codable, Equatable, Sendable {
        public var changes: [Change] = []
        public var device: Set<String> = []

        public init(changes: [Change] = [], device: Set<String> = []) {
            self.changes = changes
            self.device = device
        }

        /// Keeps the person's change to `agentId`, made seeing the key at
        /// `base`. One of theirs not sent yet is replaced: only the newest
        /// goes. One sent and unanswered stays as it is, and the new one
        /// waits for its outcome, which is its base. Each change of one
        /// conversation is later than the one before, whatever the clock did.
        @discardableResult
        public mutating func ask(_ agentId: String, archived: Bool, at now: Double, base: String?, owner: JSONValue) -> Change {
            let updatedAt = changes.last(where: { $0.agentId == agentId }).map { max(now, $0.updatedAt + 1) } ?? now
            let unanswered = changes.last { $0.agentId == agentId && $0.sent }
            changes.removeAll { $0.agentId == agentId && !$0.sent }
            let change = Change(agentId: agentId, archived: archived, updatedAt: updatedAt, base: unanswered == nil ? base : nil, after: unanswered?.id, owner: owner)
            changes.append(change)
            return change
        }

        /// The person's choice where the computer keeps no settings: kept
        /// here alone, over any change of theirs still unsent.
        public mutating func choose(_ agentId: String, archived: Bool) {
            changes.removeAll { $0.agentId == agentId && !$0.sent }
            if archived { device.insert(agentId) } else { device.remove(agentId) }
        }

        /// `id` is about to be written: from here on it is only read. False
        /// when it is no longer kept (a newer change of the person's took its
        /// place meanwhile): it isn't written.
        @discardableResult
        public mutating func send(_ id: String) -> Bool {
            guard let index = changes.firstIndex(where: { $0.id == id && !$0.sent }) else { return false }
            changes[index].sent = true
            return true
        }

        /// Undo a mark only when the caller knows it never started the PUT.
        /// If a newer choice arrived during the mark, it takes precedence
        /// and inherits the original base; return the superseded choice.
        mutating func cancelBeforeSending(_ id: String) -> Change? {
            guard let index = changes.firstIndex(where: { $0.id == id && $0.sent }) else { return nil }
            if changes.contains(where: { $0.after == id }) { return settle(id, applied: false, version: nil) }
            changes[index].sent = false
            return nil
        }

        /// `id` is answered or dropped: it goes, and a change that waited for
        /// it takes as its base the version its write left the key at when
        /// it `applied`, else the one the person saw before it. Nil when it
        /// was settled already.
        @discardableResult
        public mutating func settle(_ id: String, applied: Bool, version: String?) -> Change? {
            guard let index = changes.firstIndex(where: { $0.id == id }) else { return nil }
            let settled = changes.remove(at: index)
            for waiting in changes.indices where changes[waiting].after == id {
                changes[waiting].after = nil
                changes[waiting].base = applied ? version : settled.base
            }
            return settled
        }

        /// The change to look at next: one sent and unanswered first, to be
        /// read; else the oldest whose base is known and that isn't
        /// `waiting` for a fuller read of the computer, to be checked and sent.
        public func next(skipping waiting: Set<String> = []) -> Change? {
            changes.first(where: \.sent) ?? changes.first { $0.after == nil && !waiting.contains($0.id) }
        }
    }

    /// What to do with a change not sent yet, given what the key `held` a
    /// moment ago and who the connection belongs to now.
    public enum Step: Equatable, Sendable {
        /// Write it, once.
        case send
        /// The key holds it already, at this version: settled with no write.
        case already(String?)
        /// Not to be sent: the key moved on since the person asked, or the
        /// connection is someone else's now.
        case stale
        /// It waits for the change before it.
        case wait
    }

    public static func step(_ change: Change, held: UserSetting?, owner: JSONValue?) -> Step {
        guard change.after == nil else { return .wait }
        guard let owner, owner == change.owner, held?.version == change.base else { return .stale }
        return isArchived(held?.value) == change.archived ? .already(held?.version) : .send
    }

    /// What became of a change.
    public enum Outcome: Equatable, Sendable {
        /// The computer holds what the person asked for.
        case applied
        /// It holds something else: the write never landed, or a newer
        /// choice won.
        case notApplied
        /// Never sent: the key moved on since the person asked, the
        /// connection is someone else's now, or the computer no longer lists
        /// the conversation for them.
        case superseded
        /// The computer said no (a full settings store), in its words.
        case refused(String)
        /// The computer keeps no settings: kept on this phone alone.
        case device
    }

    /// `change`'s outcome, by what the computer holds for its key now.
    public static func outcome(_ change: Change, holding setting: UserSetting) -> Outcome {
        isArchived(setting.value) == change.archived ? .applied : .notApplied
    }

    /// A change and what became of it.
    public struct Settled: Equatable, Sendable {
        public var change: Change
        public var outcome: Outcome
    }

    /// What became of the person's ask at once.
    public enum Asked: Equatable, Sendable {
        /// Kept, and archived (or back) at once in `State`; it goes to the
        /// computer when it can.
        case kept(Change)
        /// Kept on this phone alone: the computer keeps no settings.
        case device
        /// It is so already: nothing kept.
        case unchanged
        /// Not a conversation the list shows: nothing kept.
        case notListed
        /// Not now: this connection was never read here, or is closing.
        case unavailable
    }

    /// The list archive as it stands on the phone.
    public struct State: Equatable, Sendable {
        /// The agents archived from the list (`archived(settings:kept:synced:)`):
        /// the person's preferences as their changes leave them, some perhaps
        /// for a conversation the list doesn't show (gone, or out of their
        /// reach), which is never drawn: what the list draws is `split`.
        public var archived: Set<String> = []
        /// The changes on their way, oldest first.
        public var pending: [Change] = []
        /// Whether the computer keeps the person's settings; false, an
        /// older daemon: choices stay on this phone.
        public var synced = true

        public init(archived: Set<String> = [], pending: [Change] = [], synced: Bool = true) {
            self.archived = archived
            self.pending = pending
            self.synced = synced
        }
    }

    /// A key of these asked of the settings queue, which sends a change
    /// again until it is answered: they go through
    /// `SyncEngine.archiveFromList` and `restoreToList`.
    public struct KeyRefused: Error, Equatable, Sendable {
        public let key: String
    }
}
