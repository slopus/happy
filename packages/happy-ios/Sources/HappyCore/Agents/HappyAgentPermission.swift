import Foundation
import HappyWire

/// Happy Agent's permission modes (API.md's `permissionMode`), for a direct
/// connection and a Happy Agent session alike.
public enum HappyAgentPermission {
    public static let auto = "auto"
    public static let fullAccess = "full_access"
    /// What a message may run with, from least to most it may do.
    public static let modes = [auto, fullAccess]
    /// Read only and Workspace write are gone. An older computer, a stored
    /// pick or a draft may still say them: they read as Auto, and are never
    /// offered or sent.
    static let retired: Set<String> = ["read_only", "workspace_write"]

    public static func isRetired(_ mode: String?) -> Bool {
        mode.map(retired.contains) ?? false
    }

    /// The mode as it is read: a retired one is Auto.
    public static func normalized(_ mode: String) -> String {
        retired.contains(mode) ? auto : mode
    }

    public static func normalized(_ mode: String?) -> String? {
        mode.map(normalized)
    }

    /// A connection's mode as the computer sends it (a message, a draft,
    /// the configuration's default): anything but Full access is Auto.
    public static func read(_ mode: String?) -> String {
        mode == fullAccess ? fullAccess : auto
    }

    public static func normalized(_ mode: JSONValue?) -> JSONValue? {
        guard let value = mode?.stringValue, retired.contains(value) else { return mode }
        return .string(auto)
    }
}
