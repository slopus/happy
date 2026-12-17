#if canImport(UIKit)
import HappyCore
import UIKit

@MainActor
enum SubscriptionRows {
    typealias Row = SettingsRow
    typealias Text = Strings.ServerSubscriptions
    typealias Plan = ServerSubscription

    static func list(_ source: BillingSubscriptions, open: @escaping (String) -> Void) -> [[Row]] {
        switch source.state {
        case .unsupported, .refused: return []
        case .loading: return [[Row(id: "subscriptions-loading", title: Text.reading, accessory: .none, dimmed: true)]]
        case .failed: return [[retry(source)]]
        case .ready(let items):
            if items.isEmpty { return [[Row(id: "subscriptions-empty", title: Text.empty, accessory: .none, header: Text.title)]] }
            var attention: [Row] = [], current: [Row] = [], expired: [Row] = []
            for (index, item) in items.enumerated() {
                let summary = [product(item) + " · " + price(item), timeline(item), reason(item)].compactMap { $0 }.joined(separator: "\n")
                // An ordinal, never the label or server ID, in accessibility identifiers.
                let row = Row(id: "subscription-\(index)", title: item.label, icon: icon(item),
                              subtitle: summary, action: { open(item.id) }, wrapsText: true)
                if item.status == .ended { expired.append(row) }
                else if item.inGrace || item.status == .needsConsent { attention.append(row) }
                else { current.append(row) }
            }
            return [attention.withHeader(Text.attention), current.withHeader(Text.title), expired.withHeader(Text.expired)]
        }
    }

    static func retry(_ source: BillingSubscriptions) -> Row {
        Row(id: "subscriptions-retry", title: Text.title, icon: ("refresh-outline", .action), accessory: .none,
            subtitle: Text.failed, action: { [weak source] in source?.refresh() }, wrapsText: true)
    }

    static func product(_ item: Plan) -> String {
        switch item.kind { case .phone: "Happy Phone"; case .mail: "Happy Mail"; case nil: Text.title }
    }

    static func icon(_ item: Plan) -> (String, Row.Tile) {
        let glyph = switch item.kind { case .phone: "call-outline"; case .mail: "mail-outline"; case nil: "calendar-outline" }
        if item.status == .ended { return (glyph, .gray) }
        if item.inGrace || item.status == .needsConsent { return (glyph, .orange) }
        return (glyph, item.kind == .phone ? .green : .blue)
    }

    static func date(_ value: Date) -> String {
        // Preserve end-of-day deadlines such as 23:59:59.
        let seconds = Calendar.current.component(.second, from: value) != 0
        return value.formatted(date: .abbreviated, time: seconds ? .standard : .shortened)
    }

    static func timeline(_ item: Plan) -> String {
        if item.status == .ended { return item.endedAt.map { Text.ended(date($0)) } ?? Text.expiredReason }
        if let grace = item.graceEndsAt { return Text.grace(date(grace)) }
        switch item.status {
        case .active where item.autoRenew: return Text.renew(date(item.nextAttemptAt ?? item.paidThrough))
        case .nonRenewing, .active: return Text.ends(date(item.paidThrough))
        case .needsConsent: return Text.paid(date(item.paidThrough))
        default: return Text.unknown
        }
    }

    static func reason(_ item: Plan) -> String? {
        switch item.reason {
        case "insufficient_credit": Text.credit
        case "spending_cap": Text.cap
        case "price_changed": Text.priceChanged
        case "unavailable", "missing": Text.unavailable
        case "canceled": Text.canceled
        case "expired": Text.expiredReason
        case "released": Text.released
        default: item.status == .needsConsent ? Text.consent : nil
        }
    }

    static func price(_ item: Plan) -> String {
        let amount = item.status == .ended ? item.authorizedPrice ?? item.price : item.price
        return amount.map { Text.monthly(Payments.text($0)) } ?? Text.noPrice
    }

    static func action(_ change: Plan.Change, _ item: Plan) -> String {
        switch change {
        case .enable:
            if item.status == .needsConsent { return Text.approve }
            return item.authorizedPrice == nil ? Text.enable : Text.resume
        case .cancel: return item.inGrace ? Text.endNow : Text.cancel
        case .retry: return Text.retry
        }
    }

    static func terms(_ change: Plan.Change, _ item: Plan) -> String {
        switch change {
        case .enable:
            guard let price = item.price else { return Text.noPrice }
            let first = item.inGrace ? Text.now : Text.starts(date(item.paidThrough))
            return Text.terms(Payments.text(price)) + " " + first
        case .cancel:
            let end = item.inGrace ? Text.stopNow : Text.stop(date(item.paidThrough))
            return end + " " + (item.kind == .phone ? Text.phoneLoss : Text.mailLoss)
        case .retry:
            guard let price = item.price else { return Text.noPrice }
            return Text.retryTerms(Payments.text(price))
        }
    }
}

/// Follow this generation only. A replacement number or inbox with the same
/// label must never inherit an open confirmation or a renewal choice.
final class SubscriptionDetailViewController: SettingsPageViewController {
    private typealias Row = SettingsRow
    private typealias Text = Strings.ServerSubscriptions
    private typealias Description = SubscriptionRows
    private let id: String
    private let server: String
    private let source: BillingSubscriptions
    private let account: () -> PaymentsAccount?
    private var offered: ServerSubscription?
    private weak var confirmation: UIAlertController?

