import Foundation
import HappyWire

/// The models a paired computer offers, read from `GET /v0/config` as
/// desktop's `happyAgentModelCatalogProject` reads it: every provider in the
/// order the daemon lists them, each with the models it has switched on.
public struct ModelCatalog: Equatable, Sendable {
    /// One choice of the speed menu (`serviceTierOptions`), named as the
    /// daemon names it.
    public struct Speed: Equatable, Sendable {
        /// Sent unchanged as `mode.serviceTier`; nil is the default route.
        public var id: String?
        public var label: String

        public init(id: String?, label: String) {
            self.id = id
            self.label = label
        }

        public static let ultrafast = "ultrafast"

        /// The server's word for a tier it named in no menu (`service_tiers::label`).
        public static func defaultLabel(_ id: String?) -> String {
            switch id {
            case nil: L.native_models_regular
            case "priority": L.native_models_fast
            case ultrafast: L.native_models_ultrafast
            case let id?: id.prefix(1).uppercased() + id.dropFirst()
            }
        }
    }

    public struct Model: Equatable, Sendable {
        public var id: String
        public var name: String
        /// Every effort the model supports, least to most.
        public var efforts: [String]
        public var defaultEffort: String
        public var serviceTiers: [String]
        /// The speed menu in order, the default among it. Empty from a
        /// daemon that predates it: no menu is made up from `serviceTiers`.
        public var speeds: [Speed]
        /// The hard window in tokens; nil for a custom model whose limit is unknown.
        public var contextWindow: Int?
        /// The measured size at which the daemon compacts on its own, below
        /// the window; nil from an older daemon or a model without one.
        public var autoCompactWindow: Int?
        /// The exact name sent to the endpoint, for a model of a team's own
        /// provider (`wire`); nil for every other.
        public var wire: String?

        public init(id: String, name: String, efforts: [String], defaultEffort: String, serviceTiers: [String] = [], speeds: [Speed] = [], contextWindow: Int? = nil, autoCompactWindow: Int? = nil, wire: String? = nil) {
            self.id = id
            self.name = name
            self.efforts = efforts
            self.defaultEffort = defaultEffort
            self.serviceTiers = serviceTiers
            self.speeds = speeds
            self.contextWindow = contextWindow
            self.autoCompactWindow = autoCompactWindow
            self.wire = wire
        }

        /// This model as a Happy Cloud connection serves it (`tiers`, the
        /// connection's `serviceTiers` for it): Regular, then each tier in
        /// the server's order, in the words the server gave them in
        /// `labels` or its own.
        public func served(at tiers: [String], labels: [String: String] = [:]) -> Model {
            var model = self
            model.serviceTiers = tiers
            var ids: [String?] = [nil]
            for tier in tiers where !ids.contains(tier) { ids.append(tier) }
            model.speeds = ids.map { id in
                speeds.first { $0.id == id } ?? Speed(id: id, label: id.flatMap { labels[$0] } ?? Speed.defaultLabel(id))
            }
            return model
        }
    }

    /// What the server groups a provider under in the pickers (`group`):
    /// one section per group, titled with its name. Sections go
    /// subscriptions, then API keys, then plugins.
    public struct Group: Equatable, Sendable {
        public enum Kind: String, Sendable { case subscription, api, plugin }

        public var id: String
        public var name: String
        /// Nil for a kind this app doesn't know: it sorts after the rest.
        public var kind: Kind?
        public var image: PluginImage?

        public init(id: String, name: String, kind: Kind?, image: PluginImage? = nil) {
            self.id = id
            self.name = name
            self.kind = kind
            self.image = image
        }

        /// A `group` object as the server sends it; nil without an id.
        public init?(_ value: JSONValue?) {
            guard let value, let id = value["id"]?.stringValue, !id.isEmpty else { return nil }
            self.init(
                id: id, name: value["name"]?.stringValue ?? id, kind: value["kind"]?.stringValue.flatMap(Kind.init(rawValue:)),
                image: value["image"]?["digest"]?.stringValue.map { PluginImage(digest: $0, thumbhash: value["image"]?["thumbhash"]?.stringValue) }
            )
        }
    }

