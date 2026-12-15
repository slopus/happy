#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// One paired computer's models and its accounts' usage, read for the
/// composer's pickers.
@MainActor
final class ModelState {
    private let client: AgentClient
    private(set) var catalog: ModelCatalog?
    private(set) var usage: [String: AccountUsage] = [:]
    /// On Happy Cloud, each connection's accounts by its ID, in its order:
    /// the pickers list them under it, each with its own usage.
    private(set) var pools: [String: [CloudProvider.Credential]] = [:]
    private let offline: OfflineFile?
    private let store: Store?
    private var watchers: [UUID: () -> Void] = [:]
    private var loading: Task<Void, Never>?
    private var loadAgain = false
    private var refreshing: Task<Void, Never>?
    /// What follows the computer's account readings and configuration while
    /// a composer shows them, and how many do.
    private var following: Task<Void, Never>?
    private var followers = 0
    private var lingering: Task<Void, Never>?
    private var reading: Task<Void, Never>?
    private var readAgain = false

    /// A Happy Cloud server's: its pickers offer named connections.
    private let cloud: Bool

    init(client: AgentClient, offline: OfflineFile? = nil, store: Store? = nil, cloud: Bool = false) {
        self.client = client
        self.offline = offline
        self.store = store
        self.cloud = cloud
    }

    /// Follows the accounts' readings for as long as the returned watch is
    /// held, so a composer's model chip can warn as its account runs low:
    /// read once, then again whenever the computer says an account's usage
    /// or the configuration changed (`provider.usage.updated`,
    /// `config.updated`, which also brings the catalog's hidden accounts and
    /// models up to date). As desktop's usage source, it keeps following
    /// for a while after the last watch goes, so opening chat after chat
    /// doesn't read every account again.
    func followUsage() -> Watch {
        followers += 1
        lingering?.cancel()
        lingering = nil
        if following == nil { startFollowing() }
        return Watch { [weak self] in self?.unfollow() }
    }

    /// How long following outlives its last watch (`SOURCE_LINGER_MS`).
    static let linger: Duration = .seconds(30)

    private func unfollow() {
        followers -= 1
        guard followers == 0 else { return }
        lingering = Task { [weak self] in
            guard (try? await Task.sleep(for: Self.linger)) != nil, let self, followers == 0 else { return }
            following?.cancel()
            following = nil
            lingering = nil
        }
    }

    private func startFollowing() {
        guard let store else { return readUsage() }
        following = Task { [weak self] in
            let events = await store.events(matching: ["provider.usage.", "config.updated", "plugins.changed"])
            guard !Task.isCancelled else { return }
            self?.readUsage()
            for await event in events {
                guard let self, !Task.isCancelled else { return }
                switch event {
                case .resync:
                    load(again: true)
                    readUsage()
                case .event(let envelope):
                    // A plugin's provider added or taken away changes the list.
                    if ["config.updated", "plugins.changed"].contains(envelope["type"]?.stringValue) { load(again: true) }
                    readUsage()
                }
            }
        }
    }

    /// Reads every account, one read at a time; one asked for meanwhile
    /// runs once that one lands.
    private func readUsage() {
        guard reading == nil else { readAgain = true; return }
        let client = client
        let cloud = cloud
        reading = Task { [weak self] in
            var usage = try? await client.accountUsage()
            var pools: [String: [CloudProvider.Credential]]?
            if cloud, let read = await Self.cloudUsage(client) {
                usage = (usage ?? [:]).merging(read.usage) { $1 }
                pools = read.pools
            }
            guard let self else { return }
            if let usage { apply(usage, pools: pools) }
            reading = nil
            if readAgain {
                readAgain = false
                readUsage()
            }
        }
    }

    func watch(_ watch: @escaping () -> Void) -> Watch {
        let id = UUID()
        watchers[id] = watch
        return Watch { [weak self] in self?.watchers.removeValue(forKey: id) }
    }

    private func changed() {
        for watcher in watchers.values { watcher() }
    }