    init(id: String, server: String, source: BillingSubscriptions, account: @escaping () -> PaymentsAccount?, refresh: @escaping () -> Void) {
        self.id = id
        self.server = server
        self.source = source
        self.account = account
        super.init(title: Text.title, screen: .settingsBilling)
        navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .refresh, primaryAction: UIAction { _ in refresh() })
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (self: Self, _) in self.reload() }
    }

    /// The trailing value is a fixed, single line. At accessibility sizes
    /// give the amount the full-width, scaling line below its title.
    private func amountRow(_ id: String, _ title: String, _ amount: Money) -> Row {
        let text = Payments.text(amount)
        if traitCollection.preferredContentSizeCategory.isAccessibilityCategory {
            return Row(id: id, title: title, accessory: .none, subtitle: text)
        }
        return Row(id: id, title: title, value: text, accessory: .none)
    }

    func updated() {
        if let offered, offered != source.item(id) {
            confirmation?.dismiss(animated: true)
            self.offered = nil
        }
        reload()
    }

    override func makeRows() -> [[SettingsRow]] {
        guard let item = source.item(id) else {
            switch source.state {
            case .failed: return [[Description.retry(source)]]
            case .loading: return [[Row(id: "subscription-loading", title: Text.reading, accessory: .none)]]
            case .refused: return [[Row(id: "subscription-refused", title: Strings.Billing.refused, accessory: .none)]]
            default: return [[Row(id: "subscription-missing", title: Text.title, accessory: .none, subtitle: Text.missing, subtitleLines: 0)]]
            }
        }
        var details = [Row(id: "subscription-identity", title: item.label, icon: Description.icon(item), accessory: .none,
                           subtitle: Description.product(item) + " · " + server)]
        var dates = [Description.timeline(item)]
        if item.inGrace, let next = item.nextAttemptAt { dates.append(Text.retryDate(Description.date(next))) }
        if item.inGrace || item.status == .ended { dates.append(Text.paid(Description.date(item.paidThrough))) }
        let renewal = switch item.status {
        case .ended: Text.expiredReason
        case .needsConsent: Text.consent
        case nil: Text.unknown
        default: item.autoRenew ? Text.on : Text.off
        }
        details.append(Row(id: "subscription-status", title: renewal, accessory: .none, subtitle: dates.joined(separator: "\n"), subtitleLines: 0))
        var prior: String?
        if let approved = item.authorizedPrice, approved != item.price, item.status != .ended {
            prior = Text.approved + " · " + Text.monthly(Payments.text(approved))
        }
        details.append(Row(id: "subscription-price", title: Description.price(item), accessory: .none, subtitle: prior, subtitleLines: 0))
        var cards = [details]
        if let reason = Description.reason(item) ?? item.notice.map({ _ in Text.title }) {
            var issue = [Row(id: "subscription-notice", title: reason, accessory: .none, subtitle: item.notice, subtitleLines: 0)]
            if item.inGrace, let account = account() {
                issue.append(amountRow("subscription-credit", Text.serverCredit, account.available))
                if let cap = account.cap {
                    issue.append(amountRow("subscription-cap", Text.remaining, cap.remaining))
                }
            }
            cards.append(issue)
        }
        if let result = source.feedback, result.id == id {
            let message: String? = switch result.result {
            case .changed: Text.changed
            case .failed: Text.changeFailed
            case .queued: item.inGrace ? Text.queued : nil
            }
            if let message { cards.append([Row(id: "subscription-feedback", title: Text.manage, accessory: .none, subtitle: message, subtitleLines: 0)]) }
        }
        if source.pending == id {
            cards.append([Row(id: "subscription-pending", title: Text.working, accessory: .none, valueView: DirectoryPageViewController.spinner())])
        } else if !item.changes.isEmpty {
            let actions = item.changes.map { change in
                let destructive = change == .cancel
                var row = Row(id: "subscription-\(change)", title: Description.action(change, item),
                              icon: destructive ? nil : ("refresh-outline", .action), accessory: .none,
                              destructive: destructive, dimmed: source.busy)
                if !source.busy { row.action = { [weak self] in self?.ask(change, item) } }
                return row
            }
            cards.append(actions.withHeader(Text.manage))
        }
        return cards.map { card in card.map { row in
            var row = row
            row.wrapsText = true
            return row
        } }
    }

    private func ask(_ change: ServerSubscription.Change, _ item: ServerSubscription) {
        guard !source.busy, source.item(id) == item, presentedViewController == nil else { return }
        let alert = makeConfirmation(change, item)
        offered = item
        confirmation = alert
        present(alert, animated: true)
    }

    func makeConfirmation(_ change: ServerSubscription.Change, _ item: ServerSubscription) -> UIAlertController {
        let action = Description.action(change, item)
        let message = [item.label, server, "", Description.terms(change, item)].joined(separator: "\n")
        let alert = UIAlertController(title: action, message: message, preferredStyle: .alert)
        let destructive = change == .cancel
        alert.addAction(UIAlertAction(title: destructive ? Text.keep : Strings.Common.cancel, style: .cancel))
        alert.addAction(UIAlertAction(title: action, style: destructive ? .destructive : .default) { [weak self] _ in
            guard let self, navigationController?.topViewController === self else { return }
            source.confirm(change, for: item)
        })
        return alert
    }
}
#endif