    public struct Provider: Equatable, Sendable {
        public var id: String
        /// What the server calls it ("Current CLI", "Happy"): the pickers'
        /// heading for it, shown as it is. Its ID when it has none.
        public var name: String?
        /// The service it is an account of ("claude", "codex").
        public var type: String
        public var enabled: Bool
        /// Kept out of the pickers; a selection on it still works.
        public var hidden: Bool
        public var models: [Model]
        /// Its switched-on models the daemon keeps out of the pickers (a
        /// reference's `hidden`); a selection on one still works.
        public var hiddenModels: [String]
        /// The pickers' section it is in; nil from an older server: then
        /// it is a section of its own.
        public var group: Group?

        public init(id: String, name: String?, type: String, enabled: Bool, hidden: Bool, models: [Model], hiddenModels: [String] = [], group: Group? = nil) {
            self.id = id
            self.name = name
            self.type = type
            self.enabled = enabled
            self.hidden = hidden
            self.models = models
            self.hiddenModels = hiddenModels
            self.group = group
        }

        /// Switched off, or on with nothing to offer: its models can't be picked.
        public var isDisabled: Bool { !enabled || models.isEmpty }
    }

    public var defaultProviderId: String
    public var defaultModelId: String
    public var defaultPermissionMode: String
    /// Every model the daemon knows, whether or not an account offers it.
    public var models: [Model]
    public var providers: [Provider]

    public init(defaultProviderId: String, defaultModelId: String, defaultPermissionMode: String = "auto", models: [Model], providers: [Provider]) {
        self.defaultProviderId = defaultProviderId
        self.defaultModelId = defaultModelId
        self.defaultPermissionMode = defaultPermissionMode
        self.models = models
        self.providers = providers
    }

    /// The response's bytes, so the providers keep the order the daemon
    /// wrote them in; nil when it isn't a configuration.
    public init?(response data: Data) {
        guard let value = try? JSONDecoder().decode(JSONValue.self, from: data),
              let config = value["config"], let defaults = config["defaults"],
              let providerId = defaults["providerId"]?.stringValue, let modelId = defaults["modelId"]?.stringValue
        else { return nil }
        let definitions = config["models"]?.objectValue ?? [:]
        func model(_ id: String, _ reference: JSONValue?) -> Model? {
            guard let definition = definitions[id] else { return nil }
            let efforts = (reference?["efforts"] ?? definition["efforts"])?.arrayValue?.compactMap(\.stringValue) ?? []
            let tiers = (reference?["serviceTiers"] ?? definition["serviceTiers"])?.arrayValue?.compactMap(\.stringValue) ?? []
            // A reference's menu replaces the shared one whole. A tier the
            // model can't take is no choice: it would be dropped on sending.
            let speeds = ((reference?["serviceTierOptions"] ?? definition["serviceTierOptions"])?.arrayValue ?? []).compactMap { option -> Speed? in
                guard let label = option["label"]?.stringValue, let id = option["id"], id == .null || id.stringValue.map(tiers.contains) == true else { return nil }
                return Speed(id: id.stringValue, label: label)
            }
            return Model(
                id: id,
                name: reference?["name"]?.stringValue ?? definition["name"]?.stringValue ?? id,
                efforts: efforts,
                defaultEffort: (reference?["defaultEffort"] ?? definition["defaultEffort"])?.stringValue ?? efforts.first ?? "medium",
                serviceTiers: tiers,
                speeds: speeds,
                // The window is the model's own, whichever account serves it.
                contextWindow: definition["contextWindow"]?.numberValue.map { Int($0) },
                autoCompactWindow: definition["autoCompactWindow"]?.numberValue.map { Int($0) },
                wire: (reference?["wire"] ?? definition["wire"])?.stringValue
            )
        }
        let modelOrder = JSONKeyOrder.keys(in: data, at: ["config", "models"])
        let providerOrder = JSONKeyOrder.keys(in: data, at: ["config", "providers"])
        let providers = config["providers"]?.objectValue ?? [:]
        self.init(
            defaultProviderId: providerId,
            defaultModelId: modelId,
            defaultPermissionMode: HappyAgentPermission.read(defaults["permissionMode"]?.stringValue),
            models: Self.ordered(definitions.keys, by: modelOrder).compactMap { model($0, nil) },
            providers: Self.ordered(providers.keys, by: providerOrder).compactMap { id in
                guard let provider = providers[id] else { return nil }
                let references = (provider["models"]?.arrayValue ?? []).filter { $0["enabled"]?.boolValue == true }
                return Provider(
                    id: id,
                    name: provider["name"]?.stringValue,
                    type: provider["type"]?.stringValue ?? id,
                    enabled: provider["enabled"]?.boolValue ?? false,
                    hidden: provider["hidden"]?.boolValue ?? false,
                    models: references.compactMap { reference in
                        reference["id"]?.stringValue.flatMap { model($0, reference) }
                    },
                    hiddenModels: references.filter { $0["hidden"]?.boolValue == true }.compactMap { $0["id"]?.stringValue },
                    group: Group(provider["group"])
                )
            }
        )
    }