    /// Reads the catalog, once at a time: what was kept first, so the
    /// pickers are drawn offline too, then the computer's own.
    func load(again: Bool = false) {
        guard loading == nil else { loadAgain = loadAgain || again; return }
        let client = client
        let offline = offline
        let cloud = cloud
        loading = Task { [weak self] in
            if self?.catalog == nil, let kept = await offline?.read() {
                var catalog = kept.config.flatMap { ModelCatalog(response: Data($0.utf8)) }
                // The connections kept with it, so the first frame offers them and their speeds.
                if cloud, let listed = kept.cloudProviders.flatMap({ CloudProvider.listed(Data($0.utf8)) }) {
                    catalog = catalog?.connections(listed)
                }
                guard let self else { return }
                if self.catalog == nil, let catalog { self.catalog = catalog; changed() }
            }
            var read = try? await client.modelCatalogResponse()
            // A server without the list keeps its configuration's accounts.
            var listing: String?
            if cloud, let base = read?.catalog, let listed = try? await client.cloudProvidersResponse() {
                read?.catalog = base.connections(listed.providers)
                listing = listed.text
            }
            guard let self else { return }
            loading = nil
            // The configuration changed while this read was out: read it again.
            if loadAgain {
                loadAgain = false
                load()
            }
            guard let read else { return }
            if read.catalog != self.catalog {
                self.catalog = read.catalog
                changed()
            }
            let text = read.text
            if let offline {
                Task { [listing] in
                    await offline.update {
                        $0.config = text
                        if let listing { $0.cloudProviders = listing }
                    }
                }
            }
        }
    }

    /// The accounts' readings now, then fresher ones for `accounts` once
    /// the computer has asked their services (desktop asks as its menu opens).
    func refreshUsage(_ accounts: [String]) {
        // Happy Cloud reads its accounts' own usage as it comes.
        if cloud { return readUsage() }
        let client = client
        refreshing?.cancel()
        refreshing = Task { [weak self] in
            if let usage = try? await client.accountUsage() { self?.apply(usage) }
            try? await client.refreshAccountUsage(accounts)
            for _ in 0..<3 {
                guard (try? await Task.sleep(for: .seconds(2))) != nil else { return }
                if let usage = try? await client.accountUsage() { self?.apply(usage) }
            }
        }
    }

    private func apply(_ usage: [String: AccountUsage], pools: [String: [CloudProvider.Credential]]? = nil) {
        guard usage != self.usage || (pools != nil && pools != self.pools) else { return }
        self.usage = usage
        if let pools { self.pools = pools }
        changed()
    }

    /// Happy Cloud's connections as the pickers read them (desktop's
    /// `happyAgentComposerModelCloudProject`): each connection's pool and
    /// every account in it, from `GET /v0/account-usage/{connection}`, for
    /// those whose accounts the person sees. Nil when the list can't be read.
    nonisolated static func cloudUsage(_ client: AgentClient) async -> (usage: [String: AccountUsage], pools: [String: [CloudProvider.Credential]])? {
        guard let listed = try? await client.cloudProviders() else { return nil }
        let reads = await client.cloudAccountUsage(of: listed)
        var usage: [String: AccountUsage] = [:]
        var pools: [String: [CloudProvider.Credential]] = [:]
        for provider in listed {
            guard let credentials = provider.credentials, !credentials.isEmpty else { continue }
            pools[provider.id] = credentials
            if let read = reads[provider.id] { usage.merge(AccountUsage.cloud(read, credentials: credentials, now: Date())) { $1 } }
        }
        return (usage, pools)
    }
}

/// The composer's model control as desktop's `ComposerModelControl`, with
/// the phone's one difference: each chip opens its own list (the model chip
/// the models, the effort chip the efforts) rather than a menu of both. A
/// service's heading opens its accounts, stacked over the models in place.
/// The "+" sheet's permission stays a native menu.
@MainActor
enum ModelPickers {
    enum Kind: String { case model, provider, effort, speed, permission }
    typealias Line = PickerContent.Line

    /// The chips' labels for a mode: provider, model, effort. A speed other
    /// than the default follows the effort on its chip, which opens both;
    /// a model with speeds and no efforts names its speed there alone.
    static func chips(_ menus: ModelMenus?) -> (provider: String, model: String, effort: String?) {
        guard let menus, !menus.services.isEmpty || menus.current != nil else {
            return ("", Strings.modelsNotConfigured, nil)
        }
        let service = menus.selectedService
        let provider = service.map { service in
            service.accounts.count > 1 ? Strings.serviceAccount(service.label, menus.selectedAccount?.label ?? service.label) : service.label
        } ?? menus.selection.providerId
        let effort = menus.current.flatMap { $0.efforts.isEmpty ? nil : menus.effort.map(ModelMenus.effortName) }
        let speed = menus.speed.flatMap { $0.id != nil || effort == nil ? $0.label : nil }
        let chip = effort.map { effort in speed.map { Strings.effortAndSpeed(effort, $0) } ?? effort } ?? speed
        return (provider, menus.current?.label ?? menus.selection.modelId, chip)
    }

