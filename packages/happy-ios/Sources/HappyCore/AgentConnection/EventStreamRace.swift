import Foundation
import HappyWire

/// One reader normally, two while returning from the background or
/// checking a missed Cloud heartbeat. A losing reader cannot deliver a
/// frame after the winner. Cancellation closes only its own flow.
///
/// A foreground race must establish liveness within `limit`. On an
/// already live stream the original reader has its own byte watchdog,
/// which can see late heartbeats even when no events are being sent.
actor EventStreamRace {
    nonisolated let id: UUID
    typealias Open = @Sendable (String?) async throws -> AsyncThrowingStream<ServerSentEvent, Error>
    nonisolated let stream: AsyncThrowingStream<ServerSentEvent, Error>
    private let output: AsyncThrowingStream<ServerSentEvent, Error>.Continuation
    private let open: Open
    private let limit: Duration
    /// Hears the winner's frames as they arrive, ahead of whoever reads
    /// `stream`, which can be behind on the frames before.
    private let direct: (@Sendable (ServerSentEvent) async -> Void)?
    private var readers: [UUID: Task<Void, Never>] = [:]
    private var winner: UUID?
    private var incumbent: UUID?
    private var deadline: Task<Void, Never>?
    private var closed = false

    init(id: UUID = UUID(), limit: Duration = .seconds(5), direct: (@Sendable (ServerSentEvent) async -> Void)? = nil, open: @escaping Open) {
        self.id = id
        self.open = open
        self.limit = limit
        self.direct = direct
        (stream, output) = AsyncThrowingStream.makeStream()
    }

    func start(after cursor: String?, openingLimit: Duration? = nil) {
        guard !closed, readers.isEmpty else { return }
        add(after: cursor)
        if let openingLimit { expireAfter(openingLimit) }
    }

    func race(after cursor: String?, within remaining: Duration? = nil) {
        guard !closed else { return }
        // Foregrounding during a heartbeat probe reuses the two readers,
        // with the ordinary foreground deadline and verification rules.
        if remaining == nil, incumbent != nil {
            incumbent = nil
            expireAfter(limit)
            return
        }
        guard readers.count == 1 else { return }
        if remaining != nil {
            guard let winner else { return }
            incumbent = winner
        }
        winner = nil
        add(after: cursor, freshConnection: remaining != nil)
        expireAfter(remaining ?? limit)
    }

    private func expireAfter(_ limit: Duration) {
        deadline?.cancel()
        deadline = Task { [weak self] in
            guard (try? await Task.sleep(for: limit)) != nil else { return }
            await self?.expire()
        }
    }

    private func expire() {
        guard !Task.isCancelled, !closed, winner == nil else { return }
        if let incumbent, readers[incumbent] != nil {
            // A probe may time out while the original hears comments. Its
            // independent silence deadline will close it if both went quiet.
            select(incumbent)
        } else {
            finish(PairingError.unavailable)
        }
    }

    private func add(after cursor: String?, freshConnection: Bool = false) {
        guard !closed else { return }
        let id = UUID(), open = open
        readers[id] = Task { [weak self] in
            do {
                // An HTTP/2 connection with no incoming packets can also
                // trap a second request. Only the silence probe bypasses it.
                let source = try await CloudHTTPPool.$freshConnection.withValue(freshConnection) {
                    try await open(cursor)
                }
                for try await frame in source {
                    guard !Task.isCancelled else { return }
                    await self?.receive(frame, from: id)
                }
                await self?.ended(id, error: nil)
            } catch { await self?.ended(id, error: error) }
        }
    }

    private func receive(_ frame: ServerSentEvent, from id: UUID) async {
        guard !closed, readers[id] != nil else { return }
        if winner == nil, readers.count > 1 || incumbent != nil {
            if let incumbent, id != incumbent, frame.event != "hello" { return }
            // A malformed frame must not beat a working connection.
            guard let value = try? JSONValue.decode(Data(frame.data.utf8)), value.objectValue != nil else { return }
            if frame.event == "hello", value["cursor"]?.stringValue == nil { return }
        }
        if winner == nil { select(id) }
        guard winner == id else { return }
        output.yield(frame)
        await direct?(frame)
    }

    private func select(_ id: UUID) {
        incumbent = nil
        winner = id
        deadline?.cancel(); deadline = nil
        for (other, task) in readers where other != id { task.cancel() }
        readers = readers.filter { $0.key == id }
    }

    private func ended(_ id: UUID, error: (any Error)?) {
        guard readers.removeValue(forKey: id) != nil, !closed else { return }
        if let incumbent, id != incumbent, readers[incumbent] != nil { select(incumbent) }
        guard readers.isEmpty else { return }
        finish(error)
    }

    private func finish(_ error: (any Error)?) {
        closed = true
        deadline?.cancel(); deadline = nil
        readers.values.forEach { $0.cancel() }
        readers.removeAll()
        if let error { output.finish(throwing: error) } else { output.finish() }
    }

    func close() {
        guard !closed else { return }
        finish(nil)
    }
}
