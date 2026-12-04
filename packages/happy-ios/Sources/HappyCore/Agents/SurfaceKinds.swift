import Foundation

/// Which Surfaces the phone shows at all (desktop's `happyAgentSurfaceShown`).
/// Todo lists, documents and calendars are artifacts now; a system monitor
/// is the connection's, in Settings; chat Surfaces are retired in favor of
/// Happy Messaging. What is left — a Surface pointing at an
/// artifact, a bot or a task — still opens from a link.
public enum SurfaceKinds {
    /// The existing vault rollout gate. The name is historical: changing
    /// it cannot bring chat Surfaces back.
    public static let chatsAndVaultsEnabled = false

    /// Whether a Surface of `type` shows anywhere on the phone.
    public static func shown(_ type: String?) -> Bool {
        switch type {
        case "vault": chatsAndVaultsEnabled
        case "chat", "system_monitor", "todo", "document", "calendar": false
        default: true
        }
    }

    /// Whether a Surface's row opens a screen of its own: the artifact one
    /// kept for an artifact points at, or a vault.
    public static func opensScreen(_ row: Row) -> Bool {
        row.artifactId != nil || row.surfaceType == "vault"
    }

    /// Whether a Surface's row opens anything on the phone: a screen
    /// (`opensScreen`), or a conversation, a chat's or the bot's or task's
    /// one kept for it points at. A row that would open nothing isn't listed.
    public static func opens(_ row: Row) -> Bool {
        opensScreen(row) || row.agentId != nil
    }
}