    /// The card's model control, in its own bar beside send as desktop's
    /// composer has it: the model and its effort, each opening its own
    /// list. With nothing to list a press asks for the models again. While
    /// the selected account runs low, a ring before the model's name warns
    /// of it, as desktop's closed pill does, and the chip reads it out.
    static func configure(_ card: AgentInputCardView, menus: ModelMenus?, usage: [String: AccountUsage] = [:], now: Date = Date()) {
        let labels = chips(menus)
        func chip(_ kind: String, _ value: String) -> AgentInputChipConfiguration {
            AgentInputChipConfiguration(content: .label(value), accessibilityLabel: Strings.chipLabel(kind, value), menu: nil, opensPicker: true)
        }
        card.configuration.permission = nil
        var model = chip(Strings.model, labels.model)
        if let warning = warning(menus, usage: usage) {
            model.ring = .init(left: warning.left, tone: warning.tone)
            model.accessibilityLabel += ". \(Strings.usageWarning(warning, now: now))."
        }
        card.configuration.model = model
        let kind = menus?.speeds.isEmpty == false ? Strings.effortAndSpeedKind : Strings.effort
        card.configuration.effort = labels.effort.map { chip(kind, $0) }
    }

    /// The window the selected account warns about, if it runs low.
    static func warning(_ menus: ModelMenus?, usage: [String: AccountUsage]) -> AccountUsage.Warning? {
        guard let menus, !menus.services.isEmpty || menus.current != nil else { return nil }
        return usage[menus.selection.providerId]?.warning
    }

    /// A pick's key: what it changes, then which.
    static func key(_ kind: Kind, _ id: String) -> String { "\(kind.rawValue)\t\(id)" }

    /// The modes a message may run with, from least to most it may do.
    static let permissionModes = HappyAgentPermission.modes

    /// The permission the next message runs with, each with what it allows.
    static func permissionMenu(_ menus: ModelMenus) -> AgentInputMenu {
        AgentInputMenu(sections: [.init(options: permissionModes.map { mode in
            .init(key: key(.permission, mode), label: Strings.permissionName(mode), subtitle: Strings.permissionDetail(mode), isChecked: mode == menus.selection.permissionMode)
        })], selectedKey: nil)
    }

    // MARK: Lists

    /// The model list: a notice about the account first, then each group
    /// under its heading (a plugin's logo, the name the server gives it, the
    /// account it lists when it has a choice of them, the window it is
    /// running low on, and a chevron to its accounts), a hairline between
    /// them, the selected model checked.
    static func modelContent(_ menus: ModelMenus, usage: [String: AccountUsage], pools: [String: [CloudProvider.Credential]] = [:], pinned: String? = nil,
                             logo: (PluginImage) -> UIImage? = { _ in nil }, now: Date = Date()) -> PickerContent {
        var lines: [Line] = []
        func block() { if !lines.isEmpty { lines.append(.separator) } }
        if let notice = notice(menus) { lines.append(.notice(notice, warning: menus.notice != .hidden)) }
        // A selection the lists don't offer still names its model, under
        // the notice that says why.
        let listed = menus.services.contains { service in
            service.shown?.id == menus.selection.providerId && service.shown?.models.contains { $0.id == menus.selection.modelId } == true
        }
        if let current = menus.current, !listed {
            block()
            let provider = chips(menus).provider
            lines.append(.heading(service: provider, account: nil, gauges: [], opens: nil, label: provider))
            lines.append(.option(key: key(.model, "\(menus.selection.providerId)\n\(current.id)"), label: current.label, detail: current.wire.map(Strings.sentAs), checked: true, disabled: true, gauge: nil))
        }
        for service in menus.services {
            block()
            let account = service.shown
            // `HeaderUsage`: the one window running low, as the chip warns
            // of it; nothing while the account has room.
            let warning = account.flatMap { usage[$0.id]?.warning }
            let gauges = warning.map { [gauge($0.window, blocked: $0.window.blocking)] } ?? []
            let named = headingAccount(service, menus: menus, pools: pools, pinned: pinned)
            let label = Strings.headingLabel(service.label, named, warning.map { [Strings.usageWarning($0, now: now)] } ?? [])
            lines.append(.heading(service: service.label, account: named, gauges: gauges, opens: service.accounts.isEmpty ? nil : service.id, label: label,
                                  logo: service.image.flatMap(logo)))
            for model in account?.models ?? [] {
                lines.append(.option(
                    key: key(.model, "\(account?.id ?? service.account)\n\(model.id)"), label: model.label, detail: model.wire.map(Strings.sentAs),
                    checked: account?.id == menus.selection.providerId && model.id == menus.selection.modelId,
                    disabled: model.disabled, gauge: nil, ultrafast: model.ultrafast
                ))
            }
        }
        return PickerContent(
            id: "picker-models", label: Strings.selectModel, lines: lines,
            minWidth: PickerMetrics.modelsMinWidth, maxWidth: PickerMetrics.modelsMaxWidth
        )
    }

