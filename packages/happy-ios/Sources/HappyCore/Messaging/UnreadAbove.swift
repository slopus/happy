import Foundation

/// One Home session. Seeing a sidebar row acknowledges its prompt locally
/// without changing the channel's read state or its badge.
public struct UnreadAbove {
    public struct Signal: Equatable, Sendable {
        let count: Int
        let lastSeq: Int

        init?(_ joined: MessagingWire.JoinedChannel) {
            switch joined.membership.notify {
            case .all: count = joined.read.unread
            case .mentions: count = joined.read.mentions
            case .none: return nil
            }
            guard count > 0 else { return nil }
            lastSeq = joined.read.lastSeq
        }

        // A non-mention or service line alone can move lastSeq. Only use
        // sequence to break ties at the server count cap.
        func newer(than seen: Signal) -> Bool {
            count > seen.count || (count == 100 && lastSeq > seen.lastSeq)
        }
    }

    public struct Candidate: Equatable, Sendable {
        public let id: String
        public let top: CGFloat
        public let bottom: CGFloat
        let signal: Signal

        public init?(row: Row, top: CGFloat, bottom: CGFloat) {
            guard row.targetKind == MessagingRows.channelKind, let signal = row.unreadAbove else { return nil }
            self.id = row.id
            self.top = top
            self.bottom = bottom
            self.signal = signal
        }
    }

    private var seen: [String: Signal] = [:]
    private var rows: [Candidate] = []
    private var first = 0

    public init() {}

    /// Called when a new list is applied. IDs survive DM reordering.
    public mutating func replace(_ candidates: [Candidate]) {
        rows = candidates
        first = 0
        // A cleared count starts a fresh unread interval on the next arrival.
        var retained: [String: Signal] = [:]
        for row in rows {
            if let prior = seen[row.id], !row.signal.newer(than: prior) { retained[row.id] = row.signal }
        }
        seen = retained
        skipSeen()
    }

    private mutating func skipSeen() {
        while first < rows.count, seen[rows[first].id] == rows[first].signal { first += 1 }
    }

    /// Binary search to the visible slice. The first unseen row only moves
    /// forward between list updates, even on a long scroll.
    public mutating func target(top: CGFloat, bottom: CGFloat) -> Candidate? {
        guard top < bottom, first < rows.count else { return nil }
        var low = first, high = rows.count
        while low < high {
            let mid = (low + high) / 2
            if rows[mid].bottom <= top { low = mid + 1 } else { high = mid }
        }
        for row in rows[low...] {
            guard row.top < bottom else { break }
            seen[row.id] = row.signal
        }
        skipSeen()
        return first < rows.count && rows[first].bottom <= top ? rows[first] : nil
    }
}
