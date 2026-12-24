import Foundation
import HappyWire

/// Where `MessageStreams` keeps each message's copy: `Transcript`, which
/// grows a block where it is.
protocol MessageCopies {
    func holds(_ id: String) -> Bool
    mutating func put(_ message: AgentWire.Message)
    mutating func growth(ofBlock index: Int, in id: String, offset: Int, append: String) -> Conversation.Growth?
    mutating func append(_ suffix: String, toBlock index: Int, of id: String)
    mutating func remove(message id: String)
}

extension Transcript: MessageCopies {
    func holds(_ id: String) -> Bool { self[message: id] != nil }
    mutating func put(_ message: AgentWire.Message) { set(message) }
}

/// Each message's stream as happy-agent-client's `reduceMessageStream`
/// follows it (happy-agent API.md, "Runs and messages"). Deltas are taken
/// by number, never by their text: one at or below `applied` is a
/// duplicate, one past the next `seq` is a gap, which keeps the text,
/// holds the delta and dirties the copy until a whole copy comes
/// (`message.partial`, `message.updated`, a read), which then lays what was
/// held on itself. After its run finishes a message takes no more deltas
/// or partials, and after `message.deleted` nothing but its next
/// `message.created` brings it back.
///
/// The phone's reads of the conversation are whole copies without a `seq`
/// (`history`); one that began before a deletion it held leaves the
/// message deleted.
///
/// `Proofs/SyncProofs/Stream.lean` models this (`step`) and proves the copy
/// shown is one the computer had, that the final copy is never lost, and
/// that a deleted message stays deleted. `MessageStreamVectorTests` runs
/// the model's cases through this.
struct MessageStreams: Sendable {
    /// How long a dirty message waits for a whole copy before it is read
    /// again, in ms: a computer with `capabilities.messagePartials` sends
    /// one at most every 5 s. Without it none comes, and it is read at once.
    static let partialGrace: Double = 7_000
    /// At most this many deltas wait for a whole copy; older ones drop.
    static let bufferLimit = 512

    struct Delta: Equatable, Sendable {
        var messageId: String
        var blockIndex: Int
        var offset: Int
        var append: String
        var seq: Int?
        var firstSeq: Int?
    }

    struct Live: Equatable, Sendable {
        /// The `seq` of the last delta the copy holds; nil when the copy
        /// came without one (a read, an older daemon), and deltas are then
        /// taken by offset alone.
        var applied: Int?
        /// When a delta first failed to apply, in ms; nil while clean.
        var dirtySince: Double?
        /// What came while dirty, oldest first.
        var buffered: [Delta] = []
    }

    enum State: Equatable, Sendable {
        case live(Live)
        /// Its run finished: only whole copies change it.
        case settled(dirty: Bool)
        /// Gone from history at `cursor`.
        case deleted(cursor: String?)
    }

    enum Event: Sendable {
        case created(AgentWire.Message)
        case updated(AgentWire.Message, seq: Int?)
        case partial(AgentWire.Message, seq: Int)
        case delta(Delta)
        case deleted(String, cursor: String?)
        /// Its run's `run.finished`, or the `finishedRun` of `run.boundary`.
        case finished(String)
        /// A read of the conversation holds it; `readCursor` is where the
        /// journal stood as the read began.
        case history(AgentWire.Message, readCursor: String?)
        /// A read that no longer holds it: its copy is gone.
        case absent(String, readCursor: String?)

        /// The `message.*` event in `envelope`, its message read by `decode`.
        init?(_ envelope: JSONValue, decode: (JSONValue) -> AgentWire.Message?) {
            let payload = envelope["payload"] ?? .null
            // A number no Int holds is as malformed as a missing one: Int(_:) would trap on it.
            func int(_ key: String) -> Int? { payload[key]?.numberValue.flatMap(Int.init(exactly:)) }
            switch envelope["type"]?.stringValue {
            case "message.created":
                guard let message = payload["message"].flatMap(decode) else { return nil }
                self = .created(message)
            case "message.updated":
                guard let message = payload["message"].flatMap(decode) else { return nil }
                self = .updated(message, seq: int("seq"))
            case "message.partial":
                guard let message = payload["message"].flatMap(decode), let seq = int("seq") else { return nil }
                self = .partial(message, seq: seq)
            case "message.delta":
                guard let id = payload["messageId"]?.stringValue, let index = int("blockIndex"), let offset = int("offset"),
                      let append = payload["append"]?.stringValue else { return nil }
                self = .delta(Delta(messageId: id, blockIndex: index, offset: offset, append: append, seq: int("seq"), firstSeq: int("firstSeq")))
            case "message.deleted":
                guard let id = payload["messageId"]?.stringValue else { return nil }
                self = .deleted(id, cursor: envelope["cursor"]?.stringValue)
            default:
                return nil
            }
        }

        var messageId: String {
            switch self {
            case .created(let message), .updated(let message, _), .partial(let message, _), .history(let message, _): message.id
            case .delta(let delta): delta.messageId
            case .deleted(let id, _), .finished(let id), .absent(let id, _): id
            }
        }
    }

    private(set) var states: [String: State] = [:]

    /// What is known of `id`: nil for a message never seen.
    func state(_ id: String) -> State? { states[id] }