    /// What a heading says after the group's name: for a Happy Cloud
    /// connection alone in it whose accounts are known, the account a chat
    /// starts on, the pinned one or "Any account"; with a choice of
    /// accounts, the one it lists; nothing for a sole account.
    static func headingAccount(_ service: ModelMenus.Service, menus: ModelMenus, pools: [String: [CloudProvider.Credential]], pinned: String?) -> String? {
        if let pool = routed(service, pools: pools) {
            let pin = service.accounts[0].id == menus.selection.providerId ? pinned.flatMap { id in pools[pool]?.first { $0.id == id } } : nil
            return pin.map(memberName) ?? Strings.anyAccount
        }
        return service.accounts.count > 1 ? service.shown?.label : nil
    }

    /// The connection a service is, when it is a Happy Cloud connection
    /// alone in a group that pools its sign-ins (a subscription's) whose
    /// accounts are known (desktop's `routedOf`): which of its accounts a
    /// chat starts on is then the choice.
    static func routed(_ service: ModelMenus.Service, pools: [String: [CloudProvider.Credential]]) -> String? {
        guard service.pools, service.accounts.count == 1, let only = service.accounts.first, pools[only.id]?.isEmpty == false else { return nil }
        return only.id
    }

    /// The selected model's efforts, least to most, the current one
    /// checked. When it offers a choice of speed (desktop's Speed menu),
    /// the speeds follow under their own heading, the efforts under theirs.
    static func effortContent(_ menus: ModelMenus) -> PickerContent {
        let current = menus.effort
        let efforts: [Line] = (menus.current?.efforts ?? []).map { level in
            .option(key: key(.effort, level), label: ModelMenus.effortName(level), checked: level == current, disabled: false, gauge: nil)
        }
        let speeds = menus.speeds
        guard !speeds.isEmpty else {
            return PickerContent(
                id: "picker-efforts", label: Strings.selectEffort, lines: efforts,
                minWidth: PickerMetrics.effortsMinWidth, maxWidth: PickerMetrics.modelsMaxWidth
            )
        }
        func heading(_ title: String) -> Line { .heading(service: title, account: nil, gauges: [], opens: nil, label: title) }
        var lines: [Line] = efforts.isEmpty ? [] : [heading(Strings.effort)] + efforts + [.separator]
        lines.append(heading(Strings.speed))
        lines += speeds.map { speed in
            .option(key: key(.speed, speed.id ?? ""), label: speed.label, checked: speed == menus.speed, disabled: false, gauge: nil)
        }
        return PickerContent(
            id: "picker-efforts", label: efforts.isEmpty ? Strings.selectSpeed : Strings.selectEffortAndSpeed, lines: lines,
            minWidth: PickerMetrics.effortsMinWidth, maxWidth: PickerMetrics.modelsMaxWidth
        )
    }

