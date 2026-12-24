#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// A team server's owner-only refusals, remembered per connection while
/// the app runs: the daemon has no flag that says who the owner is, so
/// the first `403 forbidden` says it, and the actions are off after that.
@MainActor
enum ProviderSignInAccess {
    private static var ownerOnly: Set<String> = []

    static func isOwnerOnly(_ connection: String) -> Bool { ownerOnly.contains(connection) }
    static func refused(_ connection: String) { ownerOnly.insert(connection) }
    /// For the tests.
    static func forget(_ connection: String) { ownerOnly.remove(connection) }
}

/// What the provider-account screens show of one computer: its Codex,
/// Claude and Grok accounts (`GET /v0/config`), how each login is doing
/// (`GET /v0/usage`) and each one's sign-in, the greater version kept.
/// Read when a screen shows, again on `config.updated` and usage events;
/// `provider_sign_in.updated` lands as it comes. Both screens watch it.
@MainActor
final class ProviderAccountsModel {
    let client: AgentClient
    let store: Store?
    let connection: String
    private(set) var accounts: [ProviderAccount]?
    private(set) var signIns: [String: ProviderSignIn] = [:]
    private(set) var health: [String: ProviderAccountHealth] = [:]
    private(set) var failed = false
    private var watchers: [UUID: () -> Void] = [:]
    private var listening: Task<Void, Never>?
    private var loading: Task<Void, Never>?
    private var loadAgain = false

    init(client: AgentClient, store: Store?, connection: String) {
        self.client = client
        self.store = store
        self.connection = connection
    }

    deinit {
        listening?.cancel()
        loading?.cancel()
    }

    var ownerOnly: Bool { ProviderSignInAccess.isOwnerOnly(connection) }

    func account(_ id: String) -> ProviderAccount? { accounts?.first { $0.id == id } }

    /// What the account is called: its configured name, else the vendor's
    /// for the vendor's own entry, else its id.
    static func name(_ account: ProviderAccount) -> String {
        account.name ?? (account.id == account.type ? ModelMenus.serviceName(account.type) : account.id)
    }

    func watch(_ watch: @escaping () -> Void) -> Watch {
        let id = UUID()
        watchers[id] = watch
        listen()
        return Watch { [weak self] in self?.watchers.removeValue(forKey: id) }
    }

    private func changed() {
        for watcher in watchers.values { watcher() }
    }

    private func listen() {
        guard listening == nil, let store else { return }
        listening = Task { @MainActor [weak self] in
            for await event in await store.events(matching: ["config.updated", ProviderSignIn.updatedEvent, "provider.usage."]) {
                guard let self, !Task.isCancelled else { return }
                if case .event(let envelope) = event, let signIn = ProviderSignIn.fromEvent(envelope) {
                    keep(signIn)
                } else {
                    load()
                }
            }
        }
    }

    func keep(_ signIn: ProviderSignIn) {
        if ProviderSignIn.keep(signIn, in: &signIns) { changed() }
    }

    /// One read at a time; asked again meanwhile, it reads once more after.
    func load() {
        guard loading == nil else { loadAgain = true; return }
        let client = client
        loading = Task { @MainActor [weak self] in
            do {
                async let health = try? client.providerAccountHealth()
                let accounts = try await client.providerAccounts()
                let read = await withTaskGroup(of: ProviderSignIn?.self) { group in
                    for account in accounts { group.addTask { try? await client.providerSignIn(account.id) } }
                    var read: [ProviderSignIn] = []
                    for await signIn in group { if let signIn { read.append(signIn) } }
                    return read
                }
                let readHealth = await health
                guard let self else { return }
                self.accounts = accounts
                failed = false
                if let readHealth { self.health = readHealth }
                for signIn in read { _ = ProviderSignIn.keep(signIn, in: &signIns) }
            } catch {
                guard let self else { return }
                failed = accounts == nil
            }
            guard let self else { return }
            loading = nil
            changed()
            if loadAgain {
                loadAgain = false
                load()
            }
        }
    }

