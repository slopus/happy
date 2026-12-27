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
        var seed: Data?
        var added: Date
    }

    struct Proof: Encodable, Sendable {
        let publicKey: String
        let nonce: String
        let timestamp: Int64
        let signature: String
    }

    /// Binds the returned session to exactly the key used on that attempt.
    struct Source: Sendable {
        let publicKey: String
        let existing: Version?
    }

    private let backend: any AccountKeychainBackend
    private let service: String
    private let issuer: String
    private let random: any RandomSource
    private let now: @Sendable () -> Date
    private static let pending = "pending-key"

    init(backend: any AccountKeychainBackend, issuer: String = HappyCloud.accounts, random: any RandomSource = SystemRandom(), now: @escaping @Sendable () -> Date = Date.init) {
        self.backend = backend
        self.random = random
        self.now = now
        self.issuer = issuer
        service = "happy-ios:cloud-sessions:" + Self.digest(issuer + "\n" + HappyCloud.api)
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

    /// A new key is durable *before* the first request. An interrupted
    /// creation resumes with the same pending key on the next explicit tap.
    func proof(for existing: Version?) throws -> (Proof, Source) {
        let seed: Data
        if let existing {
            guard let saved = try current(existing).seed else { throw CloudAccountError.signInRequired }
            seed = saved
        } else if let pending = try backend.copyData(query(Self.pending)) {
            seed = pending
        } else {
            seed = random.bytes(32)
            guard try backend.add(query(Self.pending), data: seed, accessibility: .afterFirstUnlockThisDeviceOnly) == .added else {
                throw CloudAccountError.invalidResponse
            }
        }
        let key = try SigningKeyPair(seed: seed)
        let publicKey = Base64.encodeURL(key.publicKey)
        let nonce = Base64.encodeURL(random.bytes(32))
        let timestamp = Int64(now().timeIntervalSince1970)
        let text = ["happy-anonymous-auth:v1", issuer, publicKey, String(timestamp), nonce].joined(separator: "\n")
        let signature = try key.sign(Data(text.utf8))
        return (Proof(publicKey: publicKey, nonce: nonce, timestamp: timestamp, signature: Base64.encodeURL(signature)),
                Source(publicKey: publicKey, existing: existing))
    }

    func install(_ me: CloudMe, token: String, source: Source?) throws -> Version {
        guard !me.id.isEmpty, !token.isEmpty else { throw CloudAccountError.invalidResponse }
        let id = id(me), prior = try read(id)
        var seed = prior?.seed
        if let source {
            if let existing = source.existing {
                guard existing.id == id, existing.revision == prior?.revision else { throw CloudAccountError.signInRequired }
            } else {
                seed = try backend.copyData(query(Self.pending))
            }
            guard me.anonymous != false, let seed, prior?.seed == nil || prior?.seed == seed,
                  try Base64.encodeURL(SigningKeyPair(seed: seed).publicKey) == source.publicKey else { throw CloudAccountError.invalidResponse }
        }
        let record = Record(me: me, revision: UUID(), refreshToken: token, seed: seed, added: prior?.added ?? now())
        try save(record)
        if let source, source.existing == nil { try backend.removeAccount(query(Self.pending)) }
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

    func remove(_ version: Version, includingKey: Bool) throws -> Bool {
        var record = try current(version)
        if !includingKey, record.seed != nil {
            record.refreshToken = nil
            try save(record)
            return true
        }
        try backend.removeAccount(query(version.id))
        return false
    }

    func restore(http: any HTTPTransport, expired: @escaping CloudAccount.Expired) throws -> [CloudDirectory.Entry] {
        let records = try backend.accounts(service: service).filter { $0 != Self.pending }.compactMap { id -> Record? in
            do { return try read(id) } catch is DecodingError { return nil } catch CloudAccountError.invalidResponse { return nil }
        }
        return records.sorted { $0.added < $1.added }.map { record in
            let version = Version(id: id(record.me), revision: record.revision)
            let session = record.refreshToken.map { token in
                CloudAccount(restoring: token, store: self, version: version, http: http, now: now, expired: expired)
            }
            return CloudDirectory.Entry(version: version, me: record.me, hasKey: record.seed != nil, session: session)
        }
    }
}