    /// A service's accounts, the one it lists checked, each with what is
    /// left of its week (`ComposerModelAccountGauge`), or that it is signed
    /// out; under them, that account's windows.
    ///
    /// A Happy Cloud connection alone in its family (desktop's
    /// `routedOnly`) is "Any account", its pool's average, with each of its
    /// accounts a step in under it and `pinned` (the account the chat is on
    /// or asked for) checked in place of it; with `pickable` they are
    /// choices (`renderChoiceMember`), under a note that a chat falls back.
    /// Beside other connections, each is listed by its name, its accounts
    /// under it for their usage alone. The windows under the list are the
    /// pinned account's, or the checked one's.
    static func accountsContent(_ service: ModelMenus.Service, menus: ModelMenus, usage: [String: AccountUsage], pools: [String: [CloudProvider.Credential]] = [:],
                                pinned: String? = nil, pickable: Bool = false, now: Date = Date()) -> PickerContent {
        let routedPool = routed(service, pools: pools)
        let choices = pickable && routedPool != nil
        var lines: [Line] = choices ? [.note(Strings.fallsBack)] : []
        var shown = service.shown?.id
        for account in service.accounts {
            let members = pools[account.id] ?? []
            let current = account.id == service.shown?.id
            let pin = current && routedPool != nil ? pinned.flatMap { id in members.first { $0.id == id }?.id } : nil
            lines.append(.option(
                key: key(.provider, account.id), label: routedPool != nil ? Strings.anyAccount : account.label,
                checked: current && pin == nil, disabled: menus.model(on: account) == nil,
                gauge: accountGauge(usage[account.id])
            ))
            for credential in members {
                let reading = usage[credential.id]
                lines.append(.member(
                    key: memberKey(pool: account.id, credential.id), label: memberLabel(credential, reading),
                    checked: credential.id == pin, disabled: reading?.signedOut == true || !credential.enabled || credential.state == "disabled",
                    pickable: choices && menus.model(on: account) != nil, gauge: accountGauge(reading)
                ))
            }
            if let pin { shown = pin }
        }
        if let shown {
            lines += [.separator, .windows(details(usage[shown], now: now))]
        }
        return PickerContent(
            id: "picker-accounts", label: Strings.accountsOf(service.label), lines: lines,
            minWidth: PickerMetrics.accountsMinWidth, maxWidth: PickerMetrics.accountsMaxWidth
        )
    }

    /// What is left of an account's week, or that it is signed out.
    private static func accountGauge(_ reading: AccountUsage?) -> PickerContent.Gauge? {
        reading.flatMap { reading in
            reading.signedOut ? PickerContent.Gauge(text: Strings.signedOut, left: 0, tone: .critical, ring: false)
                : reading.shown.map { gauge($0, blocked: reading.limited) }
        }
    }

    /// A pool's account's key: its connection, then its credential.
    static func memberKey(pool: String, _ credential: String) -> String { "member\t\(pool)\n\(credential)" }

    /// The connection and credential a member's key names.
    static func member(key: String) -> (pool: String, credential: String)? {
        guard key.hasPrefix("member\t") else { return nil }
        let parts = key.dropFirst("member\t".count).split(separator: "\n", maxSplits: 1).map(String.init)
        return parts.count == 2 ? (parts[0], parts[1]) : nil
    }

    /// One account of a Happy Cloud pool: its own name, then its plan or
    /// that it is a key: "Steve · Max".
    static func memberLabel(_ credential: CloudProvider.Credential, _ reading: AccountUsage?) -> String {
        let kind = reading?.planName ?? memberKind(credential)
        guard let name = CloudAccountName.name(credential.label ?? "", vendor: credential.vendor ?? "") else {
            return kind ?? credential.label ?? Strings.CloudAccounts.unlabeled
        }
        return [name, kind].compactMap { $0 }.joined(separator: " · ")
    }

    /// An account's own name alone, as a heading names the one a chat is
    /// pinned to: "Steve", or what it is when its label names nothing more.
    static func memberName(_ credential: CloudProvider.Credential) -> String {
        CloudAccountName.name(credential.label ?? "", vendor: credential.vendor ?? "") ?? memberKind(credential) ?? credential.label ?? Strings.CloudAccounts.unlabeled
    }

    /// What a credential is when no plan is read (desktop's `KIND_NAMES`).
    private static func memberKind(_ credential: CloudProvider.Credential) -> String? {
        switch credential.kind {
        case "oauth_token": Strings.CloudAccounts.auth(.setupToken)
        case "api_key": Strings.CloudAccounts.auth(.apiKey)
        case "aws_keys": Strings.CloudAccounts.auth(.awsKeys)
        default: nil
        }
    }

    private static func windows(_ usage: AccountUsage) -> [AccountUsage.Window] {
        [usage.week, usage.session].compactMap { $0 }
    }

    private static func gauge(_ window: AccountUsage.Window, blocked: Bool) -> PickerContent.Gauge {
        .init(text: Strings.usageLeft(window.left), left: window.left, tone: AccountUsage.tone(left: window.left, blocked: blocked))
    }