    private static func ordered(_ keys: Dictionary<String, JSONValue>.Keys, by order: [String]) -> [String] {
        let known = Set(keys)
        let listed = order.filter { known.contains($0) }
        return listed + keys.filter { !listed.contains($0) }.sorted()
    }

    public func provider(_ id: String) -> Provider? { providers.first { $0.id == id } }

    /// `happyAgentSessionSelectionDefault`: the declared default when its
    /// account offers it, else the first usable account's first model; the
    /// effort is the model's own default.
    public func defaultMode() -> AgentWire.Mode {
        let declared = provider(defaultProviderId)
        let declaredModel = declared?.isDisabled == false ? declared?.models.first { $0.id == defaultModelId } : nil
        let provider = declaredModel != nil ? declared : providers.first { !$0.isDisabled && !$0.hidden }
        let model = declaredModel ?? provider?.models.first
        return AgentWire.Mode(
            providerId: provider?.id ?? defaultProviderId,
            modelId: model?.id ?? defaultModelId,
            effort: model?.defaultEffort ?? "medium",
            serviceTier: nil,
            permissionMode: defaultPermissionMode
        )
    }

    /// `happyAgentSelectionModelUpdate`: another model, on the account given
    /// or the first that offers it. Its effort is the one asked for, else the
    /// model's own default, never one carried over that it may not support; a
    /// speed it doesn't offer is dropped.
    public func select(providerId: String?, modelId: String, effort: String? = nil, from current: AgentWire.Mode) -> AgentWire.Mode {
        let providerId = providerId ?? providers.first { !$0.isDisabled && !$0.hidden && $0.models.contains { $0.id == modelId } }?.id ?? current.providerId
        let provider = provider(providerId)
        let model = provider?.models.first { $0.id == modelId }
        let effort = effort.flatMap { level in model?.efforts.contains(level) == false ? nil : level } ?? model?.defaultEffort ?? current.effort
        let tier = current.serviceTier.flatMap { tier in provider?.isDisabled == false && model?.serviceTiers.contains(tier) == true ? tier : nil }
        return AgentWire.Mode(providerId: providerId, modelId: modelId, effort: effort, serviceTier: tier, permissionMode: current.permissionMode)
    }

    /// The computer can withdraw an effort for one account while a draft is open.
    public func reconcileEffort(_ mode: AgentWire.Mode) -> AgentWire.Mode {
        guard let provider = provider(mode.providerId), !provider.isDisabled,
              let model = provider.models.first(where: { $0.id == mode.modelId }),
              !model.efforts.contains(mode.effort), mode.effort != model.defaultEffort else { return mode }
        var next = mode
        next.effort = model.defaultEffort
        return next
    }