    func refused(_ refusal: ProviderSignInRefusal) {
        if refusal == .ownerOnly { ProviderSignInAccess.refused(connection) }
        load()
    }

    /// `blocked`, said in a row's value.
    func blockedLabel(_ account: ProviderAccount) -> String? {
        if ownerOnly { return Strings.ProviderAccounts.ownerOnlyShort }
        if signIns[account.id]?.installed == false { return Strings.ProviderAccounts.notInstalledShort }
        return nil
    }

    /// Why `account`'s sign-in changes are off, or nil when they are on.
    func blocked(_ account: ProviderAccount) -> String? {
        if ownerOnly { return Strings.ProviderAccounts.ownerOnly }
        if signIns[account.id]?.installed == false { return Strings.ProviderAccounts.notInstalled(account.type) }
        return nil
    }

    func credential(_ account: ProviderAccount) -> ProviderCredential { signIns[account.id]?.credential ?? account.credential }

    func status(_ account: ProviderAccount) -> ProviderAccountStatus {
        ProviderAccountStatus(enabled: account.enabled, source: credential(account).source, health: health[account.id])
    }

    func plan(_ account: ProviderAccount) -> String? {
        signIns[account.id]?.account?.plan ?? health[account.id]?.planName
    }

    /// What a refusal says to the person.
    static func words(_ refusal: ProviderSignInRefusal, cli: String) -> String? {
        switch refusal {
        case .ownerOnly: Strings.ProviderAccounts.ownerOnly
        case .notInstalled: Strings.ProviderAccounts.notInstalled(cli)
        case .notSupported: Strings.ProviderAccounts.signsInOnComputer
        case .conflict: nil
        case .invalid(let message), .other(let message): message
        }
    }
}

/// The account's vendor mark on a tile, as the provider chooser draws them:
/// desktop's marks (`AssistantMark`) in white, OpenAI's for Codex, Claude's
/// and Grok's, all three filling one square so none looks smaller.
@MainActor
enum ProviderAccountMark {
    static func apply(_ type: String, to row: inout SettingsRow) {
        switch type {
        case "codex": row.icon = ("sparkles-outline", .green); row.image = codex
        case "claude": row.icon = ("sparkles-outline", .orange); row.image = claude
        case "grok": row.icon = ("sparkles-outline", .gray); row.image = grok
        default: row.icon = ("flash-outline", .gray)
        }
        row.squareImage = row.image != nil
    }

    // Drawn once: a new picture on every reload would dissolve in again.
    static let codex = tile(.openai, Palette.settingsTileGreen)
    static let claude = tile(.claude, Palette.settingsTileOrange)
    static let grok = tile(.grok, Palette.settingsTileGray)

    private static func tile(_ mark: AssistantMark, _ fill: ColorToken) -> UIImage? {
        let side = SettingsLayout.Metrics.tile, size = SettingsLayout.Metrics.glyph * 0.9
        let scale = size / AssistantMark.viewBox.width
        let origin = CGPoint(x: (side - size) / 2, y: (side - size) / 2)
        return UIGraphicsImageRenderer(size: CGSize(width: side, height: side)).image { renderer in
            UIColor(fill).setFill()
            UIBezierPath(roundedRect: CGRect(x: 0, y: 0, width: side, height: side), cornerRadius: SettingsLayout.Metrics.tileRadius).fill()
            let context = renderer.cgContext
            context.addPath(mark.path.applying(scale: scale, offset: origin).cgPath)
            context.setFillColor(UIColor.white.cgColor)
            context.fillPath(using: .evenOdd)
        }
    }
}

/// The status dot a row wears where its value goes.
final class ProviderStatusDot: UIView {
    static let side: CGFloat = 10

    var dot: ProviderAccountStatus.Dot = .grey {
        didSet { apply() }
    }