    /// `ComposerModelAccountUsageDetails`: the week (leading), then the
    /// session, each with when it starts over and what is left; then how
    /// current the numbers are.
    static func details(_ usage: AccountUsage?, now: Date) -> [PickerContent.Window] {
        var lines: [PickerContent.Window] = []
        let windows = usage.map(Self.windows) ?? []
        for window in windows {
            var line = PickerContent.Window(
                label: Strings.window(window.kind),
                resets: window.resetsAt.map { Strings.resets(Strings.dayTime($0, now: now)) },
                gauge: gauge(window, blocked: window.blocking), primary: window.kind == .week
            )
            lines.append(line)
        }
        if windows.isEmpty { lines.append(.init(label: Strings.usageUnknown)) }
        guard let usage else { return lines }
        // A signed-out account says so on the line a spent one names its reset.
        if usage.signedOut {
            lines.append(.init(label: Strings.signedOut, critical: true))
        } else if usage.limited {
            lines.append(.init(label: usage.limitResets.map { Strings.limitResets(Strings.dayTime($0, now: now)) } ?? Strings.limitReached, critical: true))
        }
        if usage.refreshing {
            lines.append(.init(label: Strings.updating))
        } else if usage.refreshError != nil {
            lines.append(.init(label: usage.updatedAt.map { Strings.updatedFailed(Strings.clock($0, now: now)) } ?? Strings.couldntRefresh))
        } else if let updated = usage.updatedAt {
            lines.append(.init(label: Strings.updated(Strings.age(updated, now: now))))
        }
        // A window measured well before the rest says when it is from.
        let newest = max(usage.updatedAt ?? .distantPast, windows.compactMap(\.capturedAt).max() ?? .distantPast)
        for window in windows {
            if let captured = window.capturedAt, newest.timeIntervalSince(captured) > 600 {
                lines.append(.init(label: Strings.windowAsOf(Strings.window(window.kind), Strings.clock(captured, now: now))))
            }
        }
        return lines
    }

    private static func notice(_ menus: ModelMenus) -> String? {
        switch menus.notice {
        case .hidden: Strings.hiddenAccount
        case .removed(let name): Strings.accountRemoved(name)
        case .off(let name): Strings.accountOff(name)
        case nil: nil
        }
    }

    // MARK: Picks

    /// What a pick makes the mode; nil leaves it as it is (a key that
    /// isn't a pick).
    static func pick(_ key: String, menus: ModelMenus, catalog: ModelCatalog) -> AgentWire.Mode? {
        // The default speed's id is empty, so an empty part is kept.
        let parts = key.split(separator: "\t", maxSplits: 1, omittingEmptySubsequences: false).map(String.init)
        guard parts.count == 2, let kind = Kind(rawValue: parts[0]) else { return nil }
        let id = parts[1]
        let current = menus.selection
        switch kind {
        case .model:
            let parts = id.split(separator: "\n", maxSplits: 1).map(String.init)
            guard parts.count == 2 else { return nil }
            return catalog.select(providerId: parts[0], modelId: parts[1], effort: parts[0] == current.providerId && parts[1] == current.modelId ? current.effort : nil, from: current)
        case .provider:
            guard let account = menus.services.flatMap(\.accounts).first(where: { $0.id == id }), let model = menus.model(on: account) else { return nil }
            return catalog.select(providerId: account.id, modelId: model.id, effort: current.effort, from: current)
        case .effort:
            guard menus.current?.efforts.contains(id) == true else { return nil }
            var mode = current
            mode.effort = id
            return mode
        case .speed:
            // The default route is the empty id; it goes out as null.
            let tier = id.isEmpty ? nil : id
            guard menus.speeds.contains(where: { $0.id == tier }) else { return nil }
            var mode = current
            mode.serviceTier = tier
            return mode
        case .permission:
            guard permissionModes.contains(id) else { return nil }
            var mode = current
            mode.permissionMode = id
            return mode
        }
    }

    /// A pick from a list or the "+" sheet's menu: one that changes the
    /// mode comes back as the new one.
    static func choose(_ key: String, state: ModelState, mode: AgentWire.Mode?, onPick: (AgentWire.Mode) -> Void) {
        guard let catalog = state.catalog, let mode else { return }
        let menus = ModelMenus(catalog: catalog, selection: mode)
        if let next = pick(key, menus: menus, catalog: catalog), next != mode { onPick(next) }
    }

    /// A list opened: the readings of the accounts it lists are asked for
    /// again, as desktop asks as its menu opens.
    static func opened(_ state: ModelState, mode: AgentWire.Mode?) {
        guard let catalog = state.catalog, let mode else { return state.load() }
        state.refreshUsage(listedAccounts(ModelMenus(catalog: catalog, selection: mode)))
    }