    /// `happyAgentSelectionServiceTierReconcile`: the mode without a speed
    /// its account no longer offers, as the computer may take one back
    /// (`config.updated`); the default route then, as desktop's draft has it.
    public func reconcileSpeed(_ mode: AgentWire.Mode) -> AgentWire.Mode {
        guard let tier = mode.serviceTier else { return mode }
        let provider = provider(mode.providerId)
        if provider?.isDisabled == false, provider?.models.first(where: { $0.id == mode.modelId })?.serviceTiers.contains(tier) == true { return mode }
        var regular = mode
        regular.serviceTier = nil
        return regular
    }

    /// The model's definition, from its account or the shared list.
    public func model(_ mode: AgentWire.Mode) -> Model? {
        provider(mode.providerId)?.models.first { $0.id == mode.modelId } ?? models.first { $0.id == mode.modelId }
    }
}

/// Desktop's `happyAgentComposerModelControlProps`, flattened for a phone:
/// one section per group the server puts providers in (`Group`), titled
/// with its name, subscriptions first, then API keys, then plugins, then
/// each provider without a group on its own; its accounts are its
/// providers, by their names, and it lists the models of the one shown.
/// Desktop nests the efforts as its model menu's second row; the phone
/// shows Model and Effort as pickers of their own.
public struct ModelMenus: Equatable, Sendable {
    public struct Choice: Equatable, Sendable {
        public var id: String
        public var label: String
        public var efforts: [String]
        public var defaultEffort: String
        /// None on an account that is switched off or gone.
        public var speeds: [ModelCatalog.Speed]
        public var disabled: Bool
        /// The exact name a team's own endpoint is sent (`Model.wire`).
        public var wire: String? = nil

        /// The Ultrafast speed's label where its account offers it: the
        /// full model list marks it with a bolt.
        public var ultrafast: String? { speeds.first { $0.id == ModelCatalog.Speed.ultrafast }?.label }
    }

    public struct Account: Equatable, Sendable {
        public var id: String
        public var label: String
        public var models: [Choice]
    }

    public struct Service: Equatable, Sendable {
        public var id: String
        public var label: String
        public var accounts: [Account]
        /// The account whose models the service lists: the selected one when
        /// it is this service's, else the first that is switched on.
        public var account: String
        /// Its accounts pool their sign-ins (a subscription's), so which a
        /// chat starts on is a choice; an older server's, without groups, too.
        public var pools = true

        public var shown: Account? { accounts.first { $0.id == account } ?? accounts.first }
    }

    /// Why the selected account is named although it is not a choice.
    public enum Notice: Equatable, Sendable {
        /// It still works; it is only kept out of the lists.
        case hidden
        /// It is no longer configured on the computer; its name.
        case removed(String)
        /// It is switched off, so nothing is sent to it; its name.
        case off(String)
    }

    public var services: [Service]
    public var selection: AgentWire.Mode
    /// The selected model, listed or not.
    public var current: Choice?
    public var notice: Notice?

