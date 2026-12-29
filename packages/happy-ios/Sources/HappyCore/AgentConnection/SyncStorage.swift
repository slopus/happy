import Foundation
import GRDB
import HappyStore
import HappyWire

/// A direct account's durable state. This database never contains relay
/// credentials or relay records. Snapshot data and its cursor commit together;
/// a process can never resume beyond changes that made it to disk.
public actor SyncStorage {
    struct ConversationOwner: Equatable, Sendable {
        let id = UUID()
        let created = ContinuousClock.now
    }
    private var conversationOwners: [String: ConversationOwner] = [:]
    public struct Checkpoint: Codable, Equatable, Sendable {
        public var value: JSONValue
        public var cursor: String?
        public init(value: JSONValue, cursor: String?) { self.value = value; self.cursor = cursor }
    }

    public struct PendingSetting: Equatable, Sendable {
        public let key: String
        public let value: JSONValue
        public let mutationID: String
        public let updatedAt: Double
    }

    private let database: DatabaseQueue
    private var closed = false
    private var settingRevision = 0
    public struct ChangedDuringRead: Error, Sendable {}

    public func confirmedSettingsRevision() -> Int { settingRevision }

    public init(url: URL? = nil) throws {
        ThreadRules.assertOffMain()
        if let url {
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            database = try DatabaseQueue(path: url.path)
        } else {
            database = try DatabaseQueue()
        }
        var migrator = DatabaseMigrator()
        migrator.registerMigration("direct-v1") { db in
            try db.execute(sql: """
                CREATE TABLE checkpoint (name TEXT PRIMARY KEY NOT NULL, value BLOB NOT NULL, cursor TEXT);
                CREATE TABLE setting (key TEXT PRIMARY KEY NOT NULL, value BLOB NOT NULL, version TEXT);
                CREATE TABLE pendingSetting (key TEXT PRIMARY KEY NOT NULL, value BLOB NOT NULL, mutationID TEXT NOT NULL, updatedAt DOUBLE NOT NULL);
                """)
        }
        migrator.registerMigration("direct-v2-outbox") { db in
            try db.execute(sql: "CREATE TABLE outbox (id TEXT PRIMARY KEY NOT NULL, value BLOB NOT NULL)")
        }
        migrator.registerMigration("direct-v3-intents") { db in
            // One pending action per slot (docs/offline-first.md).
            try db.execute(sql: "CREATE TABLE intent (slot TEXT PRIMARY KEY NOT NULL, id TEXT NOT NULL UNIQUE, value BLOB NOT NULL)")
        }
        try migrator.migrate(database)
    }

    /// Late work from an account that was removed cannot recreate its cache.
    public func close() throws {
        closed = true
        try database.close()
    }

    private func checkOpen() throws {
        ThreadRules.assertOffMain()
        if closed { throw CancellationError() }
    }

    public func checkpoint(_ name: String) throws -> Checkpoint? {
        guard let saved = try checkpointWithCursor(name) else { return nil }
        return Checkpoint(value: try JSONDecoder().decode(JSONValue.self, from: saved.data), cursor: saved.cursor)
    }

    /// Keep the independent cursor from the same read, even for snapshots
    /// written by a client that didn't include it in the body.
    func checkpointWithCursor(_ name: String) throws -> (data: Data, cursor: String?)? {
        try checkOpen()
        return try database.read { db in
            guard let row = try GRDB.Row.fetchOne(db, sql: "SELECT value, cursor FROM checkpoint WHERE name = ?", arguments: [name]) else { return nil }
            return (row["value"], row["cursor"])
        }
    }

    /// Drops the folders kept of every vault but `ids` (`VaultLibrary.resource`).
    func forgetVaults(except ids: Set<String>) throws {
        try checkOpen()
        try database.write { db in
            for name in try String.fetchAll(db, sql: "SELECT name FROM checkpoint WHERE name GLOB 'vault:*'") {
                let id = name.split(separator: ":", omittingEmptySubsequences: false).dropFirst().first.map(String.init) ?? ""
                if !ids.contains(id) { try db.execute(sql: "DELETE FROM checkpoint WHERE name = ?", arguments: [name]) }
            }
        }
    }

    func claimConversation(_ name: String, owner: ConversationOwner) throws {
        try checkOpen()
        // A newly created chat can receive its real agent ID later than a
        // newer warm chat. Late registration must not reclaim ownership.
        if let current = conversationOwners[name], current.created >= owner.created { return }
        conversationOwners[name] = owner
    }

    /// A checkpoint's value as it was written, undecoded: a conversation
    /// decodes it into its own type at once.
    func checkpointData(_ name: String) throws -> Data? {
        try checkOpen()
        return try database.read { db in
            try Data.fetchOne(db, sql: "SELECT value FROM checkpoint WHERE name = ?", arguments: [name])
        }
    }

    /// `value` is the conversation's JSON as it encoded it, written as it
    /// is: built as a `JSONValue` first, it was encoded, decoded and encoded
    /// again, a sixth of the app's time while agents worked.
    func commitConversation(_ value: Data, named name: String, owner: ConversationOwner) throws -> Bool {
        try checkOpen()
        guard conversationOwners[name] == owner else { return false }
        // No suspension separates ownership validation and the SQLite write.
        try database.write { db in
            try db.execute(sql: """
                INSERT INTO checkpoint(name, value, cursor) VALUES (?, ?, NULL)
                ON CONFLICT(name) DO UPDATE SET value = excluded.value, cursor = NULL
                WHERE value != excluded.value OR cursor IS NOT NULL
                """, arguments: [name, value])
        }
        return true
    }

    /// Its content is out of the person's reach: what was kept goes, and a
    /// chat still open on it keeps nothing more. One opened later may.
    func forgetConversation(_ name: String) throws {
        try checkOpen()
        conversationOwners[name] = ConversationOwner()
        try database.write { try $0.execute(sql: "DELETE FROM checkpoint WHERE name = ?", arguments: [name]) }
    }

    public func commit(_ checkpoint: Checkpoint, named name: String, settings: [UserSetting]? = nil, expectedSettingsRevision: Int? = nil) throws {
        try commitData(JSONEncoder().encode(checkpoint.value), cursor: checkpoint.cursor, named: name, settings: settings, expectedSettingsRevision: expectedSettingsRevision)
    }

    /// Already decoded and checked by the caller. Keep the JSON bytes as
    /// received rather than building and serializing a second copy of home.
    func commitData(_ data: Data, cursor: String?, named name: String, settings: [UserSetting]?, expectedSettingsRevision: Int?) throws {
        try checkOpen()
        if let expectedSettingsRevision, settingRevision != expectedSettingsRevision { throw ChangedDuringRead() }
        try database.write { db in
            if let settings {
                try db.execute(sql: "DELETE FROM setting")
                for setting in settings {
                    try Self.saveSetting(setting.key, data: JSONEncoder().encode(setting.value), version: setting.version, db: db)
                }
            }
            try db.execute(sql: """
                INSERT INTO checkpoint(name, value, cursor) VALUES (?, ?, ?)
                ON CONFLICT(name) DO UPDATE SET value = excluded.value, cursor = excluded.cursor
                WHERE value != excluded.value OR cursor IS NOT excluded.cursor
                """, arguments: [name, data, cursor])
        }
        if settings != nil { settingRevision += 1 }
    }

    /// The user's intent is durable before it is shown or sent. One row per
    /// key coalesces offline edits without growing an unbounded queue.
    @discardableResult
    public func enqueueSetting(_ key: String, value: JSONValue, updatedAt: Double = (Date().timeIntervalSince1970 * 1000).rounded(.down)) throws -> PendingSetting {
        try checkOpen()
        let pending = PendingSetting(key: key, value: value, mutationID: ClientID.make(), updatedAt: updatedAt)
        let data = try JSONEncoder().encode(value)
        try database.write { db in
            try db.execute(sql: """
                INSERT INTO pendingSetting(key, value, mutationID, updatedAt) VALUES (?, ?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value, mutationID = excluded.mutationID, updatedAt = excluded.updatedAt
                """, arguments: [key, data, pending.mutationID, updatedAt])
        }
        return pending
    }

    public func pendingSettings() throws -> [PendingSetting] {
        try checkOpen()
        return try database.read { db in
            try GRDB.Row.fetchAll(db, sql: "SELECT * FROM pendingSetting ORDER BY key").map {
                PendingSetting(key: $0["key"], value: try JSONDecoder().decode(JSONValue.self, from: $0["value"] as Data), mutationID: $0["mutationID"], updatedAt: $0["updatedAt"])
            }
        }
    }

    /// A late acknowledgement may update the confirmed copy, but must never
    /// delete a newer local intent for the same key.
    public func acknowledge(_ pending: PendingSetting, authoritative: UserSetting? = nil) throws {
        try checkOpen()
        settingRevision += 1
        let data = try JSONEncoder().encode(authoritative?.value ?? pending.value)
        try database.write { db in
            try Self.saveSetting(pending.key, data: data, version: authoritative?.version, db: db)
            try db.execute(sql: "DELETE FROM pendingSetting WHERE key = ? AND mutationID = ?", arguments: [pending.key, pending.mutationID])
        }
    }

    public func receiveSetting(_ key: String, value: JSONValue, version: String? = nil) throws {
        try checkOpen()
        settingRevision += 1
        let data = try JSONEncoder().encode(value)
        try database.write { try Self.saveSetting(key, data: data, version: version, db: $0) }
    }

    /// Local pending values overlay the remote copy until acknowledged.
    public func settings() throws -> [String: JSONValue] {
        try checkOpen()
        return try database.read { db in
            var result: [String: JSONValue] = [:]
            for table in ["setting", "pendingSetting"] {
                for row in try GRDB.Row.fetchAll(db, sql: "SELECT key, value FROM \(table)") {
                    result[row["key"] as String] = try JSONDecoder().decode(JSONValue.self, from: row["value"] as Data)
                }
            }
            return result
        }
    }

    private static func saveSetting(_ key: String, data: Data, version: String?, db: Database) throws {
        try db.execute(sql: """
            INSERT INTO setting(key, value, version) VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, version = excluded.version
            WHERE setting.version IS NULL OR excluded.version > setting.version
            """, arguments: [key, data, version])
    }

    // A conversation may have started another delivery before it received
    // confirmation. INSERT OR IGNORE alone cannot protect a row already
    // removed. Cover in-flight enqueues on this actor, without retaining
    // message bodies or changing persistent storage.
    private var recentConfirmations: [String] = []

    @discardableResult
    public func enqueueMessage(_ message: QueuedMessage) throws -> Bool {
        try checkOpen()
        guard !recentConfirmations.contains(message.id) else { return false }
        let data = try JSONEncoder().encode(message)
        return try database.write { db in
            // A duplicate enqueue never changes an already accepted payload.
            try db.execute(sql: "INSERT OR IGNORE INTO outbox(id, value) VALUES (?, ?)", arguments: [message.id, data])
            return db.changesCount == 1
        }
    }

    public func queuedMessages() throws -> [QueuedMessage] {
        try checkOpen()
        return try database.read { db in
            try GRDB.Row.fetchAll(db, sql: "SELECT value FROM outbox ORDER BY rowid").map {
                try JSONDecoder().decode(QueuedMessage.self, from: $0["value"] as Data)
            }
        }
    }

    // Scheduling must not materialize every queued photo just to choose the
    // next few conversations. The row itself remains the source of truth.
    struct Head: Decodable, Sendable {
        let id: String
        let agentID: String
        let failure: String?
        let retryAfter: Date?
        let creation: NewTask.Creation?
    }

    func messageHeads() throws -> [Head] {
        try checkOpen()
        return try database.read { db in
            var seen = Set<String>()
            var heads: [Head] = []
            let rows = try Data.fetchCursor(db, sql: "SELECT value FROM outbox ORDER BY rowid")
            while let data = try rows.next() {
                let head = try JSONDecoder().decode(Head.self, from: data)
                if seen.insert(head.agentID).inserted { heads.append(head) }
            }
            return heads
        }
    }

    func queuedMessage(_ id: String) throws -> QueuedMessage? {
        try checkOpen()
        return try database.read { db in
            try Data.fetchOne(db, sql: "SELECT value FROM outbox WHERE id = ?", arguments: [id]).map {
                try JSONDecoder().decode(QueuedMessage.self, from: $0)
            }
        }
    }

    /// Every message admitted while creation was pending carries its identity
    /// (the first may be withdrawn). Resolve all of them in one transaction.
    func created(_ creation: NewTask.Creation, agentID: String) throws {
        try checkOpen()
        try database.write { db in
            let rows = try GRDB.Row.fetchAll(db, sql: "SELECT value FROM outbox WHERE json_extract(CAST(value AS TEXT), '$.creation.mutationId') = ?", arguments: [creation.mutationId])
            for row in rows {
                var message = try JSONDecoder().decode(QueuedMessage.self, from: row["value"] as Data)
                guard message.creation == creation else { continue }
                message.creation = nil
                message.agentID = agentID
                let value = try JSONEncoder().encode(message)
                try db.execute(sql: "UPDATE outbox SET value = ? WHERE id = ?", arguments: [value, message.id])
            }
        }
    }

    public func updateMessage(_ message: QueuedMessage) throws {
        try checkOpen()
        let data = try JSONEncoder().encode(message)
        try database.write { try $0.execute(sql: "UPDATE outbox SET value = ? WHERE id = ?", arguments: [data, message.id]) }
    }

    func hasQueuedMessage(_ id: String) throws -> Bool {
        try checkOpen()
        return try database.read { db in
            try Int.fetchOne(db, sql: "SELECT 1 FROM outbox WHERE id = ?", arguments: [id]) != nil
        }
    }

    @discardableResult
    public func acknowledgeMessage(_ id: String, for agentID: String? = nil) throws -> Bool {
        try checkOpen()
        let removed = try database.write { db in
            if let agentID {
                // A stream echo can be from any conversation on the account.
                // Only decode the destination, never the queued picture bytes.
                struct Destination: Decodable { let agentID: String }
                guard let data = try Data.fetchOne(db, sql: "SELECT value FROM outbox WHERE id = ?", arguments: [id]),
                      try JSONDecoder().decode(Destination.self, from: data).agentID == agentID else { return false }
            }
            try db.execute(sql: "DELETE FROM outbox WHERE id = ?", arguments: [id])
            return db.changesCount > 0
        }
        if removed, agentID != nil {
            recentConfirmations.append(id)
            if recentConfirmations.count > 256 { recentConfirmations.removeFirst() }
        }
        return removed
    }
}

extension SyncStorage: IntentStorage {
    public func intents() throws -> [Intent] {
        try checkOpen()
        return try database.read { db in
            try GRDB.Row.fetchAll(db, sql: "SELECT value FROM intent").compactMap {
                try? JSONDecoder().decode(Intent.self, from: $0["value"] as Data)
            }
        }
    }

    public func saveIntent(_ intent: Intent) throws {
        try checkOpen()
        let data = try JSONEncoder().encode(intent)
        try database.write { db in
            try db.execute(sql: """
                INSERT INTO intent(slot, id, value) VALUES (?, ?, ?)
                ON CONFLICT(slot) DO UPDATE SET id = excluded.id, value = excluded.value
                """, arguments: [intent.slot, intent.id, data])
        }
    }

    public func updateIntent(_ intent: Intent) throws {
        try checkOpen()
        let data = try JSONEncoder().encode(intent)
        try database.write { try $0.execute(sql: "UPDATE intent SET value = ? WHERE id = ?", arguments: [data, intent.id]) }
    }

    public func removeIntent(id: String) throws {
        try checkOpen()
        try database.write { try $0.execute(sql: "DELETE FROM intent WHERE id = ?", arguments: [id]) }
    }
}
