import Foundation

/// Says when a server's onboarding is to be read again, from its event
/// stream alone: once at each `hello` (the stream opened, or opened again
/// after it was lost, so whatever was missed meanwhile is covered) and
/// once for each `onboarding.updated`, which the server announces after
/// every write that changes a gate. Nothing is read on a timer.
///
/// For a server whose sync engine isn't running, as the one an onboarding
/// chat sets up: the stream is this watch's own, open from `start` to
/// `stop`. A stream that can't be opened is asked for again after a wait
/// that doubles (`first` to `most`), with one read when it first fails so
/// what is shown isn't older than the outage; a server that refuses the
/// sign-in (401, 403: signed out, or still on the wait list) is left alone
/// until the next `start`.
public final class OnboardingWatch: @unchecked Sendable {
    public typealias Events = @Sendable () async throws -> AsyncThrowingStream<ServerSentEvent, Error>

    /// The event a gate change is announced with.
    public static let event = "onboarding.updated"

    private let events: Events
    private let read: @Sendable () async -> Void
    private let first: Duration
    private let most: Duration
    private let lock = NSLock()
    private var task: Task<Void, Never>?

    public init(events: @escaping Events, first: Duration = .seconds(1), most: Duration = .seconds(30), read: @escaping @Sendable () async -> Void) {
        self.events = events
        self.read = read
        self.first = first
        self.most = most
    }

    /// Over `client`'s own event stream, from now on: what came before it the `hello`'s read covers.
    public convenience init(client: AgentClient, read: @escaping @Sendable () async -> Void) {
        self.init(events: { try await client.events(after: nil) }, read: read)
    }

    deinit { task?.cancel() }

    public var watching: Bool { lock.withLock { task != nil } }

    /// Opens the stream, unless it is open or being opened.
    public func start() {
        lock.withLock {
            guard task == nil else { return }
            task = Task { [events, read, first, most] in await Self.run(events: events, read: read, first: first, most: most) }
        }
    }

    /// Closes the stream and ends any wait to open it again.
    public func stop() {
        lock.withLock { task?.cancel(); task = nil }
    }

    /// Whether `frame` announces a gate change: by the frame's name, or by its envelope's type.
    static func announces(_ frame: ServerSentEvent) -> Bool {
        if frame.event == event { return true }
        struct Envelope: Decodable { let type: String? }
        guard frame.data.contains(event) else { return false }
        return (try? JSONDecoder().decode(Envelope.self, from: Data(frame.data.utf8)))?.type == event
    }

    private static func run(events: Events, read: @Sendable () async -> Void, first: Duration, most: Duration) async {
        var wait = first
        // The outage was read for already: only the stream is asked for until it says hello again.
        var readDown = false
        while !Task.isCancelled {
            var opened: ContinuousClock.Instant?
            do {
                for try await frame in try await events() {
                    if Task.isCancelled { return }
                    if frame.event == "hello" {
                        opened = .now
                        readDown = false
                        await read()
                    } else if announces(frame) {
                        await read()
                    }
                }
            } catch AgentClientError.revoked {
                return
            } catch AgentClientError.status(let status, _, _) where status == 401 || status == 403 {
                return
            } catch {}
            if Task.isCancelled { return }
            if opened == nil, !readDown {
                readDown = true
                await read()
                if Task.isCancelled { return }
            }
            // A stream that stayed open starts over; one that keeps closing is asked for ever less often.
            if let opened, ContinuousClock.now - opened >= most { wait = first }
            guard (try? await Task.sleep(for: wait)) != nil else { return }
            wait = min(wait * 2, most)
        }
    }
}
