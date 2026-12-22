import Foundation

/// What the app leaves for the share extension to show at once and offline:
/// each server it may send to, and that server's chat picker. No
/// credentials: those stay in the Keychain.
public struct ShareSnapshot: Codable, Equatable, Sendable {
    public struct Server: Codable, Equatable, Sendable, Identifiable {
        /// The connection's ID, by which its credentials are found.
        public var id: String
        public var name: String
        public var origin: String
        public var userId: String?
        public var picker: ChatPicker

        public init(id: String, name: String, origin: String, userId: String?, picker: ChatPicker) {
            self.id = id; self.name = name; self.origin = origin; self.userId = userId; self.picker = picker
        }
    }

    public var servers: [Server]
    /// The server open in the app.
    public var current: String?

    public init(servers: [Server] = [], current: String? = nil) {
        self.servers = servers; self.current = current
    }

    /// The one the picker opens on.
    public var shown: Server? { servers.first { $0.id == current } ?? servers.first }

    /// `server` as it is now, in its place, or added last.
    public mutating func put(_ server: Server) {
        if let index = servers.firstIndex(where: { $0.id == server.id }) { servers[index] = server } else { servers.append(server) }
    }

    /// Only the servers still signed in to.
    public mutating func keep(_ ids: Set<String>) {
        servers.removeAll { !ids.contains($0.id) }
        if let id = current, !ids.contains(id) { current = nil }
    }
}

/// The snapshot's file in the App Group's container, which the app writes
/// and the extension reads. Protected until the phone is first unlocked,
/// kept out of backups, and gone with the last server signed out of.
public struct ShareSnapshotFile: Sendable {
    let folder: URL
    private var file: URL { folder.appendingPathComponent("chats.json") }

    /// `container`: the App Group's.
    public init(container: URL) { folder = container.appendingPathComponent("Share", isDirectory: true) }

    /// Nil when there is none, or it can't be read: as signed out.
    public func read() -> ShareSnapshot? {
        guard let data = try? Data(contentsOf: file) else { return nil }
        return try? JSONDecoder().decode(ShareSnapshot.self, from: data)
    }

    public func write(_ snapshot: ShareSnapshot) throws {
        guard !snapshot.servers.isEmpty else { return wipe() }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        var place = folder
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? place.setResourceValues(values)
        #if os(iOS)
        let options: Data.WritingOptions = [.atomic, .completeFileProtectionUntilFirstUserAuthentication]
        #else
        let options: Data.WritingOptions = [.atomic]
        #endif
        try JSONEncoder().encode(snapshot).write(to: file, options: options)
    }

    public func wipe() { try? FileManager.default.removeItem(at: folder) }
}
