import Foundation
import HappyWire

/// The routes the picker reads. There are no others: stickers and packs are
/// made, added and published by an agent, never here.
public protocol StickerRoutes: Sendable {
    func stickers() async throws -> StickerShelf
    /// Nil for a pack this member may not see, or that is gone.
    func stickerPack(_ id: String) async throws -> StickerPack?
}

extension AgentClient: StickerRoutes {
    public func stickers() async throws -> StickerShelf { try await decode(StickerShelf.self, "GET", "/v0/stickers") }

    public func stickerPack(_ id: String) async throws -> StickerPack? {
        do {
            return try await decode(Packed.self, "GET", "/v0/stickers/packs/\(Self.escape(id))").pack
        } catch AgentClientError.status(404, _, _) { return nil }
    }

    private struct Packed: Decodable { var pack: StickerPack }

    /// Sends a sticker with `post`. One whose bytes changed under the send
    /// goes once more by itself; one that is gone, or no longer this
    /// member's, is told to `stickerRefusals` as well as thrown.
    func sendingSticker<T>(_ post: () async throws -> T) async throws -> T {
        do {
            do { return try await post() } catch AgentClientError.status(409, code: "sticker_changed", _) { return try await post() }
        } catch AgentClientError.status(400, code: "sticker_not_found", let message) {
            stickerRefusals.heard()
            throw AgentClientError.status(400, code: "sticker_not_found", message: message)
        }
    }

    /// The bytes of a sticker's image; they never change.
    public static func stickerImagePath(_ digest: String) -> String { "/v0/stickers/images/\(escape(digest))" }
}

/// Tells the picker that a sticker it offered couldn't be sent any more.
public final class StickerRefusals: @unchecked Sendable {
    private let lock = NSLock()
    private var listener: (@Sendable () -> Void)?

    func listen(_ listener: @escaping @Sendable () -> Void) { lock.withLock { self.listener = listener } }
    func heard() { lock.withLock { listener }?() }
}

/// One server's stickers as this member may send them
/// (`capabilities.stickers`): read on start, on every reconnect and when
/// the stream says they changed. Kept on the phone, so the picker opens
/// with them at once and without a network.
public actor StickerLibrary {
    public static let capability = "stickers"
    static let events: Set<String> = ["stickers.updated", "stickers.recents.updated"]
    static let resource = "stickers.shelf"

    public struct State: Equatable, Sendable {
        /// Something to show: kept from last time or read.
        public var loaded = false
        /// The last read failed; what shows is what was kept.
        public var failed = false
        public var shelf = StickerShelf()
        /// How many sends found their sticker gone: one more, and the
        /// composer says so.
        public var refused = 0

        public init(loaded: Bool = false, failed: Bool = false, shelf: StickerShelf = StickerShelf(), refused: Int = 0) {
            self.loaded = loaded
            self.failed = failed
            self.shelf = shelf
            self.refused = refused
        }
    }

    private let routes: any StickerRoutes
    private let keep: (any MessagingKeep)?
    private var state = State()
    private var listeners: [UUID: AsyncStream<State>.Continuation] = [:]
    private var running = false
    private var reading = false
    private var readAgain = false

    public init(routes: any StickerRoutes, keep: (any MessagingKeep)? = nil) {
        self.routes = routes
        self.keep = keep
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

    public var current: State { state }

    public func start() async {
        guard !running else { return }
        running = true
        if !state.loaded, let value = await keep?.read(Self.resource), let data = try? JSONEncoder().encode(value),
           let shelf = try? JSONDecoder().decode(StickerShelf.self, from: data), !state.loaded, running {
            set(State(loaded: true, shelf: shelf))
        }
        await read()
    }

    /// Stops following and forgets what was read: the server no longer has stickers.
    public func stop() {
        running = false
        set(State())
    }

    public func resync() async {
        guard running else { return }
        await read()
    }

    public func receive(_ event: JSONValue) async {
        guard running, let type = event["type"]?.stringValue, Self.events.contains(type) else { return }
        await read()
    }

    /// A sticker was just sent: it leads the member's own list at once.
    public func used(_ sticker: Sticker) {
        guard state.loaded else { return }
        var next = state
        next.shelf = state.shelf.used(sticker)
        set(next)
    }

    /// A sticker sent is gone, or no longer the member's: what they have is
    /// read again.
    public func refused() async {
        guard running else { return }
        var next = state
        next.refused += 1
        set(next)
        await read()
    }

    /// One pack, for the page a sent sticker opens; nil when it is gone.
    public func pack(_ id: String) async throws -> StickerPack? {
        try await routes.stickerPack(id)
    }

    private func read() async {
        guard !reading else { readAgain = true; return }
        reading = true
        defer { reading = false }
        repeat {
            readAgain = false
            do {
                let shelf = try await routes.stickers()
                guard running else { return }
                let changed = !state.loaded || shelf != state.shelf
                set(State(loaded: true, shelf: shelf, refused: state.refused))
                if changed, let keep, let value = try? JSONValue.decode(JSONEncoder().encode(shelf)) { await keep.write(Self.resource, value) }
            } catch {
                guard running else { return }
                var next = state
                next.failed = true
                set(next)
            }
        } while readAgain && running
    }

    private func set(_ next: State) {
        guard next != state else { return }
        state = next
        for listener in listeners.values { listener.yield(next) }
    }
}
