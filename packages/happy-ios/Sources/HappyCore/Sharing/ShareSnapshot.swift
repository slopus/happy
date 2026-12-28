import Foundation
import HappyWire

/// What the app leaves for the share extension to show at once and offline:
/// each server it may send to, that server's chat picker, and how the app
/// looks and speaks. No credentials: those stay in the Keychain.
public struct ShareSnapshot: Codable, Equatable, Sendable {
    public struct Server: Codable, Equatable, Sendable, Identifiable {
        /// The connection's ID, by which its credentials are found.
        public var id: String
        public var name: String
        /// Its address; empty for a connection the extension can't use (a
        /// computer's, another server's), which is listed only to say so.
        public var origin: String
        public var userId: String?
        public var picker: ChatPicker

        public init(id: String, name: String, origin: String, userId: String?, picker: ChatPicker) {
            self.id = id; self.name = name; self.origin = origin; self.userId = userId; self.picker = picker
        }

        public static func signedOut(id: String, name: String) -> Self {
            var row = Self(id: id, name: name, origin: "", userId: nil, picker: ChatPicker())
            row.needsSignIn = true
            return row
        }

        public private(set) var needsSignIn: Bool?
        public var isCLI: Bool { id.hasPrefix(ShareAccess.relayPrefix) }
        public var paired: Bool { id.hasPrefix("direct-") }
        public var takesShares: Bool { needsSignIn != true && (isCLI || paired || (try? AgentOrigin(origin)) != nil) }
    }

    public var servers: [Server]
    /// The server open in the app.
    public var current: String?

    /// The app's language, by its code.
    public var language: String?
    /// The app's look, as `LocalSettings` keeps it.
    public var preference: String?
    public var theme: JSONValue?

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

    #if os(iOS)
    static let protected: Data.WritingOptions = [.atomic, .completeFileProtectionUntilFirstUserAuthentication]
    #else
    static let protected: Data.WritingOptions = [.atomic]
    #endif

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
        try JSONEncoder().encode(snapshot).write(to: file, options: Self.protected)
    }

    public func wipe() { try? FileManager.default.removeItem(at: folder) }

    /// The avatars of `id`'s chats, small. `writes`: the app's; the
    /// extension only reads them, so it can't bring back what was wiped.
    public func pictures(of id: String, writes: Bool = false) -> SharePictures {
        SharePictures(folder: folder.appendingPathComponent("pictures", isDirectory: true).appendingPathComponent(OfflineFile.digest(id), isDirectory: true), writes: writes)
    }

    /// Removes the avatars of servers no longer listed.
    public func keepPictures(of ids: Set<String>) {
        let pictures = folder.appendingPathComponent("pictures", isDirectory: true), kept = Set(ids.map(OfflineFile.digest))
        for name in (try? FileManager.default.contentsOfDirectory(atPath: pictures.path)) ?? [] where !kept.contains(name) {
            try? FileManager.default.removeItem(at: pictures.appendingPathComponent(name))
        }
    }
}

/// Where a picture's bytes are kept, by where it is served and its hash.
public protocol PictureKeep: Sendable {
    func picture(_ path: String, thumbhash: String?) -> Data?
    func keepPicture(_ data: Data, path: String, thumbhash: String?)
    /// Keeps nothing under `path` any more.
    func dropPicture(_ path: String)
}

extension PictureKeep {
    public func dropPicture(_ path: String) {}
}

extension OfflineFile: PictureKeep {}

public struct SharePictures: PictureKeep {
    let folder: URL
    let writes: Bool

    private func url(_ path: String, _ thumbhash: String?) -> URL { folder.appendingPathComponent(OfflineFile.digest(path + "#" + (thumbhash ?? ""))) }

    public func picture(_ path: String, thumbhash: String?) -> Data? { try? Data(contentsOf: url(path, thumbhash)) }

    public func keepPicture(_ data: Data, path: String, thumbhash: String?) {
        guard writes else { return }
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try? data.write(to: url(path, thumbhash), options: ShareSnapshotFile.protected)
    }

    /// Removes every picture but these.
    public func keep(_ pictures: [(path: String, thumbhash: String?)]) {
        let kept = Set(pictures.map { url($0.path, $0.thumbhash).lastPathComponent })
        for name in (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? [] where !kept.contains(name) {
            try? FileManager.default.removeItem(at: folder.appendingPathComponent(name))
        }
    }
}

/// A chat the system's share sheet offers by itself, among the people one
/// often sends to, as its donated intent names it.
public struct ShareTarget: Equatable, Sendable {
    public var server: String
    public var destination: ChatPicker.Destination

    public init(server: String, destination: ChatPicker.Destination) { self.server = server; self.destination = destination }

    public init?(identifier: String) {
        let parts = identifier.split(separator: "|", maxSplits: 2, omittingEmptySubsequences: false).map(String.init)
        guard parts.count == 3, !parts[0].isEmpty, !parts[2].isEmpty else { return nil }
        server = parts[0]
        switch parts[1] {
        case "channel": destination = .channel(parts[2])
        case "agent": destination = .agent(parts[2])
        default: return nil
        }
    }

    /// Nil for a person without a DM: once sent to, it is a channel.
    public var identifier: String? {
        switch destination {
        case .channel(let id): "\(server)|channel|\(id)"
        case .agent(let id): "\(server)|agent|\(id)"
        case .person: nil
        }
    }
}

/// The App Group the app and its share extension are both in. Its name is
/// also the Keychain group of the access tokens: iOS makes every App Group
/// one, after the app's own, so what the app already keeps stays put.
public struct ShareGroup: Sendable {
    public let id: String

    /// `app`: the app's bundle ID, which the extension's begins with.
    public init(app: String) { id = "group.\(app).share" }

    /// The extension's own, from its bundle ID.
    public init?(extension bundle: String) {
        guard bundle.hasSuffix(".Share") else { return nil }
        self.init(app: String(bundle.dropLast(".Share".count)))
    }

    /// Nil in a build without the group.
    public var snapshot: ShareSnapshotFile? {
        #if canImport(Darwin)
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: id).map(ShareSnapshotFile.init)
        #else
        nil
        #endif
    }

    #if canImport(Security)
    public var access: KeychainShareAccessStore { KeychainShareAccessStore(backend: SecurityKeychainBackend(accessGroup: id)) }
    #endif
}
