import Foundation

/// One line of a run's configuration change: desktop's
/// `happyAgentConfigurationChanges`, which makes one row per field that
/// changed, in its order, each `<messageId>:change:<field>`.
public struct ConfigurationChange: Equatable, Sendable {
    public enum Field: String, Equatable, Sendable {
        case model, account, provider, effort, permissions, speed
    }

    public typealias Setup = AgentWire.Configuration.Setup

    public var field: Field
    public var before: Setup
    public var after: Setup

    public init(field: Field, before: Setup, after: Setup) {
        self.field = field
        self.before = before
        self.after = after
    }

    /// The lines a record makes; none for the baseline, which has no `before`.
    public static func of(_ configuration: AgentWire.Configuration) -> [ConfigurationChange] {
        guard let before = configuration.before, let after = configuration.after else { return [] }
        var fields: [Field] = []
        let modelChanged = before.modelId != after.modelId
        if modelChanged { fields.append(.model) }
        if let type = before.providerType, type == after.providerType,
           let from = before.account, let to = after.account, from.id != to.id {
            fields.append(.account)
        } else if before.providerId != after.providerId {
            // A model on another service says the provider changed already.
            let servicesDiffer = before.providerType != nil && after.providerType != nil && before.providerType != after.providerType
            if !(modelChanged && servicesDiffer) { fields.append(.provider) }
        }
        if before.effort != after.effort { fields.append(.effort) }
        if fullAccess(before.permissionMode) != fullAccess(after.permissionMode) { fields.append(.permissions) }
        if before.serviceTier != after.serviceTier { fields.append(.speed) }
        return fields.map { ConfigurationChange(field: $0, before: before, after: after) }
    }

    /// Full access, or Auto: every other mode reads as Auto.
    static func fullAccess(_ mode: String?) -> Bool { mode == "full_access" }

    public func id(messageId: String) -> String { "\(messageId):change:\(field.rawValue)" }

    /// The line, its names read from `catalog` (an ID it doesn't know as
    /// itself). English only, as desktop is.
    public func text(catalog: ModelCatalog?) -> String {
        switch field {
        case .model:
            return "Model \(Self.modelName(before, catalog)) → \(Self.modelName(after, catalog))"
        case .account:
            guard let from = before.account?.label, let to = after.account?.label else { return "Account changed" }
            return "Account \(from) → \(to)"
        case .provider:
            return "Provider selection changed: \(Self.providerName(before.providerId, catalog)) → \(Self.providerName(after.providerId, catalog))"
        case .effort:
            return "Effort \(Self.effortName(before.effort)) → \(Self.effortName(after.effort))"
        case .permissions:
            return "Permissions \(Self.permissionName(before.permissionMode)) → \(Self.permissionName(after.permissionMode))"
        case .speed:
            return "Speed \(Self.speedName(before, catalog)) → \(Self.speedName(after, catalog))"
        }
    }

    static func model(_ setup: Setup, _ catalog: ModelCatalog?) -> ModelCatalog.Model? {
        catalog?.provider(setup.providerId)?.models.first { $0.id == setup.modelId } ?? catalog?.models.first { $0.id == setup.modelId }
    }

    static func modelName(_ setup: Setup, _ catalog: ModelCatalog?) -> String {
        model(setup, catalog)?.name ?? setup.modelId
    }

    static func providerName(_ id: String, _ catalog: ModelCatalog?) -> String {
        catalog?.provider(id)?.name ?? id
    }

    static func effortName(_ effort: String?) -> String {
        switch effort {
        case nil, "none": "None"
        case "minimal": "Minimal"
        case "low": "Low"
        case "medium": "Medium"
        case "high": "High"
        case "xhigh": "Extra high"
        case "max": "Maximum"
        case "ultra": "Ultra"
        case "persistent": "Persistent"
        case let other?: other
        }
    }

    static func permissionName(_ mode: String?) -> String {
        fullAccess(mode) ? "Full access" : "Auto"
    }

    /// The model's own name for the tier when the catalog has one.
    static func speedName(_ setup: Setup, _ catalog: ModelCatalog?) -> String {
        if let speed = model(setup, catalog)?.speeds.first(where: { $0.id == setup.serviceTier }) { return speed.label }
        switch setup.serviceTier {
        case nil: return "Default"
        case "fast": return "Fast"
        case let tier?: return tier
        }
    }
}
