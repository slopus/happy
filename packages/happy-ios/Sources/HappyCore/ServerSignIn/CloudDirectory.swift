import Foundation

/// Account sessions outlive any one connect flow, including a flow that
/// never adds a server. The directory owns one renewal loop per session.
@MainActor
public final class CloudDirectory {
    public struct Entry: Identifiable, Sendable {
        let version: CloudAccountStore.Version
        public var id: String { version.id }
        public let me: CloudMe
        public internal(set) var session: CloudAccount?
    }

    /// A provider sign-in, expiry or removal changes the membership of a
    /// live picker. A normal refresh keeps the session and its rows intact.
    public static let didChange = Notification.Name("CloudDirectory.didChange")
    public private(set) var entries: [Entry] = [] {
        didSet { NotificationCenter.default.post(name: Self.didChange, object: self) }
    }

    public func contains(_ entry: Entry) -> Bool {
        entries.contains { $0.version == entry.version && $0.session === entry.session }
    }
    private let store: CloudAccountStore
    private let http: any HTTPTransport
    private var loaded = false
    private var foreground = true
    private var tasks: [String: Task<Void, Never>] = [:]
    private var changing: Set<String> = []
    private var loading: Task<[Entry], any Error>?

    public init(backend: any AccountKeychainBackend, http: any HTTPTransport = NoRedirectURLSessionTransport(),
                now: @escaping @Sendable () -> Date = Date.init) {
        store = CloudAccountStore(backend: backend, now: now)
        self.http = http
    }

    deinit { for task in tasks.values { task.cancel() } }

    public func entry(for session: CloudAccount?) -> Entry? {
        guard let session else { return nil }
        return entries.first { $0.session === session }
    }

    private var expired: CloudAccount.Expired {
        { [weak self] version in
            guard let self, let index = self.entries.firstIndex(where: { $0.version == version }) else { return }
            self.entries[index].session = nil
            self.tasks.removeValue(forKey: version.id)?.cancel()
        }
    }

    /// No network wait on the startup path. Requests share the first
    /// refresh with the loop. A locked Keychain is retried on foreground.
    func restore() async throws {
        guard !loaded else { return }
        let load = loading ?? Task { try await store.restore(http: http, expired: expired) }
        loading = load
        defer { if loading == load { loading = nil } }
        let saved = try await load.value
        guard !loaded else { return }
        loaded = true
        entries = saved
        for entry in entries { maintain(entry) }
    }

    /// Validate the stable directory ID before saving any provider's grant.
    @discardableResult
    public func keep(_ session: CloudAccount, whileShown: () -> Bool = { true }) async throws -> Entry {
        try await restore()
        let me = try await session.me()
        guard whileShown(), changing.insert(me.id).inserted else { throw CancellationError() }
        defer { changing.remove(me.id) }
        let saved = try await session.keep(me, in: store, expired: expired)
        if let index = entries.firstIndex(where: { $0.id == saved.id }) {
            let prior = entries[index].session
            entries[index] = saved
            if let prior, prior !== session { Task { await prior.signOut() } }
        } else {
            entries.append(saved)
        }
        maintain(saved)
        return saved
    }

    /// First make removal durable. The account actor is then retired and
    /// its family revoked independently of local server cleanup.
    func remove(_ entry: Entry) async throws {
        guard entries.contains(where: { $0.version == entry.version }), changing.insert(entry.me.id).inserted else {
            throw CloudAccountError.signInRequired
        }
        defer { changing.remove(entry.me.id) }
        try await store.remove(entry.version)
        tasks.removeValue(forKey: entry.id)?.cancel()
        entries.removeAll { $0.version == entry.version }
        if let session = entry.session { Task { await session.signOut() } }
    }

    public func setForeground(_ active: Bool) {
        guard active != foreground else { return }
        foreground = active
        if !active {
            for task in tasks.values { task.cancel() }
            tasks.removeAll()
        } else if loaded {
            for entry in entries { maintain(entry, force: true) }
        } else {
            Task { try? await restore() }
        }
    }

    private func maintain(_ entry: Entry, force: Bool = false) {
        tasks.removeValue(forKey: entry.id)?.cancel()
        guard foreground, let session = entry.session else { return }
        tasks[entry.id] = Task {
            var force = force
            var retry = 1
            while !Task.isCancelled {
                do {
                    try await session.renew(force: force)
                    force = false
                    retry = 1
                    try await Task.sleep(for: .seconds(await session.renewalDelay()))
                } catch CloudAccountError.signInRequired { break }
                catch is CancellationError { break }
                catch {
                    // Stay inside the rotation grace period on a lost reply.
                    try? await Task.sleep(for: .seconds(retry))
                    retry = min(30, retry * 2)
                }
            }
        }
    }
}
