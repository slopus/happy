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
            let events = await store.events(matching: ["provider.usage.", "config.updated"])
            guard !Task.isCancelled else { return }
            self?.readUsage()
            for await event in events {
                guard let self, !Task.isCancelled else { return }
                switch event {
                case .resync:
                    load(again: true)
                    readUsage()
                case .event(let envelope):
                    if envelope["type"]?.stringValue == "config.updated" { load(again: true) }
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
        reading = Task { [weak self] in
            let usage = try? await client.accountUsage()
            guard let self else { return }
            if let usage { apply(usage) }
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
                let catalog = kept.config.flatMap { ModelCatalog(response: Data($0.utf8)) }
                guard let self else { return }
                if self.catalog == nil, let catalog { self.catalog = catalog; changed() }
            }
            var read = try? await client.modelCatalogResponse()
            // A server without the list keeps its configuration's accounts.
            if cloud, let base = read?.catalog, let listed = try? await client.cloudProviders() {
                read?.catalog = base.connections(listed)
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
            if let offline { Task { await offline.update { $0.config = text } } }
        }
    }

    /// The accounts' readings now, then fresher ones for `accounts` once
    /// the computer has asked their services (desktop asks as its menu opens).
    func refreshUsage(_ accounts: [String]) {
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

    private func apply(_ usage: [String: AccountUsage]) {
        guard usage != self.usage else { return }
        self.usage = usage
        changed()
    }
}

/// The composer's model control as desktop's `ComposerModelControl`, with
/// the phone's one difference: each chip opens its own list (the model chip
/// the models, the effort chip the efforts) rather than a menu of both. A
/// service's heading opens its accounts, stacked over the models in place.
/// The "+" sheet's permission stays a native menu.
@MainActor
enum ModelPickers {
    enum Kind: String { case model, provider, effort, speed, permission, ruflo }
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
        let speed = menus.speed.flatMap { $0.id != nil || effort == nil ? ModelMenus.speedName($0) : nil }
        let chip = effort.map { effort in speed.map { Strings.effortAndSpeed(effort, $0) } ?? effort } ?? speed
        return (provider, menus.current?.label ?? menus.selection.modelId, chip)
    }

    /// The card's model control, in its own bar beside send as desktop's
    /// composer has it: the model and its effort, each opening its own
    /// list. With nothing to list a press asks for the models again. While
    /// the selected account runs low, a ring before the model's name warns
    /// of it, as desktop's closed pill does, and the chip reads it out.
    ///
    /// With `ruflo`, Ruflo's chip stands before the model's: Off, as no
    /// conversation can turn it on yet.
    static func configure(_ card: AgentInputCardView, menus: ModelMenus?, usage: [String: AccountUsage] = [:], ruflo: RufloSettings? = nil, now: Date = Date()) {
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
        card.configuration.ruflo = ruflo.map { _ in
            AgentInputChipConfiguration(content: .label(Strings.Ruflo.chipOff), accessibilityLabel: Strings.chipLabel(Strings.Ruflo.chipKind, Strings.Ruflo.off), menu: nil, opensPicker: true, capsule: true)
        }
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

    /// The model list: a notice about the account first, then each service
    /// under its heading (its name, the account it lists, the window it is
    /// running low on, and a chevron to its accounts), a hairline between
    /// them, the selected model checked.
    static func modelContent(_ menus: ModelMenus, usage: [String: AccountUsage], now: Date = Date()) -> PickerContent {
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
            lines.append(.option(key: key(.model, "\(menus.selection.providerId)\n\(current.id)"), label: current.label, checked: true, disabled: true, gauge: nil))
        }
        for service in menus.services {
            block()
            let account = service.shown
            // `HeaderUsage`: the one window running low, as the chip warns
            // of it; nothing while the account has room.
            let warning = account.flatMap { usage[$0.id]?.warning }
            let gauges = warning.map { [gauge($0.window, blocked: $0.window.blocking)] } ?? []
            let label = Strings.headingLabel(service.label, account?.label ?? service.account, warning.map { [Strings.usageWarning($0, now: now)] } ?? [])
            lines.append(.heading(service: service.label, account: account?.label, gauges: gauges, opens: service.accounts.isEmpty ? nil : service.id, label: label))
            for model in account?.models ?? [] {
                lines.append(.option(
                    key: key(.model, "\(account?.id ?? service.account)\n\(model.id)"), label: model.label,
                    checked: account?.id == menus.selection.providerId && model.id == menus.selection.modelId,
                    disabled: model.disabled, gauge: nil
                ))
            }
        }
        return PickerContent(
            id: "picker-models", label: Strings.selectModel, lines: lines,
            minWidth: PickerMetrics.modelsMinWidth, maxWidth: PickerMetrics.modelsMaxWidth
        )
    }

    /// The selected model's efforts, least to most, the current one
    /// checked. When it offers a choice of speed (desktop's Speed menu),
    /// the speeds follow under their own heading, the efforts under theirs;
    /// with one speed while Fast is offered elsewhere, a dimmed line says
    /// so. When its service has more than one route, the routes follow
    /// under Harness, each with the speeds it offers, the selected one
    /// checked. `notice` heads the list: a route just taken that couldn't
    /// keep the speed.
    static func effortContent(_ menus: ModelMenus, notice: String? = nil) -> PickerContent {
        let current = menus.effort
        let efforts: [Line] = (menus.current?.efforts ?? []).map { level in
            .option(key: key(.effort, level), label: ModelMenus.effortName(level), checked: level == current, disabled: false, gauge: nil)
        }
        let speeds = menus.speeds
        let routes = menus.routes
        let unavailable = menus.speedUnavailable
        guard !speeds.isEmpty || !routes.isEmpty || unavailable || notice != nil else {
            return PickerContent(
                id: "picker-efforts", label: Strings.selectEffort, lines: efforts,
                minWidth: PickerMetrics.effortsMinWidth, maxWidth: PickerMetrics.modelsMaxWidth
            )
        }
        func heading(_ title: String) -> Line { .heading(service: title, account: nil, gauges: [], opens: nil, label: title) }
        var lines: [Line] = []
        func block() { if !lines.isEmpty { lines.append(.separator) } }
        if let notice { lines.append(.notice(notice, warning: true)) }
        if !efforts.isEmpty {
            block()
            lines += [heading(Strings.effort)] + efforts
        }
        if !speeds.isEmpty {
            block()
            lines.append(heading(Strings.speed))
            lines += speeds.map { speed in
                .option(key: key(.speed, speed.id ?? ""), label: ModelMenus.speedName(speed), checked: speed == menus.speed, disabled: false, gauge: nil)
            }
        } else if unavailable {
            block()
            lines.append(.option(key: key(.speed, "unavailable"), label: Strings.RouteSpeed.standardOnly, checked: false, disabled: true, gauge: detail(Strings.RouteSpeed.fastNotHere)))
        }
        if !routes.isEmpty {
            block()
            lines.append(heading(Strings.RouteSpeed.harness))
            lines += routes.map { route in
                .option(key: key(.provider, route.id), label: route.label, checked: route.checked, disabled: route.disabled, gauge: detail(Strings.RouteSpeed.speeds(route.speeds)))
            }
        }
        let label = !routes.isEmpty ? Strings.RouteSpeed.selectEffortSpeedAndHarness : efforts.isEmpty ? Strings.selectSpeed : Strings.selectEffortAndSpeed
        return PickerContent(
            id: "picker-efforts", label: label, lines: lines,
            minWidth: PickerMetrics.effortsMinWidth, maxWidth: routes.isEmpty && !unavailable ? PickerMetrics.modelsMaxWidth : PickerMetrics.harnessMaxWidth
        )
    }

    /// Quiet words at a line's end, in the gauge's place.
    static func detail(_ text: String) -> PickerContent.Gauge {
        PickerContent.Gauge(text: text, left: 0, tone: .ample, ring: false)
    }

    /// Ruflo's chip's list: Off, checked, and On, which can't be picked,
    /// with why; under them, that Ruflo is not a model.
    static func rufloContent(_ settings: RufloSettings) -> PickerContent {
        let why = switch settings.unavailable {
        case .turnedOff: Strings.Ruflo.turnedOffInSettings
        case .noRuntime: Strings.Ruflo.notOnThisComputer
        }
        let lines: [Line] = [
            .heading(service: Strings.Ruflo.forConversation, account: nil, gauges: [], opens: nil, label: Strings.Ruflo.forConversation),
            .option(key: key(.ruflo, "off"), label: Strings.Ruflo.off, checked: true, disabled: false, gauge: nil),
            .option(key: key(.ruflo, "on"), label: Strings.Ruflo.on, checked: false, disabled: true, gauge: detail(why)),
            .separator,
            .notice(Strings.Ruflo.notAModel, warning: false),
        ]
        return PickerContent(
            id: "picker-ruflo", label: Strings.Ruflo.selectRuflo, lines: lines,
            minWidth: PickerMetrics.accountsMinWidth, maxWidth: PickerMetrics.accountsMaxWidth
        )
    }

    /// What a route taken from `menus` says once the mode is `next`: that
    /// it couldn't keep the speed, which went back to Standard; else nil.
    static func lostSpeed(_ menus: ModelMenus, route: String, next: AgentWire.Mode) -> String? {
        guard menus.selection.serviceTier != nil, next.serviceTier == nil, next.providerId != menus.selection.providerId else { return nil }
        let speed = menus.speed.map(ModelMenus.speedName) ?? ModelMenus.speedName(.init(id: menus.selection.serviceTier, label: menus.selection.serviceTier ?? ""))
        return Strings.RouteSpeed.notOffered(speed, on: route)
    }

    /// A service's accounts, the one it lists checked, each with what is
    /// left of its week (`ComposerModelAccountGauge`), or that it is signed
    /// out; under them, that account's windows.
    static func accountsContent(_ service: ModelMenus.Service, menus: ModelMenus, usage: [String: AccountUsage], now: Date = Date()) -> PickerContent {
        var lines: [Line] = service.accounts.map { account in
            let reading = usage[account.id]
            return .option(
                key: key(.provider, account.id), label: account.label,
                checked: account.id == service.shown?.id, disabled: menus.model(on: account) == nil,
                gauge: reading.flatMap { reading in
                    reading.signedOut ? PickerContent.Gauge(text: Strings.signedOut, left: 0, tone: .critical, ring: false)
                        : reading.shown.map { gauge($0, blocked: reading.limited) }
                }
            )
        }
        if let shown = service.shown {
            lines += [.separator, .windows(details(usage[shown.id], now: now))]
        }
        return PickerContent(
            id: "picker-accounts", label: Strings.accountsOf(service.label), lines: lines,
            minWidth: PickerMetrics.accountsMinWidth, maxWidth: PickerMetrics.accountsMaxWidth
        )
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
        case .ruflo:
            // Ruflo is no part of the mode.
            return nil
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
    enum List { case model, effort, ruflo }

    let list: List
    private weak var card: AgentInputCardView?
    private let overlay = PickerOverlay()
    /// Nil only for Ruflo's list, which needs no models.
    private var menus: ModelMenus?
    private var usage: [String: AccountUsage]
    private var ruflo: RufloSettings
    /// A route taken here couldn't keep the speed: said at the list's top
    /// until it closes.
    private var notice: String?
    /// The route just taken, its name, and what the mode was before it,
    /// until the mode comes back on it.
    private var taking: (route: String, label: String, before: ModelMenus)?
    /// The service whose accounts are stacked over the models.
    private var accounts: String?
    /// An account was switched: the models open again on the one picked.
    private var reopens = false
    private let onChoose: (String) -> Void
    var onClose: (() -> Void)?
    /// Where the screen's chrome ends, in the host's space: a panel stays
    /// under it. The safe area's top when nil.
    var top: (() -> CGFloat)?

    init(list: List, card: AgentInputCardView, menus: ModelMenus?, usage: [String: AccountUsage], ruflo: RufloSettings = RufloSettings(), onChoose: @escaping (String) -> Void) {
        self.list = list
        self.card = card
        self.menus = menus
        self.usage = usage
        self.ruflo = ruflo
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
        if list == .ruflo { return }
        guard let menus else { return close(animated: true) }
        guard menus != self.menus || usage != self.usage else { return }
        self.menus = menus
        self.usage = usage
        if let taking, menus.selection.providerId == taking.route {
            self.taking = nil
            notice = ModelPickers.lostSpeed(taking.before, route: taking.label, next: menus.selection)
            if let notice { UIAccessibility.post(notification: .announcement, argument: notice) }
        }
        if list == .effort, menus.current?.efforts.isEmpty != false, menus.speeds.isEmpty, menus.routes.isEmpty, !menus.speedUnavailable { return close(animated: true) }
        place(opening: false)
    }

    /// Ruflo's main switch or limits changed on the computer.
    func update(ruflo: RufloSettings) {
        guard ruflo != self.ruflo else { return }
        self.ruflo = ruflo
        if list == .ruflo { place(opening: false) }
    }

    /// The chip moved (the keyboard, the card growing): the panels follow.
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
        guard let menus, list != .ruflo else { return ModelPickers.rufloContent(ruflo) }
        switch list {
        case .model:
            var content = ModelPickers.modelContent(menus, usage: usage)
            if let notice { content.lines.insert(contentsOf: [.notice(notice, warning: true), .separator], at: 0) }
            return content
        case .effort, .ruflo: return ModelPickers.effortContent(menus, notice: notice)
        }
    }

    /// The chip the list stands over.
    private var chip: AgentInputChip {
        switch list {
        case .model: .model
        case .effort: .effort
        case .ruflo: .ruflo
        }
    }

    /// The panels where they stand now: the list over its chip, the
    /// accounts over the list. `opening` the list, it stands on its picked
    /// line; `stacking` the accounts, they stand on theirs.
    private func place(opening: Bool, stacking: Bool = false) {
        guard let card, let base = overlay.panels.first else { return }
        let top = max(overlay.safeAreaInsets.top, top?() ?? 0)
        let bounds = CGRect(x: 0, y: top, width: overlay.bounds.width, height: overlay.bounds.height - top)
        let anchor = card.chipFrame(chip, in: overlay) ?? card.convert(card.bounds, to: overlay)
        let content = baseContent()
        let layout = Self.layout(content, in: bounds) { items, footer, width in
            PickerPanelLayout(items: items, footer: footer, width: width, over: anchor, in: bounds, selected: content.selected)
        }
        base.apply(content, layout: layout, opening: opening || reopens)
        reopens = false
        guard overlay.panels.count > 1 else { return }
        guard let menus, let id = accounts, let service = menus.services.first(where: { $0.id == id }) else { return closeAccounts() }
        let stacked = ModelPickers.accountsContent(service, menus: menus, usage: usage)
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
        case .heading(_, _, _, let opens?, _):
            openAccounts(opens)
        case .option(let key, let label, let checked, _, _):
            Haptics.play(.pick)
            // A route taken: the list stays, on it, and says if the speed
            // couldn't come along.
            let route = key.hasPrefix(ModelPickers.key(.provider, ""))
            taking = nil
            if route, !checked, let menus {
                notice = nil
                taking = (String(key.dropFirst(ModelPickers.key(.provider, "").count)), label, menus)
            }
            if route, list == .effort {
                onChoose(key)
            } else if level > 0 {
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
