#if canImport(UIKit)
import Foundation
import HappyCore

/// What the share sheet reads and sends with.
public struct ShareServices: Sendable {
    public var snapshot: @Sendable () -> ShareSnapshot?
    public var source: any ShareAccessSource
    /// A server's kept avatars.
    public var pictures: @Sendable (String) -> any PictureKeep
    public var makeTransport: @Sendable (String) -> any AgentTransport

    public init(snapshot: @escaping @Sendable () -> ShareSnapshot?, source: any ShareAccessSource, pictures: @escaping @Sendable (String) -> any PictureKeep,
                makeTransport: @escaping @Sendable (String) -> any AgentTransport = { AgentHTTPTransport(address: "", port: 0, publicUrl: $0, tailcatAvailable: false) }) {
        self.snapshot = snapshot; self.source = source; self.pictures = pictures; self.makeTransport = makeTransport
    }

    /// The app's, over the group the two share; nil where there is none.
    public init?(group: ShareGroup) {
        guard let file = group.snapshot else { return nil }
        self.init(snapshot: { file.read() }, source: group.access, pictures: { file.pictures(of: $0) })
    }
}
#endif
