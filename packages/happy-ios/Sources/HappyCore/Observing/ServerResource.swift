import Foundation
import HappyWire

/// One of the server's documents kept on the phone (docs/offline-first.md):
/// read from disk first, then whole from the server, and again after the
/// events that name it, a burst of them read once. The handbook and the
/// memory graph are kept this way. A server that answers it unavailable
/// (`unavailable`) is said so, and what was kept is dropped.
public actor ServerResource<Value: Equatable & Sendable> {
    public struct State: Equatable, Sendable {
        public var value: Value?
        /// Something was read, from disk or the server.
        public var loaded = false
        /// The server has none for the reader.
        public var unavailable = false
        /// The last read failed, and nothing was read before it.
        public var failed = false

        public init(value: Value? = nil, loaded: Bool = false, unavailable: Bool = false, failed: Bool = false) {
            self.value = value; self.loaded = loaded; self.unavailable = unavailable; self.failed = failed
        }
    }

    public typealias Fetch = @Sendable () async throws -> JSONValue?
    public typealias Keep = @Sendable (JSONValue) async throws -> Void
    public typealias Kept = @Sendable () async throws -> JSONValue?

    private let fetch: Fetch
    private let decode: @Sendable (JSONValue) -> Value?
    private let unavailable: @Sendable (any Error) -> Bool
    private let keep: Keep
    private let kept: Kept
    private let events: @Sendable () async -> AsyncStream<Store.ConversationEvent>
    private let settle: Duration
    private var state = State()
    private var listeners: [UUID: AsyncStream<State>.Continuation] = [:]
    private var following: Task<Void, Never>?
    private var reading: Task<Void, Never>?
    private var again = false
    private var started = false

    public init(fetch: @escaping Fetch, decode: @escaping @Sendable (JSONValue) -> Value?, unavailable: @escaping @Sendable (any Error) -> Bool = { _ in false },
                keep: @escaping Keep, kept: @escaping Kept, events: @escaping @Sendable () async -> AsyncStream<Store.ConversationEvent>,
                settle: Duration = .milliseconds(400)) {
        self.fetch = fetch
        self.decode = decode
        self.unavailable = unavailable
        self.keep = keep
        self.kept = kept
        self.events = events
        self.settle = settle
    }

    /// `resource` kept under its own name in the engine's database, read
    /// again on every event whose type starts with one of `prefixes`, and
    /// on every reconnect.
    public init(engine: SyncEngine, resource: String, prefixes: [String], fetch: @escaping Fetch, decode: @escaping @Sendable (JSONValue) -> Value?,
                unavailable: @escaping @Sendable (any Error) -> Bool = { _ in false }) {
        let store = engine.spaces
        self.init(fetch: fetch, decode: decode, unavailable: unavailable,
                  keep: { try await engine.keepResource(resource, value: $0) },
                  kept: { try await engine.cachedResource(resource) },
                  events: { await store.events(matching: prefixes, onResume: true) })
    }

    public func states() -> AsyncStream<State> {
        let id = UUID()
        let (stream, continuation) = AsyncStream.makeStream(of: State.self, bufferingPolicy: .bufferingNewest(1))
        listeners[id] = continuation
        continuation.yield(state)
        continuation.onTermination = { [weak self] _ in Task { await self?.unlisten(id) } }
        return stream
    }

    private func unlisten(_ id: UUID) { listeners[id] = nil }

    private func publish() {
        for listener in listeners.values { listener.yield(state) }
    }

    public var current: State { state }

    public func start() async {
        guard !started else { return }
        started = true
        if let value = try? await kept(), let read = decode(value) {
            state.value = read
            state.loaded = true
            publish()
        }
        let events = events
        let settle = settle
        following = Task { [weak self] in
            let stream = await events()
            await self?.refresh()
            for await _ in stream {
                guard !Task.isCancelled else { return }
                // A burst of changes is read once, when it settles.
                try? await Task.sleep(for: settle)
                await self?.refresh()
            }
        }
    }

    public func stop() {
        following?.cancel()
        following = nil
        reading?.cancel()
        for listener in listeners.values { listener.finish() }
        listeners = [:]
    }

    /// Reads it again; a read asked for while one runs runs once after it.
    public func refresh() async {
        if let reading {
            again = true
            await reading.value
            return
        }
        let task = Task { await self.read() }
        reading = task
        await task.value
        reading = nil
        if again {
            again = false
            await refresh()
        }
    }

    private func read() async {
        do {
            guard let value = try await fetch() else { return set(nil, unavailable: true) }
            guard let read = decode(value) else { return failed() }
            set(read, unavailable: false)
            try? await keep(value)
        } catch is CancellationError {
        } catch {
            if unavailable(error) { set(nil, unavailable: true) } else { failed() }
        }
    }

    private func set(_ value: Value?, unavailable: Bool) {
        let next = State(value: value, loaded: true, unavailable: unavailable, failed: false)
        guard next != state else { return }
        state = next
        publish()
    }

    /// A failed read keeps what was read before; with nothing, it says so.
    private func failed() {
        guard state.value == nil, !state.failed else { return }
        state.loaded = true
        state.failed = true
        publish()
    }
}
