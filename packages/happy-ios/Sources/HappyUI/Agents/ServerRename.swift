#if canImport(UIKit)
import HappyCore
import UIKit

/// "Edit name" on a Happy Cloud server renames the server itself, in its
/// Edit (`PATCH /v0/config` `node.name`, `AgentConnections.rename`): its name
/// is the server's, not its Chief of Staff's to change. Only a member
/// who may manage its settings is offered it (`config.manage`).
@MainActor
enum ServerRename {
    /// Whether "Edit name" on `session` renames the server.
    static func renames(_ session: Session) -> Bool { session.isCloud }

    /// Whether "Edit name" is offered on `session` at all.
    static func offered(_ session: Session) -> Bool {
        !renames(session) || session.gate.allows(.configManage)
    }
}
#endif
