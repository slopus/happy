import Foundation

/// Which Surfaces the phone shows at all (desktop's `happyAgentSurfaceShown`).
/// Todo lists, documents and calendars are artifacts now; a system monitor
/// is the connection's, in Settings; chats and vaults wait on
/// `chatsAndVaultsEnabled`. What is left — a Surface pointing at an
/// artifact, a bot or a task — still opens from a link.
public enum SurfaceKinds {
    /// Whether chat and vault Surfaces are offered at all: made, found,
    /// listed in Activity, or opened. Off for now; their code and tests stay,
    /// so they come back by turning this on (desktop's
    /// `HAPPY_AGENT_SURFACE_CHATS_AND_VAULTS_ENABLED`).
    public static let chatsAndVaultsEnabled = false

    /// Whether a Surface of `type` shows anywhere on the phone.
    public static func shown(_ type: String?) -> Bool {
        switch type {
        case "chat", "vault": chatsAndVaultsEnabled
        case "system_monitor", "todo", "document", "calendar": false
        default: true
        }
    }
}
