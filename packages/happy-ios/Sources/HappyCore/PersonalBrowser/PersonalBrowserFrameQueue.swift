import Foundation

/// The phone's half of the frame flow control (API.md, "Flow control").
/// The daemon keeps at most two frames in flight to a viewer and sends the
/// next when one is acknowledged. Here one frame is drawn at a time: it is
/// acknowledged once it is on screen. A frame that arrives meanwhile waits,
/// and a newer one takes its place, the one passed over acknowledged at
/// once: the newest wins, and the daemon never waits on a frame nobody
/// will draw. So at most two are ever unacknowledged here, the one being
/// drawn and the one waiting.
public struct PersonalBrowserFrameQueue: Sendable {
    public enum Action: Equatable, Sendable {
        /// Draw it, then call `drawn` with its ID.
        case draw(PersonalBrowserFrame)
        case ack(Int)
    }

    /// The frame being drawn.
    public private(set) var drawing: Int?
    /// The newest frame that came while one was drawn.
    public private(set) var waiting: PersonalBrowserFrame?

    public init() {}

    /// Frames neither acknowledged nor passed over.
    public var unacknowledged: Int { (drawing == nil ? 0 : 1) + (waiting == nil ? 0 : 1) }

    public mutating func arrived(_ frame: PersonalBrowserFrame) -> [Action] {
        guard drawing != nil else {
            drawing = frame.header.frameId
            return [.draw(frame)]
        }
        let passed = waiting.map { Action.ack($0.header.frameId) }
        waiting = frame
        return passed.map { [$0] } ?? []
    }

    /// The frame is on screen: it is acknowledged, and the one waiting, if
    /// any, is drawn next. An ID that isn't the one drawn changes nothing.
    public mutating func drawn(_ frameId: Int) -> [Action] {
        guard drawing == frameId else { return [] }
        drawing = nil
        var actions: [Action] = [.ack(frameId)]
        if let next = waiting {
            waiting = nil
            drawing = next.header.frameId
            actions.append(.draw(next))
        }
        return actions
    }

    /// A new stream: frame IDs start again, and nothing is owed on the old one.
    public mutating func reset() {
        drawing = nil
        waiting = nil
    }
}
