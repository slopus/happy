#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// Settings › Billing on a Happy Agent server, read-only: the team's
/// credit (available, held, pending), its monthly spending cap and the
/// ledger, as desktop's Settings › Payments shows them (`Payments`). On the
/// phone nothing is bought or managed: no amounts, card, cap editor or
/// Stripe page, and no words that point anywhere to do so (App Store
/// guideline 3.1.1). Read whenever the page shows, again on
/// `payments.updated`, and when the app comes back while it is open.
final class BillingViewController: SettingsPageViewController {
    override var analyticsScreen: AnalyticsEvent.Screen? { .settingsBilling }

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
    private var visible = false
    private var reading: Task<Void, Never>?
    private var readAgain = false
    private var events: Task<Void, Never>?
    nonisolated(unsafe) private var activeObserver: NSObjectProtocol?

    /// `account` is what Settings read to offer the page, shown at once.
    init(session: Session, account: PaymentsAccount? = nil) {
        self.session = session
        self.account = account
        super.init(title: Strings.Billing.title)
    }

    /// Opens `session`'s Billing from `controller` (Gen UI's `billing`)
    /// once `GET /v0/payments` answers, as Settings offers it. Where it is
    /// refused (no `payments.manage`, or no payments on the server), the
    /// connection's Settings opens instead, the way a settings link to a
    /// page this connection lacks does, and nothing says why. A server that
    /// can't be reached opens Billing, which says so itself.
    static func open(session: Session, from controller: UIViewController) {
        Task { @MainActor [weak controller] in
            var account: PaymentsAccount?
            do {
                account = try await session.client.payments()
            } catch let error where PaymentsRefusal.hides(error) {
                guard let controller, let context = session.context else { return }
                return show(SettingsViewController(context: context, computer: session.accountID), from: controller)
            } catch {}
            guard let controller else { return }
            show(BillingViewController(session: session, account: account), from: controller)
        }
    }

    /// Pushes `page` on `controller`'s stack, or where it has none, shows it
    /// in a sheet with its own bar and Close. Only while `controller` is
    /// still on top: a second tap during the read, or a screen left
    /// meanwhile, opens nothing more.
    private static func show(_ page: UIViewController, from controller: UIViewController) {
        if let navigation = controller.navigationController ?? (controller as? UINavigationController) {
            var shown = controller
            while let parent = shown.parent, shown !== navigation, parent !== navigation { shown = parent }
            guard shown === navigation || navigation.topViewController === shown, navigation.presentedViewController == nil else { return }
            return navigation.pushViewController(page, animated: true)
        }
        guard controller.presentedViewController == nil else { return }
        page.navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak page] _ in
            Analytics.shared.controlUsed(.close, on: .settingsBilling)
            page?.dismiss(animated: true)
        })
        let navigation = UINavigationController(rootViewController: page)
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        controller.present(navigation, animated: true)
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
        if refused { return [[Row(id: "billing-refused", title: Text.refused, accessory: .none, dimmed: true)]] }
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
        cards.append(creditRows(account))
        cards.append(capRows(account))
        cards.append(activityRows())
        return cards
    }

    private func creditRows(_ account: PaymentsAccount) -> [SettingsRow] {
        typealias Text = Strings.Billing
        var balance = SettingsRow(id: "billing-balance", title: Text.balance, value: Payments.text(account.balance), accessory: .none)
        balance.subtitle = Self.balanceDetail(account)
        balance.subtitleLines = 0
        balance.header = Text.credit
        var rows = [balance]
        let pending = Payments.pending(account)
        if pending > 0 {
            rows.append(SettingsRow(id: "billing-pending", title: Text.pending(Payments.text(Money(minor: pending, currency: account.currency))), accessory: .none, dimmed: true))
        }
        return rows
    }

    /// The cap as the server has it, read-only.
    private func capRows(_ account: PaymentsAccount) -> [SettingsRow] {
        typealias Text = Strings.Billing
        let spent = Payments.text(account.spentThisPeriod)
        var cap = SettingsRow(id: "billing-cap", title: Text.capRow, value: account.cap.map { Payments.text($0.limit) } ?? Text.noCap, accessory: .none)
        cap.subtitle = account.cap.map { Text.spentOf(spent, Payments.text($0.limit)) } ?? Text.spent(spent)
        cap.header = Text.cap
        return [cap]
    }

    private func activityRows() -> [SettingsRow] {
        typealias Text = Strings.Billing
        var rows: [SettingsRow]
        if ledger.isEmpty {
            rows = [SettingsRow(id: "billing-activity-empty", title: Text.nothingYet, accessory: .none, dimmed: true)]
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
                if PaymentsRefusal.hides(error) { refused = true } else { readFailed = true }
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
                if let self {
                    let message: String = if case AgentClientError.status(_, _, let message?) = error { message } else { error.localizedDescription }
                    Alerts.show(Strings.Billing.failed, message, on: self)
                }
            }
            self?.loadingMore = false
            self?.reload()
        }
    }

    /// Back in the app while the page is open: read again.
    private func cameBack() {
        guard visible, viewIfLoaded?.window != nil, !refused else { return }
        read()
    }
}
#endif