    override init(frame: CGRect) {
        super.init(frame: CGRect(x: 0, y: 0, width: Self.side, height: Self.side))
        layer.cornerRadius = Self.side / 2
        apply()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func sizeThatFits(_ size: CGSize) -> CGSize { CGSize(width: Self.side, height: Self.side) }

    private func apply() {
        let color: ColorToken = switch dot {
        case .green: Palette.inferenceDotWorking
        case .amber: Palette.inferenceDotRefreshFailed
        case .red: Palette.inferenceDotNeedsSignIn
        case .grey: Palette.inferenceDotOff
        }
        backgroundColor = UIColor(color)
    }
}

/// Settings › Inference (API.md "Provider sign-in"): a minimal
/// list of the computer's Codex, Claude and Grok accounts. Each row is
/// its vendor's mark, its name and plan, a status dot, and one line on how
/// its login is doing; a tap opens the account's own page. Only accounts
/// switched on are listed: nothing runs on one that's off.
final class ProviderAccountsViewController: SettingsPageViewController {
    override var analyticsScreen: AnalyticsEvent.Screen? { .providerAccounts }

    let model: ProviderAccountsModel
    private var watch: Watch?
    private var dots: [String: ProviderStatusDot] = [:]
    private let now: () -> Date

    init(model: ProviderAccountsModel, now: @escaping () -> Date = { Date() }) {
        self.model = model
        self.now = now
        super.init(title: Strings.ProviderAccounts.title)
    }

    convenience init(session: Session) {
        self.init(model: ProviderAccountsModel(client: session.client, store: session.store, connection: session.accountID))
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "provider-accounts"
        watch = model.watch { [weak self] in self?.reload() }
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        model.load()
    }

    override func makeRows() -> [[SettingsRow]] {
        typealias Text = Strings.ProviderAccounts
        guard let accounts = model.accounts else {
            return model.failed ? [[SettingsRow(id: "provider-accounts-failed", title: Text.loadFailed, accessory: .none, dimmed: true)]] : []
        }
        guard !accounts.isEmpty else {
            return [[SettingsRow(id: "provider-accounts-empty", title: Text.empty, accessory: .none, dimmed: true)]]
        }
        let on = accounts.filter(\.enabled)
        guard !on.isEmpty else {
            var row = SettingsRow(id: "provider-accounts-all-off", title: Text.noAccounts, accessory: .none, dimmed: true)
            row.subtitle = Text.allOff
            row.subtitleLines = 0
            return [[row]]
        }
        var rows = on.map(row)
        rows[0].header = Text.accountsHeader
        return [rows]
    }

    private func row(_ account: ProviderAccount) -> SettingsRow {
        typealias Text = Strings.ProviderAccounts
        let status = model.status(account)
        let now = now()
        let title = ([ProviderAccountsModel.name(account)] + [model.plan(account)].compactMap { $0 }).joined(separator: " · ")
        var row = SettingsRow(id: "provider-account-\(account.id)", title: title, action: { [weak self] in self?.open(account) })
        ProviderAccountMark.apply(account.type, to: &row)
        let line = Text.status(status, source: model.credential(account).source, account: model.signIns[account.id]?.account,
                               expires: ProviderAccountStatus.expiryWarning(model.health[account.id], now: now), now: now)
        // Always two lines, whatever the state: a status never moves the list.
        row.subtitle = line
        row.subtitleCutsTail = true
        let dot = dots[account.id] ?? ProviderStatusDot()
        dots[account.id] = dot
        dot.dot = status.dot
        dot.accessibilityLabel = line
        row.valueView = dot
        return row
    }

    /// The account's own page.
    func open(_ account: ProviderAccount) {
        navigationController?.pushViewController(ProviderAccountViewController(model: model, accountId: account.id, now: now), animated: true)
    }

    /// The row's status dot, for the tests.
    func shownDot(_ id: String) -> ProviderAccountStatus.Dot? { dots[id]?.dot }
}

/// One account's page: its name, vendor and switch; how its login is
/// doing (where the credential comes from, its last renewal, its token's
/// expiry, the last renewal error); then Sign in again, and Update token
/// for Claude, with what signing in here means said under them.
final class ProviderAccountViewController: SettingsPageViewController {
    override var analyticsScreen: AnalyticsEvent.Screen? { .providerAccount }