    /// Every message something is known of.
    var ids: Dictionary<String, State>.Keys { states.keys }

    /// `messageStreamRereadDue`: dirty past `grace`, or its run finished dirty.
    func rereadDue(_ id: String, now: Double, grace: Double) -> Bool {
        switch states[id] {
        case .settled(let dirty): dirty
        case .live(let live): live.dirtySince.map { now - $0 >= grace } ?? false
        default: false
        }
    }

    /// Whether the copy of `id` stopped fitting and waits for a whole one.
    func isDirty(_ id: String) -> Bool {
        switch states[id] {
        case .settled(let dirty): dirty
        case .live(let live): live.dirtySince != nil
        default: false
        }
    }

    /// The messages whose copies wait for a whole one, and since when (nil
    /// for one whose run finished dirty).
    var dirty: [(id: String, since: Double?)] {
        states.compactMap { id, state in
            switch state {
            case .settled(true): (id, nil)
            case .live(let live): live.dirtySince.map { (id, $0) }
            default: nil
            }
        }
    }

    /// A read that began at `read` has a deletion made at `deletedAt`.
    static func covers(_ deletedAt: String?, _ read: String?) -> Bool {
        guard let deletedAt, let read else { return false }
        return deletedAt <= read
    }

    mutating func apply(_ event: Event, to copies: inout some MessageCopies, now: Double) {
        let id = event.messageId
        // A message the phone holds but has heard nothing of (kept on disk)
        // is a copy without a `seq`.
        let current = states[id] ?? .live(Live())
        switch event {
        case .created(let message):
            switch states[id] {
            // A replayed creation never wipes a copy that has grown since.
            case .live, .settled: return
            case nil where copies.holds(id): return
            default: break
            }
            copies.put(message)
            states[id] = .live(Live(applied: 0))
        case .deleted(_, let cursor):
            copies.remove(message: id)
            states[id] = .deleted(cursor: cursor)
        case .finished:
            guard case .live(let live) = current else { return }
            states[id] = .settled(dirty: live.dirtySince != nil)
        case .updated(let message, let seq):
            switch current {
            case .deleted: return
            case .settled:
                copies.put(message)
                states[id] = .settled(dirty: false)
            case .live(let live):
                states[id] = .live(Self.wholeCopy(live, message, seq: seq, copies: &copies, now: now))
            }
        case .partial(let message, let seq):
            guard case .live(let live) = current else { return }
            let takes = live.applied.map { seq > $0 || (live.dirtySince != nil && seq >= $0) } ?? true
            guard takes else { return }
            states[id] = .live(Self.wholeCopy(live, message, seq: seq, copies: &copies, now: now))
        case .delta(let delta):
            guard case .live(let live) = current else { return }
            states[id] = .live(Self.withDelta(live, delta, copies: &copies, now: now))
        case .history(let message, let read):
            if case .deleted(let cursor) = states[id] {
                // Read before the deletion: what it holds is gone.
                guard Self.covers(cursor, read) else { copies.remove(message: id); return }
                states[id] = nil
            }
            apply(.updated(message, seq: nil), to: &copies, now: now)
        case .absent:
            switch states[id] {
            case .deleted: return
            case .live(let live) where live.dirtySince != nil:
                // Still waiting for a whole copy, and read for already.
                copies.remove(message: id)
                states[id] = .live(Live(dirtySince: live.dirtySince, buffered: live.buffered))
            default:
                copies.remove(message: id)
                states[id] = nil
            }
        }
    }

    private static func wholeCopy(_ live: Live, _ message: AgentWire.Message, seq: Int?, copies: inout some MessageCopies, now: Double) -> Live {
        copies.put(message)
        var next = Live(applied: seq)
        for held in live.buffered { next = withDelta(next, held, copies: &copies, now: now) }
        return next
    }

    private static func withDelta(_ live: Live, _ delta: Delta, copies: inout some MessageCopies, now: Double) -> Live {
        if let applied = live.applied, let last = delta.seq {
            // A duplicate holds nothing the copy lacks, even when its offset would fit.
            if last <= applied { return live }
            // Only a delta starting at or before the next seq continues the copy.
            if (delta.firstSeq ?? last) > applied + 1 { return withGap(live, delta, now: now) }
        }
        // An exact continuation appends at its offset; an overlapping range
        // appends its part past the copy's end, when its text continues it.
        guard let growth = copies.growth(ofBlock: delta.blockIndex, in: delta.messageId, offset: delta.offset, append: delta.append) else {
            return withGap(live, delta, now: now)
        }
        if case .append(let suffix) = growth, !suffix.isEmpty { copies.append(suffix, toBlock: delta.blockIndex, of: delta.messageId) }
        // A copy that had stopped fitting mends here; what waited behind it may apply too.
        var next = Live(applied: delta.seq)
        for held in live.buffered { next = withDelta(next, held, copies: &copies, now: now) }
        return next
    }

    private static func withGap(_ live: Live, _ delta: Delta, now: Double) -> Live {
        var next = live
        next.buffered.append(delta)
        if next.buffered.count > bufferLimit { next.buffered.removeFirst(next.buffered.count - bufferLimit) }
        next.dirtySince = live.dirtySince ?? now
        return next
    }
}
