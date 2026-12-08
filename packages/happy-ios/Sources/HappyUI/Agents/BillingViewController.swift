#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// Settings › Billing on a Happy Agent server, desktop's Settings ›
/// Payments card for card: the team's credit and adding to it, the card it
/// may keep on file and Stripe's billing portal, the monthly spending cap,
/// and the ledger (`Payments`). Stripe hosts every page that takes money or
/// a card; this page only says where things stand and opens Stripe in the
/// system browser, never in the app (no card data and no purchase UI here,
/// App Store guideline 3.1.1). Read whenever the page shows, again on
/// `payments.updated`, and synced with Stripe when the app comes back
/// while it is open, as from Stripe's page. With payments off on the server
/// it shows the balance read-only.
final class BillingViewController: SettingsPageViewController {
    private enum Redirect { case setup, topUp, portal }

    private let session: Session
    private(set) var account: PaymentsAccount?
    private var readFailed = false
    /// Refused since the page opened: the reader no longer manages payments.
    private var refused = false
    private(set) var ledger: [PaymentsEntry] = []
    private var nextCursor: String?
    private var loadingMore = false
    /// Members' names by user ID, for the ledger; nil for one with none.
    private var names: [String: String?] = [:]
    /// The next top-up in minor units, and whether it was typed.
    private(set) var topUp: Int64 = Payments.defaultTopUp
    private var topUpTyped = false
    /// One key for every attempt at the same top-up, until it goes through.
    private var topUpKey: (amount: Int64, key: String)?
    private var redirecting: Redirect?
    private var capSaving = false
    private var visible = false
    private var reading: Task<Void, Never>?
    private var readAgain = false
    private var events: Task<Void, Never>?
    nonisolated(unsafe) private var activeObserver: NSObjectProtocol?
    /// Where a Stripe page goes; tests keep it.
    var openStripe: (URL) -> Void = { UIApplication.shared.open($0) }

    /// `account` is what Settings read to offer the page, shown at once.
    init(session: Session, account: PaymentsAccount? = nil) {
        self.session = session
        self.account = account
        super.init(title: Strings.Billing.title)
    }