    let model: ProviderAccountsModel
    let accountId: String
    private var watch: Watch?
    private let now: () -> Date

    init(model: ProviderAccountsModel, accountId: String, now: @escaping () -> Date = { Date() }) {
        self.model = model
        self.accountId = accountId
        self.now = now
        super.init(title: model.account(accountId).map(ProviderAccountsModel.name) ?? accountId)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "provider-account"
        watch = model.watch { [weak self] in
            guard let self else { return }
            if let account = model.account(accountId) { title = ProviderAccountsModel.name(account) }
            reload()
        }
    }

    override func makeRows() -> [[SettingsRow]] {
        typealias Text = Strings.ProviderAccounts
        guard let account = model.account(accountId) else { return [] }
        let now = now()
        let reason = model.blocked(account)
        let credential = model.credential(account)
        let health = model.health[account.id]
        let signIn = model.signIns[account.id]

        // The same rows in every state, "—" for what isn't known: a state
        // never moves the page.
        var head = SettingsRow(id: "provider-detail-name", title: ProviderAccountsModel.name(account), accessory: .none)
        ProviderAccountMark.apply(account.type, to: &head)
        // One line, the vendor's name at least: "Claude · Max · ada@example.com".
        head.subtitle = [ModelMenus.serviceName(account.type), model.plan(account), credential.source == .internal ? signIn?.account?.email : nil]
            .compactMap { $0?.isEmpty == false ? $0 : nil }.joined(separator: " · ")
        head.subtitleCutsTail = true
        var enabled = SettingsRow(id: "provider-detail-enabled", title: Text.enabled, accessory: .toggle, isOn: account.enabled,
                                  toggled: model.ownerOnly ? nil : { [weak self] on in self?.setEnabled(on) })
        enabled.dimmed = model.ownerOnly
        enabled.hint = model.ownerOnly ? Text.ownerOnly : nil

        var source = SettingsRow(id: "provider-detail-source", title: Text.source, value: Text.credential(credential.source, account: nil), accessory: .none)
        source.header = Text.loginHeader
        let used: String
        switch health?.lastUsed {
        case .never: used = Text.notUsedYet
        case .at(let date): used = Text.ago(date, now: now)
        case nil: used = Text.unknown
        }
        // No time is unknown, not never: a login in the keychain or a pasted
        // token has no file to date.
        let refreshed = health?.login?.refreshedAt.map { Text.ago($0, now: now) } ?? Text.unknown
        let expires = health?.login?.expiresAt.map { Text.expiry($0, now: now) } ?? Text.unknown
        var error = SettingsRow(id: "provider-detail-error", title: Text.lastRefreshError, accessory: .none)
        error.subtitle = health?.login?.refreshError.map(Text.refreshError) ?? Text.unknown
        error.subtitleCutsTail = true
        error.destructive = health?.login?.refreshError?.permanent == true
        let login = [
            source,
            SettingsRow(id: "provider-detail-used", title: Text.lastUsed, value: used, accessory: .none),
            SettingsRow(id: "provider-detail-refreshed", title: Text.lastRefresh, value: refreshed, accessory: .none),
            SettingsRow(id: "provider-detail-expires", title: Text.tokenExpires, value: expires, accessory: .none),
            error,
        ]

        // A sign-in already going (started on another device) can be joined
        // or cancelled even where this phone can't start one. What stops
        // one is said in the row's value; a tap says it whole.
        let method = credential.phoneMethod(cli: account.type)
        let running = signIn?.operation.map { !$0.ended } ?? false
        let stopped = reason ?? (method == nil && !running ? Text.signsInOnComputer : nil)
        var again = SettingsRow(id: "provider-sign-in-\(account.id)", title: Text.signInAgain,
                                value: running ? Text.inProgress : model.blockedLabel(account) ?? (stopped == nil ? nil : Text.onComputerShort),
                                accessory: stopped == nil ? .chevron : .none,
                                action: { [weak self] in
                                    if let stopped { self?.explain(stopped) } else { self?.signIn() }
                                })
        again.dimmed = stopped != nil
        again.hint = stopped
        var actions = [again]
        if credential.acceptsToken {
            var token = SettingsRow(id: "provider-token-\(account.id)", title: Text.updateToken, value: model.blockedLabel(account), accessory: .none,
                                    action: { [weak self] in
                                        if let reason { self?.explain(reason) } else { self?.updateToken() }
                                    })
            token.dimmed = reason != nil
            token.hint = reason
            actions.append(token)
        }
        actions[actions.count - 1].footer = Text.footer
        return [[head, enabled], login, actions]
    }

