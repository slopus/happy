import Foundation
import HappyCrypto

/// Keychain-only account records. Each deployment has its own service, each
/// directory ID its own item. No endpoint or access token is deserialized.
actor CloudAccountStore {
    struct Version: Equatable, Sendable {
        let id: String
        let revision: UUID
    }

    private struct Record: Codable {
        var me: CloudMe
        var revision: UUID
        var refreshToken: String?
        var added: Date
    }

    private let backend: any AccountKeychainBackend
    private let service: String
    private let now: @Sendable () -> Date

    init(backend: any AccountKeychainBackend, now: @escaping @Sendable () -> Date = Date.init) {
        self.backend = backend
        self.now = now
        service = "happy-ios:cloud-sessions:" + Self.digest(HappyCloud.accounts + "\n" + HappyCloud.api)
    }

    private static func digest(_ value: String) -> String { Base64.encodeURL(Hashing.sha256(Data(value.utf8))) }
    private func id(_ me: CloudMe) -> String { Self.digest(service + "\n" + me.id) }

    private func query(_ id: String) -> KeychainItemQuery {
        let data = Data(id.utf8)
        return KeychainItemQuery(service: service, account: data, generic: data)
    }

    private func read(_ id: String) throws -> Record? {
        guard let data = try backend.copyData(query(id)) else { return nil }
        let record = try JSONDecoder().decode(Record.self, from: data)
        guard !record.me.id.isEmpty, self.id(record.me) == id else { throw CloudAccountError.invalidResponse }
        return record
    }

    private func current(_ version: Version) throws -> Record {
        guard let record = try read(version.id), record.revision == version.revision else { throw CloudAccountError.signInRequired }
        return record
    }

    private func save(_ record: Record) throws {
        let item = query(id(record.me)), data = try JSONEncoder().encode(record)
        if try backend.add(item, data: data, accessibility: .afterFirstUnlockThisDeviceOnly) == .duplicate {
            try backend.update(item, data: data, accessibility: .afterFirstUnlockThisDeviceOnly)
        }
    }

    func install(_ me: CloudMe, token: String) throws -> Version {
        guard !me.id.isEmpty, !token.isEmpty else { throw CloudAccountError.invalidResponse }
        let id = id(me), prior = try read(id)
        let record = Record(me: me, revision: UUID(), refreshToken: token, added: prior?.added ?? now())
        try save(record)
        return Version(id: id, revision: record.revision)
    }

    /// Compare and write on the same actor. A refresh finishing after a
    /// removal or a second sign-in can never recreate the former item.
    func rotate(_ version: Version, token: String?) throws {
        var record = try current(version)
        guard record.refreshToken != nil else { throw CloudAccountError.signInRequired }
        record.refreshToken = token
        try save(record)
    }

    func remove(_ version: Version) throws {
        _ = try current(version)
        try backend.removeAccount(query(version.id))
    }

    func restore(http: any HTTPTransport, expired: @escaping CloudAccount.Expired) throws -> [CloudDirectory.Entry] {
        let records = try backend.accounts(service: service).compactMap { id -> Record? in
            do { return try read(id) } catch is DecodingError { return nil } catch CloudAccountError.invalidResponse { return nil }
        }
        return records.sorted { $0.added < $1.added }.map { record in
            let version = Version(id: id(record.me), revision: record.revision)
            let session = record.refreshToken.map { token in
                CloudAccount(restoring: token, store: self, version: version, http: http, now: now, expired: expired)
            }
            return CloudDirectory.Entry(version: version, me: record.me, session: session)
        }
    }
}