    /// `composerModelListedAccounts`: every account the lists name.
    static func listedAccounts(_ menus: ModelMenus) -> [String] {
        var listed = menus.services.flatMap(\.accounts).map(\.id)
        if !listed.contains(menus.selection.providerId) { listed.append(menus.selection.providerId) }
        return listed
    }
}

/// One chip's list open over the screen, and a service's accounts stacked
/// over it: placed over the chip, opened on the picked line, redrawn as the
/// selection and the readings change, closed by a pick or a touch outside.
@MainActor
final class PickerPresenter {
    enum List { case model, effort }

    let list: List
    private weak var card: AgentInputCardView?
    private let overlay = PickerOverlay()
    private var menus: ModelMenus
    private var usage: [String: AccountUsage]
    /// Happy Cloud's accounts under each connection, listed with its own.
    var pools: [String: [CloudProvider.Credential]] = [:] {
        didSet { if pools != oldValue, isOpen { place(opening: false) } }
    }
    /// A plugin group's logo for its heading, its ThumbHash until read.
    var logo: ((PluginImage) -> UIImage?)?
    /// On Happy Cloud, the account the chat is on or asked to move to.
    var pinned: String? {
        didSet { if pinned != oldValue, isOpen { place(opening: false) } }
    }
    /// Moves the chat to one account of a connection, or leaves the choice
    /// to the connection (nil). Without it a connection's accounts are
    /// listed for their usage alone.
    var onMember: ((_ pool: String, _ credential: String?) -> Void)? {
        didSet { if (onMember == nil) != (oldValue == nil), isOpen { place(opening: false) } }
    }
    /// The service whose accounts are stacked over the models.
    private var accounts: String?
    /// An account was switched: the models open again on the one picked.
    private var reopens = false
    private let onChoose: (String) -> Void
    var onClose: (() -> Void)?
    /// Where the screen's chrome ends, in the host's space: a panel stays
    /// under it. The safe area's top when nil.
    var top: (() -> CGFloat)?

    init(list: List, card: AgentInputCardView, menus: ModelMenus, usage: [String: AccountUsage], onChoose: @escaping (String) -> Void) {
        self.list = list
        self.card = card
        self.menus = menus
        self.usage = usage
        self.onChoose = onChoose
        overlay.onOutside = { [weak self] in self?.outside() }
        overlay.onLayout = { [weak self] in self?.place(opening: false) }
    }

    var isOpen: Bool { overlay.superview != nil }

    /// Over everything in `host`, the list's first frame on its picked line.
    func show(in host: UIView) {
        overlay.frame = host.bounds
        overlay.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        host.addSubview(overlay)
        let panel = makePanel(level: 0)
        overlay.push(panel)
        place(opening: true)
        overlay.grow(panel)
        UIAccessibility.post(notification: .screenChanged, argument: panel)
    }

    func update(menus: ModelMenus?, usage: [String: AccountUsage]) {
        guard let menus else { return close(animated: true) }
        guard menus != self.menus || usage != self.usage else { return }
        self.menus = menus
        self.usage = usage
        if list == .effort, menus.current?.efforts.isEmpty != false, menus.speeds.isEmpty { return close(animated: true) }
        place(opening: false)
    }

    /// A logo arrived, or the chip moved (the keyboard, the card growing):
    /// the panels follow.
    func follow() {
        guard isOpen else { return }
        place(opening: false)
    }

    func close(animated: Bool) {
        guard isOpen else { return }
        let overlay = overlay
        overlay.isUserInteractionEnabled = false
        while overlay.panels.count > 1 { overlay.pop(animated: animated) }
        overlay.pop(animated: animated)
        if animated {
            // Once the panels' glass has dissolved.
            DispatchQueue.main.asyncAfter(deadline: .now() + PickerOverlay.popDuration) { overlay.removeFromSuperview(); overlay.isUserInteractionEnabled = true }
        } else {
            overlay.removeFromSuperview()
            overlay.isUserInteractionEnabled = true
        }
        onClose?()
    }

    private func makePanel(level: Int) -> PickerPanelView {
        let panel = PickerPanelView()
        panel.onTap = { [weak self] line in self?.tapped(line, level: level) }
        panel.accessibilityViewIsModal = true
        return panel
    }

    private func baseContent() -> PickerContent {
        switch list {
        case .model: ModelPickers.modelContent(menus, usage: usage, pools: pools, pinned: pinned, logo: logo ?? { _ in nil })
        case .effort: ModelPickers.effortContent(menus)
        }
    }

