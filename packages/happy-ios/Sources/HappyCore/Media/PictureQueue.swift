import Foundation

/// The order pictures are read from a server in: what is on screen first,
/// a few at a time. A list asks for every row's picture at once; without an
/// order the ones scrolled past compete with the ones being looked at.
///
/// Nothing is told when a row moves. Whoever waits says where its picture
/// is (`Place`) each time a place in the queue comes free, so a row scrolled
/// away falls behind and one scrolled back goes ahead by themselves.
///
/// - At most `limit` reads at once, and of those at most `offscreenLimit`
///   for pictures not on screen, so one that comes on screen starts at once.
/// - One read per key, shared by everyone waiting for it.
/// - A read nobody waits for any more isn't started. One under way goes on
///   (it is nearly here, and kept once read) unless a picture on screen
///   needs its place.
@MainActor
public final class PictureQueue {
    public enum Rank: Int, Comparable, Sendable {
        /// On screen now.
        case visible
        /// Asked for by a row not on screen: scrolled away, or not yet in.
        case nearby
        /// Nothing waits to draw it.
        case background
        public static func < (a: Self, b: Self) -> Bool { a.rawValue < b.rawValue }
    }

    /// Where a waiting picture is now.
    public typealias Place = @MainActor () -> Rank
    public typealias Fetch = @Sendable () async -> Data?

    public nonisolated static let defaultLimit = 6
    public nonisolated static let defaultOffscreenLimit = 2
    /// Happy Cloud's reads share one HTTP/2 connection, where one more costs
    /// no handshake: at 6 a full home came in later than with no queue at
    /// all, and past 16 the pictures on screen wait for the others' bytes.
    public nonisolated static let cloudLimit = 16
    public nonisolated static let cloudOffscreenLimit = 6

    /// The queue for a server's pictures, by how they are read.
    public nonisolated static func reading(cloud: Bool) -> PictureQueue {
        cloud ? PictureQueue(limit: cloudLimit, offscreenLimit: cloudOffscreenLimit) : PictureQueue()
    }

    @MainActor private final class Job {
        let key: String
        let order: Int
        let fetch: Fetch
        var waiters: [UUID: (place: Place, continuation: CheckedContinuation<Data?, Never>)] = [:]
        var task: Task<Void, Never>?

        init(key: String, order: Int, fetch: @escaping Fetch) {
            self.key = key
            self.order = order
            self.fetch = fetch
        }

        /// The best of its waiters' places; nil once nobody waits.
        var rank: Rank? { waiters.values.lazy.map { $0.place() }.min() }
    }

    private let limit: Int
    private let offscreenLimit: Int
    private var jobs: [String: Job] = [:]
    private var asked = 0
    private var pumping = false

    public nonisolated init(limit: Int = defaultLimit, offscreenLimit: Int = defaultOffscreenLimit) {
        self.limit = limit
        self.offscreenLimit = offscreenLimit
    }

    /// `key`'s bytes, read by `fetch` in its turn; nil when they can't be
    /// had, or once the caller is cancelled.
    public func data(_ key: String, place: @escaping Place = { .visible }, fetch: @escaping Fetch) async -> Data? {
        let id = UUID()
        return await withTaskCancellationHandler {
            await withCheckedContinuation { continuation in
                guard !Task.isCancelled else { return continuation.resume(returning: nil) }
                let job = jobs[key] ?? Job(key: key, order: asked, fetch: fetch)
                asked += 1
                job.waiters[id] = (place, continuation)
                jobs[key] = job
                pumpSoon()
            }
        } onCancel: {
            Task { @MainActor in self.leave(key, id) }
        }
    }

    private func leave(_ key: String, _ id: UUID) {
        guard let job = jobs[key], let waiter = job.waiters.removeValue(forKey: id) else { return }
        waiter.continuation.resume(returning: nil)
        guard job.waiters.isEmpty else { return }
        if job.task == nil { jobs[key] = nil } else { pumpSoon() }
    }

    /// Once for every picture asked for together, after their rows are laid out.
    private func pumpSoon() {
        guard !pumping else { return }
        pumping = true
        Task { @MainActor in
            pumping = false
            pump()
        }
    }

    private func pump() {
        var waiting: [(job: Job, rank: Rank)] = []
        var abandoned: [Job] = []
        var running = 0, offscreen = 0
        for job in jobs.values {
            let rank = job.rank
            if job.task == nil {
                if let rank { waiting.append((job, rank)) }
            } else {
                running += 1
                if rank != .visible { offscreen += 1 }
                if rank == nil { abandoned.append(job) }
            }
        }
        waiting.sort { ($0.rank, $0.job.order) < ($1.rank, $1.job.order) }
        for (job, rank) in waiting {
            if rank == .visible {
                if running >= limit {
                    guard let dropped = abandoned.popLast() else { return }
                    dropped.task?.cancel()
                    jobs[dropped.key] = nil
                    running -= 1
                    offscreen -= 1
                }
            } else {
                guard running < limit, offscreen < offscreenLimit else { return }
                offscreen += 1
            }
            running += 1
            start(job)
        }
    }

    private func start(_ job: Job) {
        let fetch = job.fetch
        job.task = Task.detached(priority: .userInitiated) {
            let data = await fetch()
            await self.finish(job, data)
        }
    }

    private func finish(_ job: Job, _ data: Data?) {
        // Dropped for another meanwhile, and maybe asked for again since.
        guard jobs[job.key] === job else { return }
        jobs[job.key] = nil
        for waiter in job.waiters.values { waiter.continuation.resume(returning: data) }
        pump()
    }
}