    public init(catalog: ModelCatalog, selection: AgentWire.Mode) {
        self.selection = selection
        var services: [Service] = []
        var ranks: [String: Int] = [:]
        var current: Choice?
        for provider in catalog.providers {
            let choices = provider.models.map { Self.choice($0, disabled: provider.isDisabled) }
            if provider.id == selection.providerId { current = choices.first { $0.id == selection.modelId } }
            // A hidden account or model is not offered, though the selection
            // on it stays, and a hidden model the conversation is already on
            // stays in its own list (`happyAgentMenusDerive`). An account
            // with nothing to list is no row at all.
            guard !provider.hidden else { continue }
            let offered = choices.filter { choice in
                (provider.id == selection.providerId && choice.id == selection.modelId) || !provider.hiddenModels.contains(choice.id)
            }
            guard !offered.isEmpty else { continue }
            let account = Account(id: provider.id, label: provider.name ?? provider.id, models: offered)
            // The server's group, else the provider alone.
            let id = provider.group?.id ?? provider.id
            if let index = services.firstIndex(where: { $0.id == id }) {
                services[index].accounts.append(account)
                if provider.id == selection.providerId { services[index].account = provider.id }
            } else {
                services.append(Service(id: id, label: provider.group?.name ?? account.label, accounts: [account], account: provider.id,
                                        pools: provider.group.map { $0.kind == .subscription } ?? true))
                ranks[id] = Self.rank(provider.group)
            }
            // A switched-off account is listed, but a service opens on one that works.
            if let index = services.firstIndex(where: { $0.id == id }), !provider.isDisabled,
               catalog.provider(services[index].account)?.isDisabled == true,
               !services[index].accounts.contains(where: { $0.id == selection.providerId }) {
                services[index].account = provider.id
            }
        }
        // Subscriptions, API keys, plugins, then the rest, each in the server's order.
        services = services.enumerated().sorted { (ranks[$0.element.id] ?? 3, $0.offset) < (ranks[$1.element.id] ?? 3, $1.offset) }.map(\.element)
        let selected = catalog.provider(selection.providerId)
        // An account removed from the configuration still names its model.
        if current == nil, let model = catalog.models.first(where: { $0.id == selection.modelId }) {
            current = Self.choice(model, disabled: true)
        }
        self.services = services
        self.current = current
        // `currentAccount`: gone, switched off, hidden, or an ordinary choice.
        // On but offering nothing is no notice: it has nothing to say why.
        let name = selected?.name ?? selection.providerId
        if let selected {
            notice = !selected.enabled ? .off(name) : selected.hidden ? .hidden : nil
        } else {
            notice = .removed(name)
        }
    }

    /// Where a group's sections stand: subscriptions, API keys, plugins,
    /// then a kind this app doesn't know and providers without a group.
    static func rank(_ group: ModelCatalog.Group?) -> Int {
        switch group?.kind {
        case .subscription: 0
        case .api: 1
        case .plugin: 2
        case nil: 3
        }
    }

    static func choice(_ model: ModelCatalog.Model, disabled: Bool) -> Choice {
        Choice(id: model.id, label: model.name, efforts: disabled ? [] : model.efforts, defaultEffort: model.defaultEffort, speeds: disabled ? [] : model.speeds, disabled: disabled, wire: model.wire)
    }

    /// The selected service, and its account.
    public var selectedService: Service? { services.first { $0.accounts.contains { $0.id == selection.providerId } } }
    public var selectedAccount: Account? { selectedService?.accounts.first { $0.id == selection.providerId } }

    /// The effort shown: the selection's when its model supports it, else
    /// the model's own default.
    public var effort: String? {
        guard let current else { return selection.effort }
        return current.efforts.contains(selection.effort) ? selection.effort : current.defaultEffort
    }

    /// The selected model's speeds when there is a choice to make, as
    /// desktop shows its Speed menu only with two or more; else none.
    public var speeds: [ModelCatalog.Speed] {
        guard let current, current.speeds.count > 1 else { return [] }
        return current.speeds
    }

    /// The speed shown: the selection's when its model offers it, else the
    /// default; nil without a choice.
    public var speed: ModelCatalog.Speed? {
        speeds.first { $0.id == selection.serviceTier } ?? speeds.first { $0.id == nil }
    }

    /// `composerModelAccountModel`: the model an account is switched onto,
    /// the same one when it offers it, otherwise its first. Nil when it
    /// offers neither.
    public func model(on account: Account) -> Choice? {
        account.models.first { $0.id == selection.modelId && !$0.disabled } ?? account.models.first { !$0.disabled }
    }

    /// The service a provider type names ("Claude", "Codex"), titled when unknown.
    public static func serviceName(_ type: String) -> String {
        switch type {
        case "bedrock": "Bedrock"
        case "claude": "Claude"
        case "codex": "Codex"
        case "grok": "Grok"
        default:
            type.split(whereSeparator: { $0 == "_" || $0 == "-" }).map { $0.prefix(1).uppercased() + $0.dropFirst() }.joined(separator: " ")
        }
    }