    /// Why an action is off, said whole.
    private func explain(_ reason: String) {
        Alerts.show(reason, nil, on: self)
    }

    // MARK: Actions

    private func setEnabled(_ on: Bool) {
        let model = model, id = accountId
        Task { @MainActor [weak self] in
            do {
                try await model.client.setProviderEnabled(id, on)
                model.load()
            } catch {
                let refusal = ProviderSignInRefusal(error)
                model.refused(refusal)
                guard let self else { return }
                reload()
                Alerts.show(Strings.ProviderAccounts.couldNotSwitch, ProviderAccountsModel.words(refusal, cli: model.account(id)?.type ?? ""), on: self)
            }
        }
    }

    func signIn() {
        guard let account = model.account(accountId) else { return }
        let model = model
        let page = AccountSignInViewController(client: model.client, store: model.store, account: account, current: model.signIns[account.id]) { signIn in
            model.keep(signIn)
            if signIn.operation?.status == .succeeded { model.load() }
        } refused: { refusal in
            model.refused(refusal)
        }
        navigationController?.pushViewController(page, animated: true)
    }

    /// Claude's setup token, typed into a secure field, sent once and kept
    /// nowhere here.
    func updateToken() {
        typealias Text = Strings.ProviderAccounts
        let alert = UIAlertController(title: Text.updateToken, message: Text.tokenMessage, preferredStyle: .alert)
        alert.addTextField { field in
            field.placeholder = Text.tokenPlaceholder
            field.isSecureTextEntry = true
            field.autocapitalizationType = .none
            field.autocorrectionType = .no
            field.spellCheckingType = .no
            field.textContentType = .password
            field.accessibilityIdentifier = "provider-token-field"
        }
        alert.addAction(UIAlertAction(title: Strings.Common.cancel, style: .cancel) { _ in
            Analytics.shared.controlUsed(.cancel, on: .providerAccount)
        })
        alert.addAction(UIAlertAction(title: Text.save, style: .default) { [weak self, weak alert] _ in
            let token = (alert?.textFields?.first?.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !token.isEmpty else { return }
            Analytics.shared.controlUsed(.save, on: .providerAccount)
            self?.save(token)
        })
        present(alert, animated: true)
    }

    private func save(_ token: String) {
        typealias Text = Strings.ProviderAccounts
        let model = model, id = accountId
        let attempt = Analytics.shared.configStarted(.providerConnect, on: .providerAccount,
                                                     provider: model.account(id).map { .init(type: $0.type) })
        Task { @MainActor [weak self] in
            do {
                let signIn = try await model.client.saveProviderToken(id, token: token)
                attempt.succeeded()
                model.keep(signIn)
                model.load()
                guard let self else { return }
                Alerts.show(Text.tokenSaved, nil, on: self)
            } catch {
                attempt.ended(error)
                let refusal = ProviderSignInRefusal(error)
                model.refused(refusal)
                guard let self else { return }
                Alerts.show(Text.tokenFailed, ProviderAccountsModel.words(refusal, cli: model.account(id)?.type ?? ""), on: self)
            }
        }
    }
}
#endif