    deinit {
        reading?.cancel()
        events?.cancel()
        if let activeObserver { NotificationCenter.default.removeObserver(activeObserver) }
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "billing"
        activeObserver = NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.cameBack() }
        }
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        visible = true
        read()
        let store = session.store
        events?.cancel()
        events = Task { [weak self] in
            for await _ in await store.events(matching: Payments.refreshEvents) {
                guard !Task.isCancelled, let self, visible else { return }
                read()
            }
        }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        visible = false
        events?.cancel(); events = nil
    }

    // MARK: Rows

    override func makeRows() -> [[SettingsRow]] {
        typealias Row = SettingsRow
        typealias Text = Strings.Billing
        if refused { return [[Row(id: "billing-refused", title: Text.unavailable, accessory: .none, dimmed: true)]] }
        guard let account else {
            let row = readFailed
                ? Row(id: "billing-retry", title: Text.loadFailed, accessory: .none, action: { [weak self] in self?.retry() })
                : Row(id: "billing-loading", title: Text.loading, accessory: .none, dimmed: true)
            return [[row]]
        }
        var cards: [[Row]] = []
        if readFailed {
            cards.append([Row(id: "billing-retry", title: Text.loadFailed, accessory: .none, action: { [weak self] in self?.retry() }, footer: Text.stale)])
        }
        if account.testMode {
            cards.append([Row(id: "billing-test-mode", title: Text.testMode, icon: ("information-circle-outline", .orange), accessory: .none, footer: Text.testModeFooter)])
        }
        cards.append(creditRows(account))
        if account.enabled { cards.append(methodRows(account)) }
        cards.append(capRows(account))
        cards.append(activityRows())
        return cards
    }

    private func creditRows(_ account: PaymentsAccount) -> [SettingsRow] {
        typealias Row = SettingsRow
        typealias Text = Strings.Billing
        var balance = Row(id: "billing-balance", title: Text.balance, value: Payments.text(account.balance), accessory: .none)
        balance.subtitle = Self.balanceDetail(account)
        balance.subtitleLines = 0
        balance.header = Text.credit
        var rows = [balance]
        let pending = Payments.pending(account)
        if pending > 0 {
            var row = Row(id: "billing-pending", title: Text.pending(Payments.text(Money(minor: pending, currency: account.currency))), accessory: .none)
            row.valueView = DirectoryPageViewController.spinner()
            rows.append(row)
        }
        guard account.enabled else {
            rows[rows.count - 1].footer = Text.unavailable
            return rows
        }
        var amount = Row(id: "billing-amount", title: Text.amount, value: Payments.text(Money(minor: topUp, currency: account.currency), whole: !topUpTyped), accessory: .none)
        amount.pullDown = { [weak self] in self?.amountMenu() }
        rows.append(amount)
        var add = Row(id: "billing-add-credit", title: Text.addCredit, icon: ("add", .action), accessory: .none, action: { [weak self] in self?.submitTopUp() },
                      footer: Text.creditFooter, dimmed: redirecting != nil)
        if redirecting == .topUp { add.valueView = DirectoryPageViewController.spinner() }
        rows.append(add)
        return rows
    }

    private func methodRows(_ account: PaymentsAccount) -> [SettingsRow] {
        typealias Row = SettingsRow
        typealias Text = Strings.Billing
        let method = account.paymentMethod.map(Payments.methodText)
        var card = Row(id: "billing-method", title: method ?? Text.nothingOnFile, value: method == nil ? Text.addCard : Text.replace, accessory: .none,
                       action: { [weak self] in self?.redirect(.setup) }, dimmed: redirecting != nil)
        if redirecting == .setup { card.valueView = DirectoryPageViewController.spinner() }
        card.header = Text.paymentMethod
        card.footer = method == nil ? Text.methodNoneFooter : Text.methodFooter
        guard Payments.portalOffered(account, ledger: ledger) else { return [card] }
        var portal = Row(id: "billing-portal", title: Text.billingHistory, value: Text.openStripe, accessory: .none,
                         action: { [weak self] in self?.redirect(.portal) }, footer: Text.billingHistoryFooter, dimmed: redirecting != nil)
        if redirecting == .portal { portal.valueView = DirectoryPageViewController.spinner() }
        return [card, portal]
    }

    private func capRows(_ account: PaymentsAccount) -> [SettingsRow] {
        typealias Text = Strings.Billing
        let spent = Payments.text(account.spentThisPeriod)
        var cap = SettingsRow(id: "billing-cap", title: Text.capRow, value: account.cap.map { Payments.text($0.limit) } ?? Text.noCap,
                              accessory: account.enabled ? .chevron : .none,
                              action: account.enabled ? { [weak self] in self?.editCap() } : nil,
                              footer: Text.capFooter, dimmed: capSaving)
        cap.subtitle = account.cap.map { Text.spentOf(spent, Payments.text($0.limit)) } ?? Text.spent(spent)
        if capSaving { cap.valueView = DirectoryPageViewController.spinner() }
        cap.header = Text.cap
        return [cap]
    }

    private func activityRows() -> [SettingsRow] {
        typealias Text = Strings.Billing
        var rows: [SettingsRow]
        if ledger.isEmpty {
            var none = SettingsRow(id: "billing-activity-empty", title: Text.nothingYet, accessory: .none, dimmed: true)
            none.subtitle = Text.nothingYetDetail
            rows = [none]
        } else {
            rows = ledger.map { entry in
                var row = SettingsRow(id: "billing-entry-\(entry.id)", title: Self.entryTitle(entry), value: Payments.signed(entry.amount), accessory: .none)
                row.subtitle = ([actorText(entry), entry.createdAt.map(Self.when.string(from:))].compactMap { $0 } + [Text.balanceAfter(Payments.text(entry.balanceAfter))]).joined(separator: " · ")
                row.subtitleCutsTail = true
                return row
            }
        }
        if nextCursor != nil {
            var more = SettingsRow(id: "billing-older", title: Text.showOlder, accessory: .none, action: { [weak self] in self?.more() })
            if loadingMore { more.valueView = DirectoryPageViewController.spinner() }
            rows.append(more)
        }
        rows[0].header = Text.activity
        return rows
    }

    static func balanceDetail(_ account: PaymentsAccount) -> String {
        typealias Text = Strings.Billing
        if account.balance.minor == 0, account.held.minor == 0 { return Text.noCredit }
        let available = Payments.text(account.available)
        return account.held.minor > 0 ? Text.availableHeld(available, Payments.text(account.held)) : Text.available(available)
    }

    /// A charge says what it paid for; the other kinds say what they are.
    static func entryTitle(_ entry: PaymentsEntry) -> String {
        typealias Text = Strings.Billing
        switch entry.kind {
        case .charge: return entry.memo.isEmpty ? Text.charge : entry.memo
        case .topUp: return Text.topUp
        case .refund: return Text.refund
        case .adjustment: return Text.adjustment
        case .other: return Text.entry
        }
    }

    private func actorText(_ entry: PaymentsEntry) -> String? {
        typealias Text = Strings.Billing
        switch entry.actor {
        case .stripe: return Text.stripe
        case .`operator`: return Text.operatorName
        case .agent: return Text.anAgent
        case .user(let id): return id.flatMap { names[$0] ?? nil } ?? Text.aMember
        case nil: return nil
        }
    }

    private static let when: DateFormatter = {
        let formatter = DateFormatter()
        formatter.setLocalizedDateFormatFromTemplate("MMMd jj:mm")
        return formatter
    }()

    // MARK: Reads

    private func retry() {
        readFailed = false
        reload()
        read()
    }

    /// The account, then the ledger's newest page; overlapping asks become
    /// one more read after this one.
    private func read() {
        guard reading == nil else { readAgain = true; return }
        readAgain = false
        let client = session.client
        reading = Task { [weak self] in
            do {
                let account = try await client.payments()
                let head = try await client.paymentsLedger(currency: account.currency)
                guard let self, !Task.isCancelled else { return }
                await learnNames(head.entries)
                apply(account, head: head)
            } catch {
                guard let self, !Task.isCancelled else { return }
                if PaymentsRefusal(error) == .hidden { refused = true } else { readFailed = true }
                reload()
            }
            guard let self else { return }
            reading = nil
            if readAgain { read() }
        }
    }

    private func apply(_ account: PaymentsAccount, head: PaymentsLedgerPage) {
        self.account = account
        readFailed = false
        refused = false
        // A newer head keeps the older pages already read below it.
        let known = Set(head.entries.map(\.id))
        let older = ledger.filter { !known.contains($0.id) }
        let continues = !older.isEmpty && head.entries.count == Payments.ledgerPage
        ledger = continues ? head.entries + older : head.entries
        if !continues { nextCursor = head.nextCursor }
        reload()
    }

    /// Member names, read only while the ledger names one not known.
    private func learnNames(_ entries: [PaymentsEntry]) async {
        let unknown = entries.contains { entry in
            if case .user(let id?) = entry.actor { return names[id] == nil }
            return false
        }
        guard unknown, let members = try? await session.client.members() else { return }
        for member in members { if let id = member.userId { names[id] = member.name } }
        for entry in entries { if case .user(let id?) = entry.actor, names[id] == nil { names[id] = .some(nil) } }
    }

    private func more() {
        guard let cursor = nextCursor, !loadingMore, let currency = account?.currency else { return }
        loadingMore = true
        reload()
        let client = session.client
        Task { [weak self] in
            do {
                let page = try await client.paymentsLedger(before: cursor, currency: currency)
                guard let self else { return }
                await learnNames(page.entries)
                let known = Set(ledger.map(\.id))
                ledger += page.entries.filter { !known.contains($0.id) }
                nextCursor = page.nextCursor
            } catch {
                self?.fail(error)
            }
            self?.loadingMore = false
            self?.reload()
        }
    }

    /// Back in the app while the page is open, as from Stripe: the server
    /// reads Stripe again, and the page what it answers.
    private func cameBack() {
        guard visible, viewIfLoaded?.window != nil, !refused else { return }
        let client = session.client
        Task { [weak self] in
            _ = try? await client.syncPayments()
            self?.read()
        }
    }

    // MARK: Actions

    private func amountMenu() -> UIMenu? {
        guard let currency = account?.currency else { return nil }
        let scale = Self.scale(currency)
        let presets = Payments.presets.map { major in
            UIAction(title: Payments.text(Money(minor: major * scale, currency: currency), whole: true),
                     state: !topUpTyped && topUp == major * scale ? .on : .off) { [weak self] _ in
                self?.topUp = major * scale
                self?.topUpTyped = false
                self?.reload()
            }
        }
        let other = UIAction(title: Strings.Billing.other, state: topUpTyped ? .on : .off) { [weak self] _ in self?.typeAmount() }
        return UIMenu(children: presets + [other])
    }

    private static func scale(_ currency: String) -> Int64 {
        (0..<Payments.exponent(currency)).reduce(Int64(1)) { value, _ in value * 10 }
    }

    private var bounds: (min: String, max: String) {
        let currency = account?.currency ?? "usd"
        return (Payments.text(Money(minor: Payments.topUpRange.lowerBound, currency: currency), whole: true),
                Payments.text(Money(minor: Payments.topUpRange.upperBound, currency: currency), whole: true))
    }

    private func typeAmount() {
        guard let currency = account?.currency else { return }
        Task { [weak self] in
            guard let self else { return }
            let typed = await Alerts.prompt(Strings.Billing.otherTitle, Strings.Billing.otherMessage(bounds.min, bounds.max),
                                            placeholder: "0", text: topUpTyped ? Payments.editable(Money(minor: topUp, currency: currency)) : nil,
                                            keyboard: .decimalPad, confirmTitle: Strings.Billing.save, on: self)
            guard let typed else { return }
            guard let minor = Payments.parse(typed, currency: currency), Payments.topUpRange.contains(minor) else {
                return Alerts.show(Strings.Billing.failed, Strings.Billing.outOfRange(bounds.min, bounds.max), on: self)
            }
            topUp = minor
            topUpTyped = true
            reload()
        }
    }

    /// Stripe Checkout for the amount picked, in the system browser.
    private func submitTopUp() {
        guard let account, Payments.topUpRange.contains(topUp) else {
            return Alerts.show(Strings.Billing.failed, Strings.Billing.outOfRange(bounds.min, bounds.max), on: self)
        }
        if topUpKey?.amount != topUp { topUpKey = (topUp, UUID().uuidString.lowercased()) }
        redirect(.topUp, amount: Money(minor: topUp, currency: account.currency))
    }

    private func redirect(_ kind: Redirect, amount: Money? = nil) {
        guard redirecting == nil, account?.enabled == true else { return }
        redirecting = kind
        reload()
        let client = session.client
        let key = topUpKey?.key
        Task { [weak self] in
            do {
                let url: URL = switch kind {
                case .setup: try await client.paymentsSetup()
                case .portal: try await client.paymentsPortal()
                case .topUp: try await client.paymentsTopUp(amount!, idempotencyKey: key ?? UUID().uuidString.lowercased())
                }
                guard let self else { return }
                if kind == .topUp { topUpKey = nil }
                openStripe(url)
            } catch {
                self?.fail(error)
            }
            self?.redirecting = nil
            self?.reload()
        }
    }

    /// The cap in the currency's major units; empty removes it.
    private func editCap() {
        guard let account, account.enabled, !capSaving else { return }
        Task { [weak self] in
            guard let self else { return }
            let typed = await Alerts.prompt(Strings.Billing.cap, Strings.Billing.capPrompt, placeholder: Strings.Billing.noCap,
                                            text: account.cap.map { Payments.editable($0.limit) }, keyboard: .decimalPad,
                                            confirmTitle: Strings.Billing.save, on: self)
            guard let typed else { return }
            let trimmed = typed.trimmingCharacters(in: .whitespaces)
            let limit: Money?
            if trimmed.isEmpty { limit = nil } else {
                guard let minor = Payments.parse(trimmed, currency: account.currency) else {
                    return Alerts.show(Strings.Billing.failed, Strings.Billing.capInvalid, on: self)
                }
                limit = Money(minor: minor, currency: account.currency)
            }
            guard limit != account.cap?.limit else { return }
            capSaving = true
            reload()
            do {
                self.account = try await session.client.setPaymentsCap(limit)
            } catch {
                fail(error)
            }
            capSaving = false
            reload()
        }
    }

    /// Why an action didn't go through; payments turned off meanwhile
    /// reads the account again, which then shows it read-only.
    private func fail(_ error: any Error) {
        if let refusal = PaymentsRefusal(error) {
            if refusal == .hidden { refused = true }
            read()
        }
        let message: String = switch error {
        case AgentClientError.status(_, _, let message?): message
        case AgentClientError.invalidResponse: Strings.Billing.noAddress
        default: error.localizedDescription
        }
        Alerts.show(Strings.Billing.failed, message, on: self)
    }
}
#endif