    /// The panels where they stand now: the list over its chip, the
    /// accounts over the list. `opening` the list, it stands on its picked
    /// line; `stacking` the accounts, they stand on theirs.
    private func place(opening: Bool, stacking: Bool = false) {
        guard let card, let base = overlay.panels.first else { return }
        let top = max(overlay.safeAreaInsets.top, top?() ?? 0)
        let bounds = CGRect(x: 0, y: top, width: overlay.bounds.width, height: overlay.bounds.height - top)
        let anchor = card.chipFrame(list == .model ? .model : .effort, in: overlay) ?? card.convert(card.bounds, to: overlay)
        let content = baseContent()
        let layout = Self.layout(content, in: bounds) { items, footer, width in
            PickerPanelLayout(items: items, footer: footer, width: width, over: anchor, in: bounds, selected: content.selected)
        }
        base.apply(content, layout: layout, opening: opening || reopens)
        reopens = false
        guard overlay.panels.count > 1 else { return }
        guard let id = accounts, let service = menus.services.first(where: { $0.id == id }) else { return closeAccounts() }
        let stacked = ModelPickers.accountsContent(service, menus: menus, usage: usage, pools: pools, pinned: pinned, pickable: onMember != nil)
        let stackedLayout = Self.layout(stacked, in: bounds) { items, footer, width in
            PickerPanelLayout(items: items, footer: footer, width: width, stackedOver: layout.frame, in: bounds, selected: stacked.selected)
        }
        overlay.panels[1].apply(stacked, layout: stackedLayout, opening: stacking)
    }

    private static func layout(_ content: PickerContent, in bounds: CGRect, _ make: ([PickerPanelLayout.Item], [PickerPanelLayout.Item], CGFloat) -> PickerPanelLayout) -> PickerPanelLayout {
        let width = min(PickerType.panelWidth(content), bounds.width - 2 * PickerMetrics.margin)
        return make(content.lines.map { PickerType.item($0, width: width) }, content.footer.map { PickerType.item($0, width: width) }, width)
    }

    private func tapped(_ line: PickerContent.Line, level: Int) {
        switch line {
        case .heading(_, _, _, let opens?, _, _):
            openAccounts(opens)
        case .member(let key, _, _, _, true, _):
            guard let (pool, credential) = ModelPickers.member(key: key) else { return }
            Haptics.play(.pick)
            // Another connection's account moves the chat to that connection first.
            if menus.selection.providerId != pool { onChoose(ModelPickers.key(.provider, pool)) }
            pinned = credential
            onMember?(pool, credential)
            reopens = true
            closeAccounts()
        case .option(let key, _, _, _, _, _, _):
            Haptics.play(.pick)
            if level > 0, let pool = key.split(separator: "\t", maxSplits: 1).last.map(String.init), pools[pool]?.isEmpty == false, let onMember {
                // A connection's own line is "Any account": the request is withdrawn.
                pinned = nil
                onMember(pool, nil)
            }
            if level > 0 {
                // An account is not the last choice: the models stay, on
                // that account's, open on the one it switched to.
                reopens = true
                closeAccounts()
                onChoose(key)
            } else {
                onChoose(key)
                close(animated: true)
            }
        case .link(let key, _):
            onChoose(key)
            close(animated: true)
        default:
            break
        }
    }

    /// The selected service's accounts, as a tap on its heading opens them.
    func openSelectedAccounts() {
        if let id = menus.selectedService?.id { openAccounts(id) }
    }

    private func openAccounts(_ service: String) {
        if accounts == service { return closeAccounts() }
        if overlay.panels.count > 1 { overlay.pop(animated: false) }
        accounts = service
        let panel = makePanel(level: 1)
        overlay.push(panel)
        // The list stays where it was scrolled.
        place(opening: false, stacking: true)
        overlay.grow(panel)
        overlay.panels.first?.accessibilityElementsHidden = true
        UIAccessibility.post(notification: .screenChanged, argument: panel)
    }

    private func closeAccounts() {
        accounts = nil
        guard overlay.panels.count > 1 else { return }
        overlay.pop(animated: true)
        overlay.panels.first?.accessibilityElementsHidden = false
        UIAccessibility.post(notification: .screenChanged, argument: overlay.panels.first)
    }

    private func outside() {
        if overlay.panels.count > 1 { closeAccounts() } else { close(animated: true) }
    }
}
#endif
