import Foundation

/// What a fresh stream's `hello` does to the cursors `SyncEngine` holds:
/// `resume`, the one the next stream resumes after, and `covered`, the home
/// read's, at or below which an event is already in it.
///
/// Cursors grow only within one unbroken journal. After a cutover, a
/// Redis that lost its queue, or a quiet tenant whose head is the zero
/// UUIDv7, the server's cursors may sort below the ones held. So a fresh
/// stream's cursor is taken whatever its order (kept the larger, every
/// resume asked after a cursor the server no longer knows and got a gap,
/// forever), and a read the new cursor sorts below covers nothing until a
/// read of the new journal lands. Proofs/: `Cursor.hello`,
/// `Cursor.reconnect_then_resumes`, `Cursor.max_policy_loops`.
struct HelloCursors: Equatable, Sendable {
    var resume: String?
    var covered: String?

    /// The cursors after a fresh stream from `cursor` (`gap`, another
    /// process, or nothing resumed).
    func taking(_ cursor: String?) -> HelloCursors {
        var next = HelloCursors(resume: cursor, covered: covered)
        if let cursor, let covered, cursor < covered { next.covered = nil }
        return next
    }

    /// The server's cursors went back past what was held.
    func wentBack(to cursor: String?) -> Bool { taking(cursor).covered != covered }
}
