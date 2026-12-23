import Foundation
import HappyWire

/// Who is online, last seen when and at what, for the people on screen.
/// Read as a screen starts to show someone, moved by `presence.updated`,
/// and read again when their profile changes and on every new stream,
/// which may have missed some. In memory only.
public actor PresenceStore {
    public typealias Read = @Sendable (_ ids: [String]) async throws -> [PersonPresence]
    public static let events: Set<String> = ["presence.updated", "profile.updated"]

    private struct Watching {
        let userId: String
        let continuation: AsyncStream<PersonPresence>.Continuation
    }

    private let read: Read
    private let retry: Duration
    private var watching: [UUID: Watching] = [:]
    private var people: [String: PersonPresence] = [:]
    /// How many times each person's presence was heard on the stream: a read
    /// that began before one says nothing of it.
    private var heard: [String: Int] = [:]
    private var wanted: Set<String> = []
    private var reading: Task<Void, Never>?
    /// Between a failed read and its next try; news ends it early.
    private var nap: Task<Void, Never>?
    private var stopped = false

    public init(retry: Duration = .seconds(5), read: @escaping Read) {
        self.retry = retry
        self.read = read
    }

    /// `userId` as known now and whenever that changes, while iterated.
    /// Nothing comes until something is known of them.
    public func watch(_ userId: String) -> AsyncStream<PersonPresence> {
        let id = UUID()
        let (stream, continuation) = AsyncStream.makeStream(of: PersonPresence.self, bufferingPolicy: .bufferingNewest(1))
        guard !stopped else { continuation.finish(); return stream }
        watching[id] = Watching(userId: userId, continuation: continuation)
        continuation.onTermination = { [weak self] _ in Task { await self?.leave(id) } }
        if let known = people[userId] { continuation.yield(known) }
        want([userId])
        return stream
    }

    private func leave(_ id: UUID) {
        guard let gone = watching.removeValue(forKey: id), !isWatched(gone.userId) else { return }
        // Off screen, its events are passed over: what is held would go stale.
        people[gone.userId] = nil
        heard[gone.userId] = nil
        wanted.remove(gone.userId)
    }

    private func isWatched(_ userId: String) -> Bool { watching.values.contains { $0.userId == userId } }

    /// A stream said hello: whatever came before it may have been missed.
    public func opened() { want(Set(watching.values.map(\.userId))) }

    public func receive(_ event: JSONValue) {
        guard let payload = event["payload"], let userId = payload["userId"]?.stringValue, isWatched(userId) else { return }
        switch event["type"]?.stringValue {
        case "presence.updated":
            guard let online = payload["online"]?.boolValue else { return want([userId]) }
            heard[userId, default: 0] += 1
            var person = people[userId] ?? PersonPresence(id: userId)
            person.presence = Presence(online: online, lastSeenAt: payload["lastSeenAt"]?.numberValue)
            take(person)
        case "profile.updated":
            want([userId])
        default: break
        }
    }

    public func stop() {
        stopped = true
        reading?.cancel(); reading = nil
        nap?.cancel(); nap = nil
        for one in watching.values { one.continuation.finish() }
        watching = [:]
        people = [:]
        wanted = []
    }

    private func take(_ person: PersonPresence) {
        guard people[person.id] != person else { return }
        people[person.id] = person
        for one in watching.values where one.userId == person.id { one.continuation.yield(person) }
    }

    /// Reads `ids`, one read at a time: asked for again while it is out,
    /// someone is read once more after it.
    private func want(_ ids: Set<String>) {
        guard !stopped, !ids.isEmpty else { return }
        wanted.formUnion(ids)
        nap?.cancel()
        guard reading == nil else { return }
        reading = Task { await self.run() }
    }

    private func run() async {
        defer { reading = nil }
        var failures = 0
        while !wanted.isEmpty, !Task.isCancelled {
            let ids = Array(wanted.sorted().prefix(100))
            wanted.subtract(ids)
            let before = heard
            do {
                let answer = try await read(ids)
                guard !Task.isCancelled else { return }
                failures = 0
                for var person in answer where isWatched(person.id) {
                    if heard[person.id] != before[person.id] { person.presence = people[person.id]?.presence }
                    take(person)
                }
            } catch {
                guard !Task.isCancelled else { return }
                // Asked again a few times; after that the next stream or event does.
                failures += 1
                guard failures <= 3 else { return }
                wanted.formUnion(ids.filter(isWatched))
                let nap = Task { [wait = retry * failures] () -> Void in try? await Task.sleep(for: wait) }
                self.nap = nap
                await nap.value
                self.nap = nil
            }
        }
    }
}