    /// `happyAgentThinkingLabel`.
    public static func effortName(_ level: String) -> String {
        switch level {
        case "off": L.native_models_off
        case "on": "On"
        case "minimal": L.native_models_minimal
        case "low": L.native_models_low
        case "medium": L.native_models_medium
        case "high": L.native_models_high
        case "xhigh": L.native_models_extraHigh
        case "max": L.native_models_maximum
        case "ultra": L.native_models_ultra
        default: level.prefix(1).uppercased() + level.dropFirst()
        }
    }
}

/// One account's plan usage as the picker shows it: desktop's
/// `happyAgentComposerModelUsageProject` for one `GET /v0/usage` entry.
public struct AccountUsage: Equatable, Sendable {
    public struct Window: Equatable, Sendable {
        public enum Kind: Equatable, Sendable { case week, session }

        public var kind: Kind
        public var usedPercent: Double
        public var resetsAt: Date?
        public var capturedAt: Date?
        /// The account can't be used until this window starts over.
        public var blocking: Bool

        /// What is left, 0–100, as the rings read it.
        public var left: Int { Int(min(100, max(0, 100 - usedPercent)).rounded()) }
    }

    /// How a ring is coloured.
    public enum Tone: Equatable, Sendable { case ample, low, critical }

    public var week: Window?
    public var session: Window?
    public var updatedAt: Date?
    public var refreshing: Bool
    public var refreshError: String?
    /// The account has spent its limit.
    public var limited: Bool
    /// When it is usable again, if the service said.
    public var limitResets: Date?
    /// Its sign-in is missing or was refused, so nothing can be sent to it.
    public var signedOut = false
    /// The plan the service names ("Max 20×"), when it names one.
    public var planName: String?

    public init(week: Window? = nil, session: Window? = nil, updatedAt: Date? = nil, refreshing: Bool = false, refreshError: String? = nil, limited: Bool = false, limitResets: Date? = nil, signedOut: Bool = false, planName: String? = nil) {
        self.week = week
        self.session = session
        self.updatedAt = updatedAt
        self.refreshing = refreshing
        self.refreshError = refreshError
        self.limited = limited
        self.limitResets = limitResets
        self.signedOut = signedOut
        self.planName = planName
    }

    /// Every account with a reading, a read in flight or a failed read.
    public static func project(_ response: JSONValue) -> [String: AccountUsage] {
        var usage: [String: AccountUsage] = [:]
        for entry in response["providers"]?.arrayValue ?? [] {
            guard let providerId = entry["providerId"]?.stringValue else { continue }
            let reading = entry["usage"]
            let windows = reading?["windows"]
            let fiveHour = windows?["fiveHour"].flatMap(rawWindow)
            let weekly = windows?["weekly"].flatMap(rawWindow)
            let monthly = windows?["monthly"].flatMap(rawWindow)
            let hasPlan = fiveHour != nil || weekly != nil || reading?["planName"]?.stringValue != nil
            let refreshedAt = entry["refreshedAt"]?.numberValue ?? (hasPlan ? reading?["capturedAt"]?.numberValue : nil)
            let refreshError = entry["refreshError"]?.stringValue ?? entry["error"]?.stringValue
            let refreshing = entry["refreshing"]?.boolValue ?? false
            let signedOut = entry["signIn"]?.stringValue == "signed_out"
            guard hasPlan || refreshing || refreshError != nil || signedOut else { continue }
            let exhausted = hasPlan && reading?["exhausted"]?.boolValue == true
            // Every full window holds a spent account back; one blocked with
            // none full waits on its fullest.
            var blocking: [Raw] = []
            if exhausted {
                let all = [fiveHour, weekly, monthly].compactMap { $0 }
                let full = all.filter { $0.used >= 100 }
                blocking = full.isEmpty ? Array(all.sorted { $0.used > $1.used }.prefix(1)) : full
            }
            func window(_ kind: Window.Kind, _ raw: Raw?) -> Window? {
                raw.map { raw in
                    Window(kind: kind, usedPercent: raw.used, resetsAt: raw.resets.map(date), capturedAt: raw.captured.map(date), blocking: blocking.contains(raw))
                }
            }
            let resets = blocking.compactMap(\.resets).max()
            usage[providerId] = AccountUsage(
                week: hasPlan ? window(.week, weekly) : nil,
                session: hasPlan ? window(.session, fiveHour) : nil,
                updatedAt: refreshedAt.map(date),
                refreshing: refreshing,
                refreshError: refreshError,
                limited: exhausted,
                limitResets: exhausted ? resets.map(date) : nil,
                signedOut: signedOut,
                planName: reading?["planName"]?.stringValue
            )
        }
        return usage
    }

