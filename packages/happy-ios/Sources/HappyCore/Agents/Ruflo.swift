import Foundation
import HappyWire

/// Ruflo, an optional orchestration engine the computer may run beside an
/// agent. It is not a model: it never changes the model, effort, speed or
/// account. Its main switch and limits are the person's settings on the
/// computer (`/v0/user-settings`), under desktop's key, so both clients
/// read and write the same value. Off unless switched on there.
///
/// No Ruflo runtime ships yet, so a conversation can't turn it on: the
/// chip offers On, unavailable, and says why. Nothing here pretends
/// otherwise, and nothing is kept per conversation.
public struct RufloSettings: Equatable, Sendable {
    public static let key = "happy-desktop.ruflo"

    /// The usage limit a mission stops at: the Standard rate only.
    public static let standardStop = "standard-stop"
    /// Turned off mid-work: the work and its checkpoints stay, and the
    /// conversation goes on natively.
    public static let keepResume = "keep-resume"
    /// The choices for extra agents per mission.
    public static let agentChoices = Array(1...8)

    public var enabled: Bool
    public var maxAgents: Int
    public var usageLimit: String
    /// The projects it may run in; none until some are chosen.
    public var projects: [String]
    public var onDisable: String
    /// Fields a newer client wrote, kept on every write.
    private var others: [String: JSONValue]

    public init(enabled: Bool = false, maxAgents: Int = 4, usageLimit: String = Self.standardStop, projects: [String] = [], onDisable: String = Self.keepResume) {
        self.enabled = enabled
        self.maxAgents = maxAgents
        self.usageLimit = usageLimit
        self.projects = projects
        self.onDisable = onDisable
        others = [:]
    }

    /// The person's settings on the computer; absent, null or unreadable
    /// is the default, Off, as is each field that is.
    public init(_ settings: [String: JSONValue]) {
        self.init()
        guard let object = settings[Self.key]?.objectValue else { return }
        if case .bool(let on)? = object["enabled"] { enabled = on }
        // A whole number in reason, kept as written even past the phone's
        // choices so a write here never changes it; else the default, so
        // none from elsewhere traps.
        if let agents = object["maxAgents"]?.numberValue, (1...1000).contains(agents), agents.rounded() == agents { maxAgents = Int(agents) }
        if let limit = object["usageLimit"]?.stringValue { usageLimit = limit }
        if let list = object["projects"]?.arrayValue { projects = list.compactMap(\.stringValue) }
        if let mode = object["onDisable"]?.stringValue { onDisable = mode }
        others = object.filter { !["enabled", "maxAgents", "usageLimit", "projects", "onDisable"].contains($0.key) }
    }

    /// The value written back under `key`.
    public var value: JSONValue {
        var object = others
        object["enabled"] = .bool(enabled)
        object["maxAgents"] = .number(Double(maxAgents))
        object["usageLimit"] = .string(usageLimit)
        object["projects"] = .array(projects.map(JSONValue.string))
        object["onDisable"] = .string(onDisable)
        return .object(object)
    }

    /// Why a conversation can't turn Ruflo on: the main switch is off,
    /// which wins over everything; or it is on, but this computer has no
    /// Ruflo to run.
    public enum Unavailable: Equatable, Sendable {
        case turnedOff
        case noRuntime
    }

    public var unavailable: Unavailable { enabled ? .noRuntime : .turnedOff }
}