    private struct Raw: Equatable {
        var used: Double
        var resets: Double?
        var captured: Double?
    }

    private static func rawWindow(_ value: JSONValue) -> Raw? {
        value["usedPercent"]?.numberValue.map { Raw(used: $0, resets: value["resetsAt"]?.numberValue, captured: value["capturedAt"]?.numberValue) }
    }

    private static func date(_ milliseconds: Double) -> Date { Date(timeIntervalSince1970: milliseconds / 1000) }

    /// The window an account's row shows: its week, else its session.
    public var shown: Window? { week ?? session }

    public static func tone(left: Int, blocked: Bool) -> Tone {
        if blocked || left < 10 { return .critical }
        return left < 25 ? .low : .ample
    }

    /// The one window an account warns about, on the closed model chip and
    /// on its service's heading alike (desktop's `usageWarning`).
    public struct Warning: Equatable, Sendable {
        public var window: Window
        public var left: Int
        public var tone: Tone
    }

    /// The week when it is low, otherwise the session, and none while both
    /// have room. A window holding a spent account back is critical
    /// whatever its number says.
    public var warning: Warning? {
        for window in [week, session].compactMap({ $0 }) {
            let tone = Self.tone(left: window.left, blocked: window.blocking)
            if tone != .ample { return Warning(window: window, left: window.left, tone: tone) }
        }
        return nil
    }
}

/// The keys of one JSON object in the order they were written, which a
/// decoded dictionary forgets. `path` names the object from the top.
enum JSONKeyOrder {
    static func keys(in data: Data, at path: [String]) -> [String] {
        let bytes = [UInt8](data)
        var index = 0
        func skipSpace() {
            while index < bytes.count, [0x20, 0x0A, 0x0D, 0x09].contains(bytes[index]) { index += 1 }
        }
        func string() -> String? {
            guard index < bytes.count, bytes[index] == 0x22 else { return nil }
            let start = index
            index += 1
            while index < bytes.count, bytes[index] != 0x22 {
                index += bytes[index] == 0x5C ? 2 : 1
            }
            index += 1
            return try? JSONDecoder().decode(String.self, from: Data(bytes[start..<min(index, bytes.count)]))
        }
        /// Past one value of any kind.
        func skipValue() {
            skipSpace()
            guard index < bytes.count else { return }
            switch bytes[index] {
            case 0x22:
                _ = string()
            case 0x7B, 0x5B:
                var depth = 0
                repeat {
                    switch bytes[index] {
                    case 0x22: _ = string(); continue
                    case 0x7B, 0x5B: depth += 1
                    case 0x7D, 0x5D: depth -= 1
                    default: break
                    }
                    index += 1
                } while index < bytes.count && depth > 0
            default:
                while index < bytes.count, ![0x2C, 0x7D, 0x5D].contains(bytes[index]) { index += 1 }
            }
        }
        /// The keys of the object at `index`, descending into `rest` when given.
        func walk(_ rest: ArraySlice<String>) -> [String] {
            skipSpace()
            guard index < bytes.count, bytes[index] == 0x7B else { return [] }
            index += 1
            var keys: [String] = []
            while true {
                skipSpace()
                guard index < bytes.count, bytes[index] != 0x7D, let key = string() else { return rest.isEmpty ? keys : [] }
                skipSpace()
                index += 1 // the colon
                if let next = rest.first, key == next { return walk(rest.dropFirst()) }
                keys.append(key)
                skipValue()
                skipSpace()
                if index < bytes.count, bytes[index] == 0x2C { index += 1 }
            }
        }
        return path.isEmpty ? walk([]) : walk(path[...])
    }
}
